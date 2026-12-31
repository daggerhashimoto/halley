import { useEffect, useState } from "react";
import { type Action, type Balances, type FollowUp, type Protocol, type TradeContext, type Wallet } from "@/lib/model";
import { tokenLabel, type VaultConfig } from "@/lib/vaults";
import { assetsFor, dollarValue, formatUnits, quantity, SHARES, sharesFor, shortId, USD, wrapOutput } from "@/lib/units";
import { syncExplanationFor } from "@/lib/simulation";
import { epochExplanationFor, riskMintToken } from "@/lib/risk";
import { RiskMintReview } from "./risk-confirmation";
import { PositionSeal } from "./vault-positions";
import { Optical } from "./optical";
import { useVault } from "./vault-context";
import { Breakdown, Pair, PrecisionToggle } from "./instruments";
import { Coin, Icon, Panel, Primary } from "./ui";
import { RebaseImpact } from "./simulation-results";
import { PriceMoves } from "./price-limits";

export type Order = {
  action: Action;
  label: string;
  wallet: Wallet;
  vault: Protocol;
  balances: Balances;
  after?: () => void;
  next?: FollowUp;
};

function namesFor(cfg: VaultConfig): Record<Action["method"], string> {
  const { sUSD, xBASKET } = cfg.tokens;
  return {
    mint_shares: "mint", redeem_shares: "redemption", redeem_all: "redemption", redeem_amount: "redemption",
    wrap_amount: "wrap", wrap_shares: "wrap", unwrap: "unwrap", mint_basket_pack: "starter basket",
    faucet_usdc: "USDC request", zap_in: "mint with USDC", zap_out: "redemption to USDC",
    transfer: "transfer", claim: "claim", sync_rebase: "price sync", sync_epoch: "epoch sync",
    move_asset: "price move", demo_reset: "reset",
    mint_senior: `${sUSD} mint`, mint_junior: `${xBASKET} mint`, redeem_senior: `${sUSD} redemption`, redeem_junior: `${xBASKET} redemption`,
  };
}

function Summary({ order, exact }: { order: Order; exact: boolean }) {
  const cfg = useVault();
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  const t = (tok: string) => tokenLabel(cfg, tok);
  const fmt = exact ? formatUnits : quantity;
  const { action, balances, vault } = order;
  if ("limits" in action) {
    const mint = action.method === "mint_shares";
    const shares = action.method === "redeem_all" ? balances.shares :
      action.method === "redeem_amount" ? sharesFor(action.amount, vault, "redeem", balances) : action.amount;
    return <>
      <div className="order-hero"><Coin symbol="eUSD" size={46} />
        <div>{fmt(assetsFor(shares, vault))} {eUSD}<small>{fmt(shares, SHARES)} shares {mint ? "to mint" : "to redeem"}</small></div>
      </div>
      <Breakdown exact={exact} amounts={action.limits} vault={vault} label={mint ? "Max. deposit" : "Min. return"} />
      <p className="help">{mint ? "Deposits round up. Minting stops if any amount exceeds its limit." :
        "If a token can’t be delivered, you can claim it in Portfolio."} A rebase can change your {eUSD} balance.</p>
    </>;
  }
  if ("minimum" in action) {
    const mint = action.method.startsWith("mint");
    const roleUnit = action.method.endsWith("senior") ? "sUSD shares" : "xBASKET";
    const unit = t(roleUnit);
    const amount = fmt(action.amount, SHARES);
    return <>
      <div className="order-hero position-review"><Coin symbol={mint ? "weUSD" : roleUnit} size={46} />
        <div><span style={{ fontSize: "clamp(16px, " + 160 / amount.length + "cqw, 1em)" }}>{amount}</span> {mint ? weUSD : unit}
          <small>{mint ? "Deposit" : "Redeem"}</small>
        </div>
      </div>
      <Pair label="Minimum return">{fmt(action.minimum, SHARES)} {mint ? unit : weUSD}</Pair>
      {action.estimatedValue !== undefined && <Pair label={mint ? "Estimated position value" : "Estimated value"}>
        ≈ {dollarValue(action.estimatedValue)}
      </Pair>}
      <details className="more"><summary>Receive in your wallet</summary>
        <p className="address-text">{order.wallet.address}</p>
      </details>
      <p className="help">{!mint ? `You’ll receive ${weUSD}. You can keep it or unwrap it in a separate transaction.` :
        roleUnit === "xBASKET" ? `${xBASKET} takes losses first. You can lose your entire deposit. Withdrawals can pause.` :
        `${sUSD} can lose value once ${xBASKET} runs out. You can lose your entire deposit.`}</p>
    </>;
  }
  if ("bps" in action) return <>
    <Pair label={action.asset}>
      {action.bps < 0 ? "−" : "+"}{fmt(BigInt(Math.abs(action.bps)), 2)}%
    </Pair>
    <Pair label="Size">{Math.abs(action.bps).toLocaleString("en-US")} {Math.abs(action.bps) === 1 ? "basis point" : "basis points"}</Pair>
    {action.estimatedBreaches && <PriceMoves estimate moves={action.estimatedBreaches} />}
    <p className="warning">This changes the feed for everyone on Testnet. A separate sync updates balances and can pause Tranches deposits and {xBASKET} withdrawals.</p>
  </>;
  switch (action.method) {
    case "faucet_usdc":
      return <>
        <div className="order-hero"><Coin symbol="USDC" size={46} />
          <div>{fmt(action.amount, USD)} USDC<small>From the Stellar Testnet faucet</small></div>
        </div>
        <p className="help">Use this USDC to mint {eUSD}, {weUSD}, {sUSD} or {xBASKET}.</p>
      </>;
    case "zap_in": {
      const unit = action.target === "sUSD" ? sUSD + " shares" : t(action.target);
      const outAmt = action.target === "eUSD"
        ? fmt(assetsFor(action.sharesOut, vault), USD)
        : fmt(action.quotedTargetOut, SHARES);
      return <>
        <div className="order-hero"><Coin symbol={action.target} size={46} />
          <div>≈ {outAmt} {unit}<small>Pay ≈ {fmt(action.quotedUsdcIn, USD)} USDC in 1 transaction</small></div>
        </div>
        <Pair label="Maximum USDC budget">{fmt(action.maxUsdcIn, USD)} USDC</Pair>
        {action.target === "eUSD" ? exact && <Pair label="Vault shares to mint">{fmt(action.sharesOut, SHARES)}</Pair> :
          <Pair label="Minimum return">{fmt(action.minTargetOut, SHARES)} {unit}</Pair>}
        <div className="result-basket">
          <h3>How your USDC is spent</h3>
          {cfg.symbols.map((s, i) => <Pair key={s} label={<span className="token-name"><Coin symbol={s} size={22} />{s}</span>}>
            {fmt(action.quotedUsdcPerLeg[i], USD)} USDC
          </Pair>)}
        </div>
        <p className="help">Any unused USDC returns to your wallet.{action.target === "xBASKET" ? ` ${xBASKET} absorbs losses first. You can lose your entire deposit.` : action.target === "sUSD" ? ` ${sUSD} can lose value once ${xBASKET} runs out.` : action.target === "eUSD" ? ` Your ${eUSD} balance follows the basket’s value.` : ""}</p>
      </>;
    }
    case "zap_out": {
      const unit = action.source === "sUSD" ? sUSD + " shares" : t(action.source);
      const amount = action.source === "eUSD" ? fmt(assetsFor(action.amountIn, vault), USD) : fmt(action.amountIn, SHARES);
      return <>
        <div className="order-hero"><Coin symbol="USDC" size={46} />
          <div>≈ {fmt(action.quotedUsdcOut, USD)} USDC<small>Redeem {amount} {unit}</small></div>
        </div>
        {exact && action.source === "eUSD" && <Pair label="Vault shares to redeem">{fmt(action.amountIn, SHARES)}</Pair>}
        <Pair label="Minimum USDC received">{fmt(action.minUsdcOut, USD)} USDC</Pair>
        <div className="result-basket">
          <h3>Where your USDC comes from</h3>
          {cfg.symbols.map((s, i) => <Pair key={s} label={<span className="token-name"><Coin symbol={s} size={22} />{s}</span>}>
            {fmt(action.quotedUsdcPerLeg[i], USD)} USDC
          </Pair>)}
        </div>
        <p className="help">The vault exchanges your share of the basket for USDC in one transaction. If any swap fails, you keep your tokens.</p>
      </>;
    }
    case "mint_basket_pack":
      return <>
        <p>You’ll receive {action.multiplier === 1 ? "one starter basket" : action.multiplier + " starter baskets"} in your wallet. Each basket includes all {cfg.symbols.length} tokens needed to mint {eUSD}.</p>
        <Breakdown exact={exact} amounts={vault.pack.map(n => n * BigInt(action.multiplier))} vault={vault} label="Basket value" />
      </>;
    case "wrap_amount":
    case "wrap_shares":
    case "unwrap": {
      const unwrap = action.method === "unwrap";
      const shares = action.method === "wrap_amount" ? sharesFor(action.amount, vault, "wrap", balances) : action.amount;
      const unit = unwrap ? weUSD : action.method === "wrap_amount" ? eUSD : eUSD + " shares";
      return <>
        <div className="order-hero wrap-review"><Coin symbol={unwrap ? "eUSD" : "weUSD"} size={46} />
          <div>{wrapOutput(shares, vault, unwrap, exact, cfg.tokens)}
            <small>{unwrap ? "Unwrap" : "Wrap"} {fmt(action.amount, action.method === "wrap_amount" ? USD : SHARES)} {unit}</small>
          </div>
        </div>
        <Pair label="Exchange rate">1 {weUSD} ≈ {fmt(vault.rate)} {eUSD}</Pair>
        {exact && <Pair label={unwrap ? "Shares returned" : "Shares wrapped"}>{fmt(shares, SHARES)}</Pair>}
        <p className="help">{action.method === "wrap_amount" && assetsFor(shares, vault) !== action.amount &&
          `Rounding can leave a small amount of ${eUSD} in your wallet. `}
          {unwrap ? `Your ${eUSD} balance will follow the basket.` : `Your ${weUSD} token count will stay fixed.`}
          {" "}The final {eUSD} value uses the rate when the transaction runs.</p>
      </>;
    }
    case "transfer":
    case "claim": {
      const token = action.method === "transfer" ? action.token : action.asset;
      const shown = t(token);
      const amount = action.method === "transfer" ? action.amount : balances.claims[cfg.symbols.indexOf(action.asset)];
      return <>
        <div className="order-hero"><Coin symbol={token} size={46} />
          <div>{action.method === "claim" ? fmt(amount, cfg.assets[action.asset].decimals) : formatUnits(amount, token === "weUSD" ? SHARES : USD)} {shown}<small>{action.method === "claim" && action.to === order.wallet.address ? "Claim to your wallet" : "Send to"}</small></div>
        </div>
        <p className="address-text">{action.to}</p>
        <p className="help">{action.method === "claim" && action.to === order.wallet.address ?
          "This returns the full unclaimed amount of " + shown + " to your connected wallet." :
          "Check the full recipient address. You can’t reverse this transfer."}</p>
      </>;
    }
    case "sync_rebase":
      return <><Pair label="Sync preview">{action.preview}</Pair>
        <p className="help">{vault.status === "Live" ? syncExplanationFor(cfg)[action.preview] :
          action.preview === "Applied" ? "This sync would restore live prices. The pool still checks its backing for each trade." :
          `This sync would leave Tranches deposits and ${xBASKET} withdrawals on hold.`}</p>
        {action.rebase && <RebaseImpact rebase={action.rebase} balances={balances} exact={exact} />}
        <p className="warning">This sync affects the shared Testnet vault. Accepted changes affect every {eUSD} balance and the price of {weUSD}. The vault checks the latest readings again when the transaction runs.</p></>;
    case "sync_epoch":
      return <>
        <Pair label="Epoch preview">{action.preview}</Pair>
        <Pair label={`Projected value of all ${sUSD}`}>{dollarValue(action.claim)}</Pair>
        <p className="help">{epochExplanationFor(cfg)[action.preview]}</p>
        <p className="warning">This settles the shared pool at the current {weUSD} rate for all {sUSD} and {xBASKET} holders.</p></>;
    case "demo_reset":
      return <p className="warning">Remove all simulated price changes from this shared Testnet feed. The vault keeps its current prices until the next sync. A large move back can trigger a price hold.</p>;
  }
}

export function currentOrder(order: Order, context: TradeContext) {
  const { config: cfg, wallet, balances, vault } = context;
  if ("deadline" in order.action && Number(order.action.deadline) * 1000 <= Date.now()) return false;
  if (!balances || !wallet || context.loadError || order.wallet.address !== wallet.address ||
    order.wallet.kind !== wallet.kind || balances.address !== wallet.address ||
    order.vault.vaultId !== vault.vaultId) return false;
  if (order.action.method === "sync_rebase") {
    const before = order.vault.pending, now = vault.pending;
    if (before?.tripped_at !== now?.tripped_at || before?.new_nav !== now?.new_nav ||
      before?.partial !== now?.partial || (before && now && cfg.symbols.some((_, i) =>
        before.prices[i] !== now.prices[i] || before.obs_ts[i] !== now.obs_ts[i]))) return false;
  }
  return vault.totalShares === order.vault.totalShares && vault.supply === order.vault.supply &&
    vault.status === order.vault.status && vault.mintPaused === order.vault.mintPaused &&
    balances.shares === order.balances.shares && balances.wrapped === order.balances.wrapped &&
    balances.eusd === order.balances.eusd && balances.usdc === order.balances.usdc && cfg.symbols.every((_, i) =>
      vault.basket[i].price_usd === order.vault.basket[i].price_usd &&
      vault.basket[i].pool_balance === order.vault.basket[i].pool_balance &&
      vault.pack[i] === order.vault.pack[i] && balances.collateral[i] === order.balances.collateral[i] &&
      balances.claims[i] === order.balances.claims[i]);
}

export function Review({ order, context, confirm, close }: {
  order: Order; context: TradeContext; confirm: () => void; close: () => void;
}) {
  const cfg = useVault();
  const names = namesFor(cfg);
  const [exact, setExact] = useState(false);
  const { action } = order;
  const hasAmounts = "limits" in action || "minimum" in action || (action.method === "sync_rebase" && !!action.rebase) ||
    ["claim", "wrap_amount", "wrap_shares", "unwrap", "mint_basket_pack", "faucet_usdc", "zap_in", "zap_out"].includes(action.method);
  const position = action.method === "zap_in" && riskMintToken(action);
  const title = position ? tokenLabel(cfg, position) + " mint" : names[order.action.method];
  const deadline = "deadline" in action ? Number(action.deadline) * 1000 : undefined;
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!deadline) return;
    const timer = setTimeout(() => setExpired(true), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);
  const current = currentOrder(order, context);
  const contents = <>
    {position && action.method === "zap_in" ? <RiskMintReview action={action} token={position} exact={exact} /> :
      <Summary order={order} exact={exact} />}
    {hasAmounts && <PrecisionToggle exact={exact} setExact={setExact} />}
    <div className="signer">
      <Icon name="wallet" />
      <span>{action.method !== "faucet_usdc" && cfg.name + " · "}{order.wallet.kind === "demo" ? "Browser wallet" : "Varial"} · <bdi>{shortId(order.wallet.address)}</bdi>
        <small>{order.wallet.kind === "demo" ? "Your browser signs on Stellar Testnet" : "Sign in Varial on Stellar Testnet"}</small>
      </span>
    </div>
    {current && !expired ? <Primary onClick={confirm} disabled={context.busy}>
      {position && order.wallet.kind === "freighter" ? "Continue to Varial" : "Confirm " + title} <Icon name="arrow" />
    </Primary> : <>
      <p role="alert" className="warning">{expired ? "This quote expired. Check the latest amounts before signing." :
        "The vault or your balance changed. Check the latest amounts before signing."}</p>
      <button className="secondary large" onClick={close}>Back to latest amounts</button>
    </>}
  </>;
  const illustration = position && <div className="rs-review-art" aria-hidden="true">
    <Optical scene="vault" />
    <PositionSeal token={position} />
  </div>;
  return <Panel title={"Review " + title} close={close} illustration={illustration}>
    {position ? <div className="rs-confirm rs-review" data-symbol={position}>{contents}</div> : contents}
  </Panel>;
}
