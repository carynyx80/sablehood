// Fixed test vector for reserve root v1 (also printed in docs/reserves-root.md).
export const VECTOR_UTXOS = [
  { txid: "bb".repeat(32), vout: 0, valueSats: "50000000", script: "0020" + "11".repeat(32) },
  { txid: "aa".repeat(32), vout: 1, valueSats: "1000", script: "0014" + "22".repeat(20) },
  { txid: "aa".repeat(32), vout: 0, valueSats: "2100000000000000", script: "0020" + "33".repeat(32) },
];
