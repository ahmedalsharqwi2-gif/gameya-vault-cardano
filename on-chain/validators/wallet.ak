//// The Gameya Vault smart wallet.
////
//// One script, two purposes: it is the wallet's spending validator and the
//// policy of the wallet NFT, so the wallet address credential and the NFT
//// policy id are the same hash. It holds no application logic of its own: it
//// dispatches to the ContractsLibrary checks and lets the delegated scripts
//// (S1 the spender, S2 the depositor, S3 the admin) enforce the circle's rules.

use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/crypto.{ScriptHash}
use cardano/address.{Credential, Script, from_script}
use cardano/assets.{
  AssetName, PolicyId, add, from_lovelace, has_nft,
}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
  placeholder,
}
use contracts_library/authorization.{is_authorized}
use contracts_library/smart_wallet/checks
use contracts_library/smart_wallet/mint
use cardano/certificate.{UnregisterCredential}
use contracts_library/settings/types as settings_types
use contracts_library/smart_wallet/types

/// Everything fixed when the wallet is deployed.
pub type WalletConfig {
  /// A UTxO that must be spent to mint the wallet NFT, which makes the mint
  /// one-shot: one policy id, one wallet.
  seed: OutputReference,
  /// The ContractsLibrary settings reference: where the M-of-N floor lives.
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  /// The authorizing credential for Close, UpdatePermissions and Publish. In a
  /// Gameya Vault this is S3, the all-members script.
  admin: Credential,
  wallet_token_name: AssetName,
}

validator smart_wallet(config: WalletConfig) {
  mint(
    redeemer: types.MintRedeemer,
    own_policy: PolicyId,
    self: Transaction,
  ) {
    when redeemer is {
      types.Mint { out_ix } ->
        mint.validate_mint(
          config.seed,
          out_ix,
          own_policy,
          config.wallet_token_name,
          config.admin,
          self,
        )
      types.Burn -> mint.validate_burn(own_policy, self)
    }
  }

  spend(
    datum: Option<types.WalletDatum>,
    redeemer: types.SpendRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(old_datum) = datum
    expect Some(own_input) = find_input(self.inputs, own_ref)
    expect Script(wallet_hash) = own_input.output.address.payment_credential
    when redeemer is {
      types.Spend ->
        and {
          checks.signed_m_of_n(
            self,
            config.settings_policy,
            config.settings_token_name,
          ),
          checks.withdrawals_invoked(old_datum.spenders, self.withdrawals),
          checks.validate_spend_continuation(
            old_datum,
            own_input.output.value,
            own_input.output.address,
            wallet_hash,
            config.wallet_token_name,
            self,
          ),
        }
      types.Deposit { out_ix } ->
        checks.validate_deposit(
          out_ix,
          own_ref,
          config.wallet_token_name,
          self,
        )
      types.UpdatePermissions { out_ix } ->
        update_permissions(
          self,
          old_datum,
          own_input,
          out_ix,
          config.admin,
          wallet_hash,
          config.wallet_token_name,
        )
      types.Close -> checks.validate_close(config.admin, own_ref, self)
    }
  }
}

fn update_permissions(
  self: Transaction,
  old_datum: types.WalletDatum,
  own_input: Input,
  out_ix: Int,
  admin: Credential,
  wallet_hash: ScriptHash,
  token_name: AssetName,
) -> Bool {
  expect Some(continuation) = list.at(self.outputs, out_ix)
  expect InlineDatum(raw) = continuation.datum
  expect new_datum: types.WalletDatum = raw
  and {
    is_authorized(admin, self.extra_signatories, self.withdrawals),
    continuation.address == own_input.output.address,
    continuation.reference_script == None,
    has_nft(continuation.value, wallet_hash, token_name),
    checks.keys_unique(new_datum.spenders),
    checks.keys_unique(new_datum.depositors),
    checks.withdrawals_added_published(
      old_datum.spenders,
      new_datum.spenders,
      self,
    ),
    checks.withdrawals_added_published(
      old_datum.depositors,
      new_datum.depositors,
      self,
    ),
    checks.withdrawals_removed_unregistered(
      old_datum.spenders,
      new_datum.spenders,
      self,
    ),
    checks.withdrawals_removed_unregistered(
      old_datum.depositors,
      new_datum.depositors,
      self,
    ),
  }
}

// ------------------------------------------------------------------ tests

const wallet_token = "GAMEYA"
const settings_policy =
  #"f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1"
const settings_token = "SETTINGS"
const s1_hash = #"c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"
const s2_hash = #"d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1"
const s3_hash = #"e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1"
const alice = #"11111111111111111111111111111111111111111111111111111111"
const bob = #"22222222222222222222222222222222222222222222222222222222"
const carol = #"33333333333333333333333333333333333333333333333333333333"
const wallet_hash =
  #"a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1"

fn mock_wallet_config() -> WalletConfig {
  WalletConfig {
    seed: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000005",
      output_index: 0,
    },
    settings_policy,
    settings_token_name: settings_token,
    admin: Script(s3_hash),
    wallet_token_name: wallet_token,
  }
}

fn settings_input(threshold: Int) -> Input {
  let config: Data = types.WalletConfig {
    members: [alice, bob, carol],
    threshold,
  }
  let datum = settings_types.SettingsDatum {
    current: config,
    next: None,
    next_apply: None,
  }
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000006",
      output_index: 0,
    },
    output: Output {
      address: from_script(settings_policy),
      value: from_lovelace(2_000_000) |> add(settings_policy, settings_token, 1),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn wallet_datum(spenders_data: Data, counters: List<Int>) -> types.WalletDatum {
  let counters_data: Data = counters
  types.WalletDatum {
    spenders: [Pair(s1_hash, spenders_data)],
    depositors: [Pair(s2_hash, counters_data)],
  }
}

fn wallet_utxo(datum: types.WalletDatum, lovelace: Int) -> Input {
  Input {
    output_reference: OutputReference {
      transaction_id: #"0000000000000000000000000000000000000000000000000000000000000007",
      output_index: 0,
    },
    output: Output {
      address: from_script(wallet_hash),
      value: from_lovelace(lovelace) |> add(wallet_hash, wallet_token, 1),
      datum: InlineDatum(datum),
      reference_script: None,
    },
  }
}

fn continuation(datum: types.WalletDatum, lovelace: Int) -> Output {
  Output {
    address: from_script(wallet_hash),
    value: from_lovelace(lovelace) |> add(wallet_hash, wallet_token, 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn spend_tx(
  threshold: Int,
  signers: List<VerificationKeyHash>,
  with_spender: Bool,
  out_lovelace: Int,
) -> Transaction {
  let old_datum = wallet_datum(0, [-1, -1, -1])
  let new_datum = wallet_datum(1, [-1, -1, -1])
  Transaction {
    ..placeholder,
    inputs: [wallet_utxo(old_datum, 10_000_000)],
    reference_inputs: [settings_input(threshold)],
    outputs: [continuation(new_datum, out_lovelace)],
    extra_signatories: signers,
    withdrawals: if with_spender {
      [Pair(Script(s1_hash), 0)]
    } else {
      []
    },
  }
}

fn run_spend(tx: Transaction) -> Bool {
  let old_datum = wallet_datum(0, [-1, -1, -1])
  smart_wallet.spend(
    mock_wallet_config(),
    Some(old_datum),
    types.Spend,
    wallet_utxo(old_datum, 10_000_000).output_reference,
    tx,
  )
}

test spend_ok_with_the_threshold_and_the_spender() {
  run_spend(spend_tx(2, [alice, bob], True, 8_000_000))
}

test fail_spend_below_the_threshold() fail {
  run_spend(spend_tx(2, [alice], True, 8_000_000))
}

test fail_spend_when_the_spender_did_not_run() fail {
  run_spend(spend_tx(2, [alice, bob], False, 8_000_000))
}

test fail_spend_that_gains_value() fail {
  run_spend(spend_tx(2, [alice, bob], True, 12_000_000))
}

test deposit_ok_with_the_depositor_running() {
  let old_datum = wallet_datum(0, [-1, -1, -1])
  let new_datum = wallet_datum(0, [0, -1, -1])
  smart_wallet.spend(
    mock_wallet_config(),
    Some(old_datum),
    types.Deposit { out_ix: 0 },
    wallet_utxo(old_datum, 10_000_000).output_reference,
    Transaction {
      ..placeholder,
      inputs: [wallet_utxo(old_datum, 10_000_000)],
      outputs: [continuation(new_datum, 11_000_000)],
      withdrawals: [Pair(Script(s2_hash), 0)],
    },
  )
}

test fail_deposit_when_the_depositor_did_not_run() fail {
  let old_datum = wallet_datum(0, [-1, -1, -1])
  let new_datum = wallet_datum(0, [0, -1, -1])
  smart_wallet.spend(
    mock_wallet_config(),
    Some(old_datum),
    types.Deposit { out_ix: 0 },
    wallet_utxo(old_datum, 10_000_000).output_reference,
    Transaction {
      ..placeholder,
      inputs: [wallet_utxo(old_datum, 10_000_000)],
      outputs: [continuation(new_datum, 11_000_000)],
    },
  )
}

fn close_tx(with_admin: Bool) -> Transaction {
  let old_datum = wallet_datum(0, [-1, -1, -1])
  Transaction {
    ..placeholder,
    inputs: [wallet_utxo(old_datum, 10_000_000)],
    outputs: [],
    mint: from_lovelace(0) |> add(wallet_hash, wallet_token, -1),
    withdrawals: if with_admin {
      [Pair(Script(s3_hash), 0)]
    } else {
      []
    },
    certificates: [
      UnregisterCredential { credential: Script(s1_hash), refund: Never },
      UnregisterCredential { credential: Script(s2_hash), refund: Never },
    ],
  }
}

fn run_close(tx: Transaction) -> Bool {
  let old_datum = wallet_datum(0, [-1, -1, -1])
  smart_wallet.spend(
    mock_wallet_config(),
    Some(old_datum),
    types.Close,
    wallet_utxo(old_datum, 10_000_000).output_reference,
    tx,
  )
}

test close_ok_with_the_admin() {
  run_close(close_tx(True))
}

test fail_close_without_the_admin() fail {
  run_close(close_tx(False))
}
