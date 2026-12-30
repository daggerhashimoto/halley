"use client";

import { useEffect, useId, useRef } from "react";
import { useVault } from "./vault-context";

// The paths follow the bevels in each source render, in source-space coordinates.
// Draw back to front so the pieces can close together without exposing a cut edge.
const vault = {
  width: 1254, height: 1254, file: "vault",
  floor: "M0 953L153 946Q154 957 185 969L515 1091Q575 1114 640 1088L1133 854 1254 932V1254H0Z",
  plates: [
    ["eUSD", "M152 891Q151 874 186 858L350 784 970 699 1131 749Q1165 760 1163 776L1161 827Q1160 842 1129 855L637 1088Q578 1113 514 1089L183 968Q153 957 152 945Z"],
    ["sUSD", "M148 712Q149 698 186 680L345 606 952 533 1124 589Q1157 601 1155 616L1154 665Q1154 680 1124 693L644 914Q584 941 517 919L180 797Q147 785 148 768Z"],
    ["weUSD", "M135 523Q136 509 172 494L354 415 956 344 1133 398Q1164 408 1163 426L1160 481Q1160 500 1128 514L665 730Q605 757 538 735L165 606Q136 596 136 582Z"],
    ["xBASKET", "M129 304Q130 287 164 273L573 80Q629 55 707 74L1145 198Q1178 207 1178 225L1176 299Q1176 314 1141 331L721 542Q645 580 554 549L163 418Q130 407 130 391Z"],
  ],
} as const;

const split = {
  width: 800, height: 600, file: "split",
  floor: "M0 399L87 416Q88 424 106 429L349 492Q386 501 421 490L732 366 800 350V600H0Z",
  plates: [
    ["xBASKET", "M87 383Q87 373 104 368L396 266Q449 247 508 261L717 310Q737 314 737 325L736 358Q735 364 719 371L421 488Q384 500 345 489L104 426Q87 422 87 416Z"],
    ["sUSD", "M84 170Q85 153 113 144L420 31Q456 18 501 27L709 81Q740 89 739 103L738 181Q737 193 712 204L441 323Q376 348 305 326L111 272Q84 264 84 250Z"],
  ],
} as const;

function product(token: "xBASKET" | "sUSD") {
  return {
    width: 800, height: 450, file: token === "sUSD" ? "chrome" : "blue",
    floor: "M0 232L70 244Q70 254 92 265L257 348Q296 363 333 347L736 169 800 170V450H0Z",
    plates: [[token, "M70 206Q70 193 94 184L519 23Q552 11 584 26L724 104Q739 113 738 125L737 158Q737 169 718 177L333 346Q298 362 257 346L88 262Q70 254 70 241Z"]],
  } as const;
}

type Scene = "vault" | "split" | "xBASKET" | "sUSD";

// Observe the host, never the moving surfaces. This keeps pointer and keyboard
// targets stationary, and leaves touch scrolling and the underlying controls alone.
function useReflection(scene: Scene) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stage = ref.current!;
    const host = stage.parentElement!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let timer = 0;
    let x = 0, y = 0;

    function rest() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      frame = 0;
      delete stage.dataset.lit;
      stage.style.removeProperty("--light-x");
      stage.style.removeProperty("--light-y");
    }
    function track(event: PointerEvent) {
      if (reduce.matches) return;
      clearTimeout(timer);
      x = event.clientX;
      y = event.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const box = stage.getBoundingClientRect();
        if (!box.width || x < box.left || x > box.right || y < box.top || y > box.bottom) {
          if (stage.dataset.lit) rest();
          return;
        }
        const u = (x - box.left) / box.width;
        const v = (y - box.top) / box.height;
        // Follow the V-shaped near edge of the chrome plate in the split view.
        const boundary = scene === "split" ? .55 - Math.abs(u - .46) * (u > .46 ? .48 : .34) : .5;
        stage.dataset.lit = v < boundary ? "upper" : "lower";
        stage.style.setProperty("--light-x", (2 * u - 1).toFixed(3));
        stage.style.setProperty("--light-y", (2 * v - 1).toFixed(3));
      });
    }
    function release(event: PointerEvent) {
      if (event.pointerType === "mouse") {
        if (event.type === "pointerleave") rest();
      } else if (frame || stage.dataset.lit) {
        // Quick taps can end before the first frame. Let the lift finish.
        clearTimeout(timer);
        timer = window.setTimeout(rest, 430);
      }
    }

    host.addEventListener("pointermove", track, { passive: true });
    host.addEventListener("pointerdown", track, { passive: true });
    host.addEventListener("pointerup", release);
    host.addEventListener("pointercancel", rest);
    host.addEventListener("pointerleave", release);
    window.addEventListener("blur", rest);
    reduce.addEventListener("change", rest);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      host.removeEventListener("pointermove", track);
      host.removeEventListener("pointerdown", track);
      host.removeEventListener("pointerup", release);
      host.removeEventListener("pointercancel", rest);
      host.removeEventListener("pointerleave", release);
      window.removeEventListener("blur", rest);
      reduce.removeEventListener("change", rest);
    };
  }, [scene]);
  return ref;
}

export function Optical({ scene }: { scene: Scene }) {
  const id = useId();
  const config = useVault();
  const ref = useReflection(scene);
  if (scene === "vault" && config.id === "omnichain-yield") {
    const orbit = <image href="/optical/omnichain.webp" width="1254" height="1254" />;
    return <div className="optical optical-vault optical-orbit" data-vault={config.id} ref={ref} aria-hidden="true">
      <svg viewBox="0 0 1254 1254">
        <defs>
          {/* The sphere has a clear gap around it, from radius 115 to 130. */}
          <clipPath id={id + "-core"}><circle cx="626" cy="600" r="122" /></clipPath>
          <clipPath id={id + "-rings"}>
            <path clipRule="evenodd" d="M0 0H1254V1254H0Z M504 600a122 122 0 1 0 244 0a122 122 0 1 0 -244 0Z" />
          </clipPath>
          <mask id={id + "-surface"} style={{ maskType: "alpha" }}>{orbit}</mask>
          <linearGradient id={id + "-shine"} x2="1" y2=".32">
            <stop stopColor="#abdfff" stopOpacity="0" />
            <stop offset=".48" stopColor="#d8ffff" stopOpacity=".5" />
            <stop offset=".52" stopColor="white" stopOpacity=".25" />
            <stop offset="1" stopColor="#abfaff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g className="optical-piece" data-layer="rings" clipPath={`url(#${id}-rings)`}>
          {orbit}
          <g mask={`url(#${id}-surface)`}>
            <rect className="optical-arrival" x="375" width="504" height="1254" fill={`url(#${id}-shine)`} />
            <rect className="optical-reflection" x="375" width="504" height="1254" fill={`url(#${id}-shine)`} />
          </g>
        </g>
        <g className="optical-piece" data-layer="core" clipPath={`url(#${id}-core)`}>{orbit}</g>
      </svg>
    </div>;
  }
  const { width, height, file, plates, floor } = scene === "split" ? split :
    scene === "sUSD" || scene === "xBASKET" ? product(scene) : vault;
  const view = scene === "split" ? "0 -60 800 720" : `0 0 ${width} ${height}`;
  const photo = <image href={`/optical/${file}.webp`} width={width} height={height} />;
  return <div className={`optical optical-${scene}`} data-vault={config.id} ref={ref} aria-hidden="true">
    <svg viewBox={view}>
      <defs>
        <clipPath id={id + "-floor"}><path d={floor} /></clipPath>
        {/* Extract reflected blue light from the white studio floor. Spread the
            mask underneath the white highlights so their centres stay luminous. */}
        <filter id={id + "-bounce"} colorInterpolationFilters="sRGB">
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  -2.6 0 2.6 -.12 0" />
          <feGaussianBlur stdDeviation={width / 39} />
          <feComponentTransfer><feFuncA type="gamma" amplitude="1.12" exponent="1.65" offset="-.035" /></feComponentTransfer>
          <feComposite in="SourceGraphic" operator="in" />
          <feColorMatrix values=".93 0 0 0 -.1  0 .8 .15 0 -.1  0 0 1.1 0 0  0 0 0 1 0" />
        </filter>
        {scene === "split" && <linearGradient id={id + "-glass"}>
          <stop stopColor="#0023bd" />
          <stop offset=".45" stopColor="#001e99" />
          <stop offset=".6" stopColor="#0025ac" />
          <stop offset="1" stopColor="#004dff" />
        </linearGradient>}
        <linearGradient id={id + "-stripe"} x1="0" x2="1" y1="0" y2=".24">
          <stop stopColor="#b6ddff" stopOpacity="0" />
          <stop offset=".35" stopColor="#b6ddff" stopOpacity=".12" />
          <stop offset=".51" stopColor="white" stopOpacity=".45" />
          <stop offset=".53" stopColor="white" stopOpacity=".15" />
          <stop offset="1" stopColor="#a2cfff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g className="optical-floor">
        <g className="on-dark" filter={`url(#${id}-bounce)`}><g clipPath={`url(#${id}-floor)`}>{photo}</g></g>
        <g className="on-light" clipPath={`url(#${id}-floor)`}>{photo}</g>
      </g>
      {plates.map(([token, path]) => <g key={token} className="optical-piece" data-layer={token}>
        <clipPath id={id + token}><path d={path} /></clipPath>
        <g clipPath={`url(#${id}${token})`}>
          {photo}
          {/* The chrome obscures this strip of blue glass in the source. Continue
              its top face and bevel where separating the two reveals the join. */}
          {scene === "split" && token === "xBASKET" && <>
            <path fill={`url(#${id}-glass)`} d="M234 309V230H577V270L439 327Q382 350 301 328Z" />
          </>}
          {scene === "split" && <rect className="optical-shade" width={width} height={height} fill="#060b28" />}
          <rect className="optical-arrival" x={width * .29} width={width * .42} height={height} fill={`url(#${id}-stripe)`} />
          <rect className="optical-reflection" x={width * .29} width={width * .42} height={height} fill={`url(#${id}-stripe)`} />
        </g>
      </g>)}
      {scene === "split" && <>
        <g className="optical-callout" data-layer="sUSD">
          <path d="M534 136 654 8H770" />
          <circle cx="534" cy="136" r="6" />
          <text x="770" y="-5">{config.tokens.sUSD}</text>
        </g>
        <g className="optical-callout" data-layer="xBASKET">
          <path d="M511 388 620 547H770" />
          <circle cx="511" cy="388" r="6" />
          <text x="770" y="534">{config.tokens.xBASKET}</text>
        </g>
      </>}
    </svg>
  </div>;
}
