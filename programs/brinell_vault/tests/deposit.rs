//! brinell_vault on LiteSVM, with brinell beside it: a deposit moves tokens only when assert_safe passes.
//! Runs against the built programs: `anchor build`, then `cargo test -p brinell_vault`.

use anchor_lang::{prelude::Clock, AccountDeserialize, InstructionData, ToAccountMetas};
use anchor_lang::solana_program::{instruction::Instruction, pubkey::Pubkey, system_program};
use anchor_spl::token::{TokenAccount, ID as TOKEN_PROGRAM};
use brinell::state::{ReportFigures, Scenario, Status};
use brinell_vault::{Vault, VAULT_SEED, VAULT_TOKENS_SEED};
use litesvm::{types::TransactionResult, LiteSVM};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

const UNSAFE: u32 = 6001;
const STALE: u32 = 6000;
const ZERO_AMOUNT: u32 = 7000;
const WRONG_REPORT: u32 = 7001;
const NOW: i64 = 1_765_540_800;

fn so(name: &str) -> String {
    format!("{}/../../target/deploy/{name}.so", env!("CARGO_MANIFEST_DIR"))
}

fn code(res: &TransactionResult) -> Option<u32> {
    let failed = res.as_ref().err()?;
    let text = format!("{:?}", failed.err);
    let rest = &text[text.find("Custom(")? + 7..];
    rest[..rest.find(')')?].parse().ok()
}

fn send(svm: &mut LiteSVM, ix: Instruction, payer: &Keypair, signers: &[&Keypair]) -> TransactionResult {
    svm.expire_blockhash();
    let tx = Transaction::new(signers, Message::new(&[ix], Some(&payer.pubkey())), svm.latest_blockhash());
    svm.send_transaction(tx)
}

fn set_time(svm: &mut LiteSVM, unix: i64) {
    let mut clock: Clock = svm.get_sysvar();
    clock.unix_timestamp = unix;
    svm.set_sysvar(&clock);
}

/// SPL Token's 82-byte mint: authority, supply 0, the decimals, initialized, no freeze authority.
fn packed_mint(authority: &Pubkey, decimals: u8) -> Vec<u8> {
    let mut d = vec![0u8; 82];
    d[0..4].copy_from_slice(&1u32.to_le_bytes());
    d[4..36].copy_from_slice(authority.as_ref());
    d[44] = decimals;
    d[45] = 1;
    d
}

/// SPL Token's 165-byte token account: mint, owner, amount, initialized.
fn packed_token_account(mint: &Pubkey, owner: &Pubkey, amount: u64) -> Vec<u8> {
    let mut d = vec![0u8; 165];
    d[0..32].copy_from_slice(mint.as_ref());
    d[32..64].copy_from_slice(owner.as_ref());
    d[64..72].copy_from_slice(&amount.to_le_bytes());
    d[108] = 1;
    d
}

/// Writes an account with the given owner and data, in LiteSVM's own account type.
fn put(svm: &mut LiteSVM, address: Pubkey, owner: Pubkey, data: Vec<u8>) {
    let lamports = svm.minimum_balance_for_rent_exemption(data.len());
    svm.airdrop(&address, lamports).unwrap();
    let mut acc = svm.get_account(&address).unwrap();
    acc.data = data;
    acc.owner = owner;
    svm.set_account(address, acc).unwrap();
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    keeper: Keypair,
    user: Keypair,
    market: Pubkey,
    mint: Pubkey,
    user_tokens: Pubkey,
}

fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[brinell::CONFIG_SEED], &brinell::ID).0
}
fn report_pda(market: &Pubkey, reserve: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[brinell::REPORT_SEED, market.as_ref(), reserve.as_ref(), &[Scenario::Live.seed()]], &brinell::ID).0
}
fn vault_pda(report: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[VAULT_SEED, report.as_ref()], &brinell_vault::ID).0
}
fn vault_tokens_pda(vault: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[VAULT_TOKENS_SEED, vault.as_ref()], &brinell_vault::ID).0
}

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program_from_file(brinell::ID, so("brinell")).expect("anchor build first");
    svm.add_program_from_file(brinell_vault::ID, so("brinell_vault")).expect("anchor build first");
    set_time(&mut svm, NOW);
    let (admin, keeper, user) = (Keypair::new(), Keypair::new(), Keypair::new());
    for k in [&admin, &keeper, &user] {
        svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
    }
    let ix = Instruction {
        program_id: brinell::ID,
        accounts: brinell::accounts::Initialize { config: config_pda(), admin: admin.pubkey(), system_program: system_program::ID }
            .to_account_metas(None),
        data: brinell::instruction::Initialize { keeper: keeper.pubkey() }.data(),
    };
    send(&mut svm, ix, &admin, &[&admin]).expect("initialize");
    let mint = Pubkey::new_unique();
    put(&mut svm, mint, TOKEN_PROGRAM, packed_mint(&admin.pubkey(), 6));
    let user_tokens = Pubkey::new_unique();
    put(&mut svm, user_tokens, TOKEN_PROGRAM, packed_token_account(&mint, &user.pubkey(), 10_000_000));
    Env { svm, admin, keeper, user, market: Pubkey::new_unique(), mint, user_tokens }
}

fn publish(e: &mut Env, reserve: Pubkey, status: Status, ratio_bps: u64, slot: u64) {
    let zero = status == Status::UnderReview;
    let f = ReportFigures {
        collateral_mint: e.mint,
        status,
        oracle_kind: 1,
        worst_move_bps: if zero { 0 } else { 2500 },
        cost_usd_micro: if zero { 0 } else { 412_000_000_000 },
        gain_usd_micro: if zero { 0 } else { 96_000_000_000 },
        margin_usd_micro: if zero { 0 } else { 316_000_000_000 },
        ratio_bps,
        safe_cap: if zero { 0 } else { 18_400_000_000_000 },
        current_cap: 5_000_000_000_000,
        slot,
        inputs_hash: [1; 32],
        engine_version: 1,
    };
    let ix = Instruction {
        program_id: brinell::ID,
        accounts: brinell::accounts::PublishReport {
            config: config_pda(),
            report: report_pda(&e.market, &reserve),
            keeper: e.keeper.pubkey(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: brinell::instruction::PublishReport { market: e.market, reserve, scenario: Scenario::Live, figures: f }.data(),
    };
    let keeper = e.keeper.insecure_clone();
    send(&mut e.svm, ix, &keeper, &[&keeper]).expect("publish");
}

/// A vault guarding the report for `reserve`, at 1.5× minimum and a 6 h max age.
fn vault_for(e: &mut Env, reserve: Pubkey) -> Pubkey {
    let report = report_pda(&e.market, &reserve);
    let vault = vault_pda(&report);
    let ix = Instruction {
        program_id: brinell_vault::ID,
        accounts: brinell_vault::accounts::InitializeVault {
            vault,
            report,
            mint: e.mint,
            vault_tokens: vault_tokens_pda(&vault),
            admin: e.admin.pubkey(),
            token_program: TOKEN_PROGRAM,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: brinell_vault::instruction::InitializeVault { expected_reserve: reserve, min_ratio_bps: 15_000, max_age_s: 21_600 }.data(),
    };
    let admin = e.admin.insecure_clone();
    send(&mut e.svm, ix, &admin, &[&admin]).expect("initialize_vault");
    vault
}

fn deposit(e: &mut Env, vault: Pubkey, report: Pubkey, amount: u64) -> TransactionResult {
    let ix = Instruction {
        program_id: brinell_vault::ID,
        accounts: brinell_vault::accounts::Deposit {
            vault,
            report,
            config: config_pda(),
            brinell_program: brinell::ID,
            user: e.user.pubkey(),
            user_tokens: e.user_tokens,
            vault_tokens: vault_tokens_pda(&vault),
            token_program: TOKEN_PROGRAM,
        }
        .to_account_metas(None),
        data: brinell_vault::instruction::Deposit { amount }.data(),
    };
    let user = e.user.insecure_clone();
    send(&mut e.svm, ix, &user, &[&user])
}

fn token_amount(e: &Env, address: &Pubkey) -> u64 {
    let acc = e.svm.get_account(address).unwrap();
    TokenAccount::try_deserialize(&mut acc.data.as_slice()).unwrap().amount
}

#[test]
fn safe_report_accepts_one_token() {
    let mut e = setup();
    let reserve = Pubkey::new_unique();
    publish(&mut e, reserve, Status::Safe, 42_916, 10);
    let vault = vault_for(&mut e, reserve);
    let report = report_pda(&e.market, &reserve);
    deposit(&mut e, vault, report, 1_000_000).expect("Safe 4.29× ≥ 1.5×: accepted");
    assert_eq!(token_amount(&e, &vault_tokens_pda(&vault)), 1_000_000);
    assert_eq!(token_amount(&e, &e.user_tokens.clone()), 9_000_000);
    let v = e.svm.get_account(&vault).unwrap();
    assert_eq!(Vault::try_deserialize(&mut v.data.as_slice()).unwrap().total_deposited, 1_000_000);
}

#[test]
fn unsafe_report_refuses_through_the_cpi_6001() {
    let mut e = setup();
    let reserve = Pubkey::new_unique();
    publish(&mut e, reserve, Status::Unsafe, 3_097, 10);
    let vault = vault_for(&mut e, reserve);
    let report = report_pda(&e.market, &reserve);
    assert_eq!(code(&deposit(&mut e, vault, report, 1_000_000)), Some(UNSAFE));
    assert_eq!(token_amount(&e, &vault_tokens_pda(&vault)), 0);
}

#[test]
fn under_review_refuses_6001() {
    let mut e = setup();
    let reserve = Pubkey::new_unique();
    publish(&mut e, reserve, Status::UnderReview, 0, 10);
    let vault = vault_for(&mut e, reserve);
    let report = report_pda(&e.market, &reserve);
    assert_eq!(code(&deposit(&mut e, vault, report, 1_000_000)), Some(UNSAFE));
}

#[test]
fn stale_report_refuses_6000() {
    let mut e = setup();
    let reserve = Pubkey::new_unique();
    publish(&mut e, reserve, Status::Safe, 42_916, 10);
    let vault = vault_for(&mut e, reserve);
    let report = report_pda(&e.market, &reserve);
    set_time(&mut e.svm, NOW + 21_601);
    assert_eq!(code(&deposit(&mut e, vault, report, 1_000_000)), Some(STALE));
}

#[test]
fn zero_amount_7000() {
    let mut e = setup();
    let reserve = Pubkey::new_unique();
    publish(&mut e, reserve, Status::Safe, 42_916, 10);
    let vault = vault_for(&mut e, reserve);
    let report = report_pda(&e.market, &reserve);
    assert_eq!(code(&deposit(&mut e, vault, report, 0)), Some(ZERO_AMOUNT));
}

#[test]
fn another_report_is_refused_7001() {
    let mut e = setup();
    let (guarded, other) = (Pubkey::new_unique(), Pubkey::new_unique());
    publish(&mut e, guarded, Status::Unsafe, 3_097, 10);
    publish(&mut e, other, Status::Safe, 42_916, 10);
    let vault = vault_for(&mut e, guarded);
    // A depositor can't swap in a Safe report for another reserve.
    let swapped = report_pda(&e.market, &other);
    assert_eq!(code(&deposit(&mut e, vault, swapped, 1_000_000)), Some(WRONG_REPORT));
}
