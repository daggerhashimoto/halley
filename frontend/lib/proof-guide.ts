import type { VaultConfig } from "./vaults.ts";

// The public guide selects results from the checked archive. Qualified names
// disambiguate the vault model from the pool model and its counterexamples.
export const proofGuideFor = ({ tokens: { eUSD, weUSD, sUSD, xBASKET }, seniorShare }: VaultConfig) => ({
  Vault: [
    {
      question: "Can I redeem during a price hold?",
      title: "You can still redeem for the basket",
      answer: `You can redeem ${eUSD} for your share of the basket. If a transfer fails, you still receive the other assets and a claim for the missing one.`,
      limit: "At least one payout must be above zero after rounding. A claim stays payable as long as the issuer leaves the reserved tokens in place.",
      proofs: ["Elastic.redemption_is_always_open", "Elastic.claim_is_payable"],
    },
    {
      question: `What does 1 ${eUSD} redeem for?`,
      title: "A dollar’s worth of basket assets",
      answer: `The vault values your share of the basket at its accepted prices. At those prices, 1 ${eUSD} redeems for about $1 of assets.`,
      limit: "Each token rounds to whole units of its smallest denomination. The price you get selling those tokens can differ.",
      proofs: ["Elastic.redemption_pays_par", "Elastic.balances_sum_to_nav"],
    },
    {
      question: `Why does my ${eUSD} balance change?`,
      title: "Your balance follows the basket",
      answer: `When the vault updates its prices, your share count stays the same. If the basket gains 5%, a balance of 100 ${eUSD} becomes about 105 ${eUSD}.`,
      limit: "The same rule applies to losses. The vault rounds each displayed balance down to seven decimal places.",
      proofs: ["Elastic.rebase_is_pro_rata", "Elastic.balances_sum_to_nav"],
    },
    {
      question: "Can a new deposit dilute my shares?",
      title: "Each share keeps its backing",
      answer: "A new depositor must add enough of every asset to back the shares they receive. The amount of each token behind your existing shares can stay the same or grow.",
      limit: "This assumes the issuer leaves the vault’s tokens in place. The market value of those tokens can still fall.",
      proofs: ["Elastic.backing_never_falls", "Elastic.mint_backing"],
    },
    {
      question: "Can someone profit just by minting and redeeming?",
      title: "Rounding can’t create extra tokens",
      answer: "Minting rounds each contribution up. Redeeming rounds each payout down. An immediate round trip returns at most what went in, even if someone donated tokens to the vault first.",
      limit: "This compares quantities of basket assets. It excludes swap fees and changes in their market prices.",
      proofs: ["Elastic.round_trip", "Elastic.no_coalition_profits"],
    },
  ],
  Wrap: [
    {
      question: `What backs each ${weUSD}?`,
      title: `One ${eUSD} share backs each ${weUSD}`,
      answer: `Wrapping locks your ${eUSD} shares. The wrapper issues the same number of ${weUSD}, including for tokens that later enter the Tranches pool.`,
      limit: `Each ${eUSD} share can be worth more or less than $1. Your ${weUSD} count stays fixed as the value per token changes.`,
      proofs: ["Elastic.System.weusd_is_backed", "Elastic.unwrap_never_blocked"],
    },
    {
      question: "Can I unwrap during a price hold?",
      title: "You can get your shares back",
      answer: `Unwrapping releases one ${eUSD} share per ${weUSD}. You can do this even during a price hold, including with ${weUSD} you received from Tranches.`,
      limit: `You must own the amount you unwrap. The ${eUSD} balance you see depends on the value of those shares.`,
      proofs: ["Elastic.System.weusd_can_always_be_unwrapped", "Elastic.unwrap_never_blocked"],
    },
    {
      question: `Can the pool create more ${weUSD}?`,
      title: `The pool redistributes ${weUSD}`,
      answer: `Deposits move ${weUSD} into the pool and withdrawals move it back out. These trades and price changes leave the total ${weUSD} across the pool and its users unchanged.`,
      limit: "The dollar value can still change. Wrapping and unwrapping change the total supply separately.",
      proofs: ["Elastic.Tranche.weusd_is_conserved", "Elastic.System.run_is_a_pool_run"],
    },
    {
      question: "Do the same rules hold inside Tranches?",
      title: "The two sets of rules work together",
      answer: "The combined model tracks the vault and pool together. Every sequence of actions follows the accounting rules of each system when you look at it separately.",
      limit: "The connection between the two models was checked by reading the contract code. The Rust replays cover each system separately.",
      proofs: ["Elastic.System.run_is_a_vault_run", "Elastic.System.run_is_a_pool_run"],
    },
  ],
  Tranches: [
    {
      question: "Which position takes losses first?",
      title: `${xBASKET} absorbs the first loss`,
      answer: `A drop in the pool’s value reduces ${xBASKET} first. As long as the pool can cover the full amount owed to ${sUSD}, the value of each ${sUSD} share stays the same.`,
      limit: `Once ${xBASKET} reaches zero, ${sUSD} holders share any further loss in proportion to their shares.`,
      proofs: ["Elastic.Tranche.losses_hit_xbasket_first", "Elastic.Tranche.shortfall_is_shared_equally"],
    },
    {
      question: "What does 115% coverage mean?",
      title: "$1.15 behind every $1 owed",
      answer: `After issuing ${sUSD}, paying gains to ${sUSD} or redeeming ${xBASKET}, the pool must keep at least $1.15 of backing for each $1 it owes to ${sUSD}.`,
      limit: "This check applies when those actions happen. Later price changes can bring coverage below 115%.",
      proofs: ["Elastic.Tranche.senior_mint_leaves_115_percent", "Elastic.Tranche.payout_leaves_115_percent", "Elastic.Tranche.junior_exit_leaves_115_percent"],
    },
    {
      question: `When can I redeem ${sUSD}?`,
      title: `${sUSD} has first claim on the pool`,
      answer: `You can redeem your shares for their remaining value in ${weUSD} even when coverage is low or prices are on hold.`,
      limit: `The ${weUSD} payout must be above zero after rounding. Redeeming during a hold can mean leaving unpaid gains behind.`,
      proofs: ["Elastic.Tranche.exit_is_always_open", "Elastic.Tranche.Limits.susd_leaving_while_eusd_is_not_live_forfeits_an_unpaid_gain"],
    },
    {
      question: `Why can ${xBASKET} redemptions pause?`,
      title: "The pool must keep enough backing",
      answer: `Withdrawing ${xBASKET} requires a live ${eUSD} valuation and enough value left to cover ${sUSD}, including gains still owed.`,
      limit: `Even when ${xBASKET} has value, you may have to wait for prices to update or for coverage to recover.`,
      proofs: ["Elastic.Tranche.Limits.xbasket_cannot_leave_while_eusd_is_not_live", "Elastic.Tranche.junior_exit_leaves_115_percent"],
    },
    {
      question: `When does ${sUSD} earn gains?`,
      title: "Gains count when the pool settles",
      answer: `At settlement, ${sUSD} can earn ${seniorShare}% of the growth on its portion above the previous paid price, as long as backing allows. ${xBASKET} keeps the rest.`,
      limit: "A rise that reverses before a trade or settlement may never be paid. The proof of timely payment also assumes specific price and seed limits.",
      proofs: ["Elastic.Tranche.no_gain_is_held_back", "Elastic.Tranche.Limits.a_gain_nobody_collects_is_lost_in_a_fall"],
    },
  ],
  Prices: [
    {
      question: "When can the vault change its prices?",
      title: "Each price has a source",
      answer: "After launch, prices change when a sync passes the vault’s checks or an administrator confirms the reading on hold. Minting and redeeming leave accepted prices alone.",
      limit: "The model tracks the readings the vault receives. It cannot establish whether a feed reports the correct market price.",
      proofs: ["Elastic.prices_change_two_ways", "Elastic.every_price_was_read"],
    },
    {
      question: "Does “Live” mean prices are fresh right now?",
      title: "Live describes the last update",
      answer: "The vault starts with its launch prices. A successful live update checks that all readings are fresh at that moment.",
      limit: "Time alone never changes the status. Prices can age until someone syncs the vault again.",
      proofs: ["Elastic.live_prices_were_all_fresh", "Elastic.live_does_not_expire"],
    },
    {
      question: "What can clear a price hold?",
      title: "A hold needs another check",
      answer: "A new sync can clear a price hold. If there’s a reading waiting for approval, an administrator can also confirm that specific reading.",
      limit: "Waiting alone won’t release the hold. Without a pending reading, only a sync can clear it.",
      proofs: ["Elastic.only_a_check_frees_a_tripped_valuation", "Elastic.confirm_accepts_the_waiting_reading"],
    },
    {
      question: "Can a price update move my tokens?",
      title: "A sync leaves your shares in place",
      answer: `Updating prices or oracle settings preserves token holdings, shares, ${weUSD} and claims. It can change the value the vault displays.`,
      limit: `A change in valuation can affect your ${eUSD} balance and whether the pool allows a trade.`,
      proofs: ["Elastic.admin_moves_no_assets", "Elastic.update_oracle_changes_no_value"],
    },
  ],
});

type ProofGuide = ReturnType<typeof proofGuideFor>;
export type ProofTopic = keyof ProofGuide;
export type ProofQuestion = ProofGuide[ProofTopic][number];
