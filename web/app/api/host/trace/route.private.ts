import { route } from "@/api";
import { putTraces, type TraceEvent } from "@/db";
import * as session from "@/session";
import { fail } from "@/validate";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const kinds = new Set(["decision", "model", "tool", "run", "box"]);
const text = new Set([
  "verdict", "action", "resource", "rule", "reason", "text", "tools",
  "name", "input", "output", "status", "message", "runId", "traceId",
  "questionIds",
]);
const numbers = new Set(["tokensIn", "tokensOut", "ms"]);

/**
 * box/relay.py posts Box decisions and agent trace spans here, from the
 * speaker's machine, over the loopback host listener. They are stored under
 * the live session's generation for the public Agent view.
 */
export const POST = route({}, async ({ body }) => {
  const live = await session.live();
  if (!live) return { ok: true, stored: 0, live: false };
  const raw = body.events;
  if (!Array.isArray(raw) || raw.length > 200)
    fail(400, "INVALID_EVENTS", "Send at most 200 events.");
  const events: TraceEvent[] = [];
  for (const value of raw) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const e = value as Record<string, unknown>;
    if (typeof e.id !== "string" || !/^\d{20}#[A-Za-z0-9_.-]{1,80}$/.test(e.id))
      continue;
    if (typeof e.kind !== "string" || !kinds.has(e.kind)) continue;
    const event: TraceEvent = {
      id: e.id,
      at: Math.floor(Number(e.id.slice(0, 20)) / 1e6) || Date.now(),
      kind: e.kind,
    };
    for (const [key, field] of Object.entries(e)) {
      if (text.has(key) && typeof field === "string")
        event[key] = field.slice(0, 1500);
      else if (numbers.has(key) && typeof field === "number" && isFinite(field))
        event[key] = field;
    }
    events.push(event);
  }
  await putTraces(live.generation, events);
  return { ok: true, stored: events.length, live: true };
});
