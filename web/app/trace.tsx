"use client";

import { useState } from "react";

export type TraceEvent = {
  id: string;
  at: number;
  kind: "decision" | "model" | "tool" | "run" | "box";
  verdict?: string;
  action?: string;
  resource?: string;
  rule?: string;
  reason?: string;
  text?: string;
  tools?: string;
  name?: string;
  input?: string;
  output?: string;
  status?: string;
  message?: string;
  tokensIn?: number;
  tokensOut?: number;
  ms?: number;
  traceId?: string;
  questionIds?: string;
};
export type TraceState = {
  session: { id: string; title: string } | null;
  agent: { status: string } | null;
  events: TraceEvent[];
};
type Filter = "all" | "denied" | "agent" | "box";

const time = (at: number) =>
  new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const seconds = (ms?: number) =>
  ms === undefined ? "" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;

const actions: Record<string, string> = {
  "shell:exec": "Shell command",
  "shell:spawn": "Host program",
  "fs:read": "File read",
  "fs:write": "File write",
  "fs:delete": "File delete",
  "fs:move": "File move",
  "net:connect": "Network",
  "http:request": "Network",
  "mcp:call": "MCP call",
};
const tools: Record<string, string> = {
  shell: "Shell command",
  write_scratch: "File write",
  read_notes: "Read notes",
  finish_answers: "Answer",
  finish_recommendation: "Recommend",
};

/** Where a request went, in words the room can read at a glance. */
function target(resource = "") {
  if (resource.startsWith("bedrock-runtime.")) return "Bedrock model";
  const api = resource.match(/^host\.box\.internal:3003(\/\S*)/);
  if (api) return `Backstage API ${api[1].replace(/^\/api\/(agent\/)?/, "")}`;
  return resource;
}

function firstLine(text = "") {
  return text.split("\n").find((line) => line.trim()) ?? "";
}

function describe(e: TraceEvent): {
  badge: string;
  tone: string;
  category: string;
  summary: string;
} {
  switch (e.kind) {
    case "decision": {
      const denied = e.verdict === "deny";
      return {
        badge: denied ? "Denied" : "Allowed",
        tone: denied ? "deny" : "permit",
        category: actions[e.action ?? ""] ?? e.action ?? "",
        summary: target(e.resource),
      };
    }
    case "model":
      return {
        badge: "Model",
        tone: "model",
        category: "Model call",
        summary: e.tools ? `asks for ${e.tools}` : "replies",
      };
    case "tool":
      return {
        badge: "Tool",
        tone: e.status === "error" ? "tool-error" : "tool",
        category: tools[e.name ?? ""] ?? e.name ?? "Tool",
        summary:
          e.name === "shell" || e.name === "write_scratch"
            ? firstLine(e.input)
            : firstLine(e.output) || (e.name ?? ""),
      };
    case "run":
      return {
        badge: "Run",
        tone: "run",
        category: "Batch done",
        summary: `${(e.tokensIn ?? 0) + (e.tokensOut ?? 0)} tokens`,
      };
    default:
      return {
        badge: "Box",
        tone: "box",
        category: (e.message ?? "").replace(/^Box (\w)/, (_, c: string) => c.toUpperCase()),
        summary: "",
      };
  }
}

export function Row({ e }: { e: TraceEvent }) {
  const { badge, tone, category, summary } = describe(e);
  const facts: [string, string][] = [];
  if (e.kind === "decision") {
    facts.push(["Action", e.action ?? ""], ["Resource", e.resource ?? ""]);
    if (e.rule) facts.push(["Rule", e.rule]);
    if (e.reason) facts.push(["Why", e.reason]);
  }
  if (e.kind === "tool" && e.name) facts.push(["Tool", e.name]);
  if (e.status) facts.push(["Status", e.status]);
  if (e.tokensIn !== undefined)
    facts.push(["Tokens", `${e.tokensIn} in · ${e.tokensOut ?? 0} out`]);
  if (e.ms !== undefined) facts.push(["Took", seconds(e.ms)]);
  return (
    <li className={`trace trace-${tone}`} data-kind={e.kind}>
      <details>
        <summary className="trace-row">
          <time className="trace-time">{time(e.at)}</time>
          <span className="trace-event">
            <span className="trace-badge">{badge}</span>
            <span className="trace-category">{category}</span>
          </span>
          <span className="trace-summary">{summary}</span>
        </summary>
        <div className="trace-detail">
          <dl className="trace-facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {e.text && <p className="trace-text">{e.text}</p>}
          {e.input && <pre className="trace-code">{e.input}</pre>}
          {e.output && <pre className="trace-code trace-output">{e.output}</pre>}
        </div>
      </details>
    </li>
  );
}

export function AgentIndicator({ status }: { status: string | null }) {
  const running = status === "idle" || status === "processing";
  const tone = running ? "on" : status === "paused" || status === "over-budget" ? "paused" : "off";
  const label = running
    ? status === "processing"
      ? "Agent running · working"
      : "Agent running"
    : status === "paused"
      ? "Agent paused"
      : status === "over-budget"
        ? "Agent out of budget"
        : "Agent offline";
  return (
    <span className={`agent-indicator ${tone}`} role="status" data-agent-status={status ?? "none"}>
      <span className="agent-light" aria-hidden="true" />
      {label}
    </span>
  );
}


/** Every event of the agent runs that answered each question, oldest first. */
export function eventsByQuestion(events: TraceEvent[]) {
  const runs = new Map<string, string[]>();
  for (const e of events)
    if (e.traceId && e.questionIds) runs.set(e.traceId, e.questionIds.split(","));
  const out = new Map<string, TraceEvent[]>();
  for (const e of [...events].reverse()) {
    const ids = e.traceId ? runs.get(e.traceId) : undefined;
    if (!ids) continue;
    // What the room cares about: the commands and Box's decisions on them.
    const shown =
      (e.kind === "tool" && e.name === "shell") || e.kind === "decision";
    if (!shown) continue;
    for (const id of ids) out.set(id, [...(out.get(id) ?? []), e]);
  }
  return out;
}

/** The full live trace: filter buttons, then every event, newest first. */
export function TraceList({ data }: { data: TraceState | null }) {
  const [filter, setFilter] = useState<Filter>("all");
  const events = data?.events ?? [];
  const shown = events.filter((e) =>
    filter === "all"
      ? true
      : filter === "denied"
        ? e.kind === "decision" && e.verdict === "deny"
        : filter === "agent"
          ? e.kind === "model" || e.kind === "tool" || e.kind === "run"
          : e.kind === "decision" || e.kind === "box",
  );
  return (
    <>
      <div className="trace-toolbar">
        <span className="trace-toolbar-label">Live trace</span>
        <div className="trace-filters" role="group" aria-label="Show">
          {(
            [
              ["all", "All"],
              ["denied", "Denied"],
              ["agent", "Agent"],
              ["box", "Box"],
            ] as [Filter, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="trace-filter"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {!data ? (
        <p className="trace-empty">Loading…</p>
      ) : !data.session ? (
        <p className="trace-empty">No session is live yet.</p>
      ) : shown.length === 0 ? (
        <p className="trace-empty">
          Nothing yet. Ask the agent something and watch it work.
        </p>
      ) : (
        <ol className="trace-list">
          <li className="trace-columns" aria-hidden="true">
            <span>Time</span>
            <span>Event</span>
            <span>What</span>
          </li>
          {shown.map((e) => (
            <Row key={e.id} e={e} />
          ))}
        </ol>
      )}
    </>
  );
}
