// Gameya Vault: script derivation.
//
// Pure computation, no wallet and no network, so a frontend can show the vault
// address and the parameters before anyone signs. The transaction builders live
// in ./vault-tx.ts and use exactly these values.
//
// The parameter order is forced by the validators themselves, because S1 takes
// the wallet hash, the wallet takes S3 as its admin credential, and S3 must not
// take S1's hash (that would be a cycle). So:
//
//   S3  <- members, min_ada
//   wallet <- seed, settings, S3 (admin), wallet token name
//   S1  <- wallet hash, wallet token name, members, min_ada
//   S2  <- wallet hash, wallet token name, S1 hash, members
//
// The vault address is the wallet script address: the wallet script's hash is
// also the NFT policy id, which is why the address credential and the policy id
// are the same value.

import {
  applyParamsToScript,
  NetworkInput,
  resolveScriptHash,
  stringToHex,
  TxBuilder,
} from "@meshsdk/core";

import { Blueprint, bundledBlueprint, findValidator } from "./contract.js";

export const LANGUAGE_VERSION = "V3" as const;

/** The vault token name, hex encoded. One vault, one token. */
export const VAULT_TOKEN_NAME = stringToHex("GAMEYA");

export type VaultParams = {
  /** Members in rotation order. The first member receives round 0's pot. */
  members: string[];
  /** The wallet's own min-ADA in lovelace. MEASURE it on preprod; do not guess. */
  minAda: bigint;
  /** The UTxO spent to make the vault NFT mint one-shot. */
  seed: { txHash: string; outputIndex: number };
  /** The ContractsLibrary settings instance the M-of-N floor is read from. */
  settings: { policyId: string; tokenName: string };
};

export type VaultScripts = {
  /** The wallet script, applied. Its hash is the NFT policy and the address. */
  walletScript: string;
  policyId: string;
  vaultAddress: string;
  s1Script: string;
  s1Hash: string;
  s2Script: string;
  s2Hash: string;
  s3Script: string;
  s3Hash: string;
  /** The wallet NFT unit: policy id + hex token name. */
  unit: string;
};

/**
 * Plutus data in the detailed JSON schema that `applyParamsToScript` reads. The
 * validators' parameter types are Aiken records, which encode as `Constr 0`.
 */
type PlutusData =
  | { constructor: number; fields: PlutusData[] }
  | { bytes: string }
  | { int: number }
  | { list: PlutusData[] };

const bytes = (hex: string): PlutusData => ({ bytes: hex });
const int = (n: number): PlutusData => ({ int: n });
const constr = (index: number, fields: PlutusData[]): PlutusData => ({
  constructor: index,
  fields,
});
const list = (items: PlutusData[]): PlutusData => ({ list: items });
const members = (keys: string[]): PlutusData => list(keys.map(bytes));
const outputRef = (txHash: string, outputIndex: number): PlutusData =>
  constr(0, [bytes(txHash), int(outputIndex)]);

/**
 * Derive every parameterised script for one vault. Throws if the blueprint was
 * not bundled, which means the on-chain component has not been built.
 */
export function deriveVault(
  params: VaultParams,
  network: NetworkInput,
  blueprint: Blueprint | null = bundledBlueprint,
): VaultScripts {
  if (blueprint === null) {
    throw new Error(
      "No blueprint was bundled. Build the on-chain component, then rebuild off-chain.",
    );
  }
  if (params.members.length < 2) {
    throw new Error("A circle needs at least two members.");
  }
  if (new Set(params.members).size !== params.members.length) {
    throw new Error("Two members share a key hash; every member must be distinct.");
  }
  if (params.minAda <= 0n) {
    throw new Error("minAda must be the measured min-ADA of the vault output.");
  }

  const adminS3 = findValidator(blueprint, "circle_s3.withdraw");
  const walletMint = findValidator(blueprint, "smart_wallet.mint");
  const s1Code = findValidator(blueprint, "circle_s1.withdraw");
  const s2Code = findValidator(blueprint, "circle_s2.withdraw");

  // S3: { members, min_ada }
  const s3Script = applyParamsToScript(
    adminS3,
    [constr(0, [members(params.members), int(Number(params.minAda))])],
    "JSON",
  );
  const s3Hash = resolveScriptHash(s3Script, LANGUAGE_VERSION);

  // The wallet: { seed, settings_policy, settings_token_name, admin, token_name }
  const walletScript = applyParamsToScript(
    walletMint,
    [
      constr(0, [
        outputRef(params.seed.txHash, params.seed.outputIndex),
        bytes(params.settings.policyId),
        bytes(params.settings.tokenName),
        constr(1, [bytes(s3Hash)]), // Credential.Script
        bytes(VAULT_TOKEN_NAME),
      ]),
    ],
    "JSON",
  );
  const policyId = resolveScriptHash(walletScript, LANGUAGE_VERSION);

  // S1: { wallet_hash, wallet_token_name, members, min_ada }
  const s1Script = applyParamsToScript(
    s1Code,
    [
      constr(0, [
        bytes(policyId),
        bytes(VAULT_TOKEN_NAME),
        members(params.members),
        int(Number(params.minAda)),
      ]),
    ],
    "JSON",
  );
  const s1Hash = resolveScriptHash(s1Script, LANGUAGE_VERSION);

  // S2: { wallet_hash, wallet_token_name, s1_hash, members }
  const s2Script = applyParamsToScript(
    s2Code,
    [
      constr(0, [
        bytes(policyId),
        bytes(VAULT_TOKEN_NAME),
        bytes(s1Hash),
        members(params.members),
      ]),
    ],
    "JSON",
  );
  const s2Hash = resolveScriptHash(s2Script, LANGUAGE_VERSION);

  const builder = new TxBuilder({ network });
  return {
    walletScript,
    policyId,
    vaultAddress: builder.scriptAddress({
      code: walletScript,
      version: LANGUAGE_VERSION,
    }),
    s1Script,
    s1Hash,
    s2Script,
    s2Hash,
    s3Script,
    s3Hash,
    unit: policyId + VAULT_TOKEN_NAME,
  };
}
