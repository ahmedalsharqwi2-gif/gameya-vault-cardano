import {
  type BuiltTx,
  certificate,
  type Data,
  guard,
  type PartEntry,
  deserializeAddress,
  deserializeDatum,
  type IFetcher,
  mConStr0,
  mConStr1,
  networkConfig,
  type NetworkInput,
  resolveScriptHash,
  toMeshUtxo,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";
import { type Credential, type ScriptAuthorizer, walletConfigToData } from "@contracts-library/meshjs";
import {
  applyParts,
  launchParts,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  type SettingsParams,
  settingsScript,
  settingsScriptAddress,
  settingsTypedScript,
} from "@contracts-library/meshjs";

import { findSettingsUtxo, type GiftCardProvider, type SettingsRef } from "./contract.js";

// Version note: @contracts-library/meshjs (package.json) ships the Settings
// validator that the on-chain code reads through contracts-library-aiken
// (../on-chain/aiken.toml). Bump the two together.
//
// The protocol's Settings instance, driven through @contracts-library/meshjs
// (beta). It holds one value, `{ pause_protocol: Bool }`, that the gift card's
// `redeem` validator reads. Changing it takes two transactions: `propose` writes
// the new value as pending, and `apply` makes it current once `applyDelay` ms
// have passed since the proposal's validity window closed. The library gives
// each transaction as Mesh `TxBuilder` parts; this module builds them, the same
// way ./contract.ts builds the gift-card transactions.
//
// Like ./contract.ts, this module has no Node-only dependencies.

/**
 * How long a propose transaction stays valid. It must outlast block production
 * (about 20 s on public networks) plus submission; apply waits for it to end.
 */
export const PROPOSE_TTL_MS = 180_000;

/**
 * The chain's "now": the latest block's time (POSIX ms). Validity ranges built
 * from it never start ahead of the slot the node checks them against, as the
 * local clock can while the next block is pending.
 */
export async function chainTime(fetcher: IFetcher): Promise<number> {
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}

/**
 * Everything needed to re-derive a Settings instance: its one-shot seed UTxO,
 * the key that may propose and apply changes, and the apply delay. Persist it
 * (see `saveDeployment` in ./node.ts); gift cards are bound to it.
 */
export type SettingsDeployment = {
  seedUtxo: { txHash: string; outputIndex: number };
  /** Payment key hash allowed to propose and apply changes. */
  authKeyHash: string;
  /** Minimum ms between a proposal's validity window and its apply. */
  applyDelay: number;
  /**
   * A script that authorizes propose and apply instead of `authKeyHash`. The
   * library satisfies a script credential with a withdraw-0 from that script,
   * so the script must have a branch that accepts an approval redeemer.
   */
  authScript?: SettingsAuthScript;
};

/** A script credential for the Settings instance, with the witness it needs. */
export type SettingsAuthScript = {
  /** The script's hash: what the Settings script is parameterized with. */
  hash: string;
  /** The same script as CBOR hex, so the library can inline the withdraw-0. */
  scriptCbor: string;
  /** The redeemer the script accepts for an approval. */
  redeemer: Data;
  /**
   * The key hashes that must sign. The library adds no required signer for a
   * script credential, and the script's own check (S3's `all_signed`) reads the
   * transaction's signatories, which are empty before the transaction is
   * signed: the local evaluator would then reject the transaction it is asked to
   * build. Naming them here puts them in as required signers, which is also what
   * the chain enforces.
   */
  requiredSigners: string[];
  /**
   * Register the script's stake credential in the launch, which a withdraw-0
   * needs on Conway (`ConwayWithdrawalsMissingAccounts`). Pass false when the
   * credential already exists from an earlier transaction.
   */
  registerStake?: boolean;
};

/** The credential the Settings script checks on propose and apply. */
function authCredential(deployment: SettingsDeployment): Credential {
  return deployment.authScript === undefined
    ? { kind: "key", hash: deployment.authKeyHash }
    : { kind: "script", hash: deployment.authScript.hash };
}

/** The required signers a script credential's own check reads. */
function authSignerParts(deployment: SettingsDeployment): PartEntry[] {
  return (deployment.authScript?.requiredSigners ?? []).map((keyHash) =>
    guard.pubKey({ keyHash }),
  );
}

/**
 * The certificate that registers the authorizing script's stake credential. A
 * withdraw-0 from a reward account that does not exist yet is refused before
 * the script runs, so the launch carries the registration.
 */
function authStakeParts(deployment: SettingsDeployment): PartEntry[] {
  const script = deployment.authScript;
  if (script === undefined || script.registerStake === false) return [];
  return [
    certificate.stakeRegistration({
      stake: { type: "SCRIPT" as const, value: script.hash },
      witness: {
        plutus: { code: script.scriptCbor, version: "V3" },
        redeemer: { data: mConStr0([]) },
      },
    }),
  ];
}

/** The withdraw-0 that satisfies a script credential, if the auth is a script. */
function authAuthorizer(deployment: SettingsDeployment): ScriptAuthorizer | undefined {
  const script = deployment.authScript;
  return script === undefined
    ? undefined
    : { scriptCbor: script.scriptCbor, scriptHash: script.hash, redeemer: script.redeemer };
}

/** The current value and any pending proposal. */
export type SettingsState = {
  paused: boolean;
  pending: { paused: boolean; applyAfter: number } | null;
};

/** The contracts-library parameters of a deployment. */
export function settingsParams(deployment: SettingsDeployment): SettingsParams {
  const auth = authCredential(deployment);
  return {
    seedUtxo: deployment.seedUtxo,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: deployment.applyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

/**
 * The parameterised settings script. The typed variant only accepts values
 * shaped `Constr(0, [_])`, which `ProtocolSettings` is.
 */
export function settingsScriptFor(deployment: SettingsDeployment) {
  return settingsTypedScript(settingsParams(deployment));
}

/** The settings NFT and address the gift card's `redeem` validator reads. */
export function settingsRefFor(
  deployment: SettingsDeployment,
  networkId: number,
): SettingsRef {
  const script = settingsScriptFor(deployment);
  return {
    policyId: resolveScriptHash(script.code, script.version),
    tokenName: SETTINGS_TOKEN_NAME,
    address: settingsScriptAddress(script, networkId),
  };
}

/**
 * `ProtocolSettings { pause_protocol }` as Plutus data: `Constr 0 [Bool]`,
 * where `False` is `Constr 0 []` and `True` is `Constr 1 []`.
 */
export function protocolSettingsData(paused: boolean): Data {
  return mConStr0([paused ? mConStr1([]) : mConStr0([])]);
}

type PlutusJson = {
  constructor?: number | bigint;
  fields?: PlutusJson[];
  int?: number | bigint;
};

/**
 * A Plutus constructor index, or null for any other value. Every JS object
 * inherits a `constructor` property, so check its type, not its presence.
 */
function constrIndex(value: PlutusJson | undefined): number | null {
  const index = value?.constructor;
  return typeof index === "number" || typeof index === "bigint" ? Number(index) : null;
}

function decodePaused(value: PlutusJson | undefined): boolean {
  const flag = constrIndex(value?.fields?.[0]);
  if (constrIndex(value) !== 0 || (flag !== 0 && flag !== 1)) {
    throw new Error("Settings value is not a ProtocolSettings record");
  }
  return flag === 1;
}

/** Plutus `Option`: `Constr 0 [x]` is Some(x), `Constr 1 []` is None. */
function decodeOption(value: PlutusJson | undefined): PlutusJson | null {
  return constrIndex(value) === 0 ? (value?.fields?.[0] ?? null) : null;
}

/** Decode the Settings UTxO's inline datum. */
/**
 * CBOR JSON as `deserializeDatum` returns it (`constructor`/`int`/`bytes`/`list`)
 * to the `Data` shape the transaction parts take (`alternative`, numbers and
 * strings bare). The two are not interchangeable, and passing one where the
 * other is expected fails deep inside the serialiser.
 */
export function toMeshData(value: unknown): Data {
  const record = value as {
    constructor?: number;
    int?: number | bigint;
    bytes?: string;
    list?: unknown[];
    fields?: unknown[];
  };
  if (record.int !== undefined) return Number(record.int);
  if (record.bytes !== undefined) return record.bytes;
  if (record.list !== undefined) return record.list.map(toMeshData);
  return {
    alternative: Number(record.constructor ?? 0),
    fields: (record.fields ?? []).map(toMeshData),
  };
}

export function decodeSettings(datumCbor: string): {
  state: SettingsState;
  datum: SettingsDatum;
} {
  const json = deserializeDatum<PlutusJson>(datumCbor);
  const [current, next, nextApply] = json.fields ?? [];
  const paused = decodePaused(current);
  const nextValue = decodeOption(next);
  const nextApplyValue = decodeOption(nextApply);
  const pending =
    nextValue && nextApplyValue?.int !== undefined
      ? { paused: decodePaused(nextValue), applyAfter: Number(nextApplyValue.int) }
      : null;
  return {
    state: { paused, pending },
    datum: {
      current: protocolSettingsData(paused),
      next: pending ? protocolSettingsData(pending.paused) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}

/** The payment key hash behind a change address. */
function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error("The wallet's change address has no payment key");
  return pubKeyHash;
}

export type SettingsInput = {
  /**
   * Reads chain state (UTxOs, protocol parameters, cost models) and submits.
   * Give the wallet the same provider object (see `GiftCardProvider`).
   */
  provider: GiftCardProvider;
  /** The wallet that pays, signs, and holds the key that may change Settings. */
  wallet: TxWallet;
  /**
   * "preview", "preprod", "mainnet", or a devnet's `customNetwork(...)` (see
   * `resolveNetwork` in ./node.ts). Its slot clock turns the propose/apply
   * validity ranges into slots, and the local evaluator runs the scripts on it.
   */
  network: NetworkInput;
};

/**
 * Build the transaction that launches a new Settings instance owned by the
 * wallet's key: it spends a wallet UTxO as the one-shot seed, mints the settings
 * NFT and locks it with `{ pause_protocol: paused }`. Returns the built, UNSIGNED
 * transaction (`await built.sign()` then `await built.submit()`) and the
 * deployment to persist once it is submitted.
 */
/**
 * Launch a Settings instance whose `current` value is a smart wallet's M-of-N
 * config (`WalletConfig { members, threshold }`), which is what the library's
 * `signed_m_of_n` decodes on every wallet spend. The gift-card shaped
 * `{ pause_protocol }` value would make every spend fail to decode.
 */
export async function launchWalletSettings(
  input: SettingsInput & {
    members: string[];
    threshold: number;
    applyDelay?: number;
    /** Authorize propose and apply with this script instead of the payer's key. */
    authScript?: SettingsAuthScript;
    /** Lovelace locked with the instance, when its value needs more than the default. */
    minUtxoLovelace?: bigint;
  },
): Promise<{ built: BuiltTx; deployment: SettingsDeployment }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");

  const authKeyHash = paymentKeyHash(changeAddress);
  const deployment: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash,
    applyDelay: input.applyDelay ?? 0,
    ...(input.authScript === undefined ? {} : { authScript: input.authScript }),
  };

  const parts = [
    ...authSignerParts(deployment),
    ...authStakeParts(deployment),
    ...launchParts({
      script: walletSettingsScriptFor(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: {
      current: walletConfigToData({
        members: input.members,
        threshold: input.threshold,
      }),
      next: null,
      nextApply: null,
    },
      applyAuth: authCredential(deployment),
      authorizer: authAuthorizer(deployment),
      networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
      ...(input.minUtxoLovelace === undefined
        ? {}
        : { minUtxoLovelace: input.minUtxoLovelace }),
    }),
  ];
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment };
}

export async function launchSettings(
  input: SettingsInput & { applyDelay?: number; paused?: boolean },
): Promise<{ built: BuiltTx; deployment: SettingsDeployment }> {
  const builder = new TxBuilder({ network: input.network, provider: input.provider });
  const { utxos, changeAddress } = await builder.readPayer(input.wallet);
  const seed = utxos[0];
  if (seed === undefined) throw new Error("No UTxOs found in wallet");

  const authKeyHash = paymentKeyHash(changeAddress);
  const deployment: SettingsDeployment = {
    seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    authKeyHash,
    applyDelay: input.applyDelay ?? 0,
  };

  const parts = launchParts({
    script: settingsScriptFor(deployment),
    seedUtxo: toMeshUtxo(seed),
    datum: {
      current: protocolSettingsData(input.paused ?? false),
      next: null,
      nextApply: null,
    },
    applyAuth: { kind: "key", hash: authKeyHash },
    networkId: networkConfig(input.network).networkId === 1 ? 1 : 0,
  });
  const built = await builder.build(parts, { payer: input.wallet });
  return { built, deployment };
}

/** A launched Settings instance: read it, propose a change, apply it. */
/**
 * The Settings script a wallet-config instance runs on: the **reference**
 * contract, not the typed fork. `settings_typed` only accepts a value shaped
 * `Constr(0, [_])`, and a wallet's `WalletConfig { members, threshold }` is
 * `Constr(0, [_, _])`, so the typed fork rejects it at mint.
 */
export function walletSettingsScriptFor(deployment: SettingsDeployment) {
  return settingsScript(settingsParams(deployment));
}

/** The NFT, address and policy id of a wallet-config Settings instance. */
export function walletSettingsRefFor(
  deployment: SettingsDeployment,
  networkId: number,
): SettingsRef {
  const script = walletSettingsScriptFor(deployment);
  return {
    policyId: resolveScriptHash(script.code, script.version),
    tokenName: SETTINGS_TOKEN_NAME,
    address: settingsScriptAddress(script, networkId),
  };
}

export class ProtocolSettings {
  readonly ref: SettingsRef;
  private readonly input: SettingsInput;
  private readonly deployment: SettingsDeployment;
  private readonly builder: TxBuilder;

  /**
   * `variant` picks the script the instance actually runs on: the typed fork for
   * a `{ pause_protocol }` instance, the reference contract for a wallet-config
   * one. The two have different hashes, so the address and the transactions have
   * to agree with the instance that was launched.
   */
  constructor(
    input: SettingsInput & { deployment: SettingsDeployment; variant?: "typed" | "wallet" },
  ) {
    this.input = input;
    this.deployment = input.deployment;
    this.variant = input.variant ?? "typed";
    this.ref = {
      policyId: resolveScriptHash(this.script().code, this.script().version),
      tokenName: SETTINGS_TOKEN_NAME,
      address: settingsScriptAddress(this.script(), networkConfig(input.network).networkId),
    };
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  private readonly variant: "typed" | "wallet";

  /** The script this instance runs on. */
  private script() {
    return this.variant === "wallet"
      ? walletSettingsScriptFor(this.deployment)
      : settingsScriptFor(this.deployment);
  }

  /** The Settings UTxO and its decoded datum. */
  async fetch(): Promise<{ utxo: UTxO; state: SettingsState; datum: SettingsDatum }> {
    const utxo = await findSettingsUtxo(this.input.provider, this.ref);
    if (utxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${this.ref.address}. ` +
          "Launch it first (`just settings-init`).",
      );
    }
    if (this.variant === "wallet") {
      // A wallet-config instance holds a `WalletConfig`, not a
      // `ProtocolSettings`, so only the datum is decoded here. `state` is the
      // typed instance's view and is not used on this path.
      const json = deserializeDatum<PlutusJson>(utxo.output.plutusData!);
      const [current, next, nextApply] = json.fields ?? [];
      const nextValue = decodeOption(next);
      const nextApplyValue = decodeOption(nextApply);
      return {
        utxo,
        state: { paused: false, pending: null },
        datum: {
          current: toMeshData(current),
          next: nextValue === null ? null : toMeshData(nextValue),
          nextApply:
            nextApplyValue?.int === undefined ? null : Number(nextApplyValue.int),
        },
      };
    }
    return { utxo, ...decodeSettings(utxo.output.plutusData!) };
  }

  /** The current value and any pending proposal. */
  async read(): Promise<SettingsState> {
    return (await this.fetch()).state;
  }

  /**
   * Build the transaction that proposes `{ pause_protocol: paused }`, valid
   * from `now` (default: the chain's). Returns the built, UNSIGNED transaction
   * and the earliest time (POSIX ms) it can be applied.
   */
  async proposePaused(
    paused: boolean,
    now?: number,
    ttlMs: number = PROPOSE_TTL_MS,
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    return this.proposeValue(protocolSettingsData(paused), now, ttlMs);
  }

  /**
   * Build the transaction that proposes any new value, which is what a
   * wallet-config instance needs: its current value is a `WalletConfig`, not
   * `{ pause_protocol }`.
   */
  async proposeValue(
    newValue: Data,
    now?: number,
    ttlMs: number = PROPOSE_TTL_MS,
  ): Promise<{ built: BuiltTx; applyAfter: number }> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const timing = {
      validFrom,
      applyDelay: this.deployment.applyDelay,
      ttlMs,
    };
    const parts = [
      ...authSignerParts(this.deployment),
      ...proposeParts({
        ...timing,
        script: this.script(),
        settingsUtxo: utxo,
        datum,
        newValue,
        proposeAuth: authCredential(this.deployment),
        authorizer: authAuthorizer(this.deployment),
      }),
    ];
    const built = await this.builder.build(parts, { payer: this.input.wallet });
    return { built, applyAfter: proposalTiming(timing).nextApply };
  }

  /**
   * Build the transaction that makes the pending proposal current, valid from
   * `now` (default: the chain's). Fails if there is none, or if that time has
   * not reached its `applyAfter`. Returns the built, UNSIGNED transaction.
   */
  async apply(now?: number): Promise<BuiltTx> {
    const validFrom = now ?? (await chainTime(this.input.provider));
    const { utxo, datum } = await this.fetch();
    const parts = [
      ...authSignerParts(this.deployment),
      ...applyParts({
        script: this.script(),
        settingsUtxo: utxo,
        datum,
        validFrom,
        applyAuth: authCredential(this.deployment),
        authorizer: authAuthorizer(this.deployment),
      }),
    ];
    return this.builder.build(parts, { payer: this.input.wallet });
  }
}
