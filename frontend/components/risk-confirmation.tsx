import { useId, useState, type ReactNode } from "react";
import { type Action, type Receipt } from "@/lib/model";
import { tokenLabel } from "@/lib/vaults";
import { displayBound, positionAmount, type Position } from "@/lib/risk";
import { formatUnits, SHARES, shortId, USD } from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin, ExplorerLink, Icon } from "./ui";
import { Pair, PrecisionToggle, ReceiptAmount } from "./instruments";
import { PositionSeal } from "./vault-positions";
import { RiskSeal } from "./risk-positions";

function Purchases({ amounts, exact, review = false }: { amounts: bigint[]; exact: boolean; review?: boolean }) {
  const cfg = useVault();
  if (amounts.length !== cfg.symbols.length) return null;
  return <details className="receipt-fold rs-purchases" open={review || undefined}>
    <summary>How your USDC {review ? "is" : "was"} spent <Icon name="down" size={16} /></summary>
    <dl aria-label={review ? "Estimated basket purchases" : "Basket purchases"}>
      {cfg.symbols.map((asset, i) => <div key={asset}>
        <dt><Coin symbol={asset} size={26} />{asset}</dt>
        <dd>{exact ? formatUnits(amounts[i]) : positionAmount(amounts[i], USD)} USDC</dd>
      </div>)}
    </dl>
    {review && <p>All four purchases and your mint happen in one transaction.</p>}
  </details>;
}

export function RiskMintReview({ action, token, exact }: {
  action: Extract<Action, { method: "zap_in" }>; token: Position; exact: boolean;
}) {
  const cfg = useVault();
  const { sUSD, xBASKET } = cfg.tokens;
  const shown = tokenLabel(cfg, token);
  const [help, setHelp] = useState(false);
  const id = useId();
  const fmt = exact ? formatUnits : positionAmount;
  const senior = token === "sUSD";
  const maximum = exact ? formatUnits(action.maxUsdcIn) : displayBound(action.maxUsdcIn, USD, "max");
  const minimum = exact ? formatUnits(action.minTargetOut, SHARES) : displayBound(action.minTargetOut, SHARES, "min");
  return <>
    <div className="rs-legs">
      <div className="rs-leg">
        <Coin symbol="USDC" size={32} />
        <div className="rs-quote"><span>You pay</span><strong>≈ {fmt(action.quotedUsdcIn, USD)} <span>USDC</span></strong></div>
        <div className="rs-bound">At most<b>{maximum} USDC</b></div>
      </div>
      <Icon name="vertical" size={21} className="rs-connector" />
      <div className="rs-leg">
        <RiskSeal token={token} size={32} />
        <div className="rs-quote"><span>You receive</span><strong>≈ {fmt(action.quotedTargetOut, SHARES)} <span>{senior ? sUSD + " shares" : shown}
          {senior && <button type="button" className="icon-button" aria-label={`What are ${sUSD} shares?`}
            aria-expanded={help} aria-controls={id} onClick={() => setHelp(!help)}><Icon name="info" size={17} /></button>}
        </span></strong></div>
        <div className="rs-bound">At least<b>{minimum} {senior ? "shares" : shown}</b></div>
      </div>
    </div>
    {senior && <p id={id} hidden={!help}>Shares track your portion of the {sUSD} pool. Your share count stays the same as your {sUSD} balance changes.</p>}
    <p className="rs-return">Any unused USDC returns to your wallet.</p>
    <Purchases amounts={action.quotedUsdcPerLeg} exact={exact} review />
    <p className="rs-disclosure">{senior ? <><b>{xBASKET}</b> covers losses first. If losses exceed its value, you could lose some or all of your {sUSD}.</> :
      <><b>{xBASKET}</b> absorbs losses first. You could lose your entire deposit. Withdrawals can pause.</>}</p>
  </>;
}

export function RiskMintReceipt({ token, item, follow, time, wallet }: {
  token: Position; item: Receipt; follow?: ReactNode; time: ReactNode; wallet?: string;
}) {
  const cfg = useVault();
  const { weUSD, sUSD } = cfg.tokens;
  const shown = tokenLabel(cfg, token);
  const [exact, setExact] = useState(false);
  const { zap, hash, ledger, positionBefore, positionAfter } = item;
  const senior = token === "sUSD";
  const decimals = senior ? USD : SHARES;
  const fmt = exact ? formatUnits : positionAmount;
  const units = zap?.targetOut ?? item.returned?.[0];
  const nominal = senior ? item.nominal ?? item.minted : units;
  const amount = nominal ?? units;
  return <section className="rs-confirm rs-slip receipt" data-symbol={token}>
    <div className="rs-success receipt-title" role="status">
      <PositionSeal token={token} />
      <span className="receipt-action">Added to your wallet</span>
      <ReceiptAmount amount={amount !== undefined ? fmt(BigInt(amount), nominal === undefined ? SHARES : decimals) : undefined}
        unit={shown + (senior && nominal === undefined && units !== undefined ? " shares" : "")} />
      <div className="receipt-status"><strong className="good"><Icon name="check" size={17} />Mint confirmed</strong></div>
    </div>
    <dl className="rs-totals">
      {zap ? <>
        <div><dt>You spent</dt><dd><Coin symbol="USDC" size={22} />{fmt(BigInt(zap.usdc), USD)} USDC</dd></div>
        {zap.refunded !== undefined && <div><dt>Returned to you</dt><dd>{fmt(BigInt(zap.refunded), USD)} USDC</dd></div>}
      </> : item.input && <div><dt>You spent</dt><dd>{fmt(BigInt(item.input), SHARES)} {weUSD}</dd></div>}
      {positionBefore !== undefined && <div><dt>Previous balance</dt><dd>{fmt(BigInt(positionBefore), decimals)} {shown}</dd></div>}
      {positionAfter !== undefined && <div className="rs-new"><dt>New balance</dt><dd>{fmt(BigInt(positionAfter), decimals)} {shown}</dd></div>}
    </dl>
    {zap && <Purchases amounts={zap.perLeg.map(BigInt)} exact={exact} />}
    <details className="receipt-fold">
      <summary>Transaction details <Icon name="down" size={16} /></summary>
      <Pair label="Network">Stellar Testnet</Pair>
      <Pair label="Vault">{cfg.name}</Pair>
      {wallet && <Pair label="Wallet">{wallet}</Pair>}
      {senior && units && <>
        <Pair label="Shares minted">{fmt(BigInt(units), SHARES)} {sUSD} shares</Pair>
        <p>Your {sUSD} balance can change while your share count stays the same.</p>
      </>}
      <Pair label="Time">{time}</Pair>
      {ledger && <Pair label="Ledger">{ledger.toLocaleString("en-US")}</Pair>}
      {hash && <Pair label="Transaction"><ExplorerLink id={hash} type="tx">{shortId(hash)} · Stellar Expert</ExplorerLink></Pair>}
      <PrecisionToggle exact={exact} setExact={setExact} />
    </details>
    {follow}
  </section>;
}
