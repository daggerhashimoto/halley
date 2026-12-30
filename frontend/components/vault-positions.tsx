import { useId, type ReactNode } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Cover } from "@/velorum/components/ui/cover";
import { zapTargets, type ZapTarget, type SymbolName } from "@/lib/model";
import { quantity, SHARES, USD } from "@/lib/units";
import { TokenArt } from "@/velorum/marks";
import { Coin, Icon } from "./ui";
import { ApyButton, ApyLabel } from "./apy";

const positions = {
  eUSD: {
    purpose: "Hold tokens that target $1 each",
    mint: <>
      <h2>Your <Cover>balance</Cover> follows the basket.</h2>
      <p>If the basket grows by 10%, <b>100 eUSD</b> becomes <b>110 eUSD</b>. If the basket dips, your balance follows.</p>
    </>,
    redeem: <>
      <h2>Turn <Cover>eUSD</Cover> into USDC.</h2>
      <p>Choose how much eUSD to redeem. The vault exchanges your share of the basket for <b>USDC</b> in one step.</p>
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
      <p>Enter the number of <b>weUSD</b> tokens to redeem. The vault unwraps them at the current rate and pays you in USDC.</p>
    </>,
  },
  sUSD: {
    purpose: "Share in growth with less risk",
    mint: <>
      <h2>You can earn at <Cover>new highs.</Cover></h2>
      <p>You share in gains when the pool has enough backing. <b>xBASKET</b> covers losses first, up to its value.</p>
    </>,
    redeem: <>
      <h2>Redeem your <Cover>sUSD shares.</Cover></h2>
      <p>Your shares track your portion of sUSD. Choose how many to redeem and see their current value in <b>USDC</b>.</p>
    </>,
  },
  xBASKET: {
    purpose: "Aim for higher gains with more risk",
    mint: <>
      <h2>Your gains can <Cover>outpace the basket.</Cover></h2>
      <p>You share in growth beyond what the pool owes <b>sUSD</b>. In return, xBASKET absorbs losses first.</p>
    </>,
    redeem: <>
      <h2>Turn <Cover>xBASKET</Cover> into USDC.</h2>
      <p>Each token represents a share of the pool after sUSD is covered. Your quote reflects that share’s value in <b>USDC</b>.</p>
    </>,
  },
};

export function positionPurpose(token: ZapTarget) {
  return positions[token].purpose;
}

// Fixed geometry keeps the engraving identical on the server and in the browser.
const engraving = Array.from({ length: 18 }, (_, i) =>
  <ellipse key={i} cx="70" cy="70" rx={38 + i * .68} ry={30 + i * .44}
    transform={`rotate(${i * 11 - 45} 70 70)`} opacity={.12 + (i % 6) * .035} />);

export function PositionSeal({ token }: { token: ZapTarget | SymbolName | "USDC" }) {
  const id = useId();
  return <div className="position-seal" aria-hidden="true">
    <svg viewBox="0 0 140 140" fill="none">
      <defs>
        <radialGradient id={id + "face"} cx="33%" cy="14%" r="87%">
          <stop stopColor="#23304a" /><stop offset="1" stopColor="#080f1c" />
        </radialGradient>
        <linearGradient id={id + "rim"} x2=".8" y2="1">
          <stop stopColor="currentColor" /><stop offset=".52" stopColor="currentColor" stopOpacity=".16" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".9" />
        </linearGradient>
        <path id={id + "star"} d="M0-5C.45-.9 1-.5 4 0 1 .4 .45 .9 0 5-.45 .9-1 .4-4 0-1-.5-.45-.9 0-5Z" fill="currentColor" />
      </defs>
      <g stroke="currentColor" strokeWidth=".55">{engraving}</g>
      <g stroke="currentColor" opacity=".55" strokeLinecap="round">
        <circle cx="70" cy="70" r="55" strokeDasharray=".5 4.9" />
        <circle cx="70" cy="70" r="63" strokeDasharray=".2 32 1 39 .5 6 .2 61" />
        <circle cx="70" cy="70" r="48" strokeDasharray="1 11 .1 46 .4 8" />
      </g>
      <circle cx="70" cy="70" r="41" stroke={`url(#${id}rim)`} strokeWidth=".75" />
      <circle cx="70" cy="70" r="32" stroke={`url(#${id}rim)`} strokeWidth="1.25" fill={`url(#${id}face)`} />
      <circle cx="70" cy="70" r="28.5" stroke="currentColor" strokeOpacity=".48" strokeWidth=".55" strokeDasharray=".85 2.55" />
      <use href={"#" + id + "star"} transform="translate(91.3,35) scale(1.4)" />
      <use href={"#" + id + "star"} transform="translate(45.2,102.7) scale(.94)" />
      <use href={"#" + id + "star"} transform="translate(113,104) scale(.8)" />
      <g key={token} className="seal-orbit" stroke="currentColor" strokeLinecap="round">
        <circle cx="70" cy="70" r="41" strokeDasharray="10 248" />
        <circle cx="70" cy="70" r="41" strokeDasharray="27 231" opacity=".5" />
      </g>
    </svg>
    <TokenArt symbol={token} />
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
          if (event.pointerType !== "mouse") return;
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
      {/* Size the shared space to the longest explanation, keeping the quote and submit button still. */}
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
  const choices = zapTargets.map(token => {
    const balance = holdings?.[token];
    const unavailable = token === "sUSD" || token === "xBASKET" ? riskFailed : balancesFailed;
    const description = !holdings ? positions[token].purpose :
      balance !== undefined ? quantity(balance, token === "eUSD" ? USD : SHARES) + (token === "sUSD" ? " shares" : "") + " available" :
      unavailable ? "Balance unavailable" : "Reading balance…";
    return { token, name: token, description, explanation: mint ? positions[token].mint : positions[token].redeem };
  });
  return <PositionPicker label={mint ? "Choose your position" : "Choose what to redeem"}
    choices={choices} estimates={mint} target={target} onChange={onChange} />;
}

const directions: PositionChoice[] = [
  {
    token: "weUSD",
    name: "Wrap",
    description: <>eUSD <Icon name="arrow" size={15} /><span className="sr-only">to</span> weUSD</>,
    explanation: <>
      <h2>Your <Cover>token count</Cover> stays fixed.</h2>
      <p>You keep the same share of the basket. As it rises or falls, the value of each <b>weUSD</b> changes.</p>
    </>,
  },
  {
    token: "eUSD",
    name: "Unwrap",
    description: <>weUSD <Icon name="arrow" size={15} /><span className="sr-only">to</span> eUSD</>,
    explanation: <>
      <h2>Your <Cover>balance</Cover> follows the basket.</h2>
      <p>Each <b>eUSD</b> targets <b>$1</b>. As the basket rises or falls, the number of eUSD in your wallet changes.</p>
    </>,
  },
];

export function WrapDirections({ unwrap, onChange }: { unwrap: boolean; onChange: (unwrap: boolean) => void }) {
  return <PositionPicker label="Conversion direction" hideLabel choices={directions}
    target={unwrap ? "eUSD" : "weUSD"} onChange={token => onChange(token === "eUSD")} />;
}
