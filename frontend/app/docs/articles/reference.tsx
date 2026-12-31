import { explorer } from "@/lib/model";
import { allWeatherVault, omnichainYieldVault, type VaultConfig } from "@/lib/vaults";
import report from "@/verification/proofs.json";
import { Icon } from "@/velorum/icons";
import { AppLink, Note } from "./shared";
import type { Article } from "./types";

function Addresses({ vault }: { vault: VaultConfig }) {
  const { tokens, contracts, riskSplit, zapper } = vault;
  const entries = [
    [tokens.eUSD + " reserve", contracts.elasticVault],
    [tokens.weUSD + " wrapper", contracts.weUsd],
    [tokens.sUSD + " and tranche pool", riskSplit.trancheVault],
    [tokens.xBASKET + " junior token", riskSplit.xBasket],
    ["USDC router", zapper?.contract],
    ["Cross-chain rate oracle", contracts.crossChainRateOracle],
    ["Basket faucet", contracts.basketFaucet],
    ["Testnet oracle", contracts.stressOracle],
    ["Test USDC", zapper?.usdc],
    ...vault.symbols.map(symbol => [symbol, contracts.tokens[symbol]]),
  ];
  return <div className="docs-addresses">{entries.map(([label, address]) => address &&
    <a key={address} href={explorer + "/contract/" + address} target="_blank" rel="noreferrer">
      <span><b>{label}</b><code>{address}</code></span><Icon name="diagonal" size={16} />
    </a>)}</div>;
}

const count = Object.values(report.replay).reduce((n, calls) => n + calls, 0);

export const reference: Article[] = [
  {
    slug: "contracts", label: "Contracts", title: "Testnet contracts",
    description: "These are the Stellar Testnet addresses used by the app. Select an address to inspect it on Stellar Expert. A token name alone does not identify a contract.",
    sections: [
      {
        id: "all-weather", title: "All-Weather",
        terms: "eUSD weUSD sUSD xBASKET BasketZapper deJAAA deJTRSY CETES XAUM",
        body: <>
          <p>This vault uses its own reserve, wrapper, tranche pool, junior token and USDC router. It also has a starter basket faucet.</p>
          <Addresses vault={allWeatherVault} />
        </>,
      },
      {
        id: "omnichain-yield", title: "Omnichain Yield",
        terms: "hyUSD hYIELD syUSD xYIELD hSUSDAI hSUSDE hSYRUPUSDC deJAAA CrossChainRateOracle",
        body: <>
          <p>This vault shares the Testnet USDC, deJAAA and simulated price feed with All-Weather. The three other assets use the cross-chain rate oracle.</p>
          <Addresses vault={omnichainYieldVault} />
        </>,
      },
      {
        id: "accounting", title: "Contract responsibilities",
        body: <>
          <dl>
            <dt>ElasticVault</dt><dd>Holds basket tokens, keeps the share ledger, values the reserve at accepted prices and records collateral claims. Its own token is the reserve balance.</dd>
            <dt>WeUsd</dt><dd>Locks reserve shares to issue wrapped units. The same implementation issues hYIELD for Omnichain Yield.</dd>
            <dt>TrancheVault</dt><dd>Holds wrapped tokens, records the senior share ledger, checks coverage and settles gains. It also issues the senior token.</dd>
            <dt>XBasketToken</dt><dd>Tracks the junior supply. Only its paired tranche pool can issue or burn those units.</dd>
            <dt>BasketZapper</dt><dd>Routes USDC swaps and coordinates the underlying contracts in one transaction. A failed step cancels the operation.</dd>
          </dl>
          <p>Use <strong>Vault details</strong> in the app to compare addresses. Previews give the limits for a proposed trade. The contract checks those limits again when the transaction runs.</p>
        </>,
      },
      {
        id: "errors", title: "Reading error codes",
        body: <>
          <p>Interpret an error using the contract that returned it. For example, code 20 means minting is paused in the reserve contract and the underlying valuation is unavailable in the tranche contract.</p>
          <table aria-label="Selected contract errors">
            <thead><tr><th>Contract</th><th>Code</th><th>What to check</th></tr></thead>
            <tbody>
              <tr><th scope="row">Reserve</th><td>22, 23</td><td>Refresh the maximum deposit or minimum payout.</td></tr>
              <tr><th scope="row">Tranche pool</th><td>21</td><td>Check post-trade coverage.</td></tr>
              <tr><th scope="row">Tranche pool</th><td>22, 23</td><td>Check for a senior shortfall or zero junior value.</td></tr>
              <tr><th scope="row">Tranche pool</th><td>29</td><td>Some senior gain is still unpaid.</td></tr>
              <tr><th scope="row">USDC router</th><td>9–15</td><td>Request a new quote and check the limits.</td></tr>
              <tr><th scope="row">USDC router</th><td>16</td><td>A transfer would leave a claim with the router. Check the direct basket exit.</td></tr>
            </tbody>
          </table>
        </>,
      },
    ],
  },
  {
    slug: "proofs", label: "Proofs & risks", title: "Proofs and risks",
    description: "Halley checks mathematical models of its reserve, wrapper and tranche pool in Lean. Each proof establishes a specific statement under its own assumptions.",
    sections: [
      {
        id: "scope", title: "What the proofs cover",
        body: <>
          <p>Open <a href="/#proofs">Proofs</a> to browse questions and their limits. In the <a href="/#proofs/library">theorem library</a>, search for the following names to read the exact statements.</p>
          <ul>
            <li><code>backing_never_falls</code> concerns the quantity of each asset behind a share under the model’s assumptions. Those assets can still fall in price.</li>
            <li><code>redemption_is_always_open</code> describes the direct reserve exit. A blocked transfer can produce a claim instead of immediate delivery.</li>
            <li><code>losses_hit_xbasket_first</code> and <code>shortfall_is_shared_equally</code> describe who bears a loss and how the remaining value is divided.</li>
            <li><code>junior_exit_leaves_115_percent</code> describes coverage immediately after a successful junior redemption. Prices can move afterward.</li>
          </ul>
          <Note>The tranche model uses the All-Weather gain share of 65%. Omnichain Yield uses 75%. The proof count is not a separate verification of the Omnichain Yield configuration.</Note>
        </>,
      },
      {
        id: "checks", title: "How Halley checks the models",
        body: <>
          <p>Lean {report.lean} checked <strong>{report.theorems} theorems</strong>. The project also replayed {count.toLocaleString("en-US")} recorded Rust contract steps against the models, including rejected operations. The checks matched for {report.replay.vault} vault calls, {report.replay.prices} price syncs and {report.replay.pool} pool steps.</p>
          <p>Nine more contract tests check status changes and administrator actions. Replay checks compare specific inputs. There is no machine-checked equivalence between the handwritten models and compiled contracts.</p>
          <p>To reproduce the model check from the repository at revision <code>{report.revision.slice(0, 7)}</code>, run <code>cd proofs &amp;&amp; ./check.sh</code>. The recorded run used {report.axioms.join(", ")}. The <a href="/lean-proofs.json">Lean source archive</a> is available without a wallet.</p>
        </>,
      },
      {
        id: "risks", title: "What can still go wrong?",
        body: <>
          <ul>
            <li><strong>Losses and liquidity.</strong> Collateral may fall in value. Junior holders can lose everything and be unable to exit. Senior holders can also take losses. USDC exit quotes depend on available exchange liquidity.</li>
            <li><strong>Price timing.</strong> A feed can be delayed or wrong. A holder who anticipates the next update can trade before it reaches the pool. A rise can reverse before settlement.</li>
            <li><strong>Issuers and bridges.</strong> The models assume exact token transfers. Issuers can restrict delivery or claw back assets. Cross-chain assets add source contract and message verification dependencies.</li>
            <li><strong>Administrative controls.</strong> The reserve administrator can pause minting, change an oracle configuration or confirm an eligible pending snapshot. Direct reserve redemptions and claims are independent of the mint pause.</li>
            <li><strong>Execution.</strong> The proofs exclude wallet signatures, allowances, minimum outputs, swaps, oracle accuracy, bridge verification, storage expiry and network resource limits.</li>
          </ul>
          <AppLink href="/#proofs">Explore the proofs</AppLink>
        </>,
      },
    ],
  },
  {
    slug: "glossary", label: "Glossary", title: "Glossary",
    description: "The terms you’ll see in a quote, a vault or a transaction receipt.",
    sections: [
      {
        id: "vaults", title: "Vaults and balances",
        body: <dl>
          <dt>Basket</dt><dd>The set of tokens backing one vault. A direct deposit includes every asset in the mix.</dd>
          <dt>Collateral</dt><dd>Assets held to back a position. For a tranche pool, the collateral is the vault’s wrapped token.</dd>
          <dt>NAV</dt><dd>Net asset value. The total dollar value of the assets backing a vault or pool at accepted prices.</dd>
          <dt>Rebase</dt><dd>A change to a displayed balance when the value per share changes. A rebase alone does not change your shares.</dd>
          <dt>Share</dt><dd>A unit of ownership. Your share count divided by the total share count gives your fraction of the pool.</dd>
          <dt>TVL</dt><dd>Total value locked. The app shows the <a href="/docs/vaults#tvl">value backing each reserve</a>.</dd>
        </dl>,
      },
      {
        id: "returns", title: "Returns and risk",
        body: <dl>
          <dt>APY</dt><dd>Annual percentage yield. See the <a href="/docs/apy">assumptions behind each estimate</a>.</dd>
          <dt>Coverage ratio</dt><dd>Pool value divided by the recorded senior claim. At 125%, there is $1.25 of backing for each $1 claimed by senior holders.</dd>
          <dt>Epoch</dt><dd>A settlement check on the tranche pool. A trade or a separate sync can trigger it.</dd>
          <dt>High-water mark</dt><dd>The wrapped-token price through which eligible senior growth has already been credited.</dd>
          <dt>Shortfall</dt><dd>A pool value below its senior claim. The junior side is worth zero and senior holders share the remaining value.</dd>
          <dt>Tranche</dt><dd>One of two claims on a pool. The <a href="/docs/tranches">senior and junior rules</a> determine how gains and losses are shared.</dd>
        </dl>,
      },
      {
        id: "trading", title: "Transactions and prices",
        body: <dl>
          <dt>Basis point (bp)</dt><dd>One hundredth of a percentage point. A tolerance of 50 basis points is 0.5%.</dd>
          <dt>Claim</dt><dd>A quantity of collateral owed to a recipient after a direct redemption could not deliver it. See <a href="/docs/troubleshooting#claims">how to collect it</a>.</dd>
          <dt>Faucet</dt><dd>A service or contract that supplies test tokens. XLM pays network fees and test USDC can fund a mint.</dd>
          <dt>Oracle</dt><dd>A source of timestamped prices. A vault sync checks these readings before accepting them.</dd>
          <dt>Slippage</dt><dd>The difference between a quoted trade and execution as prices change. The tolerance sets how far an order can move against you.</dd>
          <dt>Trustline</dt><dd>A Stellar account setting that allows the account to hold a particular issued asset.</dd>
          <dt>Zap</dt><dd>An order that bundles basket trades and vault actions into <a href="/docs/mint-and-redeem#usdc">one USDC transaction</a>.</dd>
        </dl>,
      },
    ],
  },
];
