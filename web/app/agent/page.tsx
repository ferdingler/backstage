import { redirect } from "next/navigation";

/** The Agent view now lives at the bottom of the audience page. */
export default function AgentViewPage() {
  redirect("/#live-trace");
}
