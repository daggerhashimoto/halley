extern crate std;

use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    vec, Address, Bytes, Env, Symbol, Vec,
};
use std::vec::Vec as StdVec;

use crate::{
    normalize, Asset, Channel, Error, FeedConfig, PriceData, PythPriceAdapter,
    PythPriceAdapterClient,
};

const NOW: u64 = 1_798_000_000;
const NOW_US: u64 = NOW * 1_000_000;
const AAPL_ID: u32 = 11;
const NVDA_ID: u32 = 22;
const EXPONENT: i16 = -5;

/// Stands in for the Lazer verifier: "signed" payloads carry a one-byte prefix
/// that it checks and strips, like the real envelope.
#[contract]
struct MockVerifier;

const SIGNED: u8 = 1;

#[soroban_sdk::contracterror]
#[derive(Copy, Clone)]
#[repr(u32)]
enum MockVerifierError {
    SignerNotTrusted = 6,
}

#[contractimpl]
impl MockVerifier {
    pub fn verify_update(_env: Env, data: Bytes) -> Result<Bytes, MockVerifierError> {
        if data.get(0) != Some(SIGNED) {
            return Err(MockVerifierError::SignerNotTrusted);
        }
        Ok(data.slice(1..))
    }
}

#[derive(Clone)]
struct WireFeed {
    id: u32,
    price: i64,
    exponent: i16,
    confidence: i64,
    updated_at_us: Option<u64>,
}

impl WireFeed {
    /// $200.00 with a $0.10 (5 bps) confidence interval, updated right now.
    fn new(id: u32) -> Self {
        Self {
            id,
            price: 20_000_000,
            exponent: EXPONENT,
            confidence: 10_000,
            updated_at_us: Some(NOW_US),
        }
    }

    fn at(id: u32, updated_at_us: u64) -> Self {
        Self {
            updated_at_us: Some(updated_at_us),
            ..Self::new(id)
        }
    }
}

/// Encodes a payload per the wire format documented in `parse_payload`.
fn encode(payload_us: u64, channel: Channel, feeds: &[WireFeed]) -> StdVec<u8> {
    let mut wire = StdVec::new();
    wire.extend(2_479_346_549u32.to_le_bytes());
    wire.extend(payload_us.to_le_bytes());
    wire.push(channel as u8);
    wire.push(feeds.len() as u8);
    for feed in feeds {
        wire.extend(feed.id.to_le_bytes());
        wire.push(4);
        wire.push(0);
        wire.extend(feed.price.to_le_bytes());
        wire.push(4);
        wire.extend(feed.exponent.to_le_bytes());
        wire.push(5);
        wire.extend(feed.confidence.to_le_bytes());
        wire.push(12);
        wire.push(feed.updated_at_us.is_some() as u8);
        if let Some(updated_at_us) = feed.updated_at_us {
            wire.extend(updated_at_us.to_le_bytes());
        }
    }
    wire
}

struct Setup {
    env: Env,
    adapter: PythPriceAdapterClient<'static>,
}

fn config(symbol: Symbol, feed_id: u32) -> FeedConfig {
    FeedConfig {
        symbol,
        feed_id,
        expected_channel: Channel::FixedRate200ms,
        expected_exponent: EXPONENT.into(),
        max_conf_bps: 50,
        max_age_secs: 60,
    }
}

fn setup() -> Setup {
    let env = Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    });
    env.ledger().set_timestamp(NOW);
    let admin = Address::generate(&env);
    let lazer = env.register(MockVerifier, ());
    let feeds: Vec<FeedConfig> = vec![
        &env,
        config(symbol_short!("AAPL"), AAPL_ID),
        config(symbol_short!("NVDA"), NVDA_ID),
    ];
    let id = env.register(PythPriceAdapter, (admin, lazer, feeds));
    let adapter = PythPriceAdapterClient::new(&env, &id);
    Setup { env, adapter }
}

impl Setup {
    fn relay(&self, payload_us: u64, channel: Channel, feeds: &[WireFeed]) -> Result<u32, Error> {
        let mut signed = std::vec![SIGNED];
        signed.extend(encode(payload_us, channel, feeds));
        self.relay_raw(&signed)
    }

    fn relay_raw(&self, bytes: &[u8]) -> Result<u32, Error> {
        match self
            .adapter
            .try_update_prices(&Bytes::from_slice(&self.env, bytes))
        {
            Ok(stored) => Ok(stored.unwrap()),
            Err(error) => Err(error.unwrap()),
        }
    }

    /// Relays one feed in an otherwise valid, freshly signed payload.
    fn relay_one(&self, feed: WireFeed) -> Result<u32, Error> {
        self.relay(NOW_US, Channel::FixedRate200ms, &[feed])
    }

    fn price(&self, symbol: Symbol) -> Option<PriceData> {
        self.adapter.lastprice(&Asset::Other(symbol))
    }

    fn aapl(&self) -> Option<PriceData> {
        self.price(symbol_short!("AAPL"))
    }
}

#[test]
fn stores_a_verified_price_in_seven_decimals_and_seconds() {
    let setup = setup();
    assert_eq!(setup.adapter.decimals(), 7);
    assert_eq!(setup.aapl(), None);

    // 999_999 leftover microseconds must not round the timestamp up.
    let updated_at_us = (NOW - 3) * 1_000_000 + 999_999;
    assert_eq!(setup.relay_one(WireFeed::at(AAPL_ID, updated_at_us)), Ok(1));
    assert_eq!(
        setup.aapl(),
        Some(PriceData {
            price: 200_0000000,
            timestamp: NOW - 3,
        })
    );
    assert_eq!(setup.price(symbol_short!("NVDA")), None);
}

#[test]
fn stellar_assets_are_never_priced() {
    let setup = setup();
    setup.relay_one(WireFeed::new(AAPL_ID)).unwrap();
    let token = Address::generate(&setup.env);
    assert_eq!(setup.adapter.lastprice(&Asset::Stellar(token)), None);
}

#[test]
fn microseconds_convert_to_whole_seconds() {
    assert_eq!(normalize::micros_to_secs(0), 0);
    assert_eq!(normalize::micros_to_secs(999_999), 0);
    assert_eq!(normalize::micros_to_secs(1_000_000), 1);
    assert_eq!(
        normalize::micros_to_secs(1_771_252_161_800_000),
        1_771_252_161
    );
}

#[test]
fn exponents_scale_to_seven_decimals() {
    assert_eq!(normalize::to_usd(20_000_000, -5), Some(200_0000000));
    assert_eq!(normalize::to_usd(2_000_000_000, -7), Some(200_0000000));
    assert_eq!(normalize::to_usd(20_000_000_000, -8), Some(200_0000000));
    assert_eq!(normalize::to_usd(200, 0), Some(200_0000000));
    // Digits below the seventh decimal are truncated.
    assert_eq!(normalize::to_usd(1_234_567_899, -9), Some(1_2345678));
    assert_eq!(normalize::to_usd(i128::MAX, 0), None);
}

#[test]
fn rejects_an_unsigned_payload() {
    let setup = setup();
    let unsigned = encode(NOW_US, Channel::FixedRate200ms, &[WireFeed::new(AAPL_ID)]);
    assert_eq!(setup.relay_raw(&unsigned), Err(Error::VerificationFailed));
    assert_eq!(setup.aapl(), None);
}

#[test]
fn rejects_a_payload_that_does_not_decode() {
    let setup = setup();
    assert_eq!(
        setup.relay_raw(&[SIGNED, 1, 2, 3]),
        Err(Error::VerificationFailed)
    );
}

#[test]
fn rejects_a_stale_feed_inside_a_freshly_signed_payload() {
    let setup = setup();
    let at_the_limit = WireFeed::at(AAPL_ID, (NOW - 60) * 1_000_000);
    let too_old = WireFeed::at(AAPL_ID, (NOW - 61) * 1_000_000);

    // The payload timestamp is NOW in both cases and must not matter.
    assert_eq!(setup.relay_one(too_old), Err(Error::StaleFeed));
    assert_eq!(setup.aapl(), None);
    assert_eq!(setup.relay_one(at_the_limit), Ok(1));
    assert_eq!(setup.aapl().unwrap().timestamp, NOW - 60);
}

#[test]
fn rejects_a_missing_feed_timestamp_instead_of_using_the_payload_one() {
    let setup = setup();
    let undated = WireFeed {
        updated_at_us: None,
        ..WireFeed::new(AAPL_ID)
    };
    assert_eq!(setup.relay_one(undated), Err(Error::MissingField));
}

#[test]
fn rejects_a_feed_dated_in_the_future() {
    let setup = setup();
    let future = WireFeed::at(AAPL_ID, (NOW + 1) * 1_000_000);
    assert_eq!(setup.relay_one(future), Err(Error::FutureTimestamp));
}

#[test]
fn rejects_replays_and_older_readings() {
    let setup = setup();
    let reading = WireFeed::at(AAPL_ID, NOW_US - 10);
    assert_eq!(setup.relay_one(reading.clone()), Ok(1));

    assert_eq!(setup.relay_one(reading), Err(Error::NonMonotonicTimestamp));
    let older = WireFeed::at(AAPL_ID, NOW_US - 11);
    assert_eq!(setup.relay_one(older), Err(Error::NonMonotonicTimestamp));

    // One microsecond newer, within the same second, is still progress.
    let newer = WireFeed {
        price: 21_000_000,
        ..WireFeed::at(AAPL_ID, NOW_US - 9)
    };
    assert_eq!(setup.relay_one(newer), Ok(1));
    assert_eq!(setup.aapl().unwrap().price, 210_0000000);
}

#[test]
fn an_unchanged_feed_does_not_block_the_others() {
    let setup = setup();
    let halted = WireFeed::at(AAPL_ID, NOW_US - 5_000_000);
    setup
        .relay(
            NOW_US,
            Channel::FixedRate200ms,
            &[halted.clone(), WireFeed::at(NVDA_ID, NOW_US - 5_000_000)],
        )
        .unwrap();

    let trading = WireFeed {
        price: 15_000_000,
        ..WireFeed::new(NVDA_ID)
    };
    assert_eq!(
        setup.relay(NOW_US, Channel::FixedRate200ms, &[halted, trading]),
        Ok(1)
    );
    assert_eq!(setup.aapl().unwrap().timestamp, NOW - 5);
    let nvda = setup.price(symbol_short!("NVDA")).unwrap();
    assert_eq!((nvda.price, nvda.timestamp), (150_0000000, NOW));
}

#[test]
fn rejects_a_wide_confidence_interval() {
    let setup = setup();
    // 50 bps of 20_000_000 is 100_000.
    let too_wide = WireFeed {
        confidence: 100_001,
        ..WireFeed::new(AAPL_ID)
    };
    let widest = WireFeed {
        confidence: 100_000,
        ..WireFeed::new(AAPL_ID)
    };
    assert_eq!(setup.relay_one(too_wide), Err(Error::ConfidenceTooWide));
    assert_eq!(setup.relay_one(widest), Ok(1));
}

#[test]
fn rejects_an_absent_confidence() {
    let setup = setup();
    // Lazer encodes an absent value as zero.
    let unknown = WireFeed {
        confidence: 0,
        ..WireFeed::new(AAPL_ID)
    };
    assert_eq!(setup.relay_one(unknown), Err(Error::MissingField));
}

#[test]
fn rejects_the_wrong_feed_id_and_stores_nothing_from_that_payload() {
    let setup = setup();
    let feeds = [WireFeed::new(AAPL_ID), WireFeed::new(999)];
    assert_eq!(
        setup.relay(NOW_US, Channel::FixedRate200ms, &feeds),
        Err(Error::UnknownFeed)
    );
    assert_eq!(setup.aapl(), None);
}

#[test]
fn rejects_the_wrong_channel_or_exponent() {
    let setup = setup();
    assert_eq!(
        setup.relay(NOW_US, Channel::RealTime, &[WireFeed::new(AAPL_ID)]),
        Err(Error::WrongChannel)
    );
    let rescaled = WireFeed {
        exponent: -6,
        ..WireFeed::new(AAPL_ID)
    };
    assert_eq!(setup.relay_one(rescaled), Err(Error::WrongExponent));
}

#[test]
fn rejects_a_negative_price() {
    let setup = setup();
    let negative = WireFeed {
        price: -1,
        ..WireFeed::new(AAPL_ID)
    };
    assert_eq!(setup.relay_one(negative), Err(Error::InvalidPrice));
}

#[test]
fn repinning_a_feed_drops_its_old_price() {
    let setup = setup();
    setup.relay_one(WireFeed::new(AAPL_ID)).unwrap();
    setup.env.mock_all_auths();
    setup.adapter.set_feed(&config(symbol_short!("AAPL"), 33));

    assert_eq!(setup.aapl(), None);
    assert_eq!(
        setup.relay_one(WireFeed::new(AAPL_ID)),
        Err(Error::UnknownFeed)
    );
    assert_eq!(setup.relay_one(WireFeed::new(33)), Ok(1));
}

#[test]
fn only_the_admin_can_repin_and_ids_stay_unique() {
    let setup = setup();
    let feed = config(symbol_short!("TSLA"), 44);
    assert!(setup.adapter.try_set_feed(&feed).is_err());

    setup.env.mock_all_auths();
    setup.adapter.set_feed(&feed);
    let clashing = config(symbol_short!("MSFT"), 44);
    assert_eq!(
        setup.adapter.try_set_feed(&clashing),
        Err(Ok(Error::DuplicateFeed))
    );
    assert_eq!(setup.adapter.feeds().len(), 3);
}
