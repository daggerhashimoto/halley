import { useEffect, useId, useState, type ReactNode } from "react";
import { symbols, type Action, type TradeContext } from "@/lib/model";
import {
  assetsFor, basketValue, quantity, dollarValue, estimateBasket, summarize, formatUnits as fmt, inputUnits, MAX_I128,
  DOLLAR, mintCapacity, mintChanges, mintEstimate, parseUnits, SHARES, sharesFor, USD,
} from "@/lib/units";
import { Coin, Icon, Panel, Primary } from "./ui";
import { Breakdown, Pair, PrecisionToggle } from "./instruments";

import { BackgroundBeams } from "@/velorum/components/ui/constellation";
import { Tabs } from "@/velorum/components/ui/tabs";

type Selection = { selected: number | null; setSelected: (index: number | null) => void };
export const actions = ["Mint", "Redeem", "Wrap", "Send"] as const;
type TradeMode = (typeof actions)[number];
export type TradeTarget = TradeMode | "Unwrap";
type Unit = "eUSD" | "Shares" | "weUSD" | "Full balance" | "sUSD shares" | "xBASKET";

export function AmountField({ label, units = [], unit, changeUnit, amount, setAmount, balance, readOnly = false, mint = false, error, conversion }: {
  label: string; units?: Unit[]; unit: Unit; changeUnit?: (u: Unit) => void;
  amount: string; setAmount: (s: string) => void;
  balance?: bigint; readOnly?: boolean; mint?: boolean; error?: string; conversion?: ReactNode;
}) {
  const id = useId();
  const denomination = unit === "Full balance" ? "eUSD" : unit;
  const decimals = denomination === "eUSD" ? USD : SHARES;
  const unitsValue = amount && !error ? parseUnits(amount, decimals) : null;
  const rounded = unitsValue === null ? "" : quantity(unitsValue, decimals);
  const atLimit = mint && unitsValue !== null && unitsValue === balance;
  // Keep the editable string intact across Max, 50%, unit switches and receipt
  // handoffs. At rest a short label replaces only insignificant trailing digits.
  const display = atLimit ? mintEstimate(unitsValue, decimals) : rounded;
  const compact = amount.length <= 27 && unitsValue !== null && display !== fmt(unitsValue, decimals)
    ? (atLimit || display.startsWith("<") ? display : "≈ " + display) : "";
  const selectable = units.length > 1;
  const showUnit = !selectable || readOnly;
  const shortcuts = balance !== undefined && balance > 0n && !readOnly && <span className="available">
    {balance > 1n && <button className="max" type="button" onClick={() => setAmount(inputUnits(balance / 2n, decimals))}>50%</button>}
    <button className="max" type="button" onClick={() => setAmount(inputUnits(balance, decimals))}>Max</button>
  </span>;
  return <div className="amount-field">
    <div className="amount-label">
      <label htmlFor={id}>{label}</label>
      {selectable ? <div className="unit-switch" role="radiogroup" aria-label={label + " unit"}>
        {units.map(u => <label key={u}>
          <input type="radio" name={id} value={u} checked={unit === u} aria-label={u} onChange={() => changeUnit?.(u)} />
          <span id={!showUnit && unit === u ? id + "-unit" : undefined}>
            {u === "Full balance" ? <span>Full<span className="balance-word"> balance</span></span> : <>
              {u === "Shares" ? <Icon name="layers" size={17} /> : <Coin symbol={u} size={20} />}
              {u}
            </>}
          </span>
        </label>)}
      </div> : shortcuts}
    </div>
    <div className="amount-line">
      {/* Reserve room for each digit at the minimum text size before wrapping the unit. */}
      <div className="number-slot" style={{ flexBasis: amount.length * 11 }}>
        <input type="text" id={id} inputMode="decimal" autoComplete="off" maxLength={55}
          aria-describedby={id + "-unit" + (error ? " " + id + "-error" : "")}
          style={amount ? { fontSize: "clamp(16px, " + 166 / amount.length + "cqw, var(--amount-size, 3.25rem))" } : undefined}
          aria-invalid={!!error} placeholder={readOnly ? "—" : "0.00"} readOnly={readOnly} value={amount}
          onChange={e => setAmount(e.target.value.replace(",", "."))} />
        {compact ? <span className="full-amount short-amount" aria-hidden="true"
          style={{ fontSize: "clamp(16px, " + 160 / compact.length + "cqw, var(--amount-size, 3.25rem))" }}>{compact}</span> :
          amount.length > 27 && <span className="full-amount" aria-hidden="true">{amount}</span>}
      </div>
      {showUnit ? <div className="unit" id={id + "-unit"}>
        <Coin symbol={denomination} size={24} />{denomination}
      </div> : shortcuts}
    </div>
    {((balance !== undefined && !readOnly) || conversion) && <div className="amount-notes">
      {conversion}
      {balance !== undefined && !readOnly && <div className="capacity" title={fmt(balance, decimals) + " " + unit}>
        {mint ? "Mintable" : "Available"} <b>{mint ? mintEstimate(balance, decimals) : quantity(balance, decimals)} {unit === "Shares" ? "shares" : unit}</b>
      </div>}
    </div>}
    {error && <p className="field-error" id={id + "-error"} role="alert">{error}</p>}
  </div>;
}

export function Submit({ context, enabled, children }: {
  context: TradeContext; enabled: boolean; children: ReactNode;
}) {
  return context.wallet
    ? <Primary type="submit" disabled={!!context.loadError || !enabled || context.busy || !context.balances}>
        {context.busy ? "Transaction in progress…" : !context.balances ? context.loadError ? "Balances unavailable" : "Reading balances…" : children}
      </Primary>
    : <Primary onClick={context.connect}>
        Connect wallet <Icon name="wallet" size={18} />
      </Primary>;
}

function Rate({ context, wrapper = false }: { context: TradeContext; wrapper?: boolean }) {
  return <div className="rate-line">
    <span><Icon name="exchange" size={16} />Exchange rate</span>
    <strong>1 {wrapper ? "weUSD" : "share"} = {quantity(context.vault.rate)} eUSD</strong>
  </div>;
}

function amountError(input: string, value: bigint | null, decimals: number, max?: bigint) {
  if (!input) return;
  if (value === null) return "Enter a valid amount with up to " + decimals + " decimal places.";
  if (value === 0n) return "Enter an amount above zero.";
  if (max !== undefined && value > max) return "This exceeds your available balance.";
}

function useQuote(mode: "mint" | "redeem", shares: bigint, pool: string) {
  const [retry, setRetry] = useState(0);
  const key = [mode, shares, pool, retry].join("-");
  const [result, setResult] = useState<{ key: string; amounts?: bigint[]; error?: string }>();
  useEffect(() => {
    if (shares <= 0n || shares > MAX_I128) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      try {
        const { preview } = await import("@/lib/read");
        const amounts = await preview(mode, shares);
        if (!ignore) setResult({ key, amounts });
      } catch (err) {
        if (!ignore) setResult({ key, error: err instanceof Error ? err.message : "Couldn’t load this quote." });
      }
    }, 260);
    return () => { ignore = true; clearTimeout(timer); };
  }, [key, mode, shares]);
  return { ...(result?.key === key ? result : {}), retry: () => setRetry(n => n + 1) };
}

type Draft = { input: string; unit: Unit; alternate?: { input: string; snapshot: string } };
type BasketDraft = Draft & { fullBalance?: boolean };
type TransferDraft = { amount: string; token: "eUSD" | "weUSD"; address: string };

// Keep the exact typed digits on a round trip. A rebase, balance change or
// edit invalidates the pair, so the next switch uses the current quote.
function changeDenomination(draft: Draft, unit: Unit, shares: bigint, { vault, balances }: TradeContext): Draft {
  const paired = (unit === "eUSD" && draft.unit === "Shares") || (unit === "Shares" && draft.unit === "eUSD");
  if (!paired) return { unit, input: "" };
  const snapshot = [vault.supply, vault.totalShares, balances?.eusd, balances?.shares].join("/");
  const converted = unit === "Shares" ? shares : assetsFor(shares, vault);
  const input = draft.alternate?.snapshot === snapshot ? draft.alternate.input :
    shares > 0n && converted <= MAX_I128 ? inputUnits(converted, unit === "Shares" ? SHARES : USD) : "";
  return { input, unit, alternate: { input: draft.input, snapshot } };
}

type MintSummary = { total?: bigint };
type BasketView = (Selection & { summary?: never }) | { summary: MintSummary; selected?: never; setSelected?: never };

function BeforeAfterMint({ context, shares, deposits, total }: MintSummary & {
  context: TradeContext; shares: bigint; deposits?: bigint[];
}) {
  const { vault, balances } = context;
  if (!balances) return null;
  const collateral = basketValue(balances.collateral, vault.basket);
  const after = deposits && mintChanges(vault, balances, shares, deposits);
  const nextTotal = after && total !== undefined ? total - collateral - balances.eusd - balances.underlying +
    after.collateral + after.eusd + after.underlying : undefined;
  const claims = basketValue(balances.claims, vault.basket);
  const risk = total === undefined ? undefined : total - collateral - balances.eusd - balances.underlying - claims;
  const rows: [string, bigint | undefined, bigint | undefined][] = [
    ["Basket tokens", collateral, after?.collateral],
    ["eUSD", balances.eusd, after?.eusd],
  ];
  if (balances.wrapped) rows.push(["weUSD", balances.underlying, after?.underlying]);
  if (risk) rows.push(["Risk split", risk, risk]);
  if (claims) rows.push(["Unclaimed", claims, claims]);
  rows.push(["Total portfolio", total, nextTotal]);
  return <table aria-label="Estimated portfolio after minting" className="mint-changes">
    <thead><tr><th scope="col"><span className="sr-only">Holding</span></th><th scope="col">Now</th><th scope="col">After mint</th></tr></thead>
    <tbody>{rows.map(([label, now, next]) => <tr key={label}>
      <th scope="row">{label}</th><td>{now === undefined ? "—" : dollarValue(now)}</td>
      <td>{next === undefined ? "—" : dollarValue(next)}</td>
    </tr>)}</tbody>
  </table>;
}

export function MintPreview({ context, total, faucet }: MintSummary & { context: TradeContext; faucet: () => void }) {
  const [draft, setDraft] = useState<BasketDraft>(() => {
    const max = context.balances && mintCapacity(context.vault, context.balances.collateral).amount;
    const suggested = max && max < 50n * DOLLAR ? max : 50n * DOLLAR;
    return { input: inputUnits(suggested, USD), unit: "eUSD" };
  });
  return <BasketForm mint context={context} draft={draft}
    setDraft={setDraft} faucet={faucet} summary={{ total }} />;
}

function BasketForm({ context, mint, selected, setSelected, draft, setDraft, faucet, summary }: BasketView & {
  context: TradeContext; mint: boolean; draft: BasketDraft; setDraft: (draft: BasketDraft) => void; faucet: () => void;
}) {
  const { wallet, balances, vault, review } = context;
  const [breakdown, setBreakdown] = useState<"rounded" | "exact" | null>(null);
  const all = !!draft.fullBalance;
  const unit = all ? "Full balance" : draft.unit;
  const exact = unit === "Shares";
  const decimals = exact ? SHARES : USD;
  const balance = exact ? balances?.shares : balances?.eusd;
  const amount = all ? (balances ? inputUnits(balances.eusd, USD) : "") : draft.input;
  const mode = mint ? "mint" : "redeem";
  const value = parseUnits(draft.input, draft.unit === "Shares" ? SHARES : USD);
  const partialShares = draft.unit === "Shares" ? value ?? 0n : sharesFor(value ?? 0n, vault, mode, balances);
  const shares = all ? balances?.shares ?? 0n : partialShares;
  function changeUnit(next: Unit) {
    if (next === "Full balance") setDraft({ ...draft, fullBalance: true });
    else if (next === draft.unit) setDraft({ ...draft, fullBalance: false });
    else setDraft(changeDenomination(draft, next, partialShares, context));
  }
  const pools = vault.basket.map(r => r.pool_balance);
  const capacity = mint && balances ? mintCapacity(vault, balances.collateral) : undefined;
  const maxShares = capacity?.shares;
  const max = !mint ? balance : maxShares == null ? undefined : exact ? maxShares : assetsFor(maxShares, vault);
  // Only the pool and share supply affect a proportional quote.
  const pool = [vault.totalShares, ...pools].join("/");
  const quote = useQuote(mode, shares > MAX_I128 - (mint ? vault.totalShares : 0n) ? 0n : shares, pool);
  const limits = quote.amounts;
  const display = limits ?? (quote.error ? undefined : estimateBasket(pools, shares, vault.totalShares, mint));
  const amounts = display?.map((value, i) => quantity(value, vault.basket[i].token_decimals));
  const short = mint && balances ? limits?.findIndex((a, i) => a > balances.collateral[i]) : undefined;
  const key = [wallet?.address, unit, amount, shares, pool, limits].join("|");
  let error = all ? (balances && !shares ? "You have no shares to redeem." : undefined)
    : amountError(amount, value, decimals, mint ? undefined : balance);
  if (mint && vault.mintPaused) error = "Minting is paused. You can still redeem.";
  else if (shares > MAX_I128 - (mint ? vault.totalShares : 0n)) error = "This share amount is too large.";
  else if (short !== undefined && short >= 0) error = "Insufficient " + symbols[short] +
    (max ? ". Choose Max to use the exact amount you can mint." : ". Get a starter basket to mint.");
  else if (!mint && limits?.every(n => n === 0n)) error = "Too small to return any collateral.";
  else if (!all && value && !shares) error = "The vault can’t convert this amount. Choose Shares to enter an exact quantity.";

  const empty = mint && maxShares === 0n && !vault.mintPaused;
  const equivalent = exact ? quantity(assetsFor(shares, vault)) + " eUSD" : quantity(shares, SHARES) + " shares";
  function exchange() {
    if (!wallet || !limits || !shares || error || context.busy || !balances || empty) return;
    const action: Action = mint ? { method: "mint_shares", amount: shares, limits }
      : all ? { method: "redeem_all", limits }
      : exact ? { method: "redeem_shares", amount: shares, limits }
      : { method: "redeem_amount", amount: value!, limits };
    const label = (mint ? "Mint " : "Redeem ") + (all ? "all eUSD" : quantity(value!, decimals) + " " + (exact ? "shares" : "eUSD"));
    review(action, label, () => setDraft({ input: "", unit: all ? "eUSD" : unit }));
  }

  return <form onSubmit={e => { e.preventDefault(); exchange(); }}>
    <fieldset disabled={context.busy}>
      <AmountField label={mint ? "You mint" : "You redeem"}
        units={summary ? [] : mint ? ["eUSD", "Shares"] : ["eUSD", "Shares", "Full balance"]}
        unit={unit} changeUnit={changeUnit}
        amount={amount} setAmount={input => setDraft({ unit, input })} readOnly={all}
        balance={max} mint={mint} error={empty ? undefined : error}
        conversion={!summary && shares > 0n && shares <= MAX_I128 && <p className="conversion" aria-live="polite" title={fmt(shares, SHARES) + " shares"}>
          {!equivalent.startsWith("<") && "≈\u00a0"}{equivalent}
          {!all && !mint && balance !== undefined && value === balance && " · Full balance"}
        </p>} />
      {all && !balances && <p className="help" role="status">{!wallet
        ? "Connect your wallet to see your full balance."
        : context.loadError ? "Your balance is unavailable." : "Reading your balance…"}</p>}
      {summary ? <>
        <BeforeAfterMint context={context} shares={shares} deposits={display} total={summary.total} />
        {capacity && capacity.limiting >= 0 && !empty &&
          <p className="help">Your {symbols[capacity.limiting]} balance sets the mint limit.</p>}
        <button type="button" className="link detail-link" disabled={!limits} onClick={() => setBreakdown("exact")}>
          See exact deposits <Icon name="right" size={16} />
        </button>
      </> : <section className="assembly">
        <div className="line">
          <h2>{mint ? "You deposit" : "You receive"}</h2>
          <button type="button" className="quiet" disabled={!limits} onClick={() => setBreakdown("rounded")}>Breakdown <Icon name="external" size={14} /></button>
        </div>
        <div className={amounts?.some(value => value.length > 12) ? "flow long" : "flow"} aria-busy={!!display && !limits}>
          <div className="items" onPointerLeave={() => setSelected(null)}>
            {symbols.map((sym,i) => <button key={sym} type="button" className="ingredient"
              disabled={!limits} aria-haspopup="dialog" data-current={selected === i} onFocus={() => setSelected(i)} onBlur={() => setSelected(null)}
              onPointerEnter={event => { if (event.pointerType !== "touch") setSelected(i); }} onClick={() => { setSelected(null); if (limits) setBreakdown("rounded"); }}>
              <Coin symbol={sym} size={26} />{sym}
              <b title={display && fmt(display[i], vault.basket[i].token_decimals)} className={!empty && short === i ? "negative" : ""}>{amounts?.[i] ?? "—"}</b>
            </button>)}
          </div>
          <BackgroundBeams enabled={!!limits} reverse={!mint} trigger={key} active={selected} />
        </div>
        <Pair label={display && !limits ? "Estimated basket value" : "Basket value"}>
          {display ? dollarValue(basketValue(display, vault.basket)) : "—"}
        </Pair>
      </section>}
      {breakdown && <Panel title="Basket breakdown" close={() => setBreakdown(null)}>
        <p className="help">{mint ? "Maximum deposits" : "Minimum returns"} at the accepted vault prices.</p>
        {limits ? <>
          <Breakdown exact={breakdown === "exact"} amounts={limits} vault={vault} label="Basket value" />
          <PrecisionToggle exact={breakdown === "exact"} setExact={show => setBreakdown(show ? "exact" : "rounded")} />
        </> : <p>Waiting for a current quote…</p>}
      </Panel>}
      {quote.error && <p className="field-error" role="alert">{quote.error} <button type="button" className="link" onClick={quote.retry}>Retry</button></p>}
      {empty ? <>
        <p className="help">Minting needs every basket token. Get a free starter basket to fund this wallet.</p>
        <Primary onClick={faucet}><Icon name="faucet" />Get starter basket</Primary>
      </> : <Submit context={context} enabled={!!limits && shares > 0n && !error}>
        {display && !limits ? "Checking quote…" : mint ? "Review mint" : "Review redemption"}
      </Submit>}
    </fieldset>
  </form>;
}

// Use the friendly eUSD amount when the conversion is exact. Otherwise carry
// the new shares, so a second mint never pulls in a prior holding or drops dust.
function wrapDeposit(context: TradeContext, shares: bigint): Draft {
  const { vault, balances } = context;
  const amount = assetsFor(shares, vault);
  if (amount && sharesFor(amount, vault, "wrap", balances) === shares) {
    return { unit: "eUSD", input: inputUnits(amount, USD) };
  }
  return { unit: "Shares", input: inputUnits(shares, SHARES) };
}

export function WrapPreview({ context, unwrap = false, minted }: { context: TradeContext; unwrap?: boolean; minted?: bigint }) {
  const [draft, setDraft] = useState<Draft>(() => {
    if (!unwrap && minted) return wrapDeposit(context, minted);
    const amount = unwrap ? context.balances?.wrapped : context.balances?.eusd;
    return { unit: unwrap ? "weUSD" : "eUSD", input: amount ? inputUnits(amount, unwrap ? SHARES : USD) : "" };
  });
  return <WrapForm context={context} draft={draft} setDraft={setDraft} guided minted={minted} />;
}

function WrapForm({ context, draft, setDraft, guided, minted }: {
  context: TradeContext; draft: Draft; setDraft: (draft: Draft) => void; guided?: boolean; minted?: bigint;
}) {
  const { balances, vault, review } = context;
  const { unit, input: amount } = draft;
  const setAmount = (input: string) => setDraft({ unit, input });
  const unwrap = unit === "weUSD";
  const balance = unwrap ? balances?.wrapped : unit === "Shares" ? balances?.shares : balances?.eusd;
  const decimals = unit === "eUSD" ? USD : SHARES;
  const value = parseUnits(amount, decimals);
  const shares = unit === "eUSD" ? sharesFor(value ?? 0n, vault, "wrap", balances) : value ?? 0n;
  const received = unwrap ? assetsFor(shares, vault) : shares;
  const error = amountError(amount, value, decimals, balance) ||
    (value && !shares ? "Too small to wrap a share unit." : undefined);
  const change = (unit: Unit) => setDraft(changeDenomination(draft, unit, shares, context));

  function wrap() {
    if (!value || error) return;
    const method = unwrap ? "unwrap" : unit === "Shares" ? "wrap_shares" : "wrap_amount";
    const label = (unwrap ? "Unwrap " : "Wrap ") + quantity(value, decimals) + " " + (unit === "Shares" ? "shares" : unit);
    review({ method, amount: value }, label, () => setAmount(""));
  }

  return <form onSubmit={e => { e.preventDefault(); wrap(); }}>
    <fieldset disabled={context.busy}>
      {minted && !unwrap && shares === minted && !error && balances && minted < balances.shares &&
        <p className="help wrap-prefill">{unit === "Shares" ? "These shares match your latest mint exactly." :
          "This amount matches your latest mint."} Your previous eUSD stays in your wallet.</p>}
      <AmountField label={unwrap ? "You unwrap" : "You wrap"}
        units={unwrap || (guided && !minted) ? [] : ["eUSD", "Shares"]}
        unit={unit} changeUnit={change} amount={amount} setAmount={setAmount} balance={balance} error={error}
        conversion={unit === "Shares" && !!value && !error &&
          <span className="conversion">≈ {quantity(assetsFor(shares, vault))} eUSD</span>} />
      {guided ? <>
        <div className="flow-down"><Icon name="vertical" size={22} /></div>
        <div className="receive-value" aria-live="polite">You receive
          <strong title={fmt(received, unwrap ? USD : SHARES)}>
            {value && !error ? "≈ " + summarize(received, unwrap ? USD : SHARES) : "—"} {unwrap ? "eUSD" : "weUSD"}
          </strong>
        </div>
        <Pair label="Value before">{value && !error ? dollarValue(unit === "eUSD" ? value : assetsFor(shares, vault)) : "—"}</Pair>
        <Pair label="Value after">{value && !error ? dollarValue(assetsFor(shares, vault)) : "—"}</Pair>
        <p className="help">{unwrap ? "You can keep eUSD or redeem it for your share of the basket tokens." :
          "Keep weUSD, unwrap it back to eUSD or use it in Risk split."}</p>
      </> : <>
      <div className="direction">
        <button type="button" className="icon-button" aria-label={unwrap ? "Switch to wrap" : "Switch to unwrap"}
          onClick={() => change(unwrap ? "eUSD" : "weUSD")}><Icon name="switch" size={17} />Switch to {unwrap ? "wrap" : "unwrap"}</button>
      </div>
      <AmountField label="You receive" unit={unwrap ? "eUSD" : "weUSD"}
        amount={value ? inputUnits(received, unwrap ? USD : SHARES) : ""} setAmount={setAmount} readOnly />
      <p className="help">{unwrap ? "Each weUSD returns one eUSD share at the current rate." : "Each share becomes one weUSD. Its quantity stays fixed as the vault rebases."}</p>
      <Rate context={context} wrapper />
      </>}
      <Submit context={context} enabled={!!value && !error}>{unwrap ? "Review unwrap" : "Review wrap"}</Submit>
    </fieldset>
  </form>;
}

function SendForm({ context, draft, setDraft }: {
  context: TradeContext; draft: TransferDraft; setDraft: (draft?: TransferDraft) => void;
}) {
  const { balances, review, wallet } = context;
  const { amount, token, address } = draft;
  const [check, setCheck] = useState<{ key: string; error?: string }>();
  const to = address.trim();
  const eusd = token === "eUSD";
  const balance = eusd ? balances?.eusd : balances?.wrapped;
  const decimals = eusd ? USD : SHARES;
  const value = parseUnits(amount, decimals);
  useEffect(() => {
    if (!to) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const { validRecipient } = await import("@/lib/transactions");
        if (current) setCheck({ key: to, error: to === wallet?.address ? "Enter a different recipient." :
          !validRecipient(to) ? "Enter a Stellar account (G), contract (C) or muxed address (M). Vault and wrapper addresses aren’t allowed." : undefined });
      } catch {
        if (current) setCheck({ key: to, error: "Couldn’t load address validation. Reload and try again." });
      }
    }, 350);
    return () => { current = false; clearTimeout(timer); };
  }, [to, wallet]);
  const amountMessage = amountError(amount, value, decimals, balance);
  const addressHint = useId();
  const addressError = check?.key === to ? check.error : undefined;
  const error = amountMessage || addressError;

  function send() {
    if (!value || !wallet || !to || to === wallet.address || error || to !== check?.key) return;
    review({ method: "transfer", token, amount: value, to }, "Send " + amount + " " + token, () => {
      setDraft();
      setCheck(undefined);
    });
  }

  return <form onSubmit={e => { e.preventDefault(); send(); }}>
    <fieldset disabled={context.busy}>
      <AmountField label="You send" units={["eUSD", "weUSD"]} unit={token}
        changeUnit={unit => { if (unit === "eUSD" || unit === "weUSD") setDraft({ token: unit, amount: "", address }); }}
        amount={amount} setAmount={value => setDraft({ ...draft, amount: value })} balance={balance} error={amountMessage} />
      <label className="address-field">Recipient
        <input autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="Stellar address (G, C or M)" value={address}
          aria-invalid={!!addressError} aria-describedby={addressHint} onChange={e => setDraft({ ...draft, address: e.target.value })} />
      </label>
      {addressError ? <p id={addressHint} className="field-error" role="alert">{addressError}</p> :
        <p id={addressHint} className="help">{eusd && value && value === balance ? "A full-balance transfer moves every share." :
          "Send only to a Stellar Testnet address that accepts " + token + "."}</p>}
      <Submit context={context} enabled={!!value && !!to && to === check?.key && !error}>
        {to && check?.key !== to ? "Checking address…" : "Review transfer"}
      </Submit>
    </fieldset>
  </form>;
}

export function Trade({ context, mode, setMode, initialAmount, ...selection }: Selection & {
  context: TradeContext; mode: TradeTarget; setMode: (mode: TradeMode) => void; initialAmount?: bigint;
}) {
  const [deposit, setDeposit] = useState<Draft>({ input: "50", unit: "eUSD" });
  const [redeem, setRedeem] = useState<BasketDraft>(() => mode === "Redeem" && initialAmount
    ? { input: inputUnits(initialAmount, SHARES), unit: "Shares" } : { input: "", unit: "eUSD" });
  const [wrap, setWrap] = useState<Draft>(() => {
    if (mode === "Unwrap") return { input: initialAmount ? inputUnits(initialAmount, SHARES) : "", unit: "weUSD" };
    return mode === "Wrap" && initialAmount ? wrapDeposit(context, initialAmount) : { input: "", unit: "eUSD" };
  });
  const [sendDraft, setSend] = useState<TransferDraft>();
  const onlyWrapped = context.balances?.eusd === 0n && context.balances.wrapped > 0n;
  // Start on the available token. Once edited, keep the chosen unit even during a refresh.
  const send: TransferDraft = sendDraft ?? { amount: "", token: onlyWrapped ? "weUSD" : "eUSD", address: "" };
  const faucet = () => context.review({ method: "mint_basket_pack", multiplier: 1 }, "Get starter basket");
  const needsBasket = mode === "Mint" && !context.vault.mintPaused && context.balances?.collateral.some(n => n === 0n);
  const needsWrapped = mode === "Send" ? send.token === "weUSD" :
    (mode === "Wrap" || mode === "Unwrap") && wrap.unit === "weUSD";
  const canUnwrap = onlyWrapped && (mode === "Redeem" || (mode === "Send" && send.token === "eUSD"));
  function openWrapper(unwrap: boolean) {
    if (unwrap !== (wrap.unit === "weUSD")) setWrap({ unit: unwrap ? "weUSD" : "eUSD", input: "" });
    setMode("Wrap");
  }
  return <>
    <Tabs tabs={actions.map(value => ({ value, title: value }))} active={mode === "Unwrap" ? "Wrap" : mode} label="Transaction type" id="trade"
      onChange={(next: TradeMode) => { if (!context.busy) { selection.setSelected(null); setMode(next); } }}>
    <div className="trade-body">
      {(mode === "Wrap" || mode === "Unwrap") ? <WrapForm context={context} draft={wrap} setDraft={setWrap}
        minted={mode === "Wrap" ? initialAmount : undefined} /> :
        mode === "Send" ? <SendForm context={context} draft={send} setDraft={setSend} /> :
        <BasketForm {...selection} key={mode} context={context} mint={mode === "Mint"} faucet={faucet}
          draft={mode === "Mint" ? deposit : redeem} setDraft={mode === "Mint" ? setDeposit : setRedeem} />}
    </div>
    </Tabs>
    {!needsBasket && <div className="faucet-row">
      {mode === "Mint" ? <>
        <span>Need test tokens?</span>
        <button className="link" disabled={context.busy || (!!context.wallet && !context.balances)}
          onClick={faucet}><Icon name="faucet" size={17} />Get starter basket</button>
      </> : needsWrapped || canUnwrap ? <>
        <span>Need {needsWrapped ? "weUSD" : "eUSD"}?</span>
        <button className="link" disabled={context.busy} onClick={() => openWrapper(!!canUnwrap)}>
          {needsWrapped ? "Go to wrap" : "Unwrap weUSD"} <Icon name="arrow" size={16} />
        </button>
      </> : <>
        <span>Need eUSD?</span>
        <button className="link" disabled={context.busy} onClick={() => setMode("Mint")}>Go to mint <Icon name="arrow" size={16} /></button>
      </>}
    </div>}
  </>;
}
