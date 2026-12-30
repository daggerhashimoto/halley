import { useState } from "react";
import { assets, symbols, type SymbolName, type TradeContext } from "@/lib/model";
import { basketValue, dollarValue, formatUnits, mintCapacity, mintEstimate, quantity, shortId, tokenValue } from "@/lib/units";
import { displayCash } from "@/lib/portfolio";
import { Breakdown, Pair, PrecisionToggle } from "./instruments";
import { Coin, Icon, Panel, Primary } from "./ui";

export function ClaimPanel({ context, asset, close }: { context: TradeContext; asset: SymbolName; close: () => void }) {
  const [to, setTo] = useState("");
  const [custom, setCustom] = useState(false);
  const [error, setError] = useState("");
  const [exact, setExact] = useState(false);
  const { wallet, balances, loadError, busy, vault } = context;
  const i = symbols.indexOf(asset);
  const amount = balances?.claims[i];
  if (!wallet || !amount) return <Panel title="Review claim" close={close}>
    <p>{balances ? "There’s no outstanding claim for " + asset + "." : "Refresh your balances to check this claim."}</p>
  </Panel>;
  const owner = wallet.address;
  const summary = quantity(amount, assets[asset].decimals) + " " + asset;
  return <Panel title={"Claim " + asset} close={close}>
    <form className="pf-claim" onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const recipient = custom ? to.trim() : owner;
      try {
        const { validRecipient } = await import("@/lib/transactions");
        if (!form.isConnected) return;
        if (!validRecipient(recipient, false)) return setError("Enter a Stellar account or contract address.");
        context.review({ method: "claim", asset, to: recipient }, "Claim " + summary);
      } catch { setError("Couldn’t validate the destination. Try again."); }
    }}>
      <div className="pf-claim-value"><Coin symbol={asset} size={38} />
        <span>{exact ? formatUnits(amount, assets[asset].decimals) + " " + asset : summary}</span>
      </div>
      <div className="line">
        <span>{dollarValue(tokenValue(amount, vault.basket[i]))}</span>
        <PrecisionToggle exact={exact} setExact={setExact} />
      </div>
      <p>Your redemption went through. The vault couldn’t deliver your {asset}, so it set the tokens aside for you.</p>
      <div className="claim-destination">
        <span>{custom ? "Another wallet or contract" : "My wallet · " + shortId(owner)}</span>
        <button type="button" className="link" aria-expanded={custom} disabled={busy}
          onClick={() => { setCustom(!custom); setTo(""); setError(""); }}>
          {custom ? "Use my wallet" : "Change address"}
        </button>
      </div>
      {custom && <label className="address-field">Deliver {asset} to
        <input autoComplete="off" autoCapitalize="off" spellCheck={false} aria-invalid={!!error}
          aria-describedby={error ? "claim-error" : undefined} value={to} placeholder="Stellar address (G… or C…)"
          onChange={e => { setTo(e.target.value); setError(""); }} />
      </label>}
      {error && <p className="field-error" id="claim-error" role="alert">{error}</p>}
      <p className="help">{custom ? "The entire amount will go to the address you enter." : "You’ll receive the full amount in " + asset + "."}</p>
      {loadError && <p className="field-error" role="alert">Refresh your balances before claiming.</p>}
      <Primary type="submit" disabled={busy || !!loadError}>Review claim <Icon name="arrow" /></Primary>
    </form>
  </Panel>;
}

export function StarterBasket({ context }: { context: TradeContext }) {
  const { vault, wallet, busy, balances, review, connect } = context;
  const [packs, setPacks] = useState("1");
  const count = Number(packs);
  const valid = Number.isInteger(count) && count > 0 && count <= 1000;
  const amounts = valid ? vault.pack.map(n => n * BigInt(count)) : undefined;
  return <>
    <div className="line ticket-heading"><h2 tabIndex={-1}>Starter basket</h2><Icon name="faucet" size={26} /></div>
    <p className="help">Each pack includes all {symbols.length} tokens you need to mint eUSD.</p>
    <div className="stepper"><label htmlFor="pack-count">Basket packs</label>
      <span>
        <button className="icon-button" aria-label="Remove pack" disabled={count <= 1 || busy}
          onClick={() => setPacks(String(Math.min(count - 1, 1000)))}><Icon name="minus" size={16} /></button>
        <input type="text" inputMode="numeric" id="pack-count" maxLength={4} value={packs} disabled={busy}
          aria-invalid={!valid} aria-describedby={valid ? undefined : "pack-error"}
          onChange={e => { if (/^\d*$/.test(e.target.value)) setPacks(e.target.value); }} />
        <button className="icon-button" aria-label="Add pack" disabled={count >= 1000 || busy}
          onClick={() => setPacks(String(count + 1))}><Icon name="plus" size={16} /></button>
      </span>
    </div>
    {!valid && <p className="field-error" role="alert" id="pack-error">Choose 1 to 1,000 packs.</p>}
    <Breakdown amounts={amounts} vault={vault} label="Basket value" />
    <Pair label="Mint estimate">{amounts ? mintEstimate(mintCapacity(vault, amounts).amount) + " eUSD" : "—"}</Pair>
    {wallet ? <Primary disabled={busy || !valid || !balances || !!context.loadError}
      onClick={() => review({ method: "mint_basket_pack", multiplier: count },
        "Get " + count + (count === 1 ? " basket pack" : " basket packs"))}>
      Get starter basket <Icon name="arrow" />
    </Primary> : <Primary onClick={connect}>Connect wallet <Icon name="wallet" /></Primary>}
    <p className="ticket-note">Based on the vault’s last accepted prices</p>
  </>;
}

export function BasketInventory({ context, select }: {
  context: TradeContext; select: (task: "basketMint" | "starter") => void;
}) {
  const [exact, setExact] = useState(false);
  const { vault, balances } = context;
  if (!balances) return null;
  const capacity = mintCapacity(vault, balances.collateral);
  return <>
    <p className="help">These tokens are in your wallet. Minting eUSD uses all four in the same proportions as the vault.</p>
    <Breakdown amounts={balances.collateral} vault={vault} label="In your wallet" exact={exact} />
    <PrecisionToggle exact={exact} setExact={setExact} />
    <Pair label="Mint estimate">{mintEstimate(capacity.amount)} eUSD</Pair>
    {capacity.limiting >= 0 && <p className="help">Your {symbols[capacity.limiting]} balance limits how much you can mint.</p>}
    <Primary disabled={!capacity.amount || vault.mintPaused || context.busy || !!context.loadError} onClick={() => select("basketMint")}>
      {vault.mintPaused ? "Minting paused" : "Mint eUSD"} <Icon name="arrow" />
    </Primary>
    <button className="link more-link" onClick={() => select("starter")}>Get more basket tokens <Icon name="faucet" /></button>
  </>;
}

export function OutstandingClaims({ context, claim, only }: {
  context: TradeContext; claim: (asset: SymbolName) => void; only?: SymbolName[];
}) {
  const { balances, vault } = context;
  return balances?.claims.map((amount, i) => amount > 0n && (!only || only.includes(symbols[i])) &&
    <button className="claim-front" key={symbols[i]} onClick={() => claim(symbols[i])} aria-haspopup="dialog">
      <Coin symbol={symbols[i]} size={29} />
      <span className="claim-label">{quantity(amount, assets[symbols[i]].decimals)} {symbols[i]} to claim
        <small>From your redemption · {dollarValue(tokenValue(amount, vault.basket[i]))}</small>
      </span>
      <span className="fund-action">Review <Icon name="arrow" /></span>
    </button>);
}

export function WalletFunds({ context, claim, basket, mint }: {
  context: TradeContext; claim: (asset: SymbolName) => void; basket: () => void; mint?: () => void;
}) {
  const { balances, vault } = context;
  if (!balances) return null;
  const { usdc, collateral } = balances;
  return <>
    <OutstandingClaims context={context} claim={claim} />
    <div className="wallet-assets">
      {mint && usdc !== undefined && <button className="pf-funds" onClick={mint} aria-haspopup="dialog">
        <Coin symbol="USDC" size={27} />
        <span><b>{displayCash(usdc)} USDC</b> <span>available to mint</span></span>
        <span className="fund-action">{usdc > 0n ? "Mint" : "Get USDC"} <Icon name="arrow" /></span>
      </button>}
      {collateral.some(n => n > 0n) && <button className="pf-funds" onClick={basket} aria-haspopup="dialog">
        <Icon name="layers" size={23} />
        <span><b>{dollarValue(basketValue(collateral, vault.basket))}</b> in basket tokens</span>
        <span className="fund-action">View <Icon name="right" size={16} /></span>
      </button>}
    </div>
  </>;
}
