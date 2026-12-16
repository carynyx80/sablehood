import { copy, type Sourced } from "@/config";
import { IconExternal } from "../icons";
import { Badge } from "./Badge";

/** Shows where a config value came from and whether it is verified. */
export function SourceTag({ s }: { s: Pick<Sourced<unknown>, "verified" | "sourceUrl" | "asOf" | "vItem"> }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Badge tone={s.verified ? "frost" : "lamp"} dot>
        {s.verified ? copy.badges.verified : copy.badges.unverified}
        {s.vItem ? ` (${s.vItem})` : ""}
      </Badge>
      <a
        href={s.sourceUrl}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex min-h-11 items-center gap-1 text-xs text-lichen underline decoration-bone/16 underline-offset-2 hover:text-bone sm:min-h-0"
      >
        {copy.components.source} <IconExternal width={12} height={12} />
      </a>
      <span className="text-xs text-lichen">{copy.components.asOf(s.asOf)}</span>
    </span>
  );
}
