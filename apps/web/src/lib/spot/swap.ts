// Swap transaction construction for SwapRouter02 (V19). The browser calls the router directly.
// exactInput carries amountOutMinimum; the deadline is enforced with multicall(deadline, data[]).

import { encodeFunctionData } from "viem";
import { encodePath, type Route } from "./math";

export const swapRouter02Abi = [
  {
    type: "function",
    name: "exactInput",
    stateMutability: "payable",
    inputs: [
      {
        name: "params",
        type: "tuple",
        components: [
          { name: "path", type: "bytes" },
          { name: "recipient", type: "address" },
          { name: "amountIn", type: "uint256" },
          { name: "amountOutMinimum", type: "uint256" },
        ],
      },
    ],
    outputs: [{ name: "amountOut", type: "uint256" }],
  },
  {
    type: "function",
    name: "multicall",
    stateMutability: "payable",
    inputs: [
      { name: "deadline", type: "uint256" },
      { name: "data", type: "bytes[]" },
    ],
    outputs: [{ name: "results", type: "bytes[]" }],
  },
] as const;

export interface SwapArgs {
  route: Route;
  recipient: `0x${string}`;
  amountIn: bigint;
  amountOutMinimum: bigint;
  deadline: bigint;
}

/** Calldata for router.multicall(deadline, [exactInput(...)]). Refuses a zero minimum. */
export function buildSwapCalldata(a: SwapArgs): `0x${string}` {
  if (a.amountOutMinimum <= 0n) throw new RangeError("amountOutMinimum must be set");
  if (a.amountIn <= 0n) throw new RangeError("amountIn must be positive");
  const inner = encodeFunctionData({
    abi: swapRouter02Abi,
    functionName: "exactInput",
    args: [{ path: encodePath(a.route), recipient: a.recipient, amountIn: a.amountIn, amountOutMinimum: a.amountOutMinimum }],
  });
  return encodeFunctionData({ abi: swapRouter02Abi, functionName: "multicall", args: [a.deadline, [inner]] });
}
