import { useState } from "react";
import { assets, symbols, type SymbolName, type TradeContext } from "@/lib/model";
import { formatUnits as fmt, SHARES } from "@/lib/units";
import { Coin, Icon } from "./ui";
import type { TradeMode } from "./trade";

function Claim({ context, asset, amount }: { context: TradeContext; asset: SymbolName; amount: bigint }) {
  const [to, setTo] = useState("");
  const owner = context.wallet!.address;
  return <form className="claim" onSubmit={event => {
    event.preventDefault();
    void context.submit({ method: "claim", asset, to: to.trim() || owner }, "Claim " + asset);
  }}>
    <div className="section-title">
      <span className="token-name"><Coin symbol={asset} size={24} />{fmt(amount)} {asset}</span>
      <button className="secondary" disabled={context.busy}>Claim {asset}</button>
    </div>
    <label className="address-field">Deliver to
      <input autoComplete="off" spellCheck={false} value={to} placeholder={"My wallet · " + owner}
        onChange={e => setTo(e.target.value)} />
    </label>
  </form>;
}

export function Portfolio({ context, trade }: { context: TradeContext; trade: (mode: TradeMode) => void }) {
  const { balances, wallet, vault, busy, submit, connect } = context;
  const [packs, setPacks] = useState("1");
  const count = Number(packs);
  const valid = Number.isInteger(count) && count > 0 && count <= 1000;
  return <div className="workspace">
    <div className="card portfolio">
      <div className="section-title">
        <h2>Your portfolio</h2>
        {wallet && <button className="link" onClick={() => trade("Send")}>Send tokens<Icon name="send" size={16} /></button>}
      </div>
      {!wallet ? <div className="welcome">
        <div className="coin-pair"><Coin symbol="eUSD" size={55} /><Coin symbol="weUSD" size={55} /></div>
        <h3>See your eUSD and weUSD</h3>
        <p className="help">Connect a wallet to see your balances, collateral and any outstanding redemption claims.</p>
        <button className="primary" onClick={connect}><Icon name="wallet" />Connect wallet</button>
      </div> : !balances ? <p role="status" className="help intro">
        {context.loadError ? "Retry the Testnet connection to view your account." : "Checking your account on Testnet…"}
      </p> :
        <>
          <div className="position">
            <Coin symbol="eUSD" size={38} /><div>eUSD<small>Rebasing balance</small></div>
            <div>{fmt(balances.eusd)}<small>{fmt(balances.shares, SHARES)} shares</small></div>
          </div>
          <div className="position">
            <Coin symbol="weUSD" size={38} /><div>weUSD<small>Wrapped shares</small></div>
            <div>{fmt(balances.wrapped, SHARES)}<small>{fmt(balances.underlying)} eUSD underlying</small></div>
          </div>
          <div className="position-links">
            {(["Mint", "Redeem", "Wrap"] as const).map(mode =>
              <button key={mode} className="secondary" onClick={() => trade(mode)}>{mode}</button>)}
          </div>
          {balances.claims.some(n => n > 0n) && <section className="claims">
            <h3>Undelivered collateral</h3>
            <p className="help">Claim the tokens reserved for you. Leave the address blank to use your connected wallet.</p>
            {balances.claims.map((amount, i) => amount > 0n &&
              <Claim key={symbols[i]} context={context} asset={symbols[i]} amount={amount} />)}
          </section>}
          <h3>Collateral balances</h3>
          <div className="wallet-balances">{symbols.map((sym, i) =>
            <div key={sym}><Coin symbol={sym} size={28} /><strong>{sym}</strong>
              <span>{assets[sym].name}</span><strong>{fmt(balances.collateral[i])}</strong>
            </div>)}</div>
        </>}
    </div>
    <section className="card inset faucet">
      <div className="section-title"><h2>Starter basket</h2><Icon name="faucet" size={22} /></div>
      <p className="help intro">Get all five test tokens in one transaction. Choose how many packs to see the amounts you’ll receive.</p>
      <div className="stepper"><label htmlFor="pack-count">Basket packs</label>
        <span>
          <button className="icon-button" aria-label="Remove pack" disabled={!valid || count <= 1} onClick={() => setPacks(String(count - 1))}><Icon name="minus" size={16} /></button>
          <input type="text" inputMode="numeric" id="pack-count" maxLength={4} value={packs}
            onChange={e => { if (/^\d*$/.test(e.target.value)) setPacks(e.target.value); }} />
          <button className="icon-button" aria-label="Add pack" disabled={count >= 1000} onClick={() => setPacks(String(count + 1))}><Icon name="plus" size={16} /></button>
        </span>
      </div>
      {symbols.map((sym, i) => <div className="quote-line" key={sym}>
        <Coin symbol={sym} size={22} />{sym}
        <strong>{valid ? fmt(vault.pack[i] * BigInt(count)) : "—"}</strong>
      </div>)}
      {!valid && <p className="field-error">Choose between 1 and 1,000 packs.</p>}
      <button className="primary large" disabled={busy || !valid || (!!wallet && !balances)}
        onClick={() => wallet ? void submit({ method: "mint_basket_pack", multiplier: count }, "Get " + count + (count === 1 ? " basket pack" : " basket packs")) : connect()}>
        <Icon name={wallet ? "faucet" : "wallet"} />{wallet ? "Get starter basket" : "Connect wallet"}
      </button>
    </section>
  </div>;
}
