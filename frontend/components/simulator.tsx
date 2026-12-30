import { useEffect, useRef, useState, type Ref } from "react";
import { type Receipt, type TradeContext } from "@/lib/model";
import { previewBasket, previewWallet, type Scenario, type Target } from "@/lib/simulation";
import { DOLLAR, dollarValue, formatUnits as fmt } from "@/lib/units";
import { useVault } from "./vault-context";
import { Coin, Icon, Primary, Ticket } from "./ui";
import { Scale } from "./instruments";
import { useRisk } from "./use-risk";
import { BasketEffect, ExampleAmount, PriceImpact, PriceImpactTable, PriceMove, TokenComparison, TokenEffect } from "./simulation-results";
import { SharedSimulator } from "./simulation-shared";

type Props = {
  context: TradeContext;
  details: () => void;
  last?: Receipt;
  initialAsset: number;
  shared: boolean;
  changeMode: (shared: boolean) => void;
};

function ModeSwitch({ shared, changeMode }: Pick<Props, "shared" | "changeMode">) {
  return <div className="modes" role="group" aria-label="Simulation mode">
    <button aria-pressed={!shared} onClick={() => changeMode(false)}>Local preview</button>
    <button aria-pressed={shared} onClick={() => changeMode(true)}>Shared Testnet</button>
  </div>;
}

function ScenarioPicker({ scenario, change, targetsRef }: {
  scenario: Scenario; change: (next: Scenario) => void; targetsRef: Ref<HTMLDivElement>;
}) {
  const cfg = useVault();
  const { target, move } = scenario;
  const custom = cfg.symbols.find(t => t === target);
  const groups: readonly [Target, string][] = [
    ...cfg.symbols.map(sym => [sym, cfg.assets[sym].groupLabel] as [Target, string]),
    ["all", "All"],
  ];
  return <>
    <div className="sim-presets" role="group" aria-label="Scenarios">
      {cfg.scenarios.map(s => <button key={s.target} aria-pressed={s.target === target && move === s.move}
        onClick={() => change(s)}>
        <Coin symbol={s.target} size={30} />
        <span>{s.label}</span><b className={s.move < 0 ? "loss" : "gain"}>{s.move < 0 ? "−" : "+"}{Math.abs(s.move)}%</b>
      </button>)}
    </div>
    <div className="sim-targets" ref={targetsRef}>
      <h3>Change prices for</h3>
      <div role="group" aria-label="Change prices for">
        {groups.map(([key, name]) => <button key={key} aria-pressed={target === key}
          onClick={() => change({ target: key, move })}>{name}</button>)}
      </div>
    </div>
    <Scale label={custom ? custom + " price change" : "Price change"} range={50} value={move}
      change={value => change({ target, move: value })} />
  </>;
}

export function Simulator({ context, details, last, initialAsset, shared, changeMode }: Props) {
  const { config: cfg, wallet } = context;
  const [scenario, setScenario] = useState<Scenario>(() => cfg.symbols[initialAsset]
    ? { target: cfg.symbols[initialAsset], move: cfg.scenarios[initialAsset]?.move ?? cfg.scenarios[0].move }
    : cfg.scenarios[0]);
  const [amount, setAmount] = useState(100n * DOLLAR);
  const [personal, setPersonal] = useState(false);
  const [panel, setPanel] = useState<"amount" | "prices" | "compare">();
  const resultAnchor = useRef<HTMLDivElement>(null);
  const targetsAnchor = useRef<HTMLDivElement>(null);
  const [showCompact, setShowCompact] = useState(false);
  useEffect(() => {
    setScenario(current => (current.target === "all" || cfg.symbols.includes(current.target))
      ? current : cfg.scenarios[0]);
  }, [cfg]);
  useEffect(() => {
    const result = resultAnchor.current;
    const targets = targetsAnchor.current;
    if (!result || !targets || typeof IntersectionObserver === "undefined") return;
    // Retire the sticky result before it can cover the slider or the wallet action.
    const inset = 44;
    const observer = new IntersectionObserver(() => {
      setShowCompact(result.getBoundingClientRect().bottom <= inset && targets.getBoundingClientRect().bottom > inset);
    }, { rootMargin: "-" + inset + "px 0px 0px" });
    observer.observe(result);
    observer.observe(targets);
    return () => observer.disconnect();
  }, [shared, context.vault]);
  useEffect(() => { if (shared) setPanel(undefined); }, [shared]);
  const usingWallet = !!wallet && personal;
  const risk = useRisk(usingWallet ? context : { ...context, wallet: null, balances: null },
    (usingWallet || panel === "compare") && !shared);
  const { state, failed, retry, loading } = risk;
  // Never pair a new wallet balance with risk positions from a different refresh.
  const snapshot = usingWallet && context.balances ? risk.snapshot : undefined;
  const balances = snapshot?.balances;
  const vault = snapshot?.vault ?? context.vault;
  const updating = vault !== context.vault;
  const mode = <ModeSwitch shared={shared} changeMode={changeMode} />;
  const close = () => setPanel(undefined);
  const choose = (target: Target) => { setScenario({ ...scenario, target }); close(); };
  const toggleWallet = () => {
    setPersonal(!usingWallet);
    if (!wallet) context.connect();
    if (window.matchMedia("(max-width: 860px)").matches) window.scrollTo(0, 0);
  };

  if (shared) return <div className="spread workspace-view simulator shared-sim">
    <div className="mobile-mode">{mode}</div>
    <SharedSimulator context={context} details={details} last={last} mode={mode} />
  </div>;

  const activeScenario = scenario.target === "all" || cfg.symbols.includes(scenario.target) ? scenario : cfg.scenarios[0];
  const preview = previewBasket(vault, activeScenario, amount, cfg);
  if (!preview) return <div className="spread workspace-view simulator">
    <div className="mobile-mode">{mode}</div>
    <section className="sim-cause">
      <h1>Preview unavailable</h1>
      <p className="sim-state" role="status">{vault.supply <= 0n ? "The reserve has no starting value." :
        "The current basket and the vault’s accepted value don’t match. Refresh to try again."}</p>
      <button className="link" onClick={details}>Vault details <Icon name="external" size={16} /></button>
    </section>
    <Ticket title="Market simulator">{mode}<Primary onClick={context.refresh}>Refresh prices <Icon name="sync" /></Primary></Ticket>
  </div>;
  const result = usingWallet && balances && state ? previewWallet(vault, balances, state, preview, cfg) : undefined;
  const mismatch = result === null;
  const error = context.loadError || (failed ? "Couldn’t read your risk positions." :
    mismatch ? "Pool or wallet data changed during the preview." : "");
  const ready = !usingWallet || (!!result && !error);
  const empty = result && !result.holdings.length;
  const now = result?.now ?? amount;
  const after = result?.after ?? preview.example;
  const compact = dollarValue(now).length + dollarValue(after).length > 21;
  const showPrices = () => setPanel("prices");

  return <div className="spread workspace-view simulator">
    <div className="mobile-mode">{mode}</div>
    <div className="sim-results">
      <section className="sim-cause">
        <PriceMove scenario={activeScenario} />
        <div className="sim-source">
          {usingWallet ? <button className="link" onClick={toggleWallet}>My wallet <Icon name="exchange" size={16} /></button> :
            <button className="link" onClick={() => setPanel("amount")}>
              <span><span className="sr-only">Edit example amount, </span>${fmt(amount)} example</span>
              <Icon name="edit" size={16} />
            </button>}
          <span>{updating ? "Refreshing holdings…" : <><span className="local-label">Local only · </span>No transaction</>}</span>
        </div>
        <div ref={resultAnchor}>
          {ready && !empty ? <BasketEffect now={now} after={after} /> :
            empty ? <div className="sim-state">
              <p>Your wallet has no {cfg.name} holdings yet.</p>
              <button className="link" onClick={toggleWallet}>Use the example</button>
              <a className="link" href="#portfolio">{cfg.contracts.basketFaucet ? "Get a starter basket" : "Mint in Portfolio"} <Icon name="arrow" /></a>
            </div> :
              <div className="sim-state" role="status">
                <p>{error || "Reading your wallet and risk positions…"}</p>
                {error && <>
                  <button className="link" onClick={failed ? retry : context.refresh} disabled={loading && failed}>
                    {failed ? "Retry positions" : "Refresh balances"}
                  </button>
                  <button className="link" onClick={toggleWallet}>Use the example</button>
                </>}
              </div>}
        </div>
        <PriceImpact vault={vault} preview={preview} scenario={activeScenario} choose={choose} details={details} />
      </section>
      <section className="sim-explain">
        {ready && !empty && <TokenEffect vault={vault} preview={preview} amount={amount} wallet={result}
          wrapped={balances?.wrapped} />}
        <div className="sim-links">
          {!usingWallet && <button className="link detail-link" onClick={() => setPanel("compare")}>
            Compare four tokens <Icon name="right" size={16} />
          </button>}
          <button className="link detail-link" onClick={showPrices}>See all prices <Icon name="right" size={16} /></button>
          {usingWallet && <a className="link" href="#portfolio">View portfolio <Icon name="arrow" size={16} /></a>}
        </div>
      </section>
    </div>
    <Ticket title="Market simulator">
      {mode}
      <div className="scenario-title">
        <h2>Try a scenario</h2>
        {showCompact && ready && !empty &&
          <div aria-hidden="true" className="mobile-estimate">
            <span>{compact ? "After" : usingWallet ? "My wallet" : "Example"}</span>
            <strong>{!compact && <>{dollarValue(now)} <Icon name="arrow" /></>}
              <span className={after < now ? "loss" : after > now ? "gain" : ""}>{dollarValue(after)}</span>
            </strong>
          </div>}
      </div>
      <ScenarioPicker scenario={activeScenario} change={setScenario} targetsRef={targetsAnchor} />
      <div className="sim-wallet-action">
        <Primary disabled={context.busy} onClick={toggleWallet}>
          {usingWallet ? "Use the example" : "Use my wallet"}<Icon name={usingWallet ? "exchange" : "wallet"} />
        </Primary>
        <p className="ticket-note">{usingWallet ? "Switch back to your example without disconnecting." :
          "Preview your holdings without signing."}</p>
      </div>
    </Ticket>
    {panel === "amount" && <ExampleAmount amount={amount} close={close} apply={n => { setAmount(n); close(); }} />}
    {panel === "prices" && <PriceImpactTable vault={vault} preview={preview} choose={choose} close={close} />}
    {panel === "compare" && <TokenComparison vault={vault} preview={preview} risk={risk} scenario={activeScenario}
      change={move => setScenario({ ...activeScenario, move })} refresh={context.refresh} close={close} />}
  </div>;
}
