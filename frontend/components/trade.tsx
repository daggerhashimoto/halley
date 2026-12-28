import { useEffect, useId, useState, type ReactNode } from "react";
import { symbols, type Action, type TradeContext } from "@/lib/model";
import {
  assetsFor, formatUnits as fmt, inputUnits, MAX_I128, maxMintable,
  ONE_SHARE, parseUnits, SHARES, sharesFor, USD,
} from "@/lib/units";
import { Coin, Coins, Icon } from "./ui";

export const actions = ["Mint", "Redeem", "Wrap", "Send"] as const;
export type TradeMode = (typeof actions)[number];
type Unit = "eUSD" | "Shares" | "weUSD" | "Full balance";

function AmountField({ label, units, unit, changeUnit, amount, setAmount, balance, readOnly = false, mint = false }: {
  label: string; units: Unit[]; unit: Unit; changeUnit: (u: Unit) => void;
  amount: string; setAmount: (s: string) => void;
  balance?: bigint; readOnly?: boolean; mint?: boolean;
}) {
  const id = useId();
  const decimals = unit === "Shares" || unit === "weUSD" ? SHARES : USD;
  const long = amount.length > 17 || (unit === "Full balance" && amount.length > 10);
  return <div className="amount-field">
    <div className="amount-label">
      <label htmlFor={id}>{label}</label>
      {balance !== undefined && !readOnly && <span className="available">
        <span>{mint ? "Mintable" : "Balance"} {fmt(balance, decimals)}</span>
        <button className="max" type="button" onClick={() => setAmount(inputUnits(balance, decimals))}>Max</button>
      </span>}
    </div>
    <div className={"amount-line" + (long ? " long" : amount.length > 12 ? " medium" : "")}>
      <div className="number-slot">
        <input type="text" id={id} inputMode="decimal" autoComplete="off" maxLength={55}
          style={amount ? { fontSize: "clamp(1rem, " + 152 / amount.length + "cqw, 2.125rem)" } : undefined}
          placeholder="0.00" readOnly={readOnly} value={amount}
          onChange={e => setAmount(e.target.value.replace(",", "."))} />
      </div>
      <div className={"unit" + (units.length > 1 ? " selectable" : "")}>
        <Coin symbol={unit === "Full balance" ? "eUSD" : unit} size={24} />
        {unit}
        {units.length > 1 && <>
          <Icon name="down" size={15} />
          <select aria-label={label + " unit"} value={unit} onChange={e => changeUnit(e.target.value as Unit)}>
            {units.map(u => <option key={u}>{u}</option>)}
          </select>
        </>}
      </div>
    </div>
  </div>;
}

function Submit({ context, enabled, children, error }: {
  context: TradeContext; enabled: boolean; children: ReactNode; error?: string;
}) {
  return <>
    {error && <p className="field-error" role="alert">{error}</p>}
    {context.wallet
      ? <button className="primary large" type="submit" disabled={!enabled || !!error || context.busy || !context.balances}>
          {context.busy ? "Transaction in progress…" : children}
        </button>
      : <button className="primary large" type="button" onClick={context.connect}>
          <Icon name="wallet" size={19} />Connect wallet
        </button>}
  </>;
}

function Rate({ context, wrapper = false }: { context: TradeContext; wrapper?: boolean }) {
  return <div className="rate-line">
    <span><Icon name="exchange" size={16} />Exchange rate</span>
    <strong>1 {wrapper ? "weUSD" : "share"} = {fmt(context.vault.rate, USD, USD, 4)} eUSD</strong>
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

function BasketForm({ context, mint }: { context: TradeContext; mint: boolean }) {
  const { wallet, balances, vault, submit } = context;
  const [input, setInput] = useState("");
  const [unit, setUnit] = useState<Unit>("eUSD");
  const [expanded, setExpanded] = useState(false);
  const all = unit === "Full balance";
  const exact = unit === "Shares";
  const decimals = exact ? SHARES : USD;
  const balance = exact ? balances?.shares : balances?.eusd;
  const amount = all && balances ? inputUnits(balances.eusd, USD) : input;
  const value = parseUnits(amount, decimals);
  const mode = mint ? "mint" : "redeem";
  const shares = all ? balances?.shares ?? 0n : exact ? value ?? 0n : sharesFor(value ?? 0n, vault, mode, balances);
  const maxShares = balances && maxMintable(vault.basket.map(r => r.pool_balance), balances.collateral, vault.totalShares);
  const max = !mint ? balance : maxShares == null ? undefined : exact ? maxShares : assetsFor(maxShares, vault);
  const example = !amount && !all;
  // Only the pool and share supply affect a proportional quote.
  const pool = [vault.totalShares, ...vault.basket.map(r => r.pool_balance)].join("/");
  const quote = useQuote(mode, example && expanded ? ONE_SHARE : shares, pool);
  const limits = quote.amounts;
  const short = mint && balances && !example ? limits?.findIndex((a, i) => a > balances.collateral[i]) : undefined;
  const open = expanded || shares > 0n;
  let error = all ? (balances && !shares ? "You have no shares to redeem." : undefined)
    : amountError(amount, value, decimals, mint ? undefined : balance);
  if (mint && vault.mintPaused) error = "Minting is paused. You can still redeem.";
  else if (shares > MAX_I128 - (mint ? vault.totalShares : 0n)) error = "This share amount is too large.";
  else if (short !== undefined && short >= 0) error = "Insufficient " + symbols[short] + ". Get a starter basket or lower the amount.";
  else if (!mint && limits?.every(n => n === 0n)) error = "Too small to return any collateral.";
  else if (value && !shares) error = "The vault can’t convert this amount. Choose Shares to enter an exact quantity.";

  async function exchange() {
    if (!wallet || !limits || !shares || error || example) return;
    const action: Action = mint ? { method: "mint_shares", amount: shares, limits }
      : all ? { method: "redeem_all", limits }
      : exact ? { method: "redeem_shares", amount: shares, limits }
      : { method: "redeem_amount", amount: value!, limits };
    const label = (mint ? "Mint " : "Redeem ") + (all ? "all eUSD" : amount + " " + (exact ? "shares" : "eUSD"));
    if (await submit(action, label)) {
      setInput(""); setExpanded(false);
      if (all) setUnit("eUSD");
    }
  }

  return <form onSubmit={e => { e.preventDefault(); void exchange(); }}>
    <fieldset disabled={context.busy}>
      <AmountField label={mint ? "You mint" : "You redeem"}
        units={mint ? ["eUSD", "Shares"] : ["eUSD", "Shares", "Full balance"]}
        unit={unit} changeUnit={u => { setUnit(u); setInput(""); setExpanded(false); }}
        amount={amount} setAmount={setInput} readOnly={all}
        balance={max} mint={mint} />
      {shares > 0n && <p className="conversion" aria-live="polite">
        {exact ? "≈ " + fmt(assetsFor(shares, vault)) + " eUSD" : fmt(shares, SHARES) + " shares"}
        {(all || (!mint && balance !== undefined && value === balance)) && " · Full balance"}
      </p>}
      <div className={"collateral" + (open ? " open" : "")}>
        <button type="button" className="collateral-summary" aria-expanded={open}
          aria-disabled={shares > 0n} onClick={() => { if (shares === 0n) setExpanded(!expanded); }}>
          <span>{mint ? "Required collateral" : "You receive"}</span>
          {!open && <Coins />}
          {shares === 0n ? <Icon name="down" className={open ? "rotate" : ""} size={16} /> :
            <span className="limit">{mint ? "Max. deposit" : "Min. return"}</span>}
        </button>
        {open && <div className="quote" aria-live="polite">
          {example && <p className="help">Current quote for 1 share</p>}
          {quote.error ? <p className="field-error">{quote.error} <button type="button" className="link" onClick={quote.retry}>Retry</button></p>
            : symbols.map((sym, i) => <div className="quote-line" key={sym}>
              <Coin symbol={sym} size={21} />{sym}
              <strong className={short === i ? "negative" : ""}>{limits ? fmt(limits[i]) : <span className="skeleton line" />}</strong>
            </div>)}
        </div>}
      </div>
      <Rate context={context} />
      {mint && !exact && shares > 0n && !error &&
        <p className="help">You mint exact shares. Your eUSD balance may differ slightly as deposits round up.</p>}
      <Submit context={context} enabled={!example && !!limits && shares > 0n} error={error}>
        {mint ? "Mint eUSD" : all ? "Redeem all" : exact ? "Redeem shares" : "Redeem eUSD"}
      </Submit>
    </fieldset>
  </form>;
}

function WrapForm({ context }: { context: TradeContext }) {
  const { balances, vault, submit } = context;
  const [unit, setUnit] = useState<Unit>("eUSD");
  const [amount, setAmount] = useState("");
  const unwrap = unit === "weUSD";
  const balance = unwrap ? balances?.wrapped : unit === "Shares" ? balances?.shares : balances?.eusd;
  const decimals = unit === "eUSD" ? USD : SHARES;
  const value = parseUnits(amount, decimals);
  const shares = unit === "eUSD" ? sharesFor(value ?? 0n, vault, "wrap", balances) : value ?? 0n;
  const received = unwrap ? assetsFor(shares, vault) : shares;
  const error = amountError(amount, value, decimals, balance) ||
    (value && !shares ? "Too small to wrap a share unit." : undefined);
  const change = (u: Unit) => { setUnit(u); setAmount(""); };

  async function wrap() {
    if (!value || error) return;
    const method = unwrap ? "unwrap" : unit === "Shares" ? "wrap_shares" : "wrap_amount";
    const label = (unwrap ? "Unwrap " : "Wrap ") + amount + " " + (unit === "Shares" ? "shares" : unit);
    if (await submit({ method, amount: value }, label)) setAmount("");
  }

  return <form onSubmit={e => { e.preventDefault(); void wrap(); }}>
    <fieldset disabled={context.busy}>
      <AmountField label={unwrap ? "You unwrap" : "You wrap"} units={unwrap ? ["weUSD"] : ["eUSD", "Shares"]}
        unit={unit} changeUnit={change} amount={amount} setAmount={setAmount} balance={balance} />
      <div className="direction">
        <button type="button" className="icon-button" aria-label={unwrap ? "Switch to wrap" : "Switch to unwrap"}
          onClick={() => change(unwrap ? "eUSD" : "weUSD")}><Icon name="switch" size={17} /></button>
      </div>
      <AmountField label="You receive" units={[unwrap ? "eUSD" : "weUSD"]} unit={unwrap ? "eUSD" : "weUSD"}
        changeUnit={change} amount={value ? inputUnits(received, unwrap ? USD : SHARES) : ""} setAmount={setAmount} readOnly />
      <p className="help">{unwrap ? "Each weUSD returns one eUSD share at the current rate." : "One signature locks your shares. No approval needed."}</p>
      <Rate context={context} wrapper />
      <Submit context={context} enabled={!!value} error={error}>{unwrap ? "Unwrap weUSD" : unit === "Shares" ? "Wrap shares" : "Wrap eUSD"}</Submit>
    </fieldset>
  </form>;
}

function SendForm({ context }: { context: TradeContext }) {
  const { balances, submit, wallet } = context;
  const [amount, setAmount] = useState("");
  const [token, setToken] = useState<"eUSD" | "weUSD">("eUSD");
  const [address, setAddress] = useState("");
  const [check, setCheck] = useState<{ key: string; error?: string }>();
  const to = address.trim();
  const eusd = token === "eUSD";
  const balance = eusd ? balances?.eusd : balances?.wrapped;
  const decimals = eusd ? USD : SHARES;
  const value = parseUnits(amount, decimals);
  const key = [token, amount, to].join("/");
  const review = check?.key === key && !check.error;
  const error = amountError(amount, value, decimals, balance) || (check?.key === key ? check.error : undefined);

  async function send() {
    if (!value || !wallet || !to || error) return;
    if (!review) {
      if (to === wallet.address) return setCheck({ key, error: "Enter a different recipient." });
      try {
        const { validRecipient } = await import("@/lib/transactions");
        setCheck({ key, error: validRecipient(to) ? undefined :
          "Check the Stellar address. The vault and wrapper cannot receive direct sends here." });
      } catch {
        setCheck({ key, error: "Couldn’t load address validation. Reload and try again." });
      }
      return;
    }
    const ok = await submit({ method: "transfer", token, amount: value, to }, "Send " + amount + " " + token);
    if (ok) { setAmount(""); setAddress(""); }
    setCheck(undefined);
  }

  return <form onSubmit={e => { e.preventDefault(); void send(); }}>
    <fieldset disabled={context.busy}>
      <AmountField label="You send" units={["eUSD", "weUSD"]} unit={token}
        changeUnit={u => { setToken(u as typeof token); setAmount(""); setCheck(undefined); }}
        amount={amount} setAmount={n => { setAmount(n); setCheck(undefined); }} balance={balance} />
      <label className="address-field">Recipient
        <input autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="Stellar address (G, C or M)" value={address}
          onChange={e => { setAddress(e.target.value); setCheck(undefined); }} />
      </label>
      {eusd && value && value === balance ? <p className="help">A full-balance transfer moves every share, leaving no dust.</p> : null}
      {review && <div className="transfer-review">Send {fmt(value!, decimals)} {token} on Testnet to <strong>{to}</strong></div>}
      <Submit context={context} enabled={!!value && !!to} error={error}>
        {review ? "Send " + token : "Review transfer"}
      </Submit>
    </fieldset>
  </form>;
}

export function Trade({ context, mode, setMode }: {
  context: TradeContext; mode: TradeMode; setMode: (mode: TradeMode) => void;
}) {
  return <section className="card trade-card" aria-label="Transact">
    <div className="tabs" aria-label="Transaction type" role="group">
      {actions.map(action => <button key={action} aria-pressed={mode === action} disabled={context.busy}
        onClick={() => setMode(action)}>{action}</button>)}
    </div>
    <div className="trade-body">
      {mode === "Wrap" ? <WrapForm context={context} /> : mode === "Send" ? <SendForm key={context.wallet?.address} context={context} /> :
        <BasketForm key={mode} context={context} mint={mode === "Mint"} />}
    </div>
    <div className="faucet-row">
      <span>Need test tokens?</span>
      <button className="link" disabled={context.busy || (!!context.wallet && !context.balances)}
        onClick={() => context.wallet ? void context.submit({ method: "mint_basket_pack", multiplier: 1 }, "Get starter basket") : context.connect()}>
        <Icon name="faucet" size={17} />Get starter basket
      </button>
    </div>
  </section>;
}
