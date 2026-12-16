import Link from "next/link";
import { copy } from "@/config";
import { LinkButton } from "@/components/ui/Button";
import { DoorAjar } from "@/components/ui/NotDeployed";
import { Mark } from "@/components/ui/Mark";
import { pageMeta } from "@/lib/metadata";

export const metadata = { ...pageMeta("notFound", "/404"), robots: { index: false } };

/** 404: an empty hold, door ajar. */
export default function NotFound() {
  return (
    <div className="relative z-[1] flex min-h-dvh flex-col">
      <header className="mx-auto flex h-16 w-full max-w-[1280px] items-center px-4 md:px-8">
        <Link href="/" className="flex min-h-11 items-center" aria-label={copy.shell.homeLink}>
          <Mark size={32} />
        </Link>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col items-center justify-center gap-10 px-4 pb-20 text-center md:flex-row md:text-left">
        <DoorAjar className="h-56 w-auto md:h-80" />
        <div className="max-w-md">
          <h1 className="type-display text-[3.25rem] text-bone md:text-[4.5rem]">{copy.notFound.title}</h1>
          <p className="type-label mt-3 text-lichen">404</p>
          <p className="mt-4 text-lichen">{copy.notFound.body}</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3 md:justify-start">
            <LinkButton href="/" variant="primary">
              {copy.notFound.home}
            </LinkButton>
            <LinkButton href="/docs">{copy.notFound.docs}</LinkButton>
          </div>
        </div>
      </main>
    </div>
  );
}
