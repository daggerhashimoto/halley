import { afterOneYear, estimatedApy, hasEstimatesFor } from "@/lib/apy";
import { zapTargets } from "@/lib/model";
import { allWeatherVault, omnichainYieldVault, vaults, type VaultConfig } from "@/lib/vaults";
import study from "@/verification/all-weather-apy.json";
import { TrancheExample } from "../figures";
import { AppLink, Note, Ticker } from "./shared";
import { pricing } from "./pricing";
import type { Article } from "./types";

function Estimates({ vault }: { vault: VaultConfig }) {
  if (!hasEstimatesFor(vault)) return <p>No matching APY estimates are available for this configuration.</p>;
  return <table aria-label={vault.name + " estimated annual returns"}>
    <thead><tr><th>Token</th><th>Est. APY</th><th>$1,000 after one year</th></tr></thead>
    <tbody>{zapTargets.map(role => <tr key={role}>
      <th scope="row"><Ticker symbol={vault.tokens[role]} /></th>
      <td>{estimatedApy(role, vault)}</td><td>{afterOneYear(role, vault)}</td>
    </tr>)}</tbody>
  </table>;
}

export const mechanics: Article[] = [
  {
    slug: "tokens", label: "Tokens & shares", title: "Tokens and shares",
    description: "A share records how much of the basket you own. Halley can show the same ownership as a changing balance or a fixed number of wrapped tokens.",
    sections: [
      {
        id: "reserve", title: "Reserve tokens",
        aliases: [...vaults.map(v => v.tokens.eUSD), "balance changing", "rebase", "rebasing"],
        body: <>
          <p><Ticker symbol="eUSD" /> and <Ticker symbol="hyUSD" /> show the dollar value of the shares you hold. The contract keeps track of shares internally. When a new valuation takes effect, it recalculates how many reserve units those shares represent. This is a <strong>rebase</strong>.</p>
          <p className="docs-formula">Displayed balance = your shares ÷ total shares × reserve NAV</p>
          <p>Suppose you own 1% of a $10,000 basket. You see 100 reserve tokens. If prices fall and the same basket becomes worth $9,500, you see 95. Your 1% share hasn’t changed.</p>
          <Note>The $1 unit describes the accounting display. No contract promises to buy every token for one USDC. The underlying assets can lose value.</Note>
        </>,
      },
      {
        id: "wrapped", title: "Wrapped tokens",
        aliases: vaults.map(v => v.tokens.weUSD),
        body: <>
          <p>Wrapping locks reserve shares and issues one <Ticker symbol="weUSD" /> or <Ticker symbol="hYIELD" /> per whole share. The count stays fixed through a rebase. The exchange rate tells you how much reserve value each wrapped token represents.</p>
          <p>Imagine two people who each start with 100 shares at $1 per share. One wraps, the other keeps the reserve token. The basket rises 5%.</p>
          <table aria-label="Two ways to hold the same exposure after a 5% rise">
            <thead><tr><th>Holding</th><th>Before</th><th>After</th><th>Value</th></tr></thead>
            <tbody>
              <tr><th scope="row">Reserve</th><td>100 × $1</td><td>105 × $1</td><td>$105</td></tr>
              <tr><th scope="row">Wrapped</th><td>100 × $1</td><td>100 × $1.05</td><td>$105</td></tr>
            </tbody>
          </table>
          <p>Unwrapping burns the wrapped tokens and releases the same number of shares. In this example, the wallet would show 105 reserve units. Sending tokens directly to the wrapper contract skips the wrap operation. Always use <strong>Wrap</strong> in the app.</p>
        </>,
      },
      {
        id: "basket-math", title: "How much collateral moves?",
        body: <>
          <p>Let the vault have 1,000 total shares and 200 units of one asset after setting aside claims. Minting 10 new shares requires 200 × 10 ÷ 1,000 = 2 units of that asset. Halley repeats this calculation for every asset using the same share ratio.</p>
          <p>When redeeming shares the vault uses the same proportion in reverse. Each deposit rounds up and each payout rounds down to the smallest unit that asset supports. The contract checks your maximum inputs or minimum outputs for each token.</p>
          <p>These quantities depend on balances and shares. A direct mint or redemption for a specified share count can run without fetching a price. A request in displayed dollars must first convert that amount to shares using the accepted valuation.</p>
        </>,
      },
      {
        id: "precision", title: "Precision and rounding",
        body: <>
          <p>Reserve and senior balances use 7 decimal places. Shares, wrapped tokens and junior tokens use 13. A receipt for <strong>sUSD shares</strong> or <strong>syUSD shares</strong> can show a different number from the dollar balance in Portfolio.</p>
          <p>A partial redemption by displayed amount rounds the required share debit up. A partial wrap rounds down. Using your full displayed reserve balance takes every remaining share, including fractions hidden by the display. An amount too small to return anything is rejected.</p>
          <p>At launch, the vault permanently locks seed shares. They keep the share count above zero, even after every user exits. The reserve seed starts at a minimum of $100 and the tranche pool requires a senior seed of at least $50 plus junior backing.</p>
        </>,
      },
    ],
  },
  {
    slug: "tranches", label: "Tranches & coverage", title: "Tranches and coverage",
    description: "A tranche is a claim on a pool of wrapped tokens. Senior holders get paid first. Junior holders absorb losses first and keep the value left after senior claims.",
    sections: [
      {
        id: "example", title: "Move the basket price",
        aliases: ["risk split", "tranche example"],
        body: <>
          <p>Start with two hypothetical $125 pools. Each has $100 in senior claims, $25 in junior value and a wrapped token worth $1 at its previous high. Move the slider to see the result after one settlement. Each move starts again from the same pool.</p>
          <TrancheExample />
          <p>At <strong>−10%</strong>, each junior position loses half its value. At <strong>−20%</strong> it reaches zero. At <strong>−25%</strong> only $93.75 remains for the $100 senior claim. At <strong>+10%</strong>, All-Weather allocates $6.50 to senior holders and Omnichain Yield allocates $7.50.</p>
          <p>The example assumes accepted prices, no deposits, withdrawals or trading costs, and a live pool. <a href="/#tranches">Compare $10 in the app</a> to use the current Testnet pools.</p>
        </>,
      },
      {
        id: "senior", title: "Senior claims",
        aliases: vaults.map(v => v.tokens.sUSD),
        body: <>
          <p>All-Weather’s <Ticker symbol="sUSD" /> and Omnichain Yield’s <Ticker symbol="syUSD" /> receive the smaller of the senior claim and total pool value. Each holder gets a proportional share of that amount.</p>
          <p>When losses exhaust junior value, the pool enters a <strong>shortfall</strong> if it owes senior holders more than it owns. The recorded claim stays in place, but the senior balance and redemption value fall. An early exit gets the same proportional reduction as other holders.</p>
          <p>If the pool recovers, it restores senior backing first. A senior exit removes the corresponding part of the recorded claim. The holder who exited no longer participates in that recovery.</p>
        </>,
      },
      {
        id: "junior", title: "Junior exposure",
        aliases: [...vaults.map(v => v.tokens.xBASKET), "leverage", "first loss"],
        body: <>
          <p>All-Weather’s <Ticker symbol="xBASKET" /> and Omnichain Yield’s <Ticker symbol="xYIELD" /> divide the remaining value after senior claims. The junior token count stays fixed as prices move. Its unit price can change sharply.</p>
          <p>In the $125 example, junior holders start with only $25 but absorb the first $25 of losses on the full pool. A 1% fall costs them 5% of their value. Once junior value reaches zero, deposits and exits on that side wait until backing rises above the senior claim again.</p>
        </>,
      },
      {
        id: "coverage", title: "The 115% coverage rule",
        body: <>
          <p className="docs-formula">Coverage = pool value ÷ recorded senior claim × 100%</p>
          <p>With $125 of backing for a $100 senior claim, coverage is 125%. Junior capital is $25, or 20% of the pool. At 115% coverage, the cushion is $15 out of $115, about 13% of the pool.</p>
          <ul>
            <li>A <strong>senior mint</strong> adds both backing and a claim. The pool must settle outstanding gains, cover its existing senior claim and still have at least 115% coverage after the mint.</li>
            <li>A <strong>junior redemption</strong> removes backing. The check includes gains still owed to senior holders. With $125 of backing and $100 owed, a $10 exit leaves exactly 115% before rounding. A larger exit would fail.</li>
            <li>A <strong>junior mint</strong> can improve coverage while junior value is positive. A <strong>senior exit</strong> can proceed below the floor if the payout is positive.</li>
          </ul>
          <Note>The rule limits what a trade or a payout can do. A price drop can still push the pool below 115%. Price holds impose <a href="/docs/prices#actions">additional limits</a>.</Note>
        </>,
      },
      {
        id: "settlement", title: "How gains settle",
        aliases: ["settlement", "HWM", "high water mark", "sync_epoch"],
        body: <>
          <p>The <strong>high-water mark</strong> is the highest wrapped-token price already used to pay senior gains. A recovery from $0.90 back to a $1 mark creates no new senior gain. A move from that mark to $1.10 makes 10% growth eligible.</p>
          <p className="docs-formula">Eligible gain = senior claim × growth above the mark × senior share</p>
          <p>The senior share is {allWeatherVault.seniorShare}% in All-Weather and {omnichainYieldVault.seniorShare}% in Omnichain Yield. It applies to growth on the senior claim. In the example above the pool gains $12.50 while the growth on the $100 claim is $10.</p>
          <p>While prices are live, a tranche trade settles payable gains before pricing the order. Anyone can also trigger a settlement with an epoch sync. The contract credits the senior balance and leaves the rest in junior value. A rise that disappears before settlement can go unpaid.</p>
          <p>The new senior claim cannot exceed pool value divided by 1.15. If that leaves room for only part of the gain, the mark advances only for the paid portion. The remaining rise can qualify later if the rate holds and coverage improves. A junior deposit can supply that extra backing before the new shares are priced.</p>
          <AppLink href="/#tranches">Compare tranche pools</AppLink>
        </>,
      },
    ],
  },
  {
    slug: "apy", label: "Estimated APY", title: "How APY is estimated",
    description: "Annual percentage yield (APY) shows an estimated one-year return with gains reinvested. The vaults use different methods. The figures are fixed illustrations before trading costs.",
    sections: [
      {
        id: "all-weather", title: "All-Weather",
        terms: "eUSD weUSD sUSD xBASKET simulations Monte Carlo",
        body: <>
          <p>Halley’s <a href={study.source} target="_blank" rel="noreferrer">simulation study</a> from {study.generated_utc} ran {study.mc_paths.toLocaleString("en-US")} one-year scenarios for the four-asset launch basket, including changes in asset prices. It started at {study.init_cr / 100}% coverage with a {study.senior_share / 100}% senior share of eligible growth.</p>
          <Estimates vault={allWeatherVault} />
          <p>The table uses the average return across scenarios for eUSD, weUSD and sUSD. For xBASKET it uses the median, the middle result when all scenarios are ordered. The middle 90% of simulated xBASKET outcomes ranged from {study.mc.j_p05.toFixed(2)}% to {study.mc.j_p95.toFixed(2)}%. Losses can exceed this range.</p>
        </>,
      },
      {
        id: "omnichain-yield", title: "Omnichain Yield",
        terms: "hyUSD hYIELD syUSD xYIELD organic base rate",
        body: <>
          <p>The December 30, 2026 estimate uses 30-day averages of base yields from DefiLlama, excluding token rewards. The starting weights combine 7.35% for sUSDai, 5.19% for sUSDe, 5.03% for syrupUSDC and 4.77% for deJAAA.</p>
          <p className="docs-formula">30% × 7.35% + 25% × 5.19% + 25% × 5.03% + 20% × 4.77% ≈ 5.71%</p>
          <Estimates vault={omnichainYieldVault} />
          <p>The illustration starts at 125% coverage. For every $100 of senior claims there is $25 in junior value. At 5.71% growth, $125 gains about $7.14. The senior side receives 75% of the growth on $100, about $4.28. The remaining $2.86 on $25 gives a junior return of about 11.42% before rounding the dollar amounts.</p>
        </>,
      },
      {
        id: "compare", title: "Comparing the estimates",
        aliases: ["APY works", "APY calculated", "APY calculation"],
        body: <>
          <p>All-Weather summarizes a range of simulated price paths. Omnichain Yield projects a snapshot of base yields. Two similar percentages can come from very different risks. Neither method tells you the probability of a loss in your particular position.</p>
          <p>Coverage, exchange rates, credit losses, funding rates and the timing of settlement all affect outcomes. A higher junior estimate comes with first-loss exposure and potential limits on exits.</p>
          <Note>Testnet assets pay no real yield. For historical changes in a connected wallet, use <a href="/docs/portfolio#performance">Portfolio performance</a>. For an executable amount, review a fresh quote.</Note>
        </>,
      },
    ],
  },
  ...pricing,
];
