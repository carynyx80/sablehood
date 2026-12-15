import { copy, perpsCopy } from "@/config";
import { WalletBalances } from "@/components/portfolio/WalletBalances";
import { PageHeader } from "@/components/ui/PageHeader";
import { VaultWorkspace } from "@/features/vault/VaultWorkspace";
import { PerpsPortfolio } from "@/features/trade/PerpsPortfolio";
import { getDeployment } from "@/lib/deployments";
import { pageMeta } from "@/lib/metadata";
import { productLive } from "@/lib/products";
import { requireGate } from "@/lib/stage";

export const metadata = pageMeta("portfolio", "/portfolio");

export default function PortfolioPage() {
  requireGate(1);
  return (
    <>
      <PageHeader title={copy.portfolio.title} lead={copy.portfolio.lead} />
      <section aria-labelledby="wallet-title">
        <h2 id="wallet-title" className="mb-4 font-display text-3xl text-bone">
          {copy.portfolio.wallet}
        </h2>
        <WalletBalances />
      </section>
      <section aria-labelledby="vault-title" className="mt-12">
        <h2 id="vault-title" className="mb-4 font-display text-3xl text-bone">
          {copy.portfolio.vault}
        </h2>
        <VaultWorkspace deployment={getDeployment()} />
      </section>
      {productLive("trade") && (
        <section aria-labelledby="perps-title" className="mt-12">
          <h2 id="perps-title" className="mb-4 font-display text-3xl text-bone">
            {perpsCopy.portfolio.margin} · {perpsCopy.portfolio.lp}
          </h2>
          <PerpsPortfolio deployment={getDeployment()} />
        </section>
      )}
    </>
  );
}
