import { copy } from "@/config";
import Legal from "@/content/legal.mdx";
import { pageMeta } from "@/lib/metadata";

export const metadata = pageMeta("legal", "/legal");

export default function LegalPage() {
  return (
    <div className="mx-auto max-w-[46rem] px-4 pt-10 pb-8 md:px-8 md:pt-16">
      <h1 className="font-display text-[2.8rem] leading-[1.04] text-bone md:text-[3.8rem]">{copy.legal.title}</h1>
      <p className="mt-3 text-lg text-lichen">{copy.legal.lead}</p>
      <div className="prose-hold mt-10">
        <Legal />
      </div>
    </div>
  );
}
