import { useId, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Cover } from "@/velorum/components/ui/cover";
import { zapTargets, type ZapTarget, type SymbolName } from "@/lib/model";
import { tokenLabel, type VaultConfig } from "@/lib/vaults";
import { quantity, SHARES, USD } from "@/lib/units";
import { TokenArt } from "@/velorum/marks";
import { useVault } from "./vault-context";
import { Coin, Icon } from "./ui";
import { ApyButton, ApyLabel } from "./apy";

function positionsFor(cfg: VaultConfig) {
  const { eUSD, weUSD, sUSD, xBASKET } = cfg.tokens;
  return {
    eUSD: {
      purpose: "Hold tokens that target $1 each",
      mint: <>
        <h2>Your <Cover>balance</Cover> follows the basket.</h2>
        <p>If the basket grows by 10%, <b>100 {eUSD}</b> becomes <b>110 {eUSD}</b>. If the basket dips, your balance follows.</p>
      </>,
      redeem: <>
        <h2>Turn <Cover>{eUSD}</Cover> into USDC.</h2>
        <p>Choose how much {eUSD} to redeem. The vault exchanges your share of the basket for <b>USDC</b> in one step.</p>
      </>,
    },
    weUSD: {
      purpose: "Keep the same number of tokens",
      mint: <>
        <h2>The <Cover>price</Cover> follows the basket.</h2>
        <p>If the basket grows by 10%, a <b>$1</b> token rises to <b>$1.10</b>. If the basket dips, the price follows.</p>
      </>,
      redeem: <>
        <h2>Unwrap and redeem <Cover>in one step.</Cover></h2>
        <p>Enter the number of <b>{weUSD}</b> tokens to redeem. The vault unwraps them at the current rate and pays you in USDC.</p>
      </>,
    },
    sUSD: {
      purpose: "Share in growth with less risk",
      mint: <>
        <h2>You can earn at <Cover>new highs.</Cover></h2>
        <p>You share in gains when the pool has enough backing. <b>{xBASKET}</b> covers losses first, up to its value.</p>
      </>,
      redeem: <>
        <h2>Redeem your <Cover>{sUSD} shares.</Cover></h2>
        <p>Your shares track your portion of {sUSD}. Choose how many to redeem and see their current value in <b>USDC</b>.</p>
      </>,
    },
    xBASKET: {
      purpose: "Aim for higher gains with more risk",
      mint: <>
        <h2>Your gains can <Cover>outpace the basket.</Cover></h2>
        <p>You share in growth beyond what the pool owes <b>{sUSD}</b>. In return, {xBASKET} absorbs losses first.</p>
      </>,
      redeem: <>
        <h2>Turn <Cover>{xBASKET}</Cover> into USDC.</h2>
        <p>Each token represents a share of the pool after {sUSD} is covered. Your quote reflects that share’s value in <b>USDC</b>.</p>
      </>,
    },
  };
}

const purposes: Record<ZapTarget, string> = {
  eUSD: "Hold tokens that target $1 each",
  weUSD: "Keep the same number of tokens",
  sUSD: "Share in growth with less risk",
  xBASKET: "Aim for higher gains with more risk",
};

export function positionPurpose(token: ZapTarget) {
  return purposes[token];
}

export function PositionSeal({ token }: { token: ZapTarget | SymbolName | "USDC" }) {
  const cfg = useVault();
  const symbol = tokenLabel(cfg, token);
  return <div key={symbol} className="position-seal" aria-hidden="true" data-token={symbol}
    data-position={token in cfg.tokens ? token : undefined}>
    <TokenArt symbol={symbol} />
  </div>;
}

type PositionChoice = {
  token: ZapTarget;
  name: string;
  description: ReactNode;
  explanation: ReactNode;
};

function PositionPicker({ label, choices, target, onChange, hideLabel, estimates }: {
  label: string;
  choices: readonly PositionChoice[];
  target: ZapTarget;
  onChange: (token: ZapTarget) => void;
  hideLabel?: boolean;
  estimates?: boolean;
}) {
  const id = useId();
  const reduce = useReducedMotion();
  return <div className="vault-positions" data-position={target}>
    <div className={hideLabel ? "sr-only" : "position-label"}>
      <span id={id}>{label}</span>
      {estimates && <ApyButton />}
    </div>
    <div className="zap-targets" role="radiogroup" aria-labelledby={id}>
      {choices.map(({ token, name, description }) =>
        <label key={token} className="vault-option" data-position={token} onPointerMove={event => {
          if (reduce || event.pointerType !== "mouse") return;
          const rect = event.currentTarget.getBoundingClientRect();
          event.currentTarget.style.setProperty("--spot-x", event.clientX - rect.left + "px");
          event.currentTarget.style.setProperty("--spot-y", event.clientY - rect.top + "px");
        }}>
          <input type="radio" name={id} value={token} checked={target === token}
            aria-label={name} aria-describedby={id + token} onChange={() => onChange(token)} />
          <span className="option-content">
            <span className="option-name"><Coin symbol={token} size={22} />{name}<Icon name="check" size={16} /></span>
            <span id={id + token} className="option-purpose">{description}{estimates && <ApyLabel token={token} />}</span>
          </span>
        </label>)}
    </div>
    <div className="position-lesson">
      <div className="position-explanations" aria-live="polite" aria-atomic="true">
        {choices.map(({ token, explanation }) => <motion.div key={token} aria-hidden={target !== token}
          initial="idle" animate={!reduce && target === token ? "sweep" : "idle"}>
          {explanation}
        </motion.div>)}
      </div>
      <PositionSeal token={target} />
    </div>
  </div>;
}

export function VaultPositions({ mint, target, holdings, balancesFailed, riskFailed, onChange }: {
  mint: boolean;
  target: ZapTarget;
  holdings?: Partial<Record<ZapTarget, bigint>>;
  balancesFailed: boolean;
  riskFailed: boolean;
  onChange: (token: ZapTarget) => void;
}) {
  const cfg = useVault();
  const positions = positionsFor(cfg);
  const choices = zapTargets.map(token => {
    const balance = holdings?.[token];
    const unavailable = token === "sUSD" || token === "xBASKET" ? riskFailed : balancesFailed;
    const description = !holdings ? positions[token].purpose :
      balance !== undefined ? quantity(balance, token === "eUSD" ? USD : SHARES) + (token === "sUSD" ? " shares" : "") + " available" :
      unavailable ? "Balance unavailable" : "Reading balance…";
    return { token, name: tokenLabel(cfg, token), description, explanation: mint ? positions[token].mint : positions[token].redeem };
  });
  return <PositionPicker label={mint ? "Choose your position" : "Choose what to redeem"}
    choices={choices} estimates={mint} target={target} onChange={onChange} />;
}

export function WrapDirections({ unwrap, onChange }: { unwrap: boolean; onChange: (unwrap: boolean) => void }) {
  const cfg = useVault();
  const { eUSD, weUSD } = cfg.tokens;
  const directions: PositionChoice[] = [
    {
      token: "weUSD",
      name: "Wrap",
      description: <>{eUSD} <Icon name="arrow" size={15} /><span className="sr-only">to</span> {weUSD}</>,
      explanation: <>
        <h2>Your <Cover>token count</Cover> stays fixed.</h2>
        <p>You keep the same share of the basket. As it rises or falls, the value of each <b>{weUSD}</b> changes.</p>
      </>,
    },
    {
      token: "eUSD",
      name: "Unwrap",
      description: <>{weUSD} <Icon name="arrow" size={15} /><span className="sr-only">to</span> {eUSD}</>,
      explanation: <>
        <h2>Your <Cover>balance</Cover> follows the basket.</h2>
        <p>Each <b>{eUSD}</b> targets <b>$1</b>. As the basket rises or falls, the number of {eUSD} in your wallet changes.</p>
      </>,
    },
  ];
  return <PositionPicker label="Conversion direction" hideLabel choices={directions}
    target={unwrap ? "eUSD" : "weUSD"} onChange={token => onChange(token === "eUSD")} />;
}
