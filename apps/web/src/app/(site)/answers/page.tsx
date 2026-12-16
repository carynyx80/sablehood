import Link from "next/link";
import { ANSWERS, copy } from "@/config";
import { pageMeta } from "@/lib/metadata";
import { routeServed } from "@/lib/stage";

export const metadata = pageMeta("answers", "/answers");

export default function AnswersPage() {
  return (
    <div className="mx-auto max-w-[52rem] px-4 pt-10 pb-8 md:px-8 md:pt-16">
      <h1 className="font-display text-[2.8rem] leading-[1.04] text-bone md:text-[3.8rem]">{copy.answers.title}</h1>
      <p className="mt-3 text-lg text-lichen">{copy.answers.lead}</p>
      <ul className="mt-10 flex flex-col gap-3">
        {ANSWERS.map((a) => (
          <li key={a.id} id={a.id} className="card scroll-mt-24 p-5 md:p-6">
            <h2 className="font-display text-2xl text-bone">{a.q}</h2>
            <p className="mt-2 leading-relaxed text-bone/85">{a.a}</p>
            {routeServed(a.href) && (
              <Link href={a.href} className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-bone underline decoration-gild underline-offset-4 decoration-2">
                {a.link}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
