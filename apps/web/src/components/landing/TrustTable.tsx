import { copy } from "@/config";

/** The trust model in one table (section 1.4). Stacks into cards on small screens. */
export function TrustTable() {
  const [c0, c1, c2] = copy.trust.columns;
  return (
    <div className="card overflow-hidden">
      <table className="hidden w-full text-left md:table">
        <thead>
          <tr className="border-b border-seam text-xs tracking-[0.08em] text-ash uppercase">
            <th scope="col" className="w-[16%] px-6 py-4 font-medium">{c0}</th>
            <th scope="col" className="w-[38%] px-6 py-4 font-medium">{c1}</th>
            <th scope="col" className="px-6 py-4 font-medium">{c2}</th>
          </tr>
        </thead>
        <tbody>
          {copy.trust.rows.map((r) => (
            <tr key={r.part} className="border-b border-seam align-top last:border-0">
              <th scope="row" className="px-6 py-5 font-display text-xl font-normal text-bone">{r.part}</th>
              <td className="px-6 py-5 text-[0.95rem] leading-relaxed text-bone/90">{r.who}</td>
              <td className="px-6 py-5 text-[0.95rem] leading-relaxed text-ash">{r.limit}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="divide-y divide-[#ffffff12] md:hidden">
        {copy.trust.rows.map((r) => (
          <li key={r.part} className="p-5">
            <p className="font-display text-xl text-bone">{r.part}</p>
            <p className="mt-3 text-xs tracking-[0.08em] text-ash uppercase">{c1}</p>
            <p className="mt-1 text-[0.95rem] text-bone/90">{r.who}</p>
            <p className="mt-3 text-xs tracking-[0.08em] text-ash uppercase">{c2}</p>
            <p className="mt-1 text-[0.95rem] text-ash">{r.limit}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
