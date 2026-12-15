// Which contracts the indexer follows, with which ABI: the generated ABIs of the final contracts
// (packages/abi/src/generated, from packages/contracts artifacts). A contract is indexed when it has
// projection handlers, a generated ABI and an address in deployments.json.
import type { Abi } from "viem";
import * as abi from "@sablehood/abi";
import type { Deployments } from "@sablehood/abi";
import { HANDLERS } from "./projections";
import type { IndexedContract } from "./engine";

export function abiFor(name: string): Abi | null {
  const generated = (abi as Record<string, unknown>)[`${name}Abi`];
  return Array.isArray(generated) ? (generated as Abi) : null;
}

export function indexedContracts(d: Deployments | null): IndexedContract[] {
  if (!d) return [];
  const contracts: IndexedContract[] = [];
  for (const name of Object.keys(HANDLERS)) {
    const dep = d.contracts[name];
    const a = abiFor(name);
    if (!dep || !a) continue;
    contracts.push({ name, address: dep.address.toLowerCase(), abi: a });
  }
  return contracts;
}
