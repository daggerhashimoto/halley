#![cfg(test)]

use super::*;
use cross_chain_oft::{
    codec as oft_codec,
    lz::{EnforcedOptionParam, Origin as OftOrigin, SendParam},
    CrossChainOft, CrossChainOftClient, MSG_TYPE_SEND,
};
use elastic_vault::{
    AssetConfig, ElasticVault, ElasticVaultClient, Sep40Asset as VaultSep40Asset, SyncOutcome,
    ValuationStatus,
};
use mock_rwa_faucet::mock_token::{MockToken, MockTokenClient};
use soroban_sdk::{
    address_payload::AddressPayload,
    contract, contractimpl,
    testutils::{Address as _, Ledger as _},
    token::StellarAssetClient,
    Address, Bytes, BytesN, Env, String, Vec,
};
use tranche_vault::{EpochOutcome, TrancheVault, TrancheVaultClient};
use weusd_wrapper::{WeUsd, WeUsdClient};
use xbasket_token::XBasketToken;

const BASE_SEPOLIA_EID: u32 = 40245;
const STELLAR_TESTNET_EID: u32 = 40600;
const FIXED_XLM_FEE: i128 = 5_000_000;

#[contracttype]
#[derive(Clone)]
enum EpKey {
    NativeToken,
    Cleared(BytesN<32>),
    Nonce,
}

#[contract]
pub struct TestLzEndpoint;

#[contractimpl]
impl TestLzEndpoint {
    pub fn __constructor(env: Env, native_token: Address) {
        env.storage()
            .instance()
            .set(&EpKey::NativeToken, &native_token);
        env.storage().instance().set(&EpKey::Nonce, &0u64);
    }

    pub fn eid(_env: Env) -> u32 {
        STELLAR_TESTNET_EID
    }

    pub fn native_token(env: Env) -> Address {
        env.storage().instance().get(&EpKey::NativeToken).unwrap()
    }

    pub fn set_delegate(_env: Env, oapp: Address, _new_delegate: Option<Address>) {
        oapp.require_auth();
    }

    pub fn quote(
        _env: Env,
        _sender: Address,
        _params: cross_chain_oft::lz::MessagingParams,
    ) -> cross_chain_oft::lz::MessagingFee {
        cross_chain_oft::lz::MessagingFee {
            native_fee: FIXED_XLM_FEE,
            zro_fee: 0,
        }
    }

    pub fn send(
        env: Env,
        sender: Address,
        _params: cross_chain_oft::lz::MessagingParams,
        _refund_address: Address,
    ) -> cross_chain_oft::lz::MessagingReceipt {
        sender.require_auth();
        let nonce: u64 = env.storage().instance().get(&EpKey::Nonce).unwrap_or(0) + 1;
        env.storage().instance().set(&EpKey::Nonce, &nonce);
        let mut g = [0u8; 32];
        g[24..32].copy_from_slice(&nonce.to_be_bytes());
        cross_chain_oft::lz::MessagingReceipt {
            fee: cross_chain_oft::lz::MessagingFee {
                native_fee: FIXED_XLM_FEE,
                zro_fee: 0,
            },
            guid: BytesN::from_array(&env, &g),
            nonce,
        }
    }

    pub fn clear(
        env: Env,
        caller: Address,
        _origin: Origin,
        receiver: Address,
        guid: BytesN<32>,
        _message: Bytes,
    ) {
        caller.require_auth();
        assert_eq!(caller, receiver);
        assert!(!env.storage().instance().has(&EpKey::Cleared(guid.clone())));
        env.storage().instance().set(&EpKey::Cleared(guid), &true);
    }
}

#[contracttype]
#[derive(Clone)]
enum MockRsKey {
    Price(Address),
}

#[contract]
pub struct MockRedStoneOracle;

#[contractimpl]
impl MockRedStoneOracle {
    pub fn decimals(_env: Env) -> u32 {
        8
    }

    pub fn set_price(env: Env, token: Address, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&MockRsKey::Price(token), &PriceData { price, timestamp });
    }

    pub fn lastprice(env: Env, asset: Sep40Asset) -> Option<PriceData> {
        let Sep40Asset::Stellar(token) = asset else {
            return None;
        };
        env.storage().instance().get(&MockRsKey::Price(token))
    }

    pub fn prices(env: Env, asset: Sep40Asset, records: u32) -> Option<Vec<PriceData>> {
        if records == 0 {
            return None;
        }
        let pd = Self::lastprice(env.clone(), asset)?;
        let mut out = Vec::new(&env);
        out.push_back(pd);
        Some(out)
    }
}

fn type3_gas_option(env: &Env, gas: u128) -> Bytes {
    let mut b = Bytes::new(env);
    b.extend_from_slice(&[0x00, 0x03, 0x01, 0x00, 0x11, 0x01]);
    b.extend_from_slice(&gas.to_be_bytes());
    b
}

fn make_guid(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

#[test]
fn decodes_solidity_base_rate_pusher_payload_and_composes_with_usdc_oracle() {
    let env = Env::default();
    env.mock_all_auths();
    let t0 = 1_798_600_000u64;
    env.ledger().set_timestamp(t0 + 30);

    let owner = Address::generate(&env);
    let xlm = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let usdc = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let ep = env.register(TestLzEndpoint, (xlm,));

    // RedStone stand-in returning USDC = $0.99983658 (8 dec, live Mainnet reading)
    let redstone = env.register(MockRedStoneOracle, ());
    let rs = MockRedStoneOracleClient::new(&env, &redstone);
    rs.set_price(&usdc, &99_983_658, &(t0 + 10));

    let oracle_id = env.register(
        CrossChainRateOracle,
        (
            owner.clone(),
            ep.clone(),
            owner.clone(),
            BaseUsdOracle {
                oracle: redstone.clone(),
                asset: Sep40Asset::Stellar(usdc.clone()),
                oracle_decimals: 8,
            },
        ),
    );
    let oracle = CrossChainRateOracleClient::new(&env, &oracle_id);

    let pusher_peer = BytesN::from_array(&env, &[0x33u8; 32]);
    oracle.set_peer(&BASE_SEPOLIA_EID, &Some(pusher_peer.clone()));

    let h_steak = env.register(
        CrossChainOft,
        (
            owner.clone(),
            ep.clone(),
            owner.clone(),
            String::from_str(&env, "Halley Steakhouse USDC"),
            String::from_str(&env, "hSTEAKUSDC"),
        ),
    );
    let h_susds = env.register(
        CrossChainOft,
        (
            owner.clone(),
            ep.clone(),
            owner.clone(),
            String::from_str(&env, "Halley sUSDS"),
            String::from_str(&env, "hSUSDS"),
        ),
    );

    let steak_id = oracle.register_asset(
        &h_steak,
        &800_000_000_000_000_000u128,
        &2_000_000_000_000_000_000u128,
    );
    let susds_id = oracle.register_asset(
        &h_susds,
        &800_000_000_000_000_000u128,
        &2_000_000_000_000_000_000u128,
    );

    // Exact 106-byte wire format matching `BaseYieldBridgeTest::testRatePusherReadsAndEncodesExactSorobanPayload`.
    let payload = codec::encode_rate_batch(
        &env,
        t0,
        &[
            (steak_id.clone(), 1_112_529_000_000_000_000u128),
            (susds_id.clone(), 1_121_594_816_717_954_563u128),
        ],
    );
    assert_eq!(payload.len(), 106);

    let origin = Origin {
        nonce: 1,
        sender: pusher_peer.clone(),
        src_eid: BASE_SEPOLIA_EID,
    };
    oracle.lz_receive(
        &Address::generate(&env),
        &origin,
        &make_guid(&env, 1),
        &payload,
        &Bytes::new(&env),
        &0,
    );

    // floor(1.112529 * 0.99983658 * 1e8) = 111_234_719
    let steak_px = oracle
        .lastprice(&Sep40Asset::Stellar(h_steak.clone()))
        .unwrap();
    assert_eq!(steak_px.price, 111_234_719);
    assert_eq!(steak_px.timestamp, t0); // min(evm_ts=t0, usdc_ts=t0+10)

    // floor(1.121594816717954563 * 0.99983658 * 1e8) = 112_141_152
    let susds_px = oracle
        .lastprice(&Sep40Asset::Stellar(h_susds.clone()))
        .unwrap();
    assert_eq!(susds_px.price, 112_141_152);
    assert_eq!(susds_px.timestamp, t0);

    // Out-of-bounds rate must be rejected.
    let bad_payload =
        codec::encode_rate_batch(&env, t0 + 60, &[(steak_id, 5_000_000_000_000_000_000u128)]);
    let err = oracle.try_lz_receive(
        &Address::generate(&env),
        &Origin {
            nonce: 2,
            sender: pusher_peer,
            src_eid: BASE_SEPOLIA_EID,
        },
        &make_guid(&env, 2),
        &bad_payload,
        &Bytes::new(&env),
        &0,
    );
    assert_eq!(err, Err(Ok(Error::RateOutOfBounds)));
}

#[test]
fn end_to_end_base_yield_basket_with_elastic_vault_and_tranche_split() {
    let env = Env::default();
    env.mock_all_auths();
    let t0 = 1_798_600_000u64;
    env.ledger().set_timestamp(t0 + 10);

    let admin = Address::generate(&env);
    let (admin_pk, admin_is_contract) = match admin.to_payload().unwrap() {
        AddressPayload::ContractIdHash(h) => (h, true),
        AddressPayload::AccountIdPublicKeyEd25519(pk) => (pk, false),
    };
    let xlm = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let usdc = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    let ep = env.register(TestLzEndpoint, (xlm.clone(),));

    // 1. Deploy Stellar RedStone stand-in for USDC ($1.00), deJAAA ($1.061), USDY ($1.1586)
    let redstone = env.register(MockRedStoneOracle, ());
    let rs = MockRedStoneOracleClient::new(&env, &redstone);
    rs.set_price(&usdc, &100_000_000, &t0);

    let dejaaa = env.register(
        MockToken,
        (
            admin.clone(),
            18u32,
            String::from_str(&env, "Janus AAA CLO"),
            String::from_str(&env, "deJAAA"),
        ),
    );
    let usdy = env.register(
        MockToken,
        (
            admin.clone(),
            7u32,
            String::from_str(&env, "Ondo USDY"),
            String::from_str(&env, "USDY"),
        ),
    );
    rs.set_price(&dejaaa, &106_100_000, &t0);
    rs.set_price(&usdy, &115_860_000, &t0);

    // 2. Deploy bridged Base OFT tokens (hSTEAKUSDC, hSUSDS) + CrossChainRateOracle
    let h_steak_id = env.register(
        CrossChainOft,
        (
            admin.clone(),
            ep.clone(),
            admin.clone(),
            String::from_str(&env, "Halley Steakhouse USDC"),
            String::from_str(&env, "hSTEAKUSDC"),
        ),
    );
    let h_susds_id = env.register(
        CrossChainOft,
        (
            admin.clone(),
            ep.clone(),
            admin.clone(),
            String::from_str(&env, "Halley Spark sUSDS"),
            String::from_str(&env, "hSUSDS"),
        ),
    );
    let h_steak = CrossChainOftClient::new(&env, &h_steak_id);
    let h_susds = CrossChainOftClient::new(&env, &h_susds_id);

    let base_steak_peer = BytesN::from_array(&env, &[0x11u8; 32]);
    let base_susds_peer = BytesN::from_array(&env, &[0x22u8; 32]);
    let base_pusher_peer = BytesN::from_array(&env, &[0x33u8; 32]);

    h_steak.set_peer(&BASE_SEPOLIA_EID, &Some(base_steak_peer.clone()));
    h_susds.set_peer(&BASE_SEPOLIA_EID, &Some(base_susds_peer.clone()));
    if admin_is_contract {
        h_steak.set_contract_recipient(&admin_pk, &true);
        h_susds.set_contract_recipient(&admin_pk, &true);
    }

    let mut enforced = Vec::new(&env);
    enforced.push_back(EnforcedOptionParam {
        eid: BASE_SEPOLIA_EID,
        msg_type: MSG_TYPE_SEND,
        options: Some(type3_gas_option(&env, 250_000)),
    });
    h_steak.set_enforced_options(&enforced);

    let cc_oracle_id = env.register(
        CrossChainRateOracle,
        (
            admin.clone(),
            ep.clone(),
            admin.clone(),
            BaseUsdOracle {
                oracle: redstone.clone(),
                asset: Sep40Asset::Stellar(usdc.clone()),
                oracle_decimals: 8,
            },
        ),
    );
    let cc_oracle = CrossChainRateOracleClient::new(&env, &cc_oracle_id);
    cc_oracle.set_peer(&BASE_SEPOLIA_EID, &Some(base_pusher_peer.clone()));
    let steak_b32 = cc_oracle.register_asset(
        &h_steak_id,
        &500_000_000_000_000_000,
        &3_000_000_000_000_000_000,
    );
    let susds_b32 = cc_oracle.register_asset(
        &h_susds_id,
        &500_000_000_000_000_000,
        &3_000_000_000_000_000_000,
    );

    // 3. Bridge initial Base yield shares into `admin` via LayerZero `lz_receive`
    let wire_steak =
        oft_codec::encode_oft_msg(&env, &admin_pk, 100_000_000_000, None, &Bytes::new(&env));
    let wire_susds =
        oft_codec::encode_oft_msg(&env, &admin_pk, 100_000_000_000, None, &Bytes::new(&env));
    h_steak.lz_receive(
        &Address::generate(&env),
        &OftOrigin {
            nonce: 1,
            sender: base_steak_peer,
            src_eid: BASE_SEPOLIA_EID,
        },
        &make_guid(&env, 10),
        &wire_steak,
        &Bytes::new(&env),
        &0,
    );
    h_susds.lz_receive(
        &Address::generate(&env),
        &OftOrigin {
            nonce: 1,
            sender: base_susds_peer,
            src_eid: BASE_SEPOLIA_EID,
        },
        &make_guid(&env, 11),
        &wire_susds,
        &Bytes::new(&env),
        &0,
    );
    MockTokenClient::new(&env, &dejaaa).faucet_mint(&admin, &(1_000i128 * 10i128.pow(18)));
    MockTokenClient::new(&env, &usdy).faucet_mint(&admin, &(1_000i128 * 10i128.pow(7)));

    // 4. Push initial Base share rates via LayerZero into CrossChainRateOracle
    let init_rates = codec::encode_rate_batch(
        &env,
        t0,
        &[
            (steak_b32.clone(), 1_112_529_000_000_000_000u128),
            (susds_b32.clone(), 1_121_594_816_717_954_563u128),
        ],
    );
    cc_oracle.lz_receive(
        &Address::generate(&env),
        &Origin {
            nonce: 1,
            sender: base_pusher_peer.clone(),
            src_eid: BASE_SEPOLIA_EID,
        },
        &make_guid(&env, 12),
        &init_rates,
        &Bytes::new(&env),
        &0,
    );

    // 5. Initialize unmodified ElasticVault with 4-asset Cross-Chain Yield Basket:
    //    35% hSTEAKUSDC + 25% hSUSDS + 25% deJAAA + 15% USDY (~$200 seed)
    let vault_id = env.register(ElasticVault, (admin.clone(),));
    let vault = ElasticVaultClient::new(&env, &vault_id);

    let mut assets = Vec::new(&env);
    assets.push_back(AssetConfig {
        token: h_steak_id.clone(),
        token_decimals: 8,
        oracle: cc_oracle_id.clone(),
        oracle_asset: VaultSep40Asset::Stellar(h_steak_id.clone()),
        oracle_decimals: 8,
        max_staleness_secs: 86_400,
        max_deviation_bps: 300,
        min_price_usd: 5_000_000,
        max_price_usd: 30_000_000,
        use_median: false,
    });
    assets.push_back(AssetConfig {
        token: h_susds_id.clone(),
        token_decimals: 8,
        oracle: cc_oracle_id.clone(),
        oracle_asset: VaultSep40Asset::Stellar(h_susds_id.clone()),
        oracle_decimals: 8,
        max_staleness_secs: 86_400,
        max_deviation_bps: 300,
        min_price_usd: 5_000_000,
        max_price_usd: 30_000_000,
        use_median: false,
    });
    assets.push_back(AssetConfig {
        token: dejaaa.clone(),
        token_decimals: 18,
        oracle: redstone.clone(),
        oracle_asset: VaultSep40Asset::Stellar(dejaaa.clone()),
        oracle_decimals: 8,
        max_staleness_secs: 86_400,
        max_deviation_bps: 300,
        min_price_usd: 5_000_000,
        max_price_usd: 30_000_000,
        use_median: false,
    });
    assets.push_back(AssetConfig {
        token: usdy.clone(),
        token_decimals: 7,
        oracle: redstone.clone(),
        oracle_asset: VaultSep40Asset::Stellar(usdy.clone()),
        oracle_decimals: 8,
        max_staleness_secs: 86_400,
        max_deviation_bps: 200,
        min_price_usd: 5_000_000,
        max_price_usd: 30_000_000,
        use_median: false,
    });

    let mut seed_amounts = Vec::new(&env);
    seed_amounts.push_back(6_291_970_800i128); // ~$70 of hSTEAKUSDC (8 dec)
    seed_amounts.push_back(4_457_937_800i128); // ~$50 of hSUSDS (8 dec)
    seed_amounts.push_back(47_125_353_440_150_801_131i128); // ~$50 of deJAAA (18 dec)
    seed_amounts.push_back(258_933_195i128); // ~$30 of USDY (7 dec)

    let seed_shares = vault.initialize(&assets, &seed_amounts);
    assert!(seed_shares > 0);
    let nav0 = vault.snapshot_info().nav_usd;
    assert!((1_990_000_000..=2_010_000_000).contains(&nav0)); // ~$200

    // 6. Initialize WeUsd + TrancheVault (sUSD + xBASKET) on top of the cross-chain vault
    let weusd_id = env.register(WeUsd, (vault_id.clone(),));
    let weusd = WeUsdClient::new(&env, &weusd_id);
    // Mint $200 additional eUSD shares for admin and wrap into weUSD to seed tranches
    let extra_needed = vault.preview_mint_shares(&seed_shares);
    vault.mint_shares(&admin, &seed_shares, &extra_needed);
    let wrapped = weusd.wrap_shares(&admin, &seed_shares);

    let tv_id = env.register(
        TrancheVault,
        (admin.clone(), weusd_id.clone(), admin.clone()),
    );
    // Note: XBasketToken pins `tv_id` at deploy; construct cleanly with real address pair
    // (deploy XBasket first with a pre-computed/standard order or test TrancheVault directly).
    // Deploy a fresh TrancheVault whose xbasket points right back to it using deployer salt.
    let _ = tv_id;
    let salt = BytesN::from_array(&env, &[7u8; 32]);
    let tv_addr = env
        .deployer()
        .with_address(admin.clone(), salt.clone())
        .deployed_address();
    let xbasket_id = env.register(XBasketToken, (tv_addr.clone(),));
    let tranche_id = env.register_at(
        &tv_addr,
        TrancheVault,
        (admin.clone(), weusd_id.clone(), xbasket_id.clone()),
    );
    let tranche = TrancheVaultClient::new(&env, &tranche_id);

    let senior_in = (wrapped * 75) / 100; // ~$150 senior
    let junior_in = wrapped - senior_in; // ~$50 junior -> 133% CR (> 115%)
    tranche.initialize(&senior_in, &junior_in);
    let ts0 = tranche.tranche_state();

    // 7. Base yield accrues (+1.2% on STEAKUSDC, +1.0% on sUSDS) -> LayerZero rate push -> vault sync -> tranche epoch!
    let t1 = t0 + 3_600;
    env.ledger().set_timestamp(t1 + 5);
    rs.set_price(&usdc, &100_000_000, &t1);
    rs.set_price(&dejaaa, &106_100_000, &t1);
    rs.set_price(&usdy, &115_860_000, &t1);

    let accrued_rates = codec::encode_rate_batch(
        &env,
        t1,
        &[
            (steak_b32.clone(), 1_125_879_000_000_000_000u128), // +1.2%
            (susds_b32.clone(), 1_132_810_000_000_000_000u128), // +1.0%
        ],
    );
    cc_oracle.lz_receive(
        &Address::generate(&env),
        &Origin {
            nonce: 2,
            sender: base_pusher_peer.clone(),
            src_eid: BASE_SEPOLIA_EID,
        },
        &make_guid(&env, 13),
        &accrued_rates,
        &Bytes::new(&env),
        &0,
    );

    let outcome = vault.sync_rebase();
    assert_eq!(outcome, SyncOutcome::Applied);
    let snap1 = vault.snapshot_info();
    assert_eq!(snap1.status, ValuationStatus::Live);
    assert!(snap1.nav_usd > nav0 * 2); // Total vault NAV (seed + extra) grew strictly from Base yield!

    let epoch = tranche.sync_epoch();
    assert_eq!(epoch, EpochOutcome::PositiveRebase);
    let ts1 = tranche.tranche_state();
    assert!(ts1.senior_nav_usd > ts0.senior_nav_usd);
    assert!(ts1.junior_nav_usd > ts0.junior_nav_usd);

    // 8. Anomalous +20% Base rate jump trips ElasticVault's existing circuit breaker cleanly!
    let t2 = t1 + 600;
    env.ledger().set_timestamp(t2 + 5);
    let shock_rates =
        codec::encode_rate_batch(&env, t2, &[(steak_b32, 1_350_000_000_000_000_000u128)]);
    cc_oracle.lz_receive(
        &Address::generate(&env),
        &Origin {
            nonce: 3,
            sender: base_pusher_peer,
            src_eid: BASE_SEPOLIA_EID,
        },
        &make_guid(&env, 14),
        &shock_rates,
        &Bytes::new(&env),
        &0,
    );
    assert_eq!(vault.sync_rebase(), SyncOutcome::Tripped);
    assert_eq!(
        vault.snapshot_info().status,
        ValuationStatus::CircuitBreakerTripped
    );

    // 9. Even while circuit breaker is tripped, users can bridge hSTEAKUSDC back to Base cleanly.
    StellarAssetClient::new(&env, &xlm).mint(&admin, &10_000_000);
    let send_param = SendParam {
        amount_ld: 1_000_000_000,
        compose_msg: Bytes::new(&env),
        dst_eid: BASE_SEPOLIA_EID,
        extra_options: Bytes::new(&env),
        min_amount_ld: 1_000_000_000,
        oft_cmd: Bytes::new(&env),
        to: BytesN::from_array(&env, &[0x44u8; 32]),
    };
    let fee = h_steak.quote_send(&admin, &send_param, &false);
    let (_mr, or) = h_steak.send(&admin, &send_param, &fee, &admin);
    assert_eq!(or.amount_sent_ld, 1_000_000_000);
}
