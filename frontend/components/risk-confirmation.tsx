import { useId, useState, type ReactNode } from "react";
import { symbols, type Action, type Receipt } from "@/lib/model";
import { displayBound, positionAmount, type Position } from "@/lib/risk";
import { formatUnits, SHARES, shortId, USD } from "@/lib/units";
import { Coin, ExplorerLink, Icon } from "./ui";
import { Pair, PrecisionToggle } from "./instruments";
import { RiskSeal } from "./risk-positions";

function Purchases({ amounts, exact, review = false }: { amounts: bigint[]; exact: boolean; review?: boolean }) {
  if (amounts.length !== symbols.length) return null;
  return <details className="receipt-fold rs-purchases" open={review || undefined}>
    <summary>How your USDC {review ? "is" : "was"} spent <Icon name="down" size={16} /></summary>
    <dl aria-label={review ? "Estimated basket purchases" : "Basket purchases"}>
      {symbols.map((asset, i) => <div key={asset}>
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
  const [help, setHelp] = useState(false);
  const id = useId();
  const fmt = exact ? formatUnits : positionAmount;
  const senior = token === "sUSD";
  const maximum = exact ? formatUnits(action.maxUsdcIn) : displayBound(action.maxUsdcIn, USD, "max");
  const minimum = exact ? formatUnits(action.minTargetOut, SHARES) : displayBound(action.minTargetOut, SHARES, "min");
  return <>
    <div className="rs-leg">
      <Coin symbol="USDC" size={40} />
      <div>You pay<strong>≈ {fmt(action.quotedUsdcIn, USD)} <span>USDC</span></strong></div>
      <div className="rs-bound">At most<b>{maximum} USDC</b></div>
    </div>
    <Icon name="vertical" size={21} className="rs-connector" />
    <div className="rs-leg">
      <RiskSeal token={token} size={40} />
      <div>You receive<strong>≈ {fmt(action.quotedTargetOut, SHARES)} <span>{senior ? "sUSD shares" : token}
        {senior && <button type="button" className="icon-button" aria-label="What are sUSD shares?"
          aria-expanded={help} aria-controls={id} onClick={() => setHelp(!help)}><Icon name="info" size={17} /></button>}
      </span></strong></div>
      <div className="rs-bound">At least<b>{minimum} {senior ? "shares" : token}</b></div>
    </div>
    {senior && <p id={id} hidden={!help}>Shares track your portion of the sUSD pool. Your share count stays the same as your sUSD balance changes.</p>}
    <p className="rs-return">Any unused USDC returns to your wallet.</p>
    <Purchases amounts={action.quotedUsdcPerLeg} exact={exact} review />
    <p className="rs-disclosure">{senior ? <><b>xBASKET</b> covers losses first. If losses exceed its value, you could lose some or all of your sUSD.</> :
      <><b>xBASKET</b> absorbs losses first. You could lose your entire deposit. Withdrawals can pause.</>}</p>
  </>;
}

function Medal({ token }: { token: Position }) {
  return <div className="rs-medal" aria-hidden="true">
    <svg viewBox="0 0 220 114" fill="none" stroke="currentColor" strokeWidth=".75">
      <ellipse cx="110" cy="57" rx="98" ry="21" transform="rotate(-11 110 57)" opacity=".65" />
      <ellipse cx="110" cy="57" rx="98" ry="21" transform="rotate(11 110 57)" opacity=".45" />
      <circle cx="110" cy="57" r="53" strokeDasharray="1 4" opacity=".75" />
      <path d="M22 26q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7Zm170 43q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7Z" fill="currentColor" />
      <circle cx="45" cy="76" r="2" fill="currentColor" /><circle cx="175" cy="38" r="2" fill="currentColor" />
    </svg>
    <RiskSeal token={token} size={98} />
  </div>;
}

export function RiskMintReceipt({ token, item, follow, time, wallet }: {
  token: Position; item: Receipt; follow?: ReactNode; time: ReactNode; wallet?: string;
}) {
  const [exact, setExact] = useState(false);
  const { zap, hash, ledger, positionBefore, positionAfter } = item;
  const senior = token === "sUSD";
  const decimals = senior ? USD : SHARES;
  const fmt = exact ? formatUnits : positionAmount;
  // Older receipts may have only a share count. Never reprice it with today's pool.
  const units = zap?.targetOut ?? item.returned?.[0];
  const nominal = senior ? item.nominal ?? item.minted : units;
  const amount = nominal ?? units;
  return <section className="rs-confirm rs-slip" data-symbol={token}>
    <div className="rs-success" role="status">
      <Medal token={token} />
      <span className="good"><Icon name="check" size={17} /> Mint confirmed</span>
      <h3>{amount !== undefined && fmt(BigInt(amount), nominal === undefined ? SHARES : decimals)}{" "}
        <span>{token}{senior && nominal === undefined && units !== undefined ? " shares" : ""}</span></h3>
      <p>Added to your wallet</p>
    </div>
    <dl className="rs-totals">
      {zap ? <>
        <div><dt>You spent</dt><dd><Coin symbol="USDC" size={22} />{fmt(BigInt(zap.usdc), USD)} USDC</dd></div>
        {zap.refunded !== undefined && <div><dt>Returned to you</dt><dd>{fmt(BigInt(zap.refunded), USD)} USDC</dd></div>}
      </> : item.input && <div><dt>You spent</dt><dd>{fmt(BigInt(item.input), SHARES)} weUSD</dd></div>}
      {positionBefore !== undefined && <div><dt>Previous balance</dt><dd>{fmt(BigInt(positionBefore), decimals)} {token}</dd></div>}
      {positionAfter !== undefined && <div className="rs-new"><dt>New balance</dt><dd>{fmt(BigInt(positionAfter), decimals)} {token}</dd></div>}
    </dl>
    {zap && <Purchases amounts={zap.perLeg.map(BigInt)} exact={exact} />}
    <details className="receipt-fold">
      <summary>Transaction details <Icon name="down" size={16} /></summary>
      <Pair label="Network">Stellar Testnet</Pair>
      {wallet && <Pair label="Wallet">{wallet}</Pair>}
      {senior && units && <>
        <Pair label="Shares minted">{fmt(BigInt(units), SHARES)} sUSD shares</Pair>
        <p>Your sUSD balance can change while your share count stays the same.</p>
      </>}
      <Pair label="Time">{time}</Pair>
      {ledger && <Pair label="Ledger">{ledger.toLocaleString("en-US")}</Pair>}
      {hash && <Pair label="Transaction"><ExplorerLink id={hash} type="tx">{shortId(hash)} · Stellar Expert</ExplorerLink></Pair>}
      <PrecisionToggle exact={exact} setExact={setExact} />
    </details>
    {follow}
  </section>;
}
