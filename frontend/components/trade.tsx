import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { zapper, type Action, type TradeContext } from "@/lib/model";
import { tokenLabel, type VaultConfig } from "@/lib/vaults";
import {
  assetsFor, basketValue, quantity, dollarValue, estimateBasket, formatUnits as fmt, inputUnits, MAX_I128,
  DOLLAR, mintCapacity, mintChanges, mintEstimate, parseUnits, SHARES, sharesFor, USD, wrapOutput,
} from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin, Icon, Panel, Primary } from "./ui";
import { Breakdown, Pair, PrecisionToggle } from "./instruments";
import { ZapForm, type ZapDraft } from "./zap";
import { WrapDirections } from "./vault-positions";

import { BackgroundBeams } from "@/velorum/components/ui/constellation";
import { Tabs } from "@/velorum/components/ui/tabs";

type Selection = { selected: number | null; setSelected: (index: number | null) => void };
export const actions = ["Mint", "Redeem", "Wrap"] as const;
type TradeMode = (typeof actions)[number];
export type TradeTarget = TradeMode | "Unwrap" | "MintUSDC" | "RedeemUSDC";
export const defaultRoutes: Record<"Mint" | "Redeem", TradeTarget> = zapper
  ? { Mint: "MintUSDC", Redeem: "RedeemUSDC" }
  : { Mint: "Mint", Redeem: "Redeem" };
export const starterRequests = {
  basket: { action: { method: "mint_basket_pack", multiplier: 1 }, label: "Get starter basket" },
  usdc: { action: { method: "faucet_usdc", amount: 1_000n * DOLLAR }, label: "Request 1,000 USDC" },
} as const;
type Unit = "eUSD" | "Shares" | "weUSD" | "Full balance" | "sUSD" | "sUSD shares" | "xBASKET" | "USDC";

function ShareHelp({ action }: { action: TradeMode }) {
  const cfg = useVault();
  const id = useId();
  const host = useRef<HTMLSpanElement>(null);
  const [trigger, setTrigger] = useState<"hover" | "focus" | "click" | null>(null);
  const open = trigger !== null;
  useEffect(() => {
    if (!open) return;
    if (window.matchMedia("(pointer: coarse)").matches) {
      host.current?.querySelector("[role=tooltip]")?.scrollIntoView({ block: "nearest" });
    }
    function outside(event: PointerEvent) {
      if (!host.current?.contains(event.target as Node)) setTrigger(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setTrigger(null);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return <span className="share-help" ref={host}
    onPointerEnter={e => { if (e.pointerType !== "touch" && !open) setTrigger("hover"); }}
    onPointerLeave={e => { if (e.pointerType !== "touch" && !e.currentTarget.querySelector(":focus-visible")) setTrigger(null); }}>
    <button type="button" aria-label="What are shares?" aria-expanded={open} aria-describedby={open ? id : undefined}
      onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setTrigger("focus"); }}
      onBlur={() => setTrigger(null)} onClick={() => setTrigger(trigger === "click" ? null : "click")}>
      <Icon name="info" size={16} />
    </button>
    {open && <span id={id} role="tooltip">
      <strong>What are shares?</strong>
      Shares track your portion of the vault. As the basket changes in value, your {cfg.tokens.eUSD} balance adjusts but your share count stays the same.
      {" "}{action} by shares to specify an exact share count.
    </span>}
  </span>;
}

export function AmountField({ label, shareAction, unit, unitControl, unitAbove = !!shareAction, changeUnit, amount, setAmount, balance, readOnly = false, mint = false, error, conversion, presets }: {
  label: string; shareAction?: TradeMode; unit: Unit; changeUnit?: (u: Unit) => void;
  unitControl?: ReactNode; unitAbove?: boolean; presets?: boolean;
  amount: string; setAmount: (s: string) => void;
  balance?: bigint; readOnly?: boolean; mint?: boolean; error?: string; conversion?: ReactNode;
}) {
  const cfg = useVault();
  const id = useId();
  const denomination = unit === "Full balance" ? "eUSD" : unit;
  const shownUnit = denomination === "Shares" ? "Shares" : tokenLabel(cfg, denomination);
  const decimals = denomination === "eUSD" || denomination === "USDC" || denomination === "sUSD" ? USD : SHARES;
  const unitsValue = amount && !error ? parseUnits(amount, decimals) : null;
  const rounded = unitsValue === null ? "" : quantity(unitsValue, decimals);
  const atLimit = mint && unitsValue !== null && unitsValue === balance;
  const display = atLimit ? mintEstimate(unitsValue, decimals) : rounded;
  const compact = amount.length <= 27 && unitsValue !== null && display !== fmt(unitsValue, decimals)
    ? (atLimit || display.startsWith("<") ? display : "≈ " + display) : "";
  const canFill = balance !== undefined && balance > 0n && !readOnly;
  const shortcuts = !presets && (canFill || shareAction === "Redeem") && <span className="available">
    {canFill && balance > 1n && <button className="max" type="button" onClick={() => setAmount(inputUnits(balance / 2n, decimals))}>50%</button>}
    {shareAction === "Redeem" ?
      <button className="max" type="button" onClick={() => changeUnit?.("Full balance")}>{readOnly ? "Edit amount" : "Full balance"}</button> :
      canFill && <button className="max" type="button" onClick={() => setAmount(inputUnits(balance, decimals))}>Max</button>}
  </span>;
  const unitLabel = <div className="unit" id={id + "-unit"}>
    {denomination === "Shares" ? <Icon name="layers" size={20} /> : <Coin symbol={denomination} size={24} />}{shownUnit}
  </div>;
  return <div className={"amount-field" + (shareAction ? " share-field" : "")}>
    <div className="amount-label">
      <label htmlFor={id}>{label}</label>
      {unitAbove ? unitLabel : !unitControl && shortcuts}
      {unitControl && <span id={id + "-unit"} hidden>{shownUnit}</span>}
    </div>
    <div className="amount-line">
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
      {unitAbove ? shortcuts : unitControl ?? unitLabel}
    </div>
    {((shareAction && !readOnly) || conversion) && <div className="amount-notes">
      {conversion}
      {shareAction && !readOnly && <span className="share-choice">
        <button type="button" onClick={() => changeUnit?.(unit === "Shares" ? "eUSD" : "Shares")}>
          {shareAction} by {unit === "Shares" ? cfg.tokens.eUSD : "shares"}
        </button>
        <ShareHelp action={shareAction} />
      </span>}
    </div>}
    {balance !== undefined && !readOnly && <div className="capacity">
      <span title={fmt(balance, decimals) + " " + shownUnit}>{mint ? "Mintable" : "Available"} <b>{mint ? mintEstimate(balance, decimals) : quantity(balance, decimals)} {unit === "Shares" ? "shares" : shownUnit}</b></span>
      {unitControl && shortcuts}
    </div>}
    {presets && canFill && <div className="pf-presets" role="group" aria-label="Amount shortcuts">
      {[25, 50, 75, 100].map(percent => {
        const value = balance * BigInt(percent) / 100n;
        return <button key={percent} type="button" disabled={!value} aria-pressed={!!value && unitsValue === value}
          onClick={() => setAmount(inputUnits(value, decimals))}>{percent === 100 ? "Max" : percent + "%"}</button>;
      })}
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

function amountError(input: string, value: bigint | null, decimals: number, max?: bigint) {
  if (!input) return;
  if (value === null) return "Enter a valid amount with up to " + decimals + " decimal places.";
  if (value === 0n) return "Enter an amount above zero.";
  if (max !== undefined && value > max) return "This exceeds your available balance.";
}

function useQuote(mode: "mint" | "redeem", shares: bigint, pool: string, cfg: VaultConfig) {
  const [retry, setRetry] = useState(0);
  const key = [cfg.id, mode, shares, pool, retry].join("-");
  const [result, setResult] = useState<{ key: string; amounts?: bigint[]; error?: string }>();
  useEffect(() => {
    if (shares <= 0n || shares > MAX_I128) return;
    let ignore = false;
    const timer = setTimeout(async () => {
      try {
        const { preview } = await import("@/lib/read");
        const amounts = await preview(mode, shares, cfg);
        if (!ignore) setResult({ key, amounts });
      } catch (err) {
        if (!ignore) setResult({ key, error: err instanceof Error ? err.message : "Couldn’t load this quote." });
      }
    }, 260);
    return () => { ignore = true; clearTimeout(timer); };
  }, [key, mode, shares, cfg]);
  return { ...(result?.key === key ? result : {}), retry: () => setRetry(n => n + 1) };
}

type Draft = { input: string; unit: Unit; alternate?: { input: string; snapshot: string } };
type BasketDraft = Draft & { fullBalance?: boolean };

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
  const { config: cfg, vault, balances } = context;
  if (!balances) return null;
  const collateral = basketValue(balances.collateral, vault.basket);
  const after = deposits && mintChanges(vault, balances, shares, deposits);
  const nextTotal = after && total !== undefined ? total - collateral - balances.eusd - balances.underlying +
    after.collateral + after.eusd + after.underlying : undefined;
  const claims = basketValue(balances.claims, vault.basket);
  const risk = total === undefined ? undefined : total - collateral - balances.eusd - balances.underlying - claims;
  const rows: [string, bigint | undefined, bigint | undefined][] = [
    ["Basket tokens", collateral, after?.collateral],
    [cfg.tokens.eUSD, balances.eusd, after?.eusd],
  ];
  if (balances.wrapped) rows.push([cfg.tokens.weUSD, balances.underlying, after?.underlying]);
  if (risk) rows.push(["Risk split", risk, risk]);
  if (claims) rows.push(["Unclaimed", claims, claims]);
  rows.push(["Combined value", total, nextTotal]);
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

function BasketForm({ context, mint, selected, setSelected, draft, setDraft, faucet, useUsdc, summary }: BasketView & {
  context: TradeContext; mint: boolean; draft: BasketDraft; setDraft: (draft: BasketDraft) => void;
  faucet: () => void; useUsdc?: () => void;
}) {
  const { config: cfg, wallet, balances, vault, review } = context;
  const { eUSD } = cfg.tokens;
  const hasFaucet = !!cfg.contracts.basketFaucet;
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
    if (next === "Full balance") setDraft({ ...draft, fullBalance: !all });
    else setDraft(changeDenomination(draft, next, partialShares, context));
  }
  const pools = vault.basket.map(r => r.pool_balance);
  const capacity = mint && balances ? mintCapacity(vault, balances.collateral) : undefined;
  const maxShares = capacity?.shares;
  const max = !mint ? balance : maxShares == null ? undefined : exact ? maxShares : assetsFor(maxShares, vault);
  const pool = [vault.totalShares, ...pools].join("/");
  const quote = useQuote(mode, shares > MAX_I128 - (mint ? vault.totalShares : 0n) ? 0n : shares, pool, cfg);
  const limits = quote.amounts;
  const display = limits ?? (quote.error ? undefined : estimateBasket(pools, shares, vault.totalShares, mint));
  const amounts = display?.map((value, i) => quantity(value, vault.basket[i].token_decimals));
  const short = mint && balances ? limits?.findIndex((a, i) => a > balances.collateral[i]) : undefined;
  const key = [cfg.id, wallet?.address, unit, amount, shares, pool, limits].join("|");
  let error = all ? (balances && !shares ? "You have no shares to redeem." : undefined)
    : amountError(amount, value, decimals, mint ? undefined : balance);
  if (mint && vault.mintPaused) error = "Minting is paused. You can still redeem.";
  else if (shares > MAX_I128 - (mint ? vault.totalShares : 0n)) error = "This share amount is too large.";
  else if (short !== undefined && short >= 0) error = "Insufficient " + cfg.symbols[short] +
    (max ? ". Choose Max to use the exact amount you can mint." : hasFaucet ? ". Get a starter basket to mint." : ". Use USDC to mint in one step.");
  else if (!mint && limits?.every(n => n === 0n)) error = "Too small to return any collateral.";
  else if (!all && value && !shares) error = "The vault can’t convert this amount. Try entering an exact number of shares.";

  const empty = mint && maxShares === 0n && !vault.mintPaused;
  const equivalent = exact ? quantity(assetsFor(shares, vault)) + " " + eUSD : dollarValue(all ? balances?.eusd ?? 0n : value ?? 0n);
  function exchange() {
    if (!wallet || !limits || !shares || error || context.busy || !balances || empty) return;
    const action: Action = mint ? { method: "mint_shares", amount: shares, limits }
      : all ? { method: "redeem_all", limits }
      : exact ? { method: "redeem_shares", amount: shares, limits }
      : { method: "redeem_amount", amount: value!, limits };
    const label = (mint ? "Mint " : "Redeem ") + (all ? "all " + eUSD : quantity(value!, decimals) + " " + (exact ? "shares" : eUSD));
    review(action, label, () => setDraft({ input: "", unit: all ? "eUSD" : unit }));
  }

  return <form onSubmit={e => { e.preventDefault(); exchange(); }}>
    <fieldset disabled={context.busy}>
      <AmountField label={mint ? "You mint" : "You redeem"}
        shareAction={summary ? undefined : mint ? "Mint" : "Redeem"}
        unit={unit} changeUnit={changeUnit}
        amount={amount} setAmount={input => setDraft({ unit, input })} readOnly={all}
        balance={max} mint={mint} error={empty ? undefined : error}
        conversion={!summary && shares > 0n && shares <= MAX_I128 && <p className="conversion" aria-live="polite">
          {!equivalent.startsWith("<") && "≈\u00a0"}{equivalent}
          {!all && !mint && balance !== undefined && value === balance && " · Full balance"}
        </p>} />
      {all && !balances && <p className="help" role="status">{!wallet
        ? "Connect your wallet to see your full balance."
        : context.loadError ? "Your balance is unavailable." : "Reading your balance…"}</p>}
      {summary ? <>
        <BeforeAfterMint context={context} shares={shares} deposits={display} total={summary.total} />
        {capacity && capacity.limiting >= 0 && !empty &&
          <p className="help">Your {cfg.symbols[capacity.limiting]} balance sets the mint limit.</p>}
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
            {cfg.symbols.map((sym, i) => <button key={sym} type="button" className="ingredient"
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
      {empty ? hasFaucet ? <>
        <p className="help">You need all {cfg.symbols.length} tokens to mint {eUSD}. A starter basket includes each one.</p>
        <Primary onClick={faucet}><Icon name="faucet" />Get starter basket</Primary>
      </> : <>
        <p className="help">You need all {cfg.symbols.length} bridged basket tokens to mint directly. Use USDC to mint {eUSD} in one transaction instead.</p>
        {useUsdc && <Primary onClick={useUsdc}>Mint with USDC <Icon name="arrow" size={18} /></Primary>}
      </> : <Submit context={context} enabled={!!limits && shares > 0n && !error}>
        {display && !limits ? "Checking quote…" : mint ? "Review mint" : "Review redemption"}
      </Submit>}
    </fieldset>
  </form>;
}

function wrapDeposit(context: TradeContext, shares: bigint): Draft {
  const { vault, balances } = context;
  const amount = assetsFor(shares, vault);
  if (amount && sharesFor(amount, vault, "wrap", balances) === shares) {
    return { unit: "eUSD", input: inputUnits(amount, USD) };
  }
  return { unit: "Shares", input: inputUnits(shares, SHARES) };
}

export function WrapPreview({ context, unwrap = false, minted, portfolio }: {
  context: TradeContext; unwrap?: boolean; minted?: bigint; portfolio?: boolean;
}) {
  const [draft, setDraft] = useState<Draft>(() => {
    if (!unwrap && minted) return wrapDeposit(context, minted);
    const amount = unwrap ? context.balances?.wrapped : context.balances?.eusd;
    return { unit: unwrap ? "weUSD" : "eUSD", input: !portfolio && amount ? inputUnits(amount, unwrap ? SHARES : USD) : "" };
  });
  return <WrapForm context={context} draft={draft} setDraft={setDraft} minted={minted} portfolio={portfolio} />;
}

function WrapForm({ context, draft, setDraft, onDirection, mintInstead, minted, portfolio }: {
  context: TradeContext; draft: Draft; setDraft: (draft: Draft) => void;
  onDirection?: (unwrap: boolean) => void; mintInstead?: () => void; minted?: bigint; portfolio?: boolean;
}) {
  const { config: cfg, balances, vault, review } = context;
  const { eUSD, weUSD } = cfg.tokens;
  const guided = !onDirection && !portfolio;
  const { unit, input: amount } = draft;
  const setAmount = (input: string) => setDraft({ unit, input });
  const unwrap = unit === "weUSD";
  const balance = unwrap ? balances?.wrapped : unit === "Shares" ? balances?.shares : balances?.eusd;
  const decimals = unit === "eUSD" ? USD : SHARES;
  const value = parseUnits(amount, decimals);
  const shares = unit === "eUSD" ? sharesFor(value ?? 0n, vault, "wrap", balances) : value ?? 0n;
  const underlying = assetsFor(shares, vault);
  const error = amountError(amount, value, decimals, mintInstead ? undefined : balance) ||
    (value && !shares ? "Too small to wrap a share unit." : undefined);
  const valid = !!value && !error;
  const output = unwrap ? eUSD : weUSD;
  const estimate = valid ? wrapOutput(shares, vault, unwrap, false, cfg.tokens) : "— " + output;
  const exact = valid ? wrapOutput(shares, vault, unwrap, true, cfg.tokens) : undefined;
  const conversion = unit === "Shares" ? wrapOutput(shares, vault, true, false, cfg.tokens) :
    unwrap && !underlying ? "<$0.01" : dollarValue(unwrap ? underlying : value ?? 0n);
  const change = (unit: Unit) => setDraft(changeDenomination(draft, unit, shares, context));

  function wrap() {
    if (!value || error || mintInstead || context.busy) return;
    const method = unwrap ? "unwrap" : unit === "Shares" ? "wrap_shares" : "wrap_amount";
    const label = (unwrap ? "Unwrap " : "Wrap ") + quantity(value, decimals) + " " + (unit === "Shares" ? "shares" : tokenLabel(cfg, unit));
    review({ method, amount: value }, label, () => setAmount(""));
  }

  return <form className={guided ? undefined : "wrap-form"} onSubmit={e => { e.preventDefault(); wrap(); }}>
    <fieldset disabled={context.busy}>
      {onDirection && <WrapDirections unwrap={unwrap} onChange={onDirection} />}
      {minted && !unwrap && shares === minted && !error && balances && minted < balances.shares &&
        <p className="help wrap-prefill">{unit === "Shares" ? "These shares match your latest mint exactly." :
          "This amount matches your latest mint."} Your previous {eUSD} stays in your wallet.</p>}
      <AmountField label={unwrap ? "You unwrap" : "You wrap"}
        presets={portfolio}
        shareAction={unwrap || (guided && !minted) ? undefined : "Wrap"}
        unitAbove={!guided || (!!minted && !unwrap)}
        unit={unit} changeUnit={change} amount={amount} setAmount={setAmount} balance={balance} error={error}
        conversion={(!guided || (!!minted && !unwrap && valid)) &&
          <span className="conversion" aria-hidden={!valid}>
            {valid ? (conversion.startsWith("$") ? "≈ " : "") + conversion : amount ? "—" : "≈ $0.00"}
          </span>} />
      {guided ? <>
        <div className="flow-down"><Icon name="vertical" size={22} /></div>
        <div className="receive-value" aria-live="polite">You receive
          <strong title={exact}>{estimate}</strong>
        </div>
        <Pair label="Value before">{valid ? dollarValue(unit === "eUSD" ? value : underlying) : "—"}</Pair>
        <Pair label="Value after">{valid ? dollarValue(underlying) : "—"}</Pair>
        <p className="help">{unwrap ? `You can keep ${eUSD} or redeem it for your share of the basket tokens.` :
          `Keep ${weUSD}, unwrap it back to ${eUSD} or use it in Risk split.`}</p>
      </> : <>
        <div className="zap-receive" aria-live="polite" aria-atomic="true">
          <span>You receive</span>
          <strong title={exact}>{estimate}</strong>
        </div>
        <details className="more wrap-rate">
          <summary>Exchange rate <span>1 {weUSD} ≈ {quantity(vault.rate)} {eUSD}</span></summary>
          <p className="help">One {weUSD} represents one vault share. The rate tells you how much {eUSD} that share is worth.</p>
          <Pair label={`Rate per ${weUSD}`}>{fmt(vault.rate)} {eUSD}</Pair>
          {valid && <Pair label="Estimated output">{exact}</Pair>}
          {valid && unwrap && <Pair label="Vault shares returned">{fmt(shares, SHARES)}</Pair>}
        </details>
      </>}
      {mintInstead ? <>
        <p className="help" role="status">You have no {unwrap ? `${weUSD} to unwrap` : `${eUSD} to wrap`}. You can mint {output} directly with USDC.</p>
        <Primary onClick={mintInstead}>Mint {output} with USDC <Icon name="arrow" size={18} /></Primary>
      </> : <Submit context={context} enabled={valid}>{unwrap ? "Review unwrap" : "Review wrap"}</Submit>}
    </fieldset>
  </form>;
}

function TradeRoute({ mint, usdc, disabled, onChange }: {
  mint: boolean; usdc: boolean; disabled: boolean; onChange: (mode: TradeTarget) => void;
}) {
  const id = useId();
  return <div className="trade-route">
    <span id={id} hidden={mint && usdc}>{mint ? "Pay with" : "Receive as"}</span>
    <div className="unit-switch" role="radiogroup" aria-labelledby={id}>
      <label>
        <input type="radio" name={id} disabled={disabled} checked={usdc} onChange={() => onChange(mint ? "MintUSDC" : "RedeemUSDC")} />
        <span><Coin symbol="USDC" size={20} />USDC</span>
      </label>
      <label>
        <input type="radio" name={id} aria-label="Basket tokens" disabled={disabled} checked={!usdc} onChange={() => onChange(mint ? "Mint" : "Redeem")} />
        <span><Icon name="basket" size={17} />Basket</span>
      </label>
    </div>
  </div>;
}

export function Trade({ context, mode, setMode, initialAmount, ...selection }: Selection & {
  context: TradeContext; mode: TradeTarget; setMode: (mode: TradeTarget) => void; initialAmount?: bigint;
}) {
  const cfg = context.config;
  const { eUSD, weUSD } = cfg.tokens;
  const hasZapper = !!cfg.zapper;
  const hasFaucet = !!cfg.contracts.basketFaucet;
  const [deposit, setDeposit] = useState<Draft>({ input: "50", unit: "eUSD" });
  const [buy, setBuy] = useState<ZapDraft>({ target: "eUSD", input: "50", slippageBps: 50 });
  const [sell, setSell] = useState<ZapDraft>({ input: "", slippageBps: 50 });
  const [routes, setRoutes] = useState<typeof defaultRoutes & { Wrap?: TradeTarget }>(defaultRoutes);
  const [redeem, setRedeem] = useState<BasketDraft>(() => mode === "Redeem" && initialAmount
    ? { input: inputUnits(initialAmount, SHARES), unit: "Shares" } : { input: "", unit: "eUSD" });
  const [wrap, setWrap] = useState<Draft>(() => mode === "Wrap" && initialAmount
    ? wrapDeposit(context, initialAmount) : { input: "", unit: "eUSD" });
  const [unwrap, setUnwrap] = useState<Draft>(() => ({
    input: mode === "Unwrap" && initialAmount ? inputUnits(initialAmount, SHARES) : "", unit: "weUSD",
  }));
  const activeMode = mode === "MintUSDC" ? "Mint" : mode === "RedeemUSDC" ? "Redeem" : mode === "Unwrap" ? "Wrap" : mode;
  const mint = activeMode === "Mint";
  const usdc = hasZapper && (mode === "MintUSDC" || mode === "RedeemUSDC");
  const body = useRef<HTMLDivElement>(null);
  const focusAfterSwitch = useRef<"route" | "position" | null>(null);
  useEffect(() => {
    if (!focusAfterSwitch.current) return;
    const route = focusAfterSwitch.current === "route";
    body.current?.querySelector<HTMLInputElement>(route ? ".trade-route input:checked" : ".vault-option input:checked")
      ?.focus({ preventScroll: route });
    focusAfterSwitch.current = null;
  }, [mode]);
  const route = hasZapper && activeMode !== "Wrap" && <TradeRoute mint={mint} usdc={usdc} disabled={context.busy}
    onChange={next => {
      focusAfterSwitch.current = "route";
      selection.setSelected(null);
      setMode(next);
    }} />;
  const onlyWrapped = context.balances?.eusd === 0n && context.balances.wrapped > 0n;
  function changeTab(next: TradeMode, route?: TradeTarget) {
    if (context.busy || activeMode === next) return;
    selection.setSelected(null);
    setRoutes({ ...routes, [activeMode]: mode });
    setMode(route ?? routes[next] ?? (onlyWrapped ? "Unwrap" : "Wrap"));
  }
  const faucet = () => context.review(starterRequests.basket.action, starterRequests.basket.label);
  const usdcFaucet = () => context.review(starterRequests.usdc.action, starterRequests.usdc.label);
  const needsBasket = mint && !usdc && !context.vault.mintPaused && context.balances?.collateral.some(n => n === 0n);
  const needsUsdc = mint && usdc && !!context.wallet && context.balances?.usdc === 0n && !context.vault.mintPaused;
  const canUnwrap = onlyWrapped && activeMode === "Redeem" && !usdc;
  const emptyWrapper = hasZapper && !context.vault.mintPaused && (
    (mode === "Wrap" && context.balances?.shares === 0n) || (mode === "Unwrap" && context.balances?.wrapped === 0n)
  );
  const exitToUsdc = mode === "Unwrap" && !emptyWrapper;
  function openUsdc() {
    focusAfterSwitch.current = "position";
    if (exitToUsdc) {
      setSell({ ...sell, target: "weUSD", input: unwrap.input || (sell.target === "weUSD" ? sell.input : "") });
      changeTab("Redeem", "RedeemUSDC");
    } else {
      setBuy({ ...buy, target: mode === "Unwrap" ? "eUSD" : "weUSD" });
      changeTab("Mint", "MintUSDC");
    }
  }
  return <>
    <Tabs tabs={actions.map(value => ({ value, title: value }))} active={activeMode} label="Transaction type" id="trade"
      onChange={changeTab}>
    <div className="trade-body" ref={body}>
      {!(usdc && mint) && route}
      {usdc ? <ZapForm key={mode} context={context} mint={mint} payWith={mint ? route : undefined} faucet={usdcFaucet}
        draft={mint ? buy : sell} setDraft={mint ? setBuy : setSell} /> :
        activeMode === "Wrap" ? <WrapForm context={context} draft={mode === "Unwrap" ? unwrap : wrap}
          setDraft={mode === "Unwrap" ? setUnwrap : setWrap} onDirection={reverse => setMode(reverse ? "Unwrap" : "Wrap")}
          mintInstead={emptyWrapper ? openUsdc : undefined} minted={mode === "Wrap" ? initialAmount : undefined} /> :
        <BasketForm {...selection} key={activeMode} context={context} mint={mint} faucet={faucet}
          useUsdc={hasZapper ? () => setMode("MintUSDC") : undefined}
          draft={mint ? deposit : redeem} setDraft={mint ? setDeposit : setRedeem} />}
    </div>
    </Tabs>
    {!needsBasket && !needsUsdc && !emptyWrapper && <div className="faucet-row">
      {usdc && mint ? <>
        <span>Need USDC?</span>
        <button className="link" disabled={context.busy || (!!context.wallet && !context.balances)}
          onClick={usdcFaucet}><Icon name="faucet" size={17} />Request 1,000 USDC</button>
      </> : usdc ? <>
        <button className="link" disabled={context.busy} onClick={() => setMode("MintUSDC")}>Mint with USDC <Icon name="arrow" size={16} /></button>
      </> : mint ? hasFaucet ? <>
        <span>Need tokens?</span>
        <button className="link" disabled={context.busy || (!!context.wallet && !context.balances)}
          onClick={faucet}><Icon name="faucet" size={17} />Get starter basket</button>
      </> : <>
        <button className="link" disabled={context.busy} onClick={() => setMode("MintUSDC")}>Mint with USDC instead <Icon name="arrow" size={16} /></button>
      </> : activeMode === "Wrap" && hasZapper ? <>
        <button className="link" disabled={context.busy} onClick={openUsdc}>
          {exitToUsdc ? `Redeem ${weUSD} for USDC` : `Mint ${weUSD} with USDC`} <Icon name="arrow" size={16} />
        </button>
      </> : canUnwrap ? <>
        <span>Need {eUSD}?</span>
        <button className="link" disabled={context.busy} onClick={() => changeTab("Wrap", "Unwrap")}>
          Unwrap {weUSD} <Icon name="arrow" size={16} />
        </button>
      </> : <>
        <span>Need {eUSD}?</span>
        <button className="link" disabled={context.busy} onClick={() => changeTab("Mint")}>Go to mint <Icon name="arrow" size={16} /></button>
      </>}
    </div>}
  </>;
}
