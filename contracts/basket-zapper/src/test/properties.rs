//! Property tests across random zap sizes ($1 – $50,000) and all four targets.

use proptest::prelude::*;

use super::common::*;
use crate::Target;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(32))]

    #[test]
    fn zap_in_then_out_conserves_usdc_leaves_zero_dust_and_matches_preview(
        dollars in 1i128..=50_000i128,
        target_idx in 0u32..4u32,
        extra_usdc in 0i128..=500i128,
    ) {
        let w = World::new();
        let target = match target_idx {
            0 => Target::Eusd,
            1 => Target::WeUsd,
            2 => Target::SUsd,
            _ => Target::XBasket,
        };
        let shares_out = dollars * SHARE;

        let q_in = w.zapper.preview_zap_in(&target, &shares_out);
        let max_usdc_in = q_in.total_usdc_in + extra_usdc * USDC_UNIT;
        let leg_caps = w.leg_caps(&q_in.usdc_per_leg, 100);
        let min_target = match target {
            Target::Eusd | Target::WeUsd => q_in.target_out,
            Target::SUsd | Target::XBasket => q_in.target_out * 9_999 / 10_000,
        };
        let alice = w.funded_usdc_user(max_usdc_in);

        let res_in = w.zapper.zap_in(
            &alice,
            &target,
            &shares_out,
            &max_usdc_in,
            &leg_caps,
            &min_target,
            &(NOW + 60),
        );

        // 1. Exact USDC preview parity & conservation
        prop_assert_eq!(res_in.usdc_spent, q_in.total_usdc_in);
        prop_assert_eq!(res_in.usdc_spent + res_in.usdc_refunded, max_usdc_in);
        prop_assert_eq!(w.usdc.balance(&alice), res_in.usdc_refunded);
        match target {
            Target::Eusd | Target::WeUsd => prop_assert_eq!(res_in.target_out, q_in.target_out),
            Target::SUsd | Target::XBasket => {
                let diff = (res_in.target_out - q_in.target_out).abs();
                prop_assert!(diff * 10_000 <= q_in.target_out);
            }
        }
        w.assert_zapper_empty();
        w.assert_user_holds_no_reserve_dust(&alice);

        // 2. If junior redemption wouldn't breach 115% CR, round-trip back to USDC
        let can_exit = match target {
            Target::XBasket => w.tranche.tranche_state().redeem_junior_allowed,
            _ => true,
        };
        if can_exit {
            let q_out = w.zapper.preview_zap_out(&target, &res_in.target_out);
            let leg_floors = w.leg_floors(&q_out.usdc_per_leg, 50);
            let res_out = w.zapper.zap_out(
                &alice,
                &target,
                &res_in.target_out,
                &q_out.total_usdc_out,
                &leg_floors,
                &(NOW + 60),
            );
            prop_assert_eq!(res_out.usdc_out, q_out.total_usdc_out);
            // No free-money rounding loop: round-trip always returns strictly less USDC.
            prop_assert!(res_out.usdc_out < res_in.usdc_spent);
            w.assert_zapper_empty();
            w.assert_user_holds_no_reserve_dust(&alice);
        }
    }
}
