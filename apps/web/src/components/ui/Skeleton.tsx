import { copy } from "@/config";
import { cx } from "./cx";

export function Skeleton({ className, label }: { className?: string; label?: string }) {
  return <span role="status" aria-label={label ?? copy.components.loading} className={cx("skeleton block", className)} />;
}
