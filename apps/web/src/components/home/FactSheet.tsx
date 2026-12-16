import Link from "next/link";
import { brand, launchCopy, PONS } from "@/config";
import { explorerAddressUrl } from "@/lib/chains";
import type { Deployment } from "@/lib/deployments";
import { shortAddress } from "@/lib/format";
import { Register, RegisterRow } from "../ui/Panel";
import type { Roles } from "./model";

const F = launchCopy.home.facts;

function Addr({ address, label }: { address: string; label: string }) {
  return (
    <a
      href={explorerAddressUrl(address)}
      target="_blank"
      rel="noreferrer noopener"
      aria-label={`${label} ${address}`}
      className="type-machine u-draw text-bone"
    >
      {shortAddress(address, 6, 4)}
    </a>
  );
}

/**
 * The fact sheet beside the Launch widget (DESIGN.md section 11): what the launch runs on and who can change what,
 * as a register. Every value comes from config or the deployment record; addresses open on the block explorer.
 */
export function FactSheet({ chainId, deployment, roles, file }: { chainId: number; deployment: Deployment | null; roles: Roles; file: string }) {
  const pons = PONS[chainId] ?? null;
  const count = deployment ? Object.keys(deployment.contracts).length : 0;
  const v = "type-small text-right text-bone";
  return (
    <section aria-labelledby="facts-title" data-testid="home-facts">
      <h2 id="facts-title" className="type-h3 border-b border-rule pb-3 text-bone">
        {F.title}
      </h2>
      <Register>
        <RegisterRow label={F.network}>
          <span className={v}>{brand.chain.name}</span>
          <span className="type-machine block text-lichen">{F.chainId(chainId)}</span>
        </RegisterRow>
        {pons && (
          <RegisterRow label={F.launchesVia}>
            <span className={`${v} block`}>{pons.protocol}</span>
            <Addr address={pons.factory.value} label={pons.protocol} />
          </RegisterRow>
        )}
        {pons && (
          <RegisterRow label={F.pair}>
            <span className={`${v} block`}>{brand.collateralToken.symbol}</span>
            <Addr address={pons.btcPair.value} label={brand.collateralToken.symbol} />
          </RegisterRow>
        )}
        {roles.multisig && roles.multisigThreshold && roles.multisigOwners && (
          <RegisterRow label={F.governance}>
            <span className={`${v} block`}>{roles.hasGuardian ? F.governanceValue(roles.multisigThreshold, roles.multisigOwners) : `${roles.multisigThreshold}-of-${roles.multisigOwners}`}</span>
            <Addr address={roles.multisig} label={F.governance} />
          </RegisterRow>
        )}
        {roles.timelockSec !== null && roles.governor && (
          <RegisterRow label={F.timelock}>
            <span className={`${v} block`}>{F.timelockValue(roles.timelockSec / 3600)}</span>
            <Addr address={roles.governor} label={F.timelock} />
          </RegisterRow>
        )}
        {roles.feeRecipient && (
          <RegisterRow label={F.feeRecipient}>
            <Addr address={roles.feeRecipient} label={F.feeRecipient} />
            {roles.feeRecipientOnlyRole && <span className="type-small block text-lichen">{F.noOtherRole}</span>}
          </RegisterRow>
        )}
        <RegisterRow label={F.contracts}>
          <span className={v}>{F.contractsValue(count)}</span>
          <Link href="/contracts" className="type-small block text-bone">
            <span className="u-draw">{F.contractsLink}</span>
          </Link>
        </RegisterRow>
      </Register>
      <p className="type-small mt-3 border-t border-seam pt-3 text-lichen">{F.source(file)}</p>
    </section>
  );
}
