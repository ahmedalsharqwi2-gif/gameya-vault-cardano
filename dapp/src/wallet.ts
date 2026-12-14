// The wallet half. Loaded only when someone asks to connect, so the page itself
// stays light: everything above is readable without a wallet or an extension.
//
// This module holds no keys and asks for none. It builds a transaction with the
// project's own builders, shows what it costs, and hands it to the extension to
// sign.

import { BrowserWallet, KoiosProvider, TxBuilder, resolvePaymentKeyHash } from "@meshsdk/core";
import { depositParts, payoutParts, abortParts, claimParts } from "./repo/vault-tx.js";
import { entitlement } from "./repo/vault-datum.js";

const KOIOS = "https://preprod.koios.rest/api/v1";
const EXPLORER = "https://preprod.cexplorer.io";
const TOKEN_NAME = "47414d455941";

let wallet: BrowserWallet | null = null;

const ada = (lovelace: string | number | bigint) => {
  const value = BigInt(lovelace ?? 0);
  const whole = value / 1_000_000n;
  const frac = (value % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
};

export function installed(): { name: string }[] {
  try {
    return (BrowserWallet.getInstalledWallets?.() ?? []) as { name: string }[];
  } catch {
    return [];
  }
}

export async function connect(name: string): Promise<string[]> {
  const next = await BrowserWallet.enable(name);
  const network = await next.getNetworkId();
  if (network !== 0) throw new Error("that wallet is on mainnet — this app only touches Preprod");
  wallet = next;
  const used = await next.getUsedAddresses();
  const change = await next.getChangeAddress();
  const addresses = [...new Set([change, ...used])];
  return addresses.map((address) => resolvePaymentKeyHash(address));
}

export function disconnect() {
  wallet = null;
}

export function connected(): boolean {
  return wallet !== null;
}

async function scriptsFor(key: string) {
  const res = await fetch(`/api/scripts?key=${encodeURIComponent(key)}`);
  if (!res.ok) throw new Error("the applied scripts could not be read from the chain just now");
  const body = await res.json();
  return body.scripts as { wallet: string; s1: string; s2: string; s3: string };
}

export async function send(
  kind: "deposit" | "payout" | "abort" | "claim",
  memberIndex: number,
  view: any,
  log: (text: string, tone?: "ok" | "err") => void,
): Promise<string | null> {
  if (!wallet) throw new Error("no wallet connected");
  const provider = new KoiosProvider("preprod");
  log(`Building the ${kind} transaction…`);
  const scripts = await scriptsFor(view.key);
  const [walletUtxo] = await provider.fetchUTxOs(view.utxo.txHash, view.utxo.index);
  if (!walletUtxo) throw new Error("the vault UTxO could not be read");
  let settingsUtxo = null;
  if (view.settingsUtxo) {
    const [txHash, index] = view.settingsUtxo.split("#");
    const [found] = await provider.fetchUTxOs(txHash, Number(index));
    settingsUtxo = found ?? null;
  }
  if (kind !== "deposit" && !settingsUtxo) throw new Error("this circle's Settings UTxO is not known to this page");

  const s = view.state;
  const vault = {
    scripts: {
      walletScript: scripts.wallet,
      policyId: view.policy,
      vaultAddress: view.address,
      s1Script: scripts.s1,
      s1Hash: view.scripts.s1,
      s2Script: scripts.s2,
      s2Hash: view.scripts.s2,
      s3Script: scripts.s3,
      s3Hash: view.scripts.s3,
      unit: view.policy + TOKEN_NAME,
    },
    walletUtxo,
    state: {
      round: s.round,
      order: s.order,
      installment: BigInt(s.installment),
      periodMs: s.periodMs,
      startMs: s.startMs,
      graceMs: s.graceMs,
      status: s.status,
      abortRound: s.abortRound,
      claimed: s.claimed,
    },
    counters: view.counters,
    settingsUtxo,
  };

  const members: string[] = s.order;
  const signers = members.slice(0, Math.max(1, view.threshold ?? 1));
  const builder = new TxBuilder({ network: "preprod", provider });
  const tip = await provider.fetchLatestBlock();
  const slot = Number(tip.slot);
  const changeAddress = await wallet.getChangeAddress();

  let parts: any;
  if (kind === "deposit") {
    parts = depositParts({ vault, memberIndex, installment: BigInt(s.installment) });
  } else if (kind === "payout") {
    parts = payoutParts({
      vault,
      round: s.round,
      payeeAddress: changeAddress,
      pot: BigInt(s.installment) * BigInt(members.length),
      signers,
      validFromSlot: slot,
      validUntilSlot: slot + 60,
    });
  } else if (kind === "abort") {
    parts = abortParts({ vault, round: s.round, signers, validFromSlot: slot, validUntilSlot: slot + 60 });
  } else {
    const owed = entitlement(view.counters, memberIndex, s.abortRound, BigInt(s.installment));
    parts = claimParts({
      vault,
      index: memberIndex,
      memberAddress: changeAddress,
      entitlement: owed,
      signers,
      validFromSlot: slot,
      validUntilSlot: slot + 60,
    });
  }

  const built = await builder.build(parts, { payer: wallet });
  log(`Built ${built.txHash}`);
  log(`fee ${ada(built.fee)} tADA · ${built.inputs.length} inputs · ${built.outputs.length} outputs · needs ${built.signers.length} signature(s)`);
  for (const output of built.outputs) {
    const lovelace = output.output.amount.find((a: any) => a.unit === "lovelace")?.quantity ?? "0";
    log(`  → ${ada(lovelace)} tADA to ${output.output.address.slice(0, 24)}…`);
  }
  log("Waiting for the wallet to sign…");
  const signed = await wallet.signTx(built.tx, false);
  log("Signed. Submitting to Preprod…");
  const txHash = await wallet.submitTx(signed);
  log(`Submitted: ${txHash}`, "ok");
  log(`${EXPLORER}/tx/${txHash}`);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 6000));
    const res = await fetch(`${KOIOS}/tx_status`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ _tx_hashes: [txHash] }),
    });
    if (!res.ok) continue;
    const rows = await res.json();
    if (rows?.[0]?.num_confirmations >= 1) {
      log(`Confirmed in block ${rows[0].block_height}.`, "ok");
      return txHash;
    }
  }
  log("Submitted, not confirmed within three minutes. Follow the explorer link above.");
  return txHash;
}
