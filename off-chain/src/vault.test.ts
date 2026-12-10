import { describe, expect, it } from "vitest";

import { deriveVault, VaultParams } from "./vault.js";

const params: VaultParams = {
  members: [
    "11111111111111111111111111111111111111111111111111111111",
    "22222222222222222222222222222222222222222222222222222222",
    "33333333333333333333333333333333333333333333333333333333",
  ],
  minAda: 2_000_000n,
  seed: {
    txHash: "0000000000000000000000000000000000000000000000000000000000000001",
    outputIndex: 0,
  },
  settings: {
    policyId: "f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1",
    tokenName: "53455454494e4753",
  },
};

const preprod = "preprod" as const;

describe("deriveVault", () => {
  it("derives four distinct scripts and a vault address", () => {
    const scripts = deriveVault(params, preprod);
    for (const hash of [scripts.policyId, scripts.s1Hash, scripts.s2Hash, scripts.s3Hash]) {
      expect(hash).toMatch(/^[0-9a-f]{56}$/);
    }
    const hashes = new Set([
      scripts.policyId,
      scripts.s1Hash,
      scripts.s2Hash,
      scripts.s3Hash,
    ]);
    expect(hashes.size).toBe(4);
    expect(scripts.vaultAddress.startsWith("addr_test")).toBe(true);
    expect(scripts.unit).toBe(scripts.policyId + "47414d455941");
  });

  it("is deterministic and changes with the member list", () => {
    const a = deriveVault(params, preprod);
    const b = deriveVault(params, preprod);
    expect(a.policyId).toBe(b.policyId);
    const other = deriveVault(
      { ...params, members: [params.members[0], params.members[1]] },
      preprod,
    );
    expect(other.policyId).not.toBe(a.policyId);
    expect(other.s1Hash).not.toBe(a.s1Hash);
  });

  it("refuses a duplicated member and a zero min-ADA", () => {
    expect(() =>
      deriveVault(
        { ...params, members: [params.members[0], params.members[0]] },
        preprod,
      ),
    ).toThrow(/distinct/);
    expect(() => deriveVault({ ...params, minAda: 0n }, preprod)).toThrow(/min-ADA/);
  });
});
