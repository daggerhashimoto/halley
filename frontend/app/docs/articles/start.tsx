import { allWeatherVault, omnichainYieldVault, type VaultConfig } from "@/lib/vaults";
import { zapTargets } from "@/lib/model";
import { PositionMap } from "../figures";
import { AppLink, Note, Ticker } from "./shared";
import type { Article } from "./types";

const names = { eUSD: "Reserve", weUSD: "Wrapped", sUSD: "Senior", xBASKET: "Junior" };

function Basket({ vault }: { vault: VaultConfig }) {
  return <table aria-label={vault.name + " starting basket"}>
    <thead><tr><th>Asset</th><th>Exposure</th><th>Weight</th></tr></thead>
    <tbody>{vault.reference.assets.map(({ symbol, targetBps }) =>
      <tr key={symbol}>
        <th scope="row"><Ticker symbol={symbol} asset /></th>
        <td>{vault.assets[symbol].name}</td>
        <td>{targetBps / 100}%</td>
      </tr>)}</tbody>
  </table>;
}

export const gettingStarted: Article[] = [
  {
    slug: "", label: "Overview", title: "How Halley works",
    description: "Each Halley vault holds a basket of assets on Stellar Testnet. Choose one of four tokens to decide how you share in the basket’s gains and losses.",
    illustration: <PositionMap />,
    sections: [
      {
        id: "vaults", title: "What backs each vault?",
        body: <>
          <p><a href="/docs/vaults#all-weather">All-Weather</a> combines corporate credit, US and Mexican government bills, and gold. <a href="/docs/vaults#omnichain-yield">Omnichain Yield</a> combines GPU financing, perpetual futures funding, institutional lending and corporate credit.</p>
          <p>Minting a reserve token adds assets to one basket. Redeeming it takes out your share of that same basket. You can use USDC for either trade and let Halley handle the swaps.</p>
          <p><a href="/docs/vaults#yield">Where does yield come from?</a></p>
          <Note>Halley runs on <strong>Stellar Testnet</strong>. The tokens are for practice. They have no real monetary value and pay no real yield.</Note>
        </>,
      },
      {
        id: "positions", title: "Four ways to hold one basket",
        terms: [...Object.values(allWeatherVault.tokens), ...Object.values(omnichainYieldVault.tokens)].join(" "),
        body: <>
          <p>The first two tokens give you the same exposure in different units. The other two split gains and losses between holders of a separate pool within the vault.</p>
          <table aria-label="Positions by vault">
            <thead><tr><th>Position</th><th>All-Weather</th><th>Omnichain Yield</th></tr></thead>
            <tbody>{zapTargets.map(token => <tr key={token}>
              <th scope="row">{names[token]}</th>
              <td><Ticker symbol={allWeatherVault.tokens[token]} /></td>
              <td><Ticker symbol={omnichainYieldVault.tokens[token]} /></td>
            </tr>)}</tbody>
          </table>
          <p><a href="/docs/tokens#reserve">Reserve</a> balances rise and fall with the basket. <a href="/docs/tokens#wrapped">Wrapped</a> balances stay fixed while each token changes in value. Wrapping earns no additional return.</p>
          <p><a href="/docs/tranches#senior">Senior</a> holders have first claim on the pool and receive part of its growth. <a href="/docs/tranches#junior">Junior</a> holders get what remains and absorb losses first. They can lose their entire position. If losses go further, senior holders lose value too.</p>
        </>,
      },
      {
        id: "example", title: "If the basket falls 10%",
        body: <>
          <p>Imagine a $125 pool with $100 owed to senior holders and $25 left for junior holders. A 10% drop takes $12.50 out of the pool.</p>
          <p>The senior side still has $100. The junior side now has $12.50, a <strong>50% loss</strong>. Someone tracking the same basket directly with a reserve or wrapped token would be down 10%.</p>
          <p><a href="/docs/tranches#example">Change the size of the move</a> to see when the senior side starts losing value and how the two vaults divide gains.</p>
        </>,
      },
      {
        id: "try", title: "Try Halley on Testnet",
        body: <>
          <p>You can <a href="/">compare the vaults</a>, <a href="/#tranches">explore the tranches</a>, or run a <a href="/#simulator">local simulation</a> without a wallet. To try a full round trip with test USDC, follow <a href="/docs/quickstart">your first mint</a>.</p>
        </>,
      },
    ],
  },
  {
    slug: "quickstart", label: "Your first mint", title: "Your first mint",
    description: "Use 50 test USDC to mint eUSD in All-Weather, find your new position and redeem it. You can complete the same steps with hyUSD in Omnichain Yield.",
    sections: [
      {
        id: "wallet", title: "Connect a Testnet wallet",
        aliases: ["wallet", "connect", "Freighter", "browser wallet"],
        body: <>
          <p>Open <a href="/?vault=all-weather">All-Weather</a> and select <strong>Connect wallet</strong>. Choose one of the two options.</p>
          <ul>
            <li><strong>Browser wallet</strong> creates a Testnet account in this browser and requests XLM to pay network fees. You can use it without an extension.</li>
            <li><strong>Varial (Freighter)</strong> uses the account in your extension. Switch it to Test Net. If the account needs XLM, <strong>Get XLM and connect</strong> sends your public address to Stellar’s Friendbot.</li>
          </ul>
          <Note>The browser wallet keeps an unencrypted key in this browser. Anyone with access to the browser can use it. Disconnecting keeps the key here. Clearing site data deletes it. Never send real funds.</Note>
        </>,
      },
      {
        id: "fund", title: "Request test USDC",
        aliases: ["faucet", "USDC faucet", "test tokens", "get USDC"],
        body: <>
          <p>Choose <strong>Mint</strong> and <strong>USDC</strong>. With an empty USDC balance, select <strong>Request 1,000 USDC</strong>. Review the request, approve it and wait for the receipt to say <strong>Confirmed</strong>.</p>
          <p>This request funds the wallet. You still need to mint a position. If you already have test USDC, skip the request. Both vaults use the same USDC balance.</p>
        </>,
      },
      {
        id: "mint", title: "Mint eUSD with 50 USDC",
        body: <>
          <ol>
            <li>Enter <strong>50</strong> under <strong>Pay up to</strong> and select <strong>eUSD</strong>. The quote shows the estimated amount you’ll receive.</li>
            <li>Expand <strong>Route and slippage</strong> to see the swaps and spending limit. The quote can be less than 50 eUSD because the route buys four assets at their pool prices.</li>
            <li>Select <strong>Review mint</strong>. Check the vault, token, maximum spend and output. Approve the transaction in the wallet you connected.</li>
            <li>Wait for confirmation. You can minimize the receipt and reopen it from <strong>Activity</strong>. If the result is uncertain, <a href="/docs/troubleshooting#confirmation">check the original transaction</a> before trying again.</li>
          </ol>
        </>,
      },
      {
        id: "redeem", title: "Check your position and redeem",
        aliases: ["withdraw", "withdrawal", "cash out"],
        body: <>
          <p>In <a href="/#portfolio">Portfolio</a>, find eUSD under All-Weather. The value of your position excludes unspent USDC. A later price update can change your eUSD balance even if you make no more trades.</p>
          <p>Go back to the vault, choose <strong>Redeem</strong>, receive <strong>USDC</strong> and select eUSD. Enter an amount, check the minimum USDC you’ll receive, then choose <strong>Review redemption</strong>. Approve and check the receipt. The two sets of swaps can make the return smaller than your original spend.</p>
          <AppLink href="/?vault=all-weather">Open All-Weather</AppLink>
        </>,
      },
    ],
  },
  {
    slug: "vaults", label: "Vaults & assets", title: "Vaults and their assets",
    description: "Each vault holds four tokens. Its launch weights show how the basket started. The app shows current weights, which move as the assets change in value.",
    sections: [
      {
        id: "all-weather", title: "All-Weather",
        terms: allWeatherVault.symbols.join(" "),
        body: <>
          <p>Over half of the starting basket tracks highly rated slices of pooled corporate loans, called collateralized loan obligations (CLOs). The other three assets add exposure to interest rates, the Mexican peso and gold.</p>
          <Basket vault={allWeatherVault} />
          <p>All four assets are test tokens. The initial prices came from a RedStone snapshot. The Testnet price feed is editable, so a displayed price can differ from a current market price.</p>
          <p>At the starting weights, a 5% fall in CETES alone would lower the whole basket by about 0.6%. A 5% fall in deJAAA would lower it by 2.75%. A large move may trigger a <a href="/docs/prices#hold">price hold</a> before the app reflects it.</p>
          <AppLink href="/?vault=all-weather">Open All-Weather</AppLink>
        </>,
      },
      {
        id: "omnichain-yield", title: "Omnichain Yield",
        terms: omnichainYieldVault.symbols.join(" "),
        body: <>
          <p>Three assets represent shares in test vaults on Arbitrum Sepolia. Their models track USD.AI credit for GPU infrastructure, Ethena’s perpetual futures funding and Maple’s institutional loans. The fourth asset, deJAAA, is native to Stellar.</p>
          <Basket vault={omnichainYieldVault} />
          <p>The three bridged assets start at 80% of the basket. A delayed rate message can affect prices even while the Stellar contracts are available. Read <a href="/docs/omnichain">how the shares and rates travel</a>.</p>
          <p>The app uses Stellar Testnet for your order. You can mint with test USDC without an EVM wallet or a separate bridge transaction. This vault has no starter basket faucet.</p>
          <AppLink href="/?vault=omnichain-yield">Open Omnichain Yield</AppLink>
        </>,
      },
      {
        id: "yield", title: "Where does yield come from?",
        aliases: ["yield", "interest", "returns", "yield sources"],
        body: <>
          <p>A gain starts with the assets in the basket. Halley reflects changes in their value when the vault <a href="/docs/prices#status">accepts new prices</a>. The APY shown on a vault card never sets the rate of a payout.</p>
          <p>In <strong>All-Weather</strong>, the loan and bill positions model interest income and changes in market prices. The peso also affects the dollar value of CETES. A weaker peso can offset interest earned on those bills. Gold contributes through its price change.</p>
          <p>In <strong>Omnichain Yield</strong>, the credit positions model payments from borrowers. The Ethena position models funding payments between traders in perpetual futures. These rates can change direction. The <a href="/docs/omnichain#recorded-update">recorded Testnet example</a> shows how a change reaches the basket.</p>
          <p>Both vaults use test tokens. There is no separate interest payment to collect. A gain can show up as more reserve units, a higher wrapped price, or a change in the value of the <a href="/docs/tranches">senior and junior positions</a>.</p>
        </>,
      },
      {
        id: "tvl", title: "TVL, prices and weights",
        body: <>
          <p><strong>Total value locked (TVL)</strong> is the value backing a vault’s outstanding shares at its last accepted prices. Halley calculates each asset’s value by multiplying its available quantity by its accepted price. It sets aside tokens owed for outstanding claims first.</p>
          <p>The sum is the reserve’s net asset value (NAV). An asset worth $25,000 in a $50,000 reserve has a 50% weight. Deposits and redemptions follow the current quantities of all assets, so they don’t reset weights to the launch mix.</p>
          <p>Wrapped and tranche tokens represent claims on that same backing. Adding their value to TVL would count assets twice. The <a href="/docs/apy">APY estimate</a> uses a separate set of assumptions.</p>
        </>,
      },
    ],
  },
];
