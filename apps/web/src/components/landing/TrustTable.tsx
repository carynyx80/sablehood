import { copy } from "@/config";

/** The trust model in one table (section 1.4). Stacks into rows on small screens. */
export function TrustTable() {
  const [c0, c1, c2] = copy.trust.columns;
  return (
    <div className="overflow-hidden rounded-card border border-seam">
      <table className="hidden w-full text-left md:table">
        <thead>
          <tr className="type-label border-b border-seam bg-peat text-lichen">
            <th scope="col" className="w-[18%] px-6 py-3.5 font-semibold">{c0}</th>
            <th scope="col" className="w-[37%] px-6 py-3.5 font-semibold">{c1}</th>
            <th scope="col" className="px-6 py-3.5 font-semibold">{c2}</th>
          </tr>
        </thead>
        <tbody>
          {copy.trust.rows.map((r) => (
            <tr key={r.part} className="border-b border-seam align-top last:border-0">
              <th scope="row" className="px-6 py-5 font-display text-[1.375rem] leading-tight text-bone">{r.part}</th>
              <td className="px-6 py-5 text-[0.975rem] leading-relaxed text-bone">{r.who}</td>
              <td className="px-6 py-5 text-[0.975rem] leading-relaxed text-lichen">{r.limit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-seam md:hidden">
        {copy.trust.rows.map((r) => (
          <li key={r.part} className="p-5">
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
