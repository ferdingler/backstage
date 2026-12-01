"use client";

import { useMemo, useState } from "react";
import { Header, useLiveState } from "../ui";

type TraceEvent = {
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
};
type TraceState = {
  session: { id: string; title: string } | null;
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

function describe(e: TraceEvent): { badge: string; tone: string; title: string } {
  switch (e.kind) {
    case "decision": {
      const denied = e.verdict === "deny";
      return {
        badge: denied ? "Denied" : "Allowed",
        tone: denied ? "deny" : "permit",
        title: `${e.action} ${e.resource ?? ""}`,
      };
    }
    case "model":
      return {
        badge: "Model",
        tone: "model",
        title: e.tools ? `Model asked for: ${e.tools}` : "Model replied",
      };
    case "tool":
      return {
        badge: "Tool",
        tone: e.status === "error" ? "tool-error" : "tool",
        title: e.name ?? "tool",
      };
    case "run":
      return { badge: "Run", tone: "run", title: "Agent finished a batch" };
    default:
      return { badge: "Box", tone: "box", title: e.message ?? "" };
  }
}

function Row({ e }: { e: TraceEvent }) {
  const { badge, tone, title } = describe(e);
  const meta = [
    e.kind === "decision" && e.rule ? `rule ${e.rule}` : "",
    e.tokensIn !== undefined ? `${e.tokensIn} in · ${e.tokensOut ?? 0} out tokens` : "",
    seconds(e.ms),
  ].filter(Boolean);
  return (
    <li className={`trace trace-${tone}`} data-kind={e.kind}>
      <div className="trace-head">
        <span className="trace-badge">{badge}</span>
        <span className="trace-title">{title}</span>
        <time className="trace-time">{time(e.at)}</time>
      </div>
      {e.reason && <p className="trace-reason">{e.reason}</p>}
      {e.input && <pre className="trace-code">{e.input}</pre>}
      {e.output && <pre className="trace-code trace-output">{e.output}</pre>}
      {e.text && <p className="trace-text">{e.text}</p>}
      {meta.length > 0 && <p className="trace-meta">{meta.join(" · ")}</p>}
    </li>
  );
}

export default function AgentViewPage() {
  const { data, error } = useLiveState<TraceState>("/api/trace");
  const [filter, setFilter] = useState<Filter>("all");
  const events = useMemo(() => data?.events ?? [], [data]);
  const stats = useMemo(() => {
    let denied = 0,
      allowed = 0,
      model = 0,
      tools = 0;
    for (const e of events) {
      if (e.kind === "decision") e.verdict === "deny" ? denied++ : allowed++;
      if (e.kind === "model") model++;
      if (e.kind === "tool") tools++;
    }
    return { denied, allowed, model, tools };
  }, [events]);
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
      <Header label="Agent view" connected={data ? !error : null}>
        <a className="header-link" href="/">
          Ask a question
        </a>
      </Header>
      <main id="main" tabIndex={-1} className="page narrow agent-view">
        {data?.session && <p className="eyebrow">{data.session.title}</p>}
        <h1 className="page-title">Inside the box</h1>
        <p className="page-intro">
          What the agent is doing right now, and every decision Strands Box makes
          about it: each file, shell command, and network request is allowed or
          denied by policy. Updates every few seconds.
        </p>

        <dl className="trace-stats">
          <div>
            <dt>Denied</dt>
            <dd className="stat-deny">{stats.denied}</dd>
          </div>
          <div>
            <dt>Allowed</dt>
            <dd>{stats.allowed}</dd>
          </div>
          <div>
            <dt>Model calls</dt>
            <dd>{stats.model}</dd>
          </div>
          <div>
            <dt>Tool calls</dt>
            <dd>{stats.tools}</dd>
          </div>
        </dl>

        <div className="trace-filters" role="group" aria-label="Show">
          {(
            [
              ["all", "Everything"],
              ["denied", "Denied only"],
              ["agent", "Agent"],
              ["box", "Box decisions"],
            ] as [Filter, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="chip"
              aria-pressed={filter === value}
              onClick={() => setFilter(value)}
            >
              {label}
            </button>
          ))}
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
          <ol className="trace-list" aria-live="polite">
            {shown.map((e) => (
              <Row key={e.id} e={e} />
            ))}
          </ol>
        )}
      </main>
    </>
  );
}
