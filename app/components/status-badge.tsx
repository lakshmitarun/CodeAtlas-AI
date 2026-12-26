import { Check, Circle, CircleDashed, LoaderCircle, X } from "lucide-react";

export function StatusBadge({ status }: { status: string }) {
  const label: Record<string, string> = { succeeded: "Analyzed", running: "Analyzing", queued: "Queued", failed: "Needs attention", cancelled: "Cancelled" };
  const Icon = status === "succeeded" ? Check : status === "running" ? LoaderCircle : status === "queued" ? CircleDashed : status === "failed" ? X : Circle;
  return <span className={`status-badge status-${status}`}><Icon size={12} className={status === "running" ? "spinning" : undefined} />{label[status] ?? "Not analyzed"}</span>;
}
