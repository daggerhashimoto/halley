import { explorer } from "@/lib/model";
import { AppLink, Note } from "./shared";
import type { Article } from "./types";

export const pricing: Article[] = [
  {
    slug: "prices", label: "Prices & limits", title: "Prices and limits",
    description: "Halley values each basket at its last accepted prices. Refreshing the app reads the current state. A signed sync asks the vault to check new prices and update that state.",
    sections: [
      {
        id: "status", title: "What the price status means",
        aliases: ["sync_rebase", "Partial", "Live", "CircuitBreakerTripped", "oracle", "prices"],
        body: <>
          <p>An oracle is a contract that reports a price and an observation time. Anyone can request a vault sync. The vault checks the readings, values the basket and records one of three outcomes.</p>
          <dl>
            <dt>Live</dt><dd>The last sync accepted a complete set of prices. Check the timestamps. Time passing alone does not change the status.</dd>
            <dt>Partial</dt><dd>At least one reading was stale or unavailable. The vault carried forward that asset’s previous price and could update the others.</dd>
            <dt>Price hold</dt><dd>The circuit breaker stopped a valuation. The vault keeps its accepted prices. A large proposed move can be saved as a pending snapshot for a later check.</dd>
          </dl>
          <p>A sync can be confirmed on Stellar even when the price update is held. Check the outcome on the receipt and the vault’s new status.</p>
        </>,
      },
      {
        id: "limits", title: "What triggers a hold?",
        body: <>
          <p>Halley checks the move from each asset’s last accepted price. It also checks the whole basket using the same asset quantities on both sides, so a deposit alone won’t count as a price jump.</p>
          <table aria-label="Single price update limits">
            <thead><tr><th>Scope</th><th>Move allowed per sync</th></tr></thead>
            <tbody>
              <tr><th scope="row">All-Weather</th><td>deJAAA 3%, deJTRSY 2%, CETES 5%, XAUM 10%</td></tr>
              <tr><th scope="row">Omnichain Yield</th><td>3% for each asset</td></tr>
              <tr><th scope="row">Whole basket</th><td>15% in either vault</td></tr>
            </tbody>
          </table>
          <p>The Testnet deployment settings allow observations up to 36 hours old for All-Weather and 24 hours old for Omnichain Yield. A missing, nonpositive, future-dated or older-than-accepted reading cannot replace a usable price.</p>
          <p>The vault also checks absolute price bounds and whether it can represent the total value. A price outside the hard bounds cannot be accepted just because the next observation agrees. These limits apply per sync. Several accepted moves can add up to a larger change.</p>
        </>,
      },
      {
        id: "hold", title: "How a hold clears",
        aliases: ["hold", "price hold", "circuit breaker"],
        body: <>
          <p>If fresh prices return within the ordinary limits, a new sync can apply them immediately. If an unusually large move persists, a new sync can confirm it under these conditions.</p>
          <ol>
            <li>At least <strong>15 minutes</strong> have passed since the pending reading.</li>
            <li>The prices are in bounds, the basket value fits and every reading agrees with the pending price to within <strong>2%</strong>.</li>
            <li>Assets that moved beyond the smaller of 2% and their individual limit have a newer observation. Reusing one anomalous reading cannot confirm it.</li>
          </ol>
          <p>A different large move can replace the pending snapshot and start a new wait. A confirmed snapshot with missing feeds can still be Partial. The vault administrator can separately approve an in-bounds pending snapshot within one hour by specifying its expected value.</p>
          <Note>There is no automatic update at the end of the wait. In <a href="/#simulator/shared">Shared Testnet</a>, use <strong>Check again</strong> to preview what a sync would do. Signing a sync affects everyone.</Note>
        </>,
      },
      {
        id: "actions", title: "What stays available?",
        body: <>
          <p>During a Partial valuation or a price hold, different actions follow different rules.</p>
          <table aria-label="Actions while the valuation is not live">
            <thead><tr><th>Action</th><th>While prices are held or partial</th></tr></thead>
            <tbody>
              <tr><th scope="row">Reserve</th><td>Direct basket redemption and claims stay open. Minting remains possible unless separately paused.</td></tr>
              <tr><th scope="row">Wrapper</th><td>Wrapping and unwrapping remain available.</td></tr>
              <tr><th scope="row">Senior</th><td>Minting waits. Redemption uses the last accepted rate and skips unsettled gains. A positive payout is required.</td></tr>
              <tr><th scope="row">Junior</th><td>Minting and redemption both wait for Live status.</td></tr>
              <tr><th scope="row">Settlement</th><td>Senior gains wait for Live status.</td></tr>
            </tbody>
          </table>
          <p>A USDC order still needs every underlying step to work, including its swaps. A price hold and an administrative pause on reserve minting are separate controls.</p>
        </>,
      },
    ],
  },
  {
    slug: "omnichain", label: "Cross-chain assets", title: "Cross-chain assets",
    description: "Omnichain Yield uses two separate messages. One moves a representation of a share between networks. The other reports what that share is worth.",
    sections: [
      {
        id: "networks", title: "Where the assets live",
        body: <>
          <p>The Testnet setup links Arbitrum Sepolia and Stellar Testnet through LayerZero V2. On Arbitrum, test contracts model three ERC-4626 vaults. Each share represents a quantity of the asset in its source vault. That quantity can change over time.</p>
          <p>On Stellar, hSUSDAI, hSUSDE and hSYRUPUSDC represent those shares. The final asset, deJAAA, uses a Stellar feed. You interact with all four on Stellar. The vault’s USDC route buys tokens that are already on that network.</p>
        </>,
      },
      {
        id: "bridge", title: "Moving shares",
        body: <>
          <ol>
            <li>An adapter locks source shares on Arbitrum Sepolia and sends a message through LayerZero.</li>
            <li>After verification, the Stellar contract checks the source, clears the message through the endpoint and mints the corresponding tokens on Stellar.</li>
            <li>In the other direction, sending burns the Stellar representation. The verified message releases source shares from the adapter.</li>
          </ol>
          <p>The sUSDai and sUSDe adapters convert 18 decimal places to 8 for transit, leaving smaller fractions on the source side. The syrupUSDC adapter uses 6 decimal places on both sides.</p>
        </>,
      },
      {
        id: "rates", title: "Updating the share price",
        body: <>
          <p><code>BaseRatePusher</code> reads the amount of underlying assets per whole share and sends a batch of exchange rates. On Stellar, <code>CrossChainRateOracle</code> checks the sender, asset, rate bounds and observation time.</p>
          <p className="docs-formula">Stellar price per share = source exchange rate × USDC price in dollars</p>
          <p>For example, a 1.10 rate with USDC valued at $0.99 gives a price of $1.089. The older timestamp of the two inputs determines freshness. A new rate cannot make an old USDC reading fresh.</p>
          <p>A rate message does not issue tokens. The reserve must still <a href="/docs/prices">sync prices</a> before displayed balances change. An eligible senior gain needs a separate <a href="/docs/tranches#settlement">settlement</a>.</p>
        </>,
      },
      {
        id: "recorded-update", title: "Follow a Testnet update",
        terms: "hYIELD syUSD xYIELD LayerZero Scan transaction sync_rebase sync_epoch",
        body: <>
          <p>On December 30, 2026, a Testnet exercise raised all three simulated source rates by 1%. Those assets made up 80% of the basket, so its value rose by about 0.8%. The following transactions show each step.</p>
          <ol>
            <li>The rate contract <a href="https://testnet.layerzeroscan.com/tx/0x6a2f69056e05c6aedc66f3237d9a230e13c843be050a97c37638401219f519f5" target="_blank" rel="noreferrer">sent the three new rates</a> from Arbitrum Sepolia. The Stellar oracle <a href={explorer + "/tx/2b38f65e693daa42135053ecdca8f05f07323c23190beba720d6f786865c4a85"} target="_blank" rel="noreferrer">received the message</a>.</li>
            <li>The reserve <a href={explorer + "/tx/7c99b22c053a724ef48df0a911a0bedc516ea11781e6a329c954dc08fc563c37"} target="_blank" rel="noreferrer">applied the new prices</a>. The same hYIELD shares now represented more value.</li>
            <li>The pool <a href={explorer + "/tx/94bcf3273616199f96a75a162a7316e44bc849919324b40854f37743f71555a8"} target="_blank" rel="noreferrer">settled the gain</a>. It credited 75% of the growth on the senior claim to syUSD, leaving the remaining gain with xYIELD.</li>
          </ol>
          <table aria-label="Recorded Testnet values rounded to three decimal places">
            <thead><tr><th>Measure</th><th>Before</th><th>After</th></tr></thead>
            <tbody>
              <tr><th scope="row">1 hYIELD</th><td>$1.000</td><td>$1.008</td></tr>
              <tr><th scope="row">Wallet’s syUSD balance</th><td>$50.000</td><td>$50.300</td></tr>
              <tr><th scope="row">1 xYIELD</th><td>$1.000</td><td>$1.014</td></tr>
            </tbody>
          </table>
          <p>These rounded values describe one recorded update with 133.33% starting coverage. The <a href="/docs/apy#omnichain-yield">APY estimate</a> assumes 125% coverage over a full year. With less junior backing, the same basket move has a larger effect on each junior token.</p>
        </>,
      },
      {
        id: "dependencies", title: "What can go wrong?",
        body: <>
          <p>Source vault losses, a change in USDC value, delayed messages or an unavailable price feed can affect the basket. A bridge interruption can limit transfers even while a valuation is available. The system also depends on the configured message verifiers and each contract’s permissions.</p>
          <p>The Testnet deployment uses mock source assets and exchange rates. A successful test shows that messages and updates traveled between the test networks. It provides no assurance about future yield or a mainnet deployment.</p>
          <AppLink href="/?vault=omnichain-yield">Open Omnichain Yield</AppLink>
        </>,
      },
    ],
  },
];
