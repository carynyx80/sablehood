import { copy } from "@/config";
import { explorerAddressUrl } from "@/lib/chains";
import { formatInteger, shortAddress } from "@/lib/format";

/**
 * Provenance stub under a panel or page title: the contract's name and short address linking to the explorer, and
 * the block it was deployed at when known. Machine type (Martian Mono, narrow) comes from the caller's slot.
 */
export function ContractStub({ name, address, block }: { name: string; address: string; block?: string | bigint | null }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span className="font-sans text-[0.8125rem] text-lichen [font-stretch:100%]">{name}</span>
      <a
        href={explorerAddressUrl(address)}
        target="_blank"
        rel="noreferrer noopener"
        aria-label={copy.components.openInExplorer(`${name} ${address}`)}
        className="u-draw text-bone"
      >
        {shortAddress(address, 6, 4)}
      </a>
      {block != null && block !== "" && (
        <span className="font-sans text-[0.8125rem] text-lichen [font-stretch:100%]">
          {copy.components.deployedAt(formatInteger(BigInt(block)))}
        </span>
      )}
    </span>
  );
}

/** "from block A to block B" for figures summed over a range of blocks. */
export function BlockRangeStub({ from, to }: { from: bigint; to: bigint }) {
  return <span>{copy.components.blockRange(formatInteger(from), formatInteger(to))}</span>;
}

/**
 * The stub for a contract named in the bundled deployment record (deployments/<chainId>.json): name, short address
 * and deploy block. Renders nothing when the record has no such contract, so a page never shows an invented address.
 */
export function DeployedStub({ contracts, name }: { contracts: Record<string, { address: string; block?: string }> | undefined; name: string }) {
  const c = contracts?.[name];
  if (!c) return null;
  return <ContractStub name={name} address={c.address} block={c.block ?? null} />;
}
