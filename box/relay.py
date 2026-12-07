"""Relay the Backstage box's telemetry to the public Agent view.

Runs on the speaker's machine, outside Box. It follows the newest `backstage`
run in ~/.strands/box/r/, reads Box's policy decisions and the agent's Strands
trace spans from that run's records.jsonl, turns them into small display
events, and posts them to the local host listener (127.0.0.1:3001), which
stores them in DynamoDB under the live session. The Amplify site reads them
from there.

It reads every run that is active after it starts (the agent, and any probe
you run beside it). Where it got to in each run is saved in
box/.runtime/relay-state.json, so a restart never re-sends old events, and
runs that ended before it started are never replayed into today's session.

    python3 box/relay.py                  # follow, forever
    python3 box/relay.py --dry-run        # print events instead of posting them
    python3 box/relay.py --replay BOX_ID  # re-send one past run (testing)
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RUNS = Path(os.environ.get("BOX_HOME", Path.home() / ".strands/box")) / "r"
STATE = ROOT / "box/.runtime/relay-state.json"
PROFILE = "backstage"
HOMES = sorted({str(Path.home()), str(Path.home().resolve()), "/local/home/" + Path.home().name,
                "/home/" + Path.home().name}, key=len, reverse=True)
# Bookkeeping the agent does every few seconds. Shown only when denied.
QUIET_PATHS = ("/api/agent/state", "/api/agent/heartbeat", "/api/agent/activity",
               "/api/agent/claim", "/api/agent/ack", "/api/agent/fail")


def clean(text: object, limit: int = 600) -> str:
    value = str(text or "")
    for home in HOMES:
        value = value.replace(home, "~")
    return value if len(value) <= limit else value[: limit - 1] + "…"


def attrs(items) -> dict:
    out = {}
    for item in items or []:
        value = item.get("value", {})
        if "stringValue" in value:
            out[item["key"]] = value["stringValue"]
        elif "intValue" in value:
            out[item["key"]] = int(value["intValue"])
        elif "arrayValue" in value:
            out[item["key"]] = [v.get("stringValue") for v in value["arrayValue"].get("values", [])]
    return out


def event_id(nanos: int | str, *parts) -> str:
    digest = hashlib.sha1("|".join(map(str, parts)).encode()).hexdigest()[:16]
    return f"{int(nanos):020d}#{digest}"


def message_text(raw: str) -> tuple[str, list[str]]:
    """Text and tool-use names from a Strands content-block list (as JSON text)."""
    try:
        blocks = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return str(raw or ""), []
    texts, tools = [], []
    for block in blocks if isinstance(blocks, list) else []:
        if not isinstance(block, dict):
            continue
        if "text" in block:
            texts.append(str(block["text"]))
        if "toolUse" in block:
            tools.append(str(block["toolUse"].get("name", "")))
        if "toolResult" in block:
            for c in block["toolResult"].get("content", []):
                if isinstance(c, dict) and "text" in c:
                    texts.append(str(c["text"]))
    return "\n".join(texts).strip(), tools


def decision(record: dict) -> dict | None:
    a = attrs(record.get("attributes"))
    verdict = a.get("strands.box.policy.verdict")
    if not verdict:
        op = a.get("strands.box.control.operation")
        if op in ("box_started", "box_stopped"):
            return {"id": event_id(record["timeUnixNano"], op, a.get("strands.box.control.subject")),
                    "kind": "box", "message": "Box started" if op == "box_started" else "Box stopped"}
        return None
    action = a.get("strands.box.policy.action", "")
    resource = a.get("strands.box.policy.resource", "")
    if verdict == "permit":
        if action == "net:connect":
            return None
        if action == "http:request" and resource.startswith("host.box.internal:3003") and \
                resource.split(":3003", 1)[1].startswith(QUIET_PATHS):
            return None
    event = {
        "id": event_id(record["timeUnixNano"], action, resource, verdict, a.get("strands.box.request.id")),
        "kind": "decision", "verdict": verdict, "action": action, "resource": clean(resource, 400),
        "rule": clean(a.get("strands.box.policy.rule", ""), 120),
    }
    # The agent's shell passes its trace context to Box, so a shell decision
    # shares the trace of the agent run that caused it.
    if record.get("traceId"):
        event["traceId"] = record["traceId"]
    if verdict == "deny":
        if a.get("strands.box.policy.description"):
            event["reason"] = clean(a["strands.box.policy.description"], 300)
        elif a.get("strands.box.policy.cause") == "forbidden":
            event["reason"] = "A forbid rule in the policy matched."
        else:
            event["reason"] = "No rule in the policy allows this, so Box denies it."
    return event


def span_event(span: dict) -> dict | None:
    name = span.get("name", "")
    a = attrs(span.get("attributes"))
    start, end = int(span.get("startTimeUnixNano", 0)), int(span.get("endTimeUnixNano", 0))
    ms = max(0, (end - start) // 1_000_000)
    events = {e.get("name"): attrs(e.get("attributes")) for e in span.get("events", [])}
    base = {"id": event_id(start, span.get("spanId"), name), "ms": ms, "traceId": span.get("traceId", "")}
    # The agent names the questions a run answers on every span of that run.
    if a.get("backstage.question_ids"):
        base["questionIds"] = ",".join(q for q in a["backstage.question_ids"] if q)
    if name == "chat":
        text, tools = message_text(events.get("gen_ai.choice", {}).get("message", ""))
        return {**base, "kind": "model", "text": clean(text, 700), "tools": ", ".join(t for t in tools if t),
                "tokensIn": a.get("gen_ai.usage.input_tokens", 0), "tokensOut": a.get("gen_ai.usage.output_tokens", 0)}
    if name.startswith("execute_tool "):
        tool = a.get("gen_ai.tool.name", name.removeprefix("execute_tool "))
        raw_input = events.get("gen_ai.tool.message", {}).get("content", "")
        output, _ = message_text(events.get("gen_ai.choice", {}).get("message", ""))
        try:
            args = json.loads(raw_input) if raw_input else {}
        except json.JSONDecodeError:
            args = {"input": raw_input}
        shown_input = ""
        if tool == "shell":
            shown_input = "$ " + str(args.get("command", ""))
            # The harness shell returns {"output", "error", "exit_code"}; show the text.
            with contextlib.suppress(json.JSONDecodeError, AttributeError):
                result = json.loads(output)
                output = "\n".join(t for t in (result.get("output"), result.get("error")) if t)
        elif tool == "write_scratch":
            shown_input = str(args.get("note", ""))
        elif tool == "read_notes":
            output = "(the speaker's talking points)"
        elif tool == "finish_answers":
            replies = args.get("replies") or []
            shown_input = "\n".join(f"→ {r.get('text', '')}" for r in replies if isinstance(r, dict))
            output = f"Published {len(replies)} {'reply' if len(replies) == 1 else 'replies'}."
        elif tool == "finish_recommendation":
            shown_input = ""
            output = "Recommended an order for the closing Q&A (shown to the speaker only)."
        elif args:
            shown_input = json.dumps(args)
        return {**base, "kind": "tool", "name": tool, "status": a.get("gen_ai.tool.status", ""),
                "input": clean(shown_input, 900), "output": clean(output, 900)}
    if name.startswith("invoke_agent"):
        return {**base, "kind": "run", "tokensIn": a.get("gen_ai.usage.input_tokens", 0),
                "tokensOut": a.get("gen_ai.usage.output_tokens", 0)}
    return None


def events_of(line: str) -> list[dict]:
    try:
        record = json.loads(line)
    except json.JSONDecodeError:
        return []
    out = []
    for resource in record.get("resourceLogs", []):
        for scope in resource.get("scopeLogs", []):
            if scope.get("scope", {}).get("name") in ("strands-box.policy", "strands-box.control"):
                out += [e for e in map(decision, scope.get("logRecords", [])) if e]
    for resource in record.get("resourceSpans", []):
        for scope in resource.get("scopeSpans", []):
            if scope.get("scope", {}).get("name", "").startswith("strands.telemetry"):
                out += [e for e in map(span_event, scope.get("spans", [])) if e]
    return out


def runs_since(since: float) -> list[Path]:
    """Backstage runs whose records changed at or after `since`, oldest first.

    The agent, a --check, and a probe are each their own run, and can overlap.
    """
    found = []
    for run in RUNS.glob("b-*"):
        try:
            if (run / "profile-name").read_text().strip() != PROFILE:
                continue
            stamp = (run / "records.jsonl").stat().st_mtime
        except OSError:
            continue
        if stamp >= since:
            found.append((stamp, run))
    return [run for _, run in sorted(found)]


def post(url: str, events: list[dict]) -> dict:
    request = urllib.request.Request(
        url, data=json.dumps({"events": events}).encode(), method="POST",
        headers={"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def load_state() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, json.JSONDecodeError):
        return {}


def save_state(state: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    # Keep the last few runs only.
    keep = dict(sorted(state.items(), key=lambda kv: kv[1].get("seen", 0))[-20:])
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(keep))
    tmp.replace(STATE)


def read_new(run: Path, offset: int, limit: int = 150) -> tuple[list[dict], int]:
    batch = []
    try:
        with (run / "records.jsonl").open() as source:
            source.seek(offset)
            while len(batch) < limit:
                line = source.readline()
                if not line or not line.endswith("\n"):
                    break
                batch += events_of(line)
                offset = source.tell()
    except FileNotFoundError:
        pass
    return batch, offset


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--url", default=os.environ.get("BACKSTAGE_HOST_URL", "http://127.0.0.1:3001") + "/api/host/trace")
    parser.add_argument("--dry-run", action="store_true", help="print events; post nothing; save no progress")
    parser.add_argument("--replay", metavar="BOX_ID", help="re-send one run from its beginning (for testing)")
    args = parser.parse_args()
    state = load_state()
    started = time.time()
    if args.replay:
        state.pop(args.replay, None)
    print(f"Agent-view relay: following '{PROFILE}' box runs in {RUNS}", flush=True)
    last_notice = ""
    while True:
        notice = ""
        busy = False
        runs = runs_since(started - 5)
        if args.replay and (RUNS / args.replay).is_dir() and RUNS / args.replay not in runs:
            runs.insert(0, RUNS / args.replay)
        for run in runs:
            if run.name not in state:
                print(f"Agent-view relay: reading run {run.name}", flush=True)
                state[run.name] = {"offset": 0}
            entry = state[run.name]
            entry["seen"] = time.time()
            batch, offset = read_new(run, entry["offset"])
            if offset == entry["offset"]:
                continue
            if args.dry_run:
                for e in batch:
                    print(json.dumps(e), flush=True)
                entry["offset"] = offset
                continue
            try:
                result = post(args.url, batch[:200]) if batch else {"stored": 0, "live": True}
            except (urllib.error.URLError, OSError, ValueError) as error:
                notice = f"Web app unreachable at {args.url} ({type(error).__name__}); retrying."
                break
            entry["offset"] = offset
            save_state(state)
            busy = True
            if batch:
                where = "live session" if result.get("live") else "nowhere (no session is live)"
                print(f"Agent-view relay: {run.name}: sent {result.get('stored', 0)} events to the {where}", flush=True)
        if not runs:
            notice = "Waiting for the agent. Start it with box/run.sh."
        if notice and notice != last_notice:
            print(f"Agent-view relay: {notice}", flush=True)
        last_notice = notice
        if not busy:
            time.sleep(1)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
