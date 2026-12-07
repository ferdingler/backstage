import { route } from "@/api";
import { recentTraces } from "@/db";
import * as session from "@/session";
import * as work from "@/work";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The live session's Agent view: agent status, then Box decisions and agent trace spans, newest first. */
export const GET = route({ visitor: "mint", rate: "read" }, async () => {
  const live = await session.live();
  if (!live) return { session: null, agent: null, events: [] };
  const [w, events] = await Promise.all([work.worker(), recentTraces(live.generation, 300)]);
  return {
    session: { id: live.id, title: live.title },
    agent: { status: work.agentStatus(live, w) },
    events,
  };
});
