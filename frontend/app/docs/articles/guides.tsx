import { AppLink, Note } from "./shared";
import type { Article } from "./types";

export const usingHalley: Article[] = [
  {
    slug: "mint-and-redeem", label: "Mint & redeem", title: "Mint and redeem",
    description: "Minting creates a position. Redeeming gives up that position for assets. The route you choose determines which tokens change hands and which limits apply.",
    sections: [
      {
        id: "usdc", title: "Using USDC",
        aliases: ["deposit", "buy", "sell", "USDC route", "zap"],
        body: <>
          <p>In either vault, choose <strong>Mint</strong> or <strong>Redeem</strong>, then select <strong>USDC</strong>. All four positions support this route. The router, called <code>BasketZapper</code>, performs the whole trade in one Stellar transaction.</p>
          <ol>
            <li><strong>Buy the basket.</strong> For a mint, the app finds a share amount that fits within your USDC budget. The router buys the exact quantities required by the vault across four exchange pools.</li>
            <li><strong>Create the position.</strong> The router deposits the basket for reserve shares. It can also wrap the shares and, if you chose a tranche, deposit the wrapped tokens into its pool.</li>
            <li><strong>Receive the result.</strong> The router sends your position and any unused USDC to your wallet. You don’t need to hold the intermediate tokens.</li>
          </ol>
          <p>To redeem, the router reverses those steps. It unwinds your position, sells each basket asset and returns USDC. If any swap fails, a limit fails or a basket transfer would leave a claim at the router, the entire trade rolls back. A network fee may still apply.</p>
        </>,
      },
      {
        id: "slippage", title: "Quotes, fees and slippage",
        body: <>
          <p>The vault’s accepted prices value your position. Exchange pools set the price of the swaps. Their prices, fees and the effect of your order size explain why the USDC quote can differ from your portfolio value.</p>
          <p>Expand <strong>Route and slippage</strong>. Halley offers 0.5%, 1% and 2% tolerances. A larger tolerance allows a worse price before the trade stops. It does not add a fee by itself.</p>
          <ul>
            <li><strong>On a mint</strong>, the spending cap includes room for price changes. The router enforces limits on each swap and the total spend. You never authorize more USDC than the maximum shown on review.</li>
            <li><strong>On a redemption</strong>, the quote sets a minimum payout. With a quote of 100 USDC and 0.5% tolerance, the total must reach at least 99.50 USDC. Each individual swap must also pass its limit.</li>
          </ul>
          <p>Testnet routes use SushiV3 and Aquarius pool interfaces. The configured pool fees are 0.05% for the SushiV3 routes and 0.10% for CETES on Aquarius. Stellar charges network fees in XLM. Direct basket trades skip the swap step.</p>
        </>,
      },
      {
        id: "basket", title: "Using the basket directly",
        body: <>
          <p>Choose <strong>Basket</strong> to mint reserve tokens using all four underlying assets. In All-Weather, <strong>Get starter basket</strong> supplies a pack of test assets. For Omnichain Yield you need to hold the four assets already, or use the USDC route.</p>
          <p>Specify a reserve amount or an exact number of shares. The scarcest asset relative to the required mix limits the mint. Review the maximum quantity of each asset you are willing to deposit.</p>
          <p>For a direct redemption, review the minimum quantities you’ll receive. The vault returns the underlying tokens in proportion to your shares. If an asset can’t be delivered, the vault can set it aside as a <a href="/docs/troubleshooting#claims">claim</a> while paying the other assets.</p>
        </>,
      },
      {
        id: "wrap", title: "Wrap, unwrap and exit a tranche",
        body: <>
          <p>Choose <strong>Wrap</strong> to turn eUSD into weUSD or hyUSD into hYIELD. Reverse the direction to unwrap. The exchange rate shows how many reserve units one wrapped token represents. <a href="/docs/tokens#wrapped">See a worked conversion</a>.</p>
          <p>In <a href="/#tranches">Tranches</a>, choose a position to enter or exit directly with that vault’s wrapped token. A direct senior or junior redemption returns wrapped tokens. To receive the basket, unwrap next and redeem the reserve shares. Each direct step requires its own confirmation.</p>
          <p>You can also redeem straight to USDC. Both routes obey the same <a href="/docs/tranches#coverage">coverage restrictions</a>. Switching routes cannot bypass a paused junior exit.</p>
        </>,
      },
    ],
  },
  {
    slug: "portfolio", label: "Portfolio & receipts", title: "Portfolio and receipts",
    description: "Portfolio combines your positions across both vaults. Each receipt records one action. These views answer different questions about where your tokens are and how their value changed.",
    sections: [
      {
        id: "total", title: "What the total includes",
        aliases: ["positions", "portfolio value"],
        body: <>
          <p>Open <a href="/#portfolio">Portfolio</a> and connect the wallet used to mint. <strong>Value of your positions</strong> adds the reserve, wrapped, senior and junior positions in both vaults at their last accepted valuations.</p>
          <p>The app counts a wrapped position once. It keeps USDC, loose basket tokens and pending claims separate. For example, $40 of eUSD, $60 of hYIELD and 20 unspent USDC give a $100 position total.</p>
          <p>Open a position to see its balance and available actions. If a vault is unavailable or the prices changed while balances loaded, the combined total can be blank. Choose <strong>Refresh balances</strong> to request a consistent reading.</p>
        </>,
      },
      {
        id: "performance", title: "Reading performance",
        body: <>
          <p>Under <strong>By vault</strong>, choose 24h, 7d or 30d and open a performance figure to see its calculation. Halley uses the available history for that wallet and vault. This browser can retain up to 30 days.</p>
          <p className="docs-formula">Gain = ending value − starting value − deposits + withdrawals</p>
          <p>Suppose you start with $80, add $40, take out $10 and finish at $115. Your gain is $5. Transfers count at their value when they occurred. Wrapping preserves exposure.</p>
          <p>The percentage combines returns between deposits, withdrawals and transfers. The chart uses vault prices and pool settlements and excludes swap costs and network fees. A shorter history or missing records can limit the period shown. <a href="/docs/apy">Estimated APY</a> is a separate projection.</p>
        </>,
      },
      {
        id: "receipts", title: "Follow a transaction",
        body: <>
          <p>Halley checks the transaction, asks for a signature and submits the signed transaction to Stellar. <strong>Waiting for confirmation</strong> means the result is still pending. Minimizing a receipt keeps the transaction in progress.</p>
          <p>Open <strong>Activity</strong> from the header or Portfolio. Choose the relevant vault and open a receipt. Expand <strong>Transaction details</strong> to check the network, time and transaction hash. The Stellar Expert link opens the public record.</p>
          <p>Activity keeps the last 30 transactions per vault for this wallet in this browser. A different device may have no local receipts for the same address. If confirmation is missing, <a href="/docs/troubleshooting#confirmation">check the hash before repeating the trade</a>.</p>
          <AppLink href="/#portfolio">Open Portfolio</AppLink>
        </>,
      },
    ],
  },
  {
    slug: "simulator", label: "Simulator", title: "Using the simulator",
    description: "See how a price change affects one vault and its four positions. Local preview is private. A signed action in Shared Testnet can affect everyone using the test vaults.",
    sections: [
      {
        id: "local", title: "Try a local price move",
        body: <>
          <ol>
            <li>Open the <strong>Proofs</strong> menu and select <a href="/#simulator">Simulator</a>. Pick a vault and stay on <strong>Local preview</strong>. Choose a preset or adjust the market move.</li>
            <li>Change the example amount or select <strong>Use my wallet</strong> to preview your current holdings. Neither choice sends a transaction.</li>
            <li>In example mode, choose <strong>Compare four tokens</strong>. The same starting amount goes into each position independently. Read the results as alternatives.</li>
          </ol>
          <p>A 10% fall in one asset worth 25% of the basket translates to a 2.5% fall in the basket if everything else stays level. The junior side can move much further because it takes the first loss on the entire pool.</p>
          <p>The local comparison assumes prices are accepted, nobody trades and the next settlement has yet to take place. An increase can appear on the junior side until the pool credits eligible senior gains. Check the order preview to see actual trading limits.</p>
        </>,
      },
      {
        id: "shared", title: "Shared Testnet changes",
        body: <>
          <Note>Use Local preview to experiment privately. A confirmed shared price edit or sync changes public Testnet state and can affect other people’s balances or access to trades.</Note>
          <p><strong>Shared Testnet</strong> shows the current oracle readings and the expected outcome of a sync. Checking the preview is read-only. Three different actions can follow.</p>
          <ul>
            <li><strong>Edit shared prices</strong> changes a simulated feed. All-Weather’s four assets use editable feeds. In Omnichain Yield only deJAAA is editable. Both vaults read the same deJAAA feed.</li>
            <li><strong>Review sync</strong> prepares a vault price update. The vault checks its limits when the transaction runs. It can accept the move, retain a stale price or hold the update for confirmation.</li>
            <li><strong>Settle the pool.</strong> With a live valuation, an epoch sync or a tranche trade applies eligible senior gains. This is separate from accepting a new basket price.</li>
          </ul>
          <p>Restoring a simulated price is another public edit. The old accepted prices remain until a new sync, and the move back can also trigger a hold. <a href="/docs/prices#hold">Read the confirmation rules</a>.</p>
        </>,
      },
      {
        id: "compare", title: "Compare the vaults",
        body: <>
          <p>The app simulator uses one vault’s current weights and pool at a time. Switch vaults to run another scenario. For the same percentage change and starting coverage in both vaults, use the <a href="/docs/tranches#example">side-by-side tranche example</a>.</p>
          <AppLink href="/?vault=omnichain-yield#simulator">Simulate Omnichain Yield</AppLink>
        </>,
      },
    ],
  },
  {
    slug: "troubleshooting", label: "Troubleshooting", title: "Troubleshooting",
    description: "Start with the transaction receipt and the vault’s status. A missing confirmation, a blocked transfer and a price hold each require a different next step.",
    sections: [
      {
        id: "confirmation", title: "Did my transaction go through?",
        aliases: ["transaction pending", "pending transaction", "transaction failed", "confirmation"],
        body: <>
          <p>Open <strong>Activity</strong> in the browser that submitted the transaction. Check the wallet, vault and time. If the receipt says <strong>Check confirmation</strong>, use <strong>Check again</strong> to look up the same hash. This does not submit another transaction.</p>
          <p>If the result is still unclear, follow the Stellar Expert link and refresh your balances. Avoid repeating the order while the first result is unknown. A failed trade can still consume a network fee.</p>
        </>,
      },
      {
        id: "claims", title: "Claim a missing basket token",
        body: <>
          <p>A direct redemption can succeed even if an issuer blocks a transfer or the destination lacks a required trustline. The vault records the undelivered amount for your address and removes it from the assets available to other holders.</p>
          <ol>
            <li>Open <strong>Review claim</strong> on the receipt or find the outstanding claim in <a href="/#portfolio">Portfolio</a>.</li>
            <li>Resolve the receiving restriction or choose <strong>Change address</strong>. Check that the Stellar account or contract can receive the asset. The entire amount for that asset goes to the address you choose.</li>
            <li>Review and approve each asset separately. Refresh Portfolio after confirmation.</li>
          </ol>
          <p>A claim reserves a quantity of the token, so its dollar value may move. If an issuer removes reserved tokens, later claims may lack backing. A failed USDC redemption rolls back instead of creating a claim for the router.</p>
        </>,
      },
      {
        id: "blocked", title: "Why is a trade unavailable?",
        aliases: ["order blocked", "blocked", "trade blocked", "cannot redeem"],
        body: <>
          <ul>
            <li><strong>Stale quote.</strong> Refresh and review a new quote. Prices, balances or pool limits can change while a review is open.</li>
            <li><strong>Price hold.</strong> A partial or held valuation blocks both tranche mints and junior exits. <a href="/docs/prices#actions">Check which actions remain open</a>.</li>
            <li><strong>Low coverage.</strong> A smaller senior mint or junior redemption may fit the remaining room. At or below the floor, those actions must wait for the pool to recover.</li>
            <li><strong>Zero junior value.</strong> Junior deposits and withdrawals need positive backing. A smaller order cannot fix a shortfall.</li>
            <li><strong>Insufficient assets.</strong> A direct mint needs all four tokens in the right proportions. Check the limiting token or choose USDC.</li>
          </ul>
        </>,
      },
      {
        id: "wallet", title: "Wallet or balances missing",
        body: <>
          <p>Verify that your extension is on Test Net and that the public address matches the original wallet. If the browser blocks storage, the browser wallet cannot keep its key. Use the same browser profile or connect a supported extension.</p>
          <p>When a network read fails, use <strong>Retry</strong> or <strong>Refresh balances</strong>. A missing balance during a failed read does not mean a position was redeemed. Clearing browser data can delete your local wallet and receipts.</p>
        </>,
      },
    ],
  },
];
