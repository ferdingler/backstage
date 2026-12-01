import { route } from "@/api";
import { recentTraces } from "@/db";
import * as session from "@/session";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The live session's Agent view: Box decisions and agent trace spans, newest first. */
export const GET = route({ visitor: "mint", rate: "read" }, async () => {
  const live = await session.live();
  if (!live) return { session: null, events: [] };
  return {
    session: { id: live.id, title: live.title },
    events: await recentTraces(live.generation),
  };
});
