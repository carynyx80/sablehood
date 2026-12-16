import { copy } from "@/config";
import { cx } from "../ui/cx";

/**
 * The trust model in one table (section 1.4). Stacks into rows on small screens. `register` (the home page) drops
 * the panel edge for rules only: a heavy rule over the head, seam rules between parts.
 */
export function TrustTable({ variant = "panel" }: { variant?: "panel" | "register" }) {
  const [c0, c1, c2] = copy.trust.columns;
  const register = variant === "register";
  const px = register ? "pr-6" : "px-6";
  return (
    <div className={cx(register ? "border-t-2 border-bone" : "overflow-hidden rounded-card border border-seam")}>
      <table className="hidden w-full text-left md:table">
        <thead>
          <tr className={cx("type-label border-b text-lichen", register ? "border-rule" : "border-seam bg-peat")}>
            <th scope="col" className={cx("w-[18%] py-3.5 font-semibold", px)}>{c0}</th>
            <th scope="col" className={cx("w-[37%] py-3.5 font-semibold", px)}>{c1}</th>
            <th scope="col" className={cx("py-3.5 font-semibold", px)}>{c2}</th>
          </tr>
        </thead>
        <tbody>
          {copy.trust.rows.map((r) => (
            <tr key={r.part} className="border-b border-seam align-top last:border-0">
              <th scope="row" className={cx("py-5 font-display text-[1.375rem] leading-tight text-bone", px)}>{r.part}</th>
              <td className={cx("py-5 text-[0.975rem] leading-relaxed text-bone", px)}>{r.who}</td>
              <td className={cx("py-5 text-[0.975rem] leading-relaxed text-lichen", px)}>{r.limit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-seam md:hidden">
        {copy.trust.rows.map((r) => (
          <li key={r.part} className={register ? "py-5" : "p-5"}>
            <p className="font-display text-[1.375rem] leading-tight text-bone">{r.part}</p>
            <p className="type-label mt-3 text-lichen">{c1}</p>
            <p className="mt-1 text-[0.975rem] text-bone">{r.who}</p>
            <p className="type-label mt-3 text-lichen">{c2}</p>
            <p className="mt-1 text-[0.975rem] text-lichen">{r.limit}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
