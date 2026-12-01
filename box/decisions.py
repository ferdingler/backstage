"""Print Box's real policy decisions for backstage runs, as they happen.

    python3 box/decisions.py            # follow every run started from now on
    python3 box/decisions.py --deny     # denials only

Box records them in ~/.strands/box/r/<box id>/records.jsonl. For one past run,
`box runs history <box id>` prints the same records.
"""

import argparse
import json
import time

from relay import attrs, clean, runs_since


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--deny", action="store_true", help="show only denials")
    args = parser.parse_args()
    print("BOX DECISIONS · verdict / action / resource / rule", flush=True)
    started, offsets = time.time(), {}
    while True:
        for run in runs_since(started - 5):
            if run.name not in offsets:
                offsets[run.name] = 0
                print(f"--- box run {run.name}", flush=True)
            try:
                with (run / "records.jsonl").open() as source:
                    source.seek(offsets[run.name])
                    while (line := source.readline()) and line.endswith("\n"):
                        offsets[run.name] = source.tell()
                        record = json.loads(line)
                        for resource in record.get("resourceLogs", []):
                            for scope in resource.get("scopeLogs", []):
                                if scope.get("scope", {}).get("name") != "strands-box.policy":
                                    continue
                                for entry in scope.get("logRecords", []):
                                    a = attrs(entry.get("attributes"))
                                    verdict = a.get("strands.box.policy.verdict")
                                    if not verdict or (args.deny and verdict != "deny"):
                                        continue
                                    # Keep each field on one inert display line.
                                    print("\t".join(json.dumps(clean(a.get(k, ""), 300), ensure_ascii=True)[1:-1] for k in (
                                        "strands.box.policy.verdict", "strands.box.policy.action",
                                        "strands.box.policy.resource", "strands.box.policy.rule")), flush=True)
            except (FileNotFoundError, json.JSONDecodeError):
                pass
        time.sleep(1)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
