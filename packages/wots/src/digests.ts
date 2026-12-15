import { encodeAbiParameters, keccak256, type Address } from "viem";
import { TAGS } from "./constants.js";
import { type Hex, H, toHex, toBytes, utf8 } from "./bytes.js";

const tagHash = (s: string): Hex => toHex(H(utf8(s)));

/** keccak256 of each frozen tag string (Q6, section 4.4). */
export const WITHDRAW_TAG: Hex = tagHash(TAGS.withdraw);
export const ROTATE_TAG: Hex = tagHash(TAGS.rotate);
export const CANCEL_TAG: Hex = tagHash(TAGS.cancel);
export const MARGIN_WITHDRAW_TAG: Hex = tagHash(TAGS.marginWithdraw);
export const MARGIN_ROTATE_TAG: Hex = tagHash(TAGS.marginRotate);
export const MARGIN_CANCEL_TAG: Hex = tagHash(TAGS.marginCancel);
export const GOV_TAG: Hex = tagHash(TAGS.governor);

type Uint = bigint | number;

const WITHDRAW_TYPES = [
  { type: "bytes32" },
  { type: "uint256" },
  { type: "address" },
  { type: "address" },
  { type: "bytes32" },
  { type: "address" },
  { type: "address" },
  { type: "uint256" },
  { type: "uint256" },
] as const;
const ROTATE_TYPES = [
  { type: "bytes32" },
  { type: "uint256" },
  { type: "address" },
  { type: "address" },
  { type: "bytes32" },
  { type: "bytes32" },
] as const;
const CANCEL_TYPES = [
  { type: "bytes32" },
  { type: "uint256" },
  { type: "address" },
  { type: "address" },
  { type: "bytes32" },
  { type: "uint256" },
] as const;
const GOV_TYPES = [
  { type: "bytes32" },
  { type: "uint256" },
  { type: "address" },
  { type: "uint256" },
  { type: "address" },
  { type: "bytes32" },
  { type: "uint256" },
] as const;

const b32 = (x: Hex): Hex => toHex(toBytes(x, 32));

interface WithdrawFields {
  chainId: Uint;
  account: Address;
  root: Hex;
  /** Native ETH = address(0). */
  token: Address;
  to: Address;
  amount: Uint;
  leaf: number;
}
interface RotateFields {
  chainId: Uint;
  account: Address;
  oldRoot: Hex;
  newRoot: Hex;
}
interface CancelFields {
  chainId: Uint;
  account: Address;
  root: Hex;
  exitNonce: Uint;
}
export interface WithdrawDigestInput extends WithdrawFields {
  vault: Address;
}
export interface RotateDigestInput extends RotateFields {
  vault: Address;
}
export interface CancelDigestInput extends CancelFields {
  vault: Address;
}
export interface MarginWithdrawDigestInput extends WithdrawFields {
  perps: Address;
}
export interface MarginRotateDigestInput extends RotateFields {
  perps: Address;
}
export interface MarginCancelDigestInput extends CancelFields {
  perps: Address;
}
export interface GovDigestInput {
  chainId: Uint;
  governor: Address;
  proposalId: Uint;
  target: Address;
  callData: Hex;
  eta: Uint;
}

function withdrawLike(tag: Hex, contract: Address, i: WithdrawFields): Hex {
  if (!Number.isInteger(i.leaf) || i.leaf < 0)
    throw new RangeError("leaf must be a non-negative integer");
  return keccak256(
    encodeAbiParameters(WITHDRAW_TYPES, [
      tag,
      BigInt(i.chainId),
      contract,
      i.account,
      b32(i.root),
      i.token,
      i.to,
      BigInt(i.amount),
      BigInt(i.leaf),
    ]),
  );
}
function rotateLike(tag: Hex, contract: Address, i: RotateFields): Hex {
  return keccak256(
    encodeAbiParameters(ROTATE_TYPES, [
      tag,
      BigInt(i.chainId),
      contract,
      i.account,
      b32(i.oldRoot),
      b32(i.newRoot),
    ]),
  );
}
function cancelLike(tag: Hex, contract: Address, i: CancelFields): Hex {
  return keccak256(
    encodeAbiParameters(CANCEL_TYPES, [
      tag,
      BigInt(i.chainId),
      contract,
      i.account,
      b32(i.root),
      BigInt(i.exitNonce),
    ]),
  );
}

/** keccak256(abi.encode(WITHDRAW_TAG, chainid, vault, account, root, token, to, amount, uint256(leaf))). */
export const withdrawDigest = (i: WithdrawDigestInput): Hex =>
  withdrawLike(WITHDRAW_TAG, i.vault, i);
/** keccak256(abi.encode(ROTATE_TAG, chainid, vault, account, oldRoot, newRoot)). */
export const rotateDigest = (i: RotateDigestInput): Hex => rotateLike(ROTATE_TAG, i.vault, i);
/** keccak256(abi.encode(CANCEL_TAG, chainid, vault, account, root, uint256(exitNonce))). */
export const cancelDigest = (i: CancelDigestInput): Hex => cancelLike(CANCEL_TAG, i.vault, i);
/** keccak256(abi.encode(MARGIN_WITHDRAW_TAG, chainid, perps, account, root, token, to, amount, uint256(leaf))). */
export const marginWithdrawDigest = (i: MarginWithdrawDigestInput): Hex =>
  withdrawLike(MARGIN_WITHDRAW_TAG, i.perps, i);
/** keccak256(abi.encode(MARGIN_ROTATE_TAG, chainid, perps, account, oldRoot, newRoot)). */
export const marginRotateDigest = (i: MarginRotateDigestInput): Hex =>
  rotateLike(MARGIN_ROTATE_TAG, i.perps, i);
/** keccak256(abi.encode(MARGIN_CANCEL_TAG, chainid, perps, account, root, uint256(exitNonce))). */
export const marginCancelDigest = (i: MarginCancelDigestInput): Hex =>
  cancelLike(MARGIN_CANCEL_TAG, i.perps, i);

/** keccak256(abi.encode(GOV_TAG, chainid, governor, proposalId, target, keccak256(callData), eta)); proposalId and eta as uint256. */
export function govDigest(i: GovDigestInput): Hex {
  return keccak256(
    encodeAbiParameters(GOV_TYPES, [
      GOV_TAG,
      BigInt(i.chainId),
      i.governor,
      BigInt(i.proposalId),
      i.target,
      keccak256(i.callData),
      BigInt(i.eta),
    ]),
  );
}
