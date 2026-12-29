//! Shared test world mirroring the locked Stellar Mainnet 3-token launch basket:
//!
//! * `USDC`   — 7 decimals
//! * `deJAAA` — 18 decimals, $1.0605, Sushi V3 pool (`token0 = USDC`, `token1 = deJAAA`), 0.05% fee, $4.14M LP
//! * `deJTRSY`— 18 decimals, $1.0460, Sushi V3 pool (`token0 = deJTRSY`, `token1 = USDC`), 0.05% fee, $4.17M LP
//! * `CETES`  — 7 decimals, $0.060469, Aquarius pool (`tokens = [CETES, USDC]`), 0.10% fee, $2.23M LP
//!
//! Seeded with 60% `deJAAA` / 28% `deJTRSY` / 12% `CETES` on `ElasticVault` ($100)
//! and `$100` senior `sUSD` / `$25` junior `xBASKET` (125% starting CR) on `TrancheVault`.

use elastic_vault::{AssetConfig, ElasticVault, ElasticVaultClient, Sep40Asset};
use mock_rwa_faucet::{
    mock_token::{MockToken, MockTokenClient},
    stress_oracle::{Asset, Feed, Quote, ShockGroup, Source, StressOracle},
};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    Address, Env, String, Symbol, Vec,
};
use std::vec::Vec as StdVec;
use tranche_vault::{TrancheVault, TrancheVaultClient, WEUSD_UNIT};
use weusd_wrapper::{WeUsd, WeUsdClient};
use xbasket_token::{XBasketToken, XBasketTokenClient};

use super::mock_dex::{
    MockAquariusPool, MockAquariusPoolClient, MockSushiV3Pool, MockSushiV3PoolClient,
};
use crate::{AquariusRoute, BasketZapper, BasketZapperClient, PoolRoute, SushiV3Route};

pub const NOW: u64 = 1_798_500_000;
/// 1.0000000 USDC (7 decimals).
pub const USDC_UNIT: i128 = 10_000_000;
/// 1.000000000000000000 of an 18-decimal Soroban RWA token.
pub const E18: i128 = 1_000_000_000_000_000_000;
/// 1.00 eUSD/weUSD share (13 decimals).
pub const SHARE: i128 = WEUSD_UNIT;
const ORACLE_SCALE: i128 = 10_000_000;

#[derive(Copy, Clone, Eq, PartialEq)]
pub enum Wasm {
    None,
    Compiled,
}

pub struct World {
    pub env: Env,
    pub admin: Address,
    pub usdc: MockTokenClient<'static>,
    pub dejaaa: MockTokenClient<'static>,
    pub dejtrsy: MockTokenClient<'static>,
    pub cetes: MockTokenClient<'static>,
    pub sushi_jaaa: MockSushiV3PoolClient<'static>,
    pub sushi_trsy: MockSushiV3PoolClient<'static>,
    pub aqua_cetes: MockAquariusPoolClient<'static>,
    pub eusd: ElasticVaultClient<'static>,
    pub weusd: WeUsdClient<'static>,
    pub xbasket: XBasketTokenClient<'static>,
    pub tranche: TrancheVaultClient<'static>,
    pub zapper: BasketZapperClient<'static>,
}

impl World {
    pub fn new() -> Self {
        Self::build(Wasm::None)
    }

    pub fn compiled() -> Self {
        Self::build(Wasm::Compiled)
    }

    pub fn build(compiled: Wasm) -> Self {
        let env = new_env();
        let admin = Address::generate(&env);

        let reg_tok = |sym: &str, dec: u32| -> MockTokenClient<'static> {
            let s = String::from_str(&env, sym);
            let id = match compiled {
                Wasm::Compiled => {
                    env.register(wasm("mock_token").as_slice(), (&admin, dec, &s, &s))
                }
                Wasm::None => env.register(MockToken, (&admin, dec, &s, &s)),
            };
            MockTokenClient::new(&env, &id)
        };

        let usdc = reg_tok("USDC", 7);
        let dejaaa = reg_tok("deJAAA", 18);
        let dejtrsy = reg_tok("deJTRSY", 18);
        let cetes = reg_tok("CETES", 7);

        // Live Mainnet prices (7-decimal USD):
        // deJAAA = $1.0605000, deJTRSY = $1.0460000, CETES = $0.0604690
        let px_jaaa: i128 = 10_605_000;
        let px_trsy: i128 = 10_460_000;
        let px_cetes: i128 = 604_690;

        let feeds = Vec::from_array(
            &env,
            [
                Feed {
                    asset: Asset::Other(Symbol::new(&env, "deJAAA")),
                    group: ShockGroup::None,
                    base_price: px_jaaa * ORACLE_SCALE,
                    source: Source::Simulated,
                    quote: Quote::Usd,
                },
                Feed {
                    asset: Asset::Other(Symbol::new(&env, "deJTRSY")),
                    group: ShockGroup::None,
                    base_price: px_trsy * ORACLE_SCALE,
                    source: Source::Simulated,
                    quote: Quote::Usd,
                },
                Feed {
                    asset: Asset::Other(Symbol::new(&env, "CETES")),
                    group: ShockGroup::Bond,
                    base_price: px_cetes * ORACLE_SCALE,
                    source: Source::Simulated,
                    quote: Quote::Usd,
                },
            ],
        );
        let oracle_id = match compiled {
            Wasm::Compiled => env.register(wasm("stress_oracle").as_slice(), (&admin, feeds)),
            Wasm::None => env.register(StressOracle, (&admin, feeds)),
        };

        // Seed ElasticVault with ~$100.05 in 60 / 28 / 12 proportions (clears $100 MIN_SEED_USD):
        // 56.60 deJAAA ($60.02), 26.78 deJTRSY ($28.01), 198.50 CETES ($12.00)
        let seed_jaaa: i128 = 56_600_000_000_000_000_000;
        let seed_trsy: i128 = 26_780_000_000_000_000_000;
        let seed_cetes: i128 = 1_985_000_000;
        dejaaa.faucet_mint(&admin, &seed_jaaa);
        dejtrsy.faucet_mint(&admin, &seed_trsy);
        cetes.faucet_mint(&admin, &seed_cetes);

        let mk_cfg = |tok: &Address, dec: u32, sym: &str, px: i128| AssetConfig {
            token: tok.clone(),
            token_decimals: dec,
            oracle: oracle_id.clone(),
            oracle_asset: Sep40Asset::Other(Symbol::new(&env, sym)),
            oracle_decimals: 14,
            use_median: false,
            max_staleness_secs: 172_800,
            max_deviation_bps: 1_000,
            min_price_usd: 1,
            max_price_usd: px * 1_000,
        };
        let configs = Vec::from_array(
            &env,
            [
                mk_cfg(&dejaaa.address, 18, "deJAAA", px_jaaa),
                mk_cfg(&dejtrsy.address, 18, "deJTRSY", px_trsy),
                mk_cfg(&cetes.address, 7, "CETES", px_cetes),
            ],
        );
        let seeds = Vec::from_array(&env, [seed_jaaa, seed_trsy, seed_cetes]);

        let eusd_id = match compiled {
            Wasm::Compiled => env.register(wasm("elastic_vault").as_slice(), (&admin,)),
            Wasm::None => env.register(ElasticVault, (&admin,)),
        };
        let eusd = ElasticVaultClient::new(&env, &eusd_id);
        eusd.initialize(&configs, &seeds);

        let weusd_id = match compiled {
            Wasm::Compiled => env.register(wasm("weusd_wrapper").as_slice(), (&eusd_id,)),
            Wasm::None => env.register(WeUsd, (&eusd_id,)),
        };
        let weusd = WeUsdClient::new(&env, &weusd_id);

        let tranche_id = Address::generate(&env);
        let xbasket_id = match compiled {
            Wasm::Compiled => env.register(wasm("xbasket_token").as_slice(), (&tranche_id,)),
            Wasm::None => env.register(XBasketToken, (&tranche_id,)),
        };
        match compiled {
            Wasm::Compiled => {
                env.register_at(
                    &tranche_id,
                    wasm("tranche_vault").as_slice(),
                    (&admin, &weusd_id, &xbasket_id),
                );
            }
            Wasm::None => {
                env.register_at(&tranche_id, TrancheVault, (&admin, &weusd_id, &xbasket_id));
            }
        }
        let xbasket = XBasketTokenClient::new(&env, &xbasket_id);
        let tranche = TrancheVaultClient::new(&env, &tranche_id);

        // Seed TrancheVault at $100,000 senior / $25,000 junior (125% starting CR,
        // matching the 4:1 $100/$25 seed ratio with headroom for $50k sUSD tests).
        let seed_weusd = 125_000 * SHARE;
        let needed = eusd.preview_mint_shares(&seed_weusd);
        dejaaa.faucet_mint(&admin, &needed.get_unchecked(0));
        dejtrsy.faucet_mint(&admin, &needed.get_unchecked(1));
        cetes.faucet_mint(&admin, &needed.get_unchecked(2));
        eusd.mint_shares(&admin, &seed_weusd, &needed);
        weusd.wrap_shares(&admin, &seed_weusd);
        tranche.initialize(&(100_000 * SHARE), &(25_000 * SHARE));

        // Deploy direct pools matching live Mainnet token ordering, fees & depth:
        // 1. Sushi V3 deJAAA/USDC: token0 = USDC, token1 = deJAAA, 0.05% fee, ~$4.14M TVL
        let sushi_jaaa_id = env.register(MockSushiV3Pool, (&usdc.address, &dejaaa.address, 5u32));
        let sushi_jaaa = MockSushiV3PoolClient::new(&env, &sushi_jaaa_id);
        usdc.faucet_mint(&sushi_jaaa_id, &(2_070_000 * USDC_UNIT));
        dejaaa.faucet_mint(&sushi_jaaa_id, &(1_951_909 * E18));

        // 2. Sushi V3 deJTRSY/USDC: token0 = deJTRSY, token1 = USDC, 0.05% fee, ~$4.17M TVL
        let sushi_trsy_id = env.register(MockSushiV3Pool, (&dejtrsy.address, &usdc.address, 5u32));
        let sushi_trsy = MockSushiV3PoolClient::new(&env, &sushi_trsy_id);
        usdc.faucet_mint(&sushi_trsy_id, &(2_085_000 * USDC_UNIT));
        dejtrsy.faucet_mint(&sushi_trsy_id, &(1_993_308 * E18));

        // 3. Aquarius CETES/USDC: tokens = [CETES, USDC], 0.10% fee, ~$2.23M TVL
        let aqua_cetes_id = env.register(MockAquariusPool, (&cetes.address, &usdc.address, 10u32));
        let aqua_cetes = MockAquariusPoolClient::new(&env, &aqua_cetes_id);
        usdc.faucet_mint(&aqua_cetes_id, &(1_115_000 * USDC_UNIT));
        cetes.faucet_mint(&aqua_cetes_id, &(18_439_200 * USDC_UNIT));

        let routes = Vec::from_array(
            &env,
            [
                PoolRoute::SushiV3(SushiV3Route {
                    pool: sushi_jaaa_id.clone(),
                    usdc_is_token0: true,
                }),
                PoolRoute::SushiV3(SushiV3Route {
                    pool: sushi_trsy_id.clone(),
                    usdc_is_token0: false,
                }),
                PoolRoute::Aquarius(AquariusRoute {
                    pool: aqua_cetes_id.clone(),
                    usdc_idx: 1,
                    asset_idx: 0,
                }),
            ],
        );

        let tv_opt: Option<Address> = Some(tranche_id.clone());
        let zapper_id = match compiled {
            Wasm::Compiled => env.register(
                wasm("basket_zapper").as_slice(),
                (&admin, &usdc.address, &eusd_id, &weusd_id, &tv_opt, &routes),
            ),
            Wasm::None => env.register(
                BasketZapper,
                (&admin, &usdc.address, &eusd_id, &weusd_id, &tv_opt, &routes),
            ),
        };
        let zapper = BasketZapperClient::new(&env, &zapper_id);

        Self {
            env,
            admin,
            usdc,
            dejaaa,
            dejtrsy,
            cetes,
            sushi_jaaa,
            sushi_trsy,
            aqua_cetes,
            eusd,
            weusd,
            xbasket,
            tranche,
            zapper,
        }
    }

    pub fn funded_usdc_user(&self, usdc_amount: i128) -> Address {
        let user = Address::generate(&self.env);
        self.usdc.faucet_mint(&user, &usdc_amount);
        user
    }

    /// Asserts that `BasketZapper` holds zero balance of every token & share.
    pub fn assert_zapper_empty(&self) {
        let z = &self.zapper.address;
        assert_eq!(self.usdc.balance(z), 0, "leftover USDC in zapper");
        assert_eq!(self.dejaaa.balance(z), 0, "leftover deJAAA in zapper");
        assert_eq!(self.dejtrsy.balance(z), 0, "leftover deJTRSY in zapper");
        assert_eq!(self.cetes.balance(z), 0, "leftover CETES in zapper");
        assert_eq!(self.eusd.shares_of(z), 0, "leftover eUSD shares in zapper");
        assert_eq!(self.weusd.balance(z), 0, "leftover weUSD in zapper");
        assert_eq!(
            self.tranche.shares_of(z),
            0,
            "leftover sUSD shares in zapper"
        );
        assert_eq!(self.xbasket.balance(z), 0, "leftover xBASKET in zapper");
    }

    /// Asserts that `user` never received any underlying reserve token dust.
    pub fn assert_user_holds_no_reserve_dust(&self, user: &Address) {
        assert_eq!(self.dejaaa.balance(user), 0, "unexpected deJAAA dust");
        assert_eq!(self.dejtrsy.balance(user), 0, "unexpected deJTRSY dust");
        assert_eq!(self.cetes.balance(user), 0, "unexpected CETES dust");
    }

    pub fn leg_caps(&self, per_leg: &Vec<i128>, extra_bps: i128) -> Vec<i128> {
        let mut out = Vec::new(&self.env);
        for v in per_leg.iter() {
            out.push_back(v + (v * extra_bps) / 10_000 + 10);
        }
        out
    }

    pub fn leg_floors(&self, per_leg: &Vec<i128>, cut_bps: i128) -> Vec<i128> {
        let mut out = Vec::new(&self.env);
        for v in per_leg.iter() {
            out.push_back((v - (v * cut_bps) / 10_000).max(0));
        }
        out
    }
}

pub fn new_env() -> Env {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.cost_estimate().disable_resource_limits();
    env.mock_all_auths();
    env.ledger().with_mut(|l| {
        l.sequence_number = 100;
        l.timestamp = NOW;
        l.max_entry_ttl = 3_110_400;
    });
    env
}

pub fn wasm(name: &str) -> StdVec<u8> {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../target/contracts")
        .join(std::format!("{name}.wasm"));
    std::fs::read(&path).unwrap_or_else(|err| {
        panic!(
            "cannot read {}: {err}; run `make build-wasm` first",
            path.display()
        )
    })
}
