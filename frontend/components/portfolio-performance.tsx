import { useEffect, useId, useState, type PointerEvent } from "react";
import type { Balances, Protocol } from "@/lib/model";
import { cent, type RiskBalances } from "@/lib/portfolio";
import { day, performance, type History } from "@/lib/performance";
import { dollarValue } from "@/lib/units";
import { useVault } from "./vault-context";
import { Icon, Panel, Primary } from "./ui";
import { Pair } from "./instruments";

const ranges = [1, 7, 30] as const;
export type PerformanceRange = (typeof ranges)[number];
type Report = NonNullable<ReturnType<typeof performance>>;

function dollars(value: bigint) {
  const amount = value < 0n ? -value : value;
  return (value < 0n ? "−" : value > 0n ? "+" : "") + dollarValue(amount);
}

function percent(value: number) {
  if (Math.abs(value) < 0.0000001) return "0.00%";
  return (value < 0 ? "−" : "+") + (Math.abs(value) < .01 ? "<0.01" : Math.abs(value).toFixed(2)) + "%";
}

function date(at: number, time: boolean, includeDay = true) {
  return new Date(at).toLocaleString(undefined, {
    month: includeDay ? "short" : undefined, day: includeDay ? "numeric" : undefined,
    hour: time ? "numeric" : undefined, minute: time ? "2-digit" : undefined,
  });
}

function Curve({ report }: { report: Report }) {
  const id = useId();
  const [mark, setMark] = useState<{ index: number; at?: number }>();
  const { from, to, points } = report;
  const low = points.reduce((lo, p) => p.gain < lo ? p.gain : lo, 0n);
  const high = points.reduce((hi, p) => p.gain > hi ? p.gain : hi, 0n);
  const span = high - low;
  const scale = Number(span > cent ? span : cent);
  const x = (at: number) => 5 + (at - from) / (to - from) * 390;
  // Keep sub-cent rounding on the same scale as a one-cent move.
  const y = (n: bigint) => 55 + 48 * Number(high + low - 2n * n) / scale;
  // Prices move on accepted updates. A step keeps the value between two
  // updates honest, even on a quiet day with only a single price change.
  const line = "M5 " + y(0n) + points.slice(1).map(p => "H" + x(p.at) + "V" + y(p.gain)).join("");
  const last = points.length - 1;
  const index = Math.min(mark?.index ?? last, last);
  const point = points[index];
  const time = Math.max(from, Math.min(mark?.at ?? point.at, to));
  const label = date(time, true) + " · " + dollars(point.gain);
  const sameDay = new Date(from).toDateString() === new Date(to).toDateString();
  const short = to - from <= day;
  const left = x(time) / 4 + "%";
  const top = y(point.gain) / 1.1 + "%";
  // Pointer movement tracks elapsed time, while keyboard arrows step between
  // actual price changes. The native range alone spaces every change evenly.
  function inspect(event: PointerEvent<HTMLInputElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const offset = ((event.clientX - box.left) / box.width * 400 - 5) / 390;
    const at = from + Math.min(1, Math.max(0, offset)) * (to - from);
    const next = points.findIndex(p => p.at > at);
    setMark({ index: next < 0 ? last : Math.max(0, next - 1), at });
  }
  return <>
    <div className="pf-plot">
      <svg aria-hidden="true" viewBox="0 0 400 110" preserveAspectRatio="none">
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1={report.gain < 0n ? 1 : 0} y2={report.gain < 0n ? 0 : 1}>
            <stop stopColor="currentColor" stopOpacity=".22" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".005" />
          </linearGradient>
        </defs>
        <path d={line + "V" + y(0n) + "H5Z"} fill={"url(#" + id + ")"} />
        <path d={"M1 " + y(0n) + "H398"} stroke="#bac8dd" strokeDasharray="3 5" opacity=".43" />
        <path d={line} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
          strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
      <i style={{ left, top }} />
      {mark !== undefined && <>
        <span className="pf-marker" style={{ left }} />
        <span className="pf-readout" style={{ left: "clamp(105px," + left + ",100% - 105px)" }}>{label}</span>
      </>}
      <input type="range" min="0" max={last} value={index} aria-label="Cumulative gain or loss"
        aria-valuetext={label} onChange={e => setMark({ index: e.target.valueAsNumber })}
        onFocus={() => setMark({ index })} onBlur={() => setMark(undefined)}
        onPointerDown={e => { e.preventDefault(); e.currentTarget.focus({ preventScroll: true }); inspect(e); }}
        onPointerMove={inspect} onPointerCancel={() => setMark(undefined)}
        onPointerLeave={e => { if (e.pointerType !== "touch") setMark(undefined); }} />
    </div>
    <div className="pf-dates">
      <span>{date(from, short, !sameDay)}</span>
      {report.shorter && <span>{report.first ? "Since first position" : "Available history"}</span>}
      <span>{date(to, short, !sameDay)}</span>
    </div>
  </>;
}

export function PerformancePeriod({ days, choose }: {
  days: PerformanceRange; choose: (range: PerformanceRange) => void;
}) {
  return <div className="pf-ranges" role="group" aria-label="Performance period">
    {ranges.map(range => <button key={range} aria-pressed={days === range}
      title={range === 1 ? "24 hours" : range + " days"} onClick={() => choose(range)}>
      {range === 1 ? "24h" : range + "d"}
    </button>)}
  </div>;
}

function Chart({ report, days, choose, expand }: {
  report: Report; days: PerformanceRange; choose: (range: PerformanceRange) => void; expand?: () => void;
}) {
  const gain = dollars(report.gain);
  const summary = <span className="pf-return" data-wide={gain.length > 12 || undefined}>
    <b>{gain}</b> <span>({percent(report.percent)})</span>
  </span>;
  return <div className="pf-chart" data-direction={report.gain <= -cent ? "loss" : report.gain >= cent ? "gain" : "flat"}>
    <div className="pf-chart-head">
      {expand ? <button className="pf-change" aria-haspopup="dialog" onClick={expand}>
        <span className="sr-only">Performance </span>{summary}<Icon name="info" size={16} />
      </button> : summary}
      {!expand && <PerformancePeriod days={days} choose={choose} />}
    </div>
    <Curve key={days} report={report} />
  </div>;
}

export function PortfolioPerformance({ vault, balances, risk, total, days, choose }: {
  vault: Protocol; balances: Balances; risk: RiskBalances; total: bigint;
  days: PerformanceRange; choose: (range: PerformanceRange) => void;
}) {
  const cfg = useVault();
  const [open, setOpen] = useState(false);
  const [attempt, retry] = useState(0);
  const [data, setData] = useState<{ vaultId: string; address: string; total: bigint; history?: History }>();
  useEffect(() => {
    let current = true;
    const address = balances.address;
    const vaultId = cfg.id;
    import("@/lib/portfolio-history").then(({ readHistory }) => readHistory(vault, balances, risk, cfg))
      .then(history => {
        if (current) setData({ vaultId, address, total, history: history.value === total ? history : undefined });
      })
      .catch(() => { if (current) setData({ vaultId, address, total }); });
    return () => { current = false; };
  }, [cfg, vault, balances, risk, attempt, total]);
  if (data?.vaultId !== cfg.id || data.address !== balances.address || data.total !== total) {
    return <p className="pf-check" role="status">Reading performance…</p>;
  }
  const history = data.history;
  const report = history && performance(history, days);
  const close = () => setOpen(false);
  if (!report && history && !open) return <p className="pf-check">No changes yet</p>;
  return <section className="pf-performance" aria-label={cfg.name + " performance"}>
    {report ? <Chart report={report} days={days} choose={choose} expand={() => setOpen(true)} /> :
      <button className="pf-check" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Performance unavailable <Icon name="info" size={16} />
      </button>}
    {open && <Panel title={cfg.name + " performance"} close={close}>
      {report ? <div className="pf-report">
        <Chart report={report} days={days} choose={choose} />
        <div className="pf-math">
          <Pair label="Starting value">{dollarValue(report.opening)}</Pair>
          {report.added > 0n && <Pair label="Added to positions">{dollars(report.added)}</Pair>}
          {report.removed > 0n && <Pair label="Taken out">{dollars(-report.removed)}</Pair>}
          <Pair label={report.gain < 0n ? "Loss" : report.gain > 0n ? "Gain" : "Change"}>
            <span className={report.gain < 0n ? "negative" : report.gain > 0n ? "positive" : ""}>{dollars(report.gain)}</span>
          </Pair>
          <Pair label="Current value">{dollarValue(report.value)}</Pair>
        </div>
        <p>Gains and losses exclude what you add or take out.</p>
        {report.shorter && <p>Showing changes since {date(report.from, true)}. {report.first ?
          "That’s when your first position in this period opened." : "Earlier activity isn’t available in this browser."}</p>}
        <details className="more"><summary>How this is calculated</summary>
          <p>We compare the starting and current values of your positions, subtract what you added and add back what you took out. Transfers count at their value at the time. Wrapping keeps the same exposure.</p>
          <p>We combine the percentage returns between deposits, withdrawals and transfers. This keeps the timing of those movements separate from your return.</p>
          <p>Historical values are estimates based on vault prices and pool settlements. They exclude swap costs and network fees. This browser can keep up to 30 days of your position history.</p>
        </details>
      </div> : <>
        <p className="intro">We couldn’t verify your recent position history. You can still see your current balances and manage your positions.</p>
        <Primary onClick={() => { setOpen(false); setData(undefined); retry(n => n + 1); }}>Try again <Icon name="sync" /></Primary>
      </>}
    </Panel>}
  </section>;
}
