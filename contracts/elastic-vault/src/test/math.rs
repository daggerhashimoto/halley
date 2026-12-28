use soroban_sdk::Env;

use crate::errors::Error;
use crate::math::*;

#[test]
fn division_rounds_in_the_requested_direction() {
    let env = Env::default();
    assert_eq!(mul_div_floor(&env, 7, 3, 2), Ok(10));
    assert_eq!(mul_div_ceil(&env, 7, 3, 2), Ok(11));
    assert_eq!(mul_div_floor(&env, 7, 4, 2), Ok(14));
    assert_eq!(mul_div_ceil(&env, 7, 4, 2), Ok(14));
    assert_eq!(mul_div_ceil(&env, 0, 4, 2), Ok(0));
}

#[test]
fn products_beyond_i128_are_fine_but_results_are_not() {
    let env = Env::default();
    let max = i128::MAX;
    assert_eq!(mul_div_floor(&env, max, max, max), Ok(max));
    assert_eq!(mul_div_ceil(&env, max, max, max), Ok(max));
    assert_eq!(
        mul_div_floor(&env, max, max, max - 1),
        Err(Error::MathOverflow)
    );
    assert_eq!(mul_div_ceil(&env, max, 2, 1), Err(Error::MathOverflow));
}

#[test]
fn negative_inputs_and_zero_divisors_are_errors() {
    let env = Env::default();
    for (a, b, denominator) in [(-1, 1, 1), (1, -1, 1), (1, 1, -1), (1, 1, 0)] {
        let failed = Err(Error::MathOverflow);
        assert_eq!(mul_div_floor(&env, a, b, denominator), failed);
        assert_eq!(mul_div_ceil(&env, a, b, denominator), failed);
    }
}

#[test]
fn token_scale_cancels_out_of_usd_value() {
    let env = Env::default();
    // $200 for one whole token at 6, 7 and 18 decimals.
    for decimals in [6, 7, 18] {
        let one = 10i128.pow(decimals);
        assert_eq!(usd_value(&env, one, 200_0000000, decimals), Ok(200_0000000));
    }
    // 100 billion 18-decimal tokens * $200 = 2e38 > i128::MAX (~1.70e38) before
    // division, proving intermediate U256 prevents overflow.
    let hundred_billion_tokens = 100_000_000_000 * 10i128.pow(18);
    assert_eq!(
        usd_value(&env, hundred_billion_tokens, 200_0000000, 18),
        Ok(20_000_000_000_000 * 10_000_000)
    );
}

#[test]
fn oracle_prices_rescale_to_seven_decimals() {
    assert_eq!(to_usd_decimals(106_775_107_135_866, 14), Some(10_677_510));
    assert_eq!(to_usd_decimals(200, 0), Some(200_0000000));
    assert_eq!(to_usd_decimals(10_677_510, 7), Some(10_677_510));
    assert_eq!(to_usd_decimals(i128::MAX, 0), None);
}

#[test]
fn deviation_limits_are_inclusive_and_exact() {
    let env = Env::default();
    let old = 200_0000000;
    let ten_percent = 20_0000000;
    for new in [old + ten_percent, old - ten_percent] {
        assert_eq!(deviates_beyond(&env, old, new, 1_000), Ok(false));
    }
    for new in [old + ten_percent + 1, old - ten_percent - 1] {
        assert_eq!(deviates_beyond(&env, old, new, 1_000), Ok(true));
    }
    assert_eq!(deviates_beyond(&env, 0, 0, 1_500), Ok(false));
}
