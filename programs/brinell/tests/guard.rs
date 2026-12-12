//! brinell on LiteSVM: every error code, the passing cases, and the stored report.
//! Runs against the built program: `anchor build`, then `cargo test -p brinell`.

use anchor_lang::{prelude::Clock, AccountDeserialize, InstructionData, ToAccountMetas};
use brinell::{
    state::{ReportFigures, SafetyReport, Scenario, Status},
    CONFIG_SEED, REPORT_SEED,
};
use litesvm::{types::TransactionResult, LiteSVM};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

use anchor_lang::solana_program::{instruction::Instruction, pubkey::Pubkey, system_program};

const STALE: u32 = 6000;
const UNSAFE: u32 = 6001;
const UNTRUSTED_KEEPER: u32 = 6002;
const REPORT_MISMATCH: u32 = 6003;
const NOT_KEEPER: u32 = 6004;
const SLOT_NOT_INCREASING: u32 = 6005;
const INVALID_FIGURES: u32 = 6006;
/// Anchor's own code when an account isn't owned by the program that reads it.
const ACCOUNT_OWNED_BY_WRONG_PROGRAM: u32 = 3007;

const NOW: i64 = 1_765_540_800;

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    keeper: Keypair,
    market: Pubkey,
    reserve: Pubkey,
}

fn program_so() -> String {
    format!("{}/../../target/deploy/brinell.so", env!("CARGO_MANIFEST_DIR"))
}

fn set_time(svm: &mut LiteSVM, unix: i64) {
    let mut clock: Clock = svm.get_sysvar();
    clock.unix_timestamp = unix;
    svm.set_sysvar(&clock);
}

fn send(svm: &mut LiteSVM, ix: Instruction, payer: &Keypair, signers: &[&Keypair]) -> TransactionResult {
    svm.expire_blockhash();
    let msg = Message::new(&[ix], Some(&payer.pubkey()));
    let tx = Transaction::new(signers, msg, svm.latest_blockhash());
    svm.send_transaction(tx)
}

/// The custom error code a failed transaction ended with (`InstructionError(_, Custom(n))`).
fn code(res: &TransactionResult) -> Option<u32> {
    let failed = res.as_ref().err()?;
    let text = format!("{:?}", failed.err);
    let rest = &text[text.find("Custom(")? + 7..];
    rest[..rest.find(')')?].parse().ok()
}

fn config_pda() -> Pubkey {
    Pubkey::find_program_address(&[CONFIG_SEED], &brinell::ID).0
}

fn report_pda(market: &Pubkey, reserve: &Pubkey, scenario: Scenario) -> Pubkey {
    Pubkey::find_program_address(&[REPORT_SEED, market.as_ref(), reserve.as_ref(), &[scenario.seed()]], &brinell::ID).0
}

fn setup() -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program_from_file(brinell::ID, program_so()).expect("build the program first: anchor build");
    let admin = Keypair::new();
    let keeper = Keypair::new();
    svm.airdrop(&admin.pubkey(), 10_000_000_000).unwrap();
    svm.airdrop(&keeper.pubkey(), 10_000_000_000).unwrap();
    set_time(&mut svm, NOW);
    let ix = Instruction {
        program_id: brinell::ID,
        accounts: brinell::accounts::Initialize { config: config_pda(), admin: admin.pubkey(), system_program: system_program::ID }
            .to_account_metas(None),
        data: brinell::instruction::Initialize { keeper: keeper.pubkey() }.data(),
    };
    send(&mut svm, ix, &admin, &[&admin]).expect("initialize");
    Env { svm, admin, keeper, market: Pubkey::new_unique(), reserve: Pubkey::new_unique() }
}

fn figures(status: Status, ratio_bps: u64, slot: u64) -> ReportFigures {
    ReportFigures {
        collateral_mint: Pubkey::new_from_array([7; 32]),
        status,
        oracle_kind: 1,
        worst_move_bps: 2500,
        cost_usd_micro: 412_000_000_000,
        gain_usd_micro: 96_000_000_000,
        margin_usd_micro: 316_000_000_000,
        ratio_bps,
        safe_cap: 18_400_000_000_000,
        current_cap: 5_000_000_000_000,
        slot,
        inputs_hash: [0x9f; 32],
        engine_version: 1,
    }
}

fn withheld(slot: u64) -> ReportFigures {
    ReportFigures {
        status: Status::UnderReview,
        worst_move_bps: 0,
        cost_usd_micro: 0,
        gain_usd_micro: 0,
        margin_usd_micro: 0,
        ratio_bps: 0,
        safe_cap: 0,
        ..figures(Status::UnderReview, 0, slot)
    }
}

fn publish_ix(e: &Env, signer: &Pubkey, scenario: Scenario, f: ReportFigures) -> Instruction {
    Instruction {
        program_id: brinell::ID,
        accounts: brinell::accounts::PublishReport {
            config: config_pda(),
            report: report_pda(&e.market, &e.reserve, scenario),
            keeper: *signer,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: brinell::instruction::PublishReport { market: e.market, reserve: e.reserve, scenario, figures: f }.data(),
    }
}

fn publish(e: &mut Env, f: ReportFigures) -> TransactionResult {
    let ix = publish_ix(e, &e.keeper.pubkey(), Scenario::Live, f);
    let keeper = e.keeper.insecure_clone();
    send(&mut e.svm, ix, &keeper, &[&keeper])
}

fn assert_ix(report: Pubkey, expected_reserve: Pubkey, min_ratio_bps: u64, max_age_s: i64) -> Instruction {
    Instruction {
        program_id: brinell::ID,
        accounts: brinell::accounts::AssertSafe { config: config_pda(), report }.to_account_metas(None),
        data: brinell::instruction::AssertSafe { expected_reserve, min_ratio_bps, max_age_s }.data(),
    }
}

fn check(e: &mut Env, expected_reserve: Pubkey, min_ratio_bps: u64, max_age_s: i64) -> TransactionResult {
    let ix = assert_ix(report_pda(&e.market, &e.reserve, Scenario::Live), expected_reserve, min_ratio_bps, max_age_s);
    let payer = e.admin.insecure_clone();
    send(&mut e.svm, ix, &payer, &[&payer])
}

fn read_report(e: &Env) -> SafetyReport {
    let acc = e.svm.get_account(&report_pda(&e.market, &e.reserve, Scenario::Live)).expect("report account");
    SafetyReport::try_deserialize(&mut acc.data.as_slice()).unwrap()
}

#[test]
fn stored_report_equals_the_published_figures() {
    let mut e = setup();
    let f = figures(Status::Safe, 42_916, 391_200_000);
    publish(&mut e, f.clone()).expect("publish");
    let r = read_report(&e);
    assert_eq!(r.market, e.market);
    assert_eq!(r.reserve, e.reserve);
    assert_eq!(r.scenario, Scenario::Live);
    assert_eq!(r.collateral_mint, f.collateral_mint);
    assert_eq!(r.status, f.status);
    assert_eq!(r.oracle_kind, f.oracle_kind);
    assert_eq!(r.worst_move_bps, f.worst_move_bps);
    assert_eq!(r.cost_usd_micro, f.cost_usd_micro);
    assert_eq!(r.gain_usd_micro, f.gain_usd_micro);
    assert_eq!(r.margin_usd_micro, f.margin_usd_micro);
    assert_eq!(r.ratio_bps, f.ratio_bps);
    assert_eq!(r.safe_cap, f.safe_cap);
    assert_eq!(r.current_cap, f.current_cap);
    assert_eq!(r.slot, f.slot);
    assert_eq!(r.inputs_hash, f.inputs_hash);
    assert_eq!(r.engine_version, f.engine_version);
    assert_eq!(r.keeper, e.keeper.pubkey());
    assert_eq!(r.published_at, NOW);
}

#[test]
fn not_keeper_6004() {
    let mut e = setup();
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let ix = publish_ix(&e, &stranger.pubkey(), Scenario::Live, figures(Status::Safe, 42_916, 10));
    let res = send(&mut e.svm, ix, &stranger, &[&stranger]);
    assert_eq!(code(&res), Some(NOT_KEEPER));
}

#[test]
fn slot_not_increasing_6005() {
    let mut e = setup();
    publish(&mut e, figures(Status::Safe, 42_916, 100)).expect("first publish");
    assert_eq!(code(&publish(&mut e, figures(Status::Safe, 42_916, 100))), Some(SLOT_NOT_INCREASING));
    assert_eq!(code(&publish(&mut e, figures(Status::Safe, 42_916, 99))), Some(SLOT_NOT_INCREASING));
    publish(&mut e, figures(Status::Safe, 42_916, 101)).expect("a later slot replaces it");
    // A fresh account starts at slot 0, so slot 0 is never accepted.
    e.reserve = Pubkey::new_unique();
    assert_eq!(code(&publish(&mut e, figures(Status::Safe, 42_916, 0))), Some(SLOT_NOT_INCREASING));
}

#[test]
fn invalid_figures_6006() {
    let mut e = setup();
    assert_eq!(code(&publish(&mut e, figures(Status::UnderReview, 42_916, 10))), Some(INVALID_FIGURES));
    publish(&mut e, withheld(10)).expect("Under review with zero figures");
}

#[test]
fn fresh_safe_report_above_the_minimum_passes() {
    let mut e = setup();
    publish(&mut e, figures(Status::Safe, 42_916, 10)).unwrap();
    let reserve = e.reserve;
    check(&mut e, reserve, 15_000, 21_600).expect("Safe, 4.29× ≥ 1.5×, fresh");
    check(&mut e, reserve, 42_916, 21_600).expect("exactly at the minimum");
}

#[test]
fn not_pool_priced_passes() {
    let mut e = setup();
    publish(&mut e, figures(Status::NotPoolPriced, 0, 10)).unwrap();
    let reserve = e.reserve;
    check(&mut e, reserve, 15_000, 21_600).expect("pool trades can't move it");
}

#[test]
fn stale_6000() {
    let mut e = setup();
    publish(&mut e, figures(Status::Safe, 42_916, 10)).unwrap();
    let reserve = e.reserve;
    set_time(&mut e.svm, NOW + 21_600);
    check(&mut e, reserve, 15_000, 21_600).expect("exactly the max age still passes");
    set_time(&mut e.svm, NOW + 21_601);
    assert_eq!(code(&check(&mut e, reserve, 15_000, 21_600)), Some(STALE));
}

#[test]
fn unsafe_status_6001() {
    let mut e = setup();
    publish(&mut e, figures(Status::Unsafe, 3_097, 10)).unwrap();
    let reserve = e.reserve;
    assert_eq!(code(&check(&mut e, reserve, 0, 21_600)), Some(UNSAFE));
}

#[test]
fn ratio_below_the_minimum_6001() {
    let mut e = setup();
    publish(&mut e, figures(Status::Safe, 14_999, 10)).unwrap();
    let reserve = e.reserve;
    assert_eq!(code(&check(&mut e, reserve, 15_000, 21_600)), Some(UNSAFE));
}

#[test]
fn under_review_fails_closed_6001() {
    let mut e = setup();
    publish(&mut e, withheld(10)).unwrap();
    let r = read_report(&e);
    assert_eq!(r.status, Status::UnderReview);
    assert_eq!((r.worst_move_bps, r.cost_usd_micro, r.gain_usd_micro, r.margin_usd_micro, r.ratio_bps, r.safe_cap), (0, 0, 0, 0, 0, 0));
    let reserve = e.reserve;
    assert_eq!(code(&check(&mut e, reserve, 0, 21_600)), Some(UNSAFE));
}

#[test]
fn untrusted_keeper_6002() {
    let mut e = setup();
    publish(&mut e, figures(Status::Safe, 42_916, 10)).unwrap();
    // The admin rotates the keeper: reports by the old one are no longer trusted.
    let ix = Instruction {
        program_id: brinell::ID,
        accounts: brinell::accounts::SetKeeper { config: config_pda(), admin: e.admin.pubkey() }.to_account_metas(None),
        data: brinell::instruction::SetKeeper { new_keeper: Pubkey::new_unique() }.data(),
    };
    let admin = e.admin.insecure_clone();
    send(&mut e.svm, ix, &admin, &[&admin]).expect("set_keeper");
    let reserve = e.reserve;
    assert_eq!(code(&check(&mut e, reserve, 15_000, 21_600)), Some(UNTRUSTED_KEEPER));
}

#[test]
fn set_keeper_is_admin_only() {
    let mut e = setup();
    let ix = Instruction {
        program_id: brinell::ID,
        accounts: brinell::accounts::SetKeeper { config: config_pda(), admin: e.keeper.pubkey() }.to_account_metas(None),
        data: brinell::instruction::SetKeeper { new_keeper: e.keeper.pubkey() }.data(),
    };
    let keeper = e.keeper.insecure_clone();
    assert!(send(&mut e.svm, ix, &keeper, &[&keeper]).is_err());
}

#[test]
fn report_mismatch_6003() {
    let mut e = setup();
    publish(&mut e, figures(Status::Safe, 42_916, 10)).unwrap();
    assert_eq!(code(&check(&mut e, Pubkey::new_unique(), 15_000, 21_600)), Some(REPORT_MISMATCH));
}

#[test]
fn a_forged_report_is_refused() {
    let mut e = setup();
    publish(&mut e, figures(Status::Safe, 42_916, 10)).unwrap();
    let real = report_pda(&e.market, &e.reserve, Scenario::Live);
    let mut acc = e.svm.get_account(&real).unwrap();
    // The same bytes, owned by another program, at another address.
    let forged = Pubkey::new_unique();
    acc.owner = Pubkey::new_unique();
    e.svm.set_account(forged, acc.clone()).unwrap();
    let reserve = e.reserve;
    let payer = e.admin.insecure_clone();
    let res = send(&mut e.svm, assert_ix(forged, reserve, 15_000, 21_600), &payer, &[&payer]);
    assert_eq!(code(&res), Some(ACCOUNT_OWNED_BY_WRONG_PROGRAM));
    // Owned by brinell but not at the report's PDA: the seeds check fails.
    acc.owner = brinell::ID;
    let misplaced = Pubkey::new_unique();
    e.svm.set_account(misplaced, acc).unwrap();
    let res = send(&mut e.svm, assert_ix(misplaced, reserve, 15_000, 21_600), &payer, &[&payer]);
    assert!(res.is_err());
    assert_ne!(code(&res), None);
}
