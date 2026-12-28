import { memo } from 'react';

// Build each depth of the sky once as a path, not one element per point.
const fract = (v) => v - Math.floor(v);
const sample = (i) => fract(Math.sin(i * 59.437 + 15.713) * 5927.817);
const stars = (count, seed) =>
  Array.from({ length: count }, (_, i) => {
    const j = seed + i * 2;
    return 'M' + Math.floor(sample(j) * 1560) + ' ' + Math.floor(sample(j + 1) * 1000) + 'h.08';
  }).join('');

const layers = [
  [stars(1750, 83), '.69', '#c6dcff', '.42'],
  [stars(445, 7213), '1.1', '#9fc0ff', '.53'],
  [stars(174, 5400), '.95', '#ffdf9a', '.72'],
  [stars(96, 4300), '1.42', '#eff4ff', '.69'],
];

export const Flare = ({ x, y, size, index, cold = false }) => (
  <g transform={'translate(' + x + ' ' + y + ') scale(' + size + ')'}>
    <g
      className="scintilla"
      style={{ animationDelay: -index * 1.71 + 's', animationDuration: 3.6 + (index % 4) + 's' }}
    >
      <circle r="12" fill={cold ? 'url(#cobalt-glow)' : 'url(#topaz-glow)'} />
      <path
        d="M0 -9Q.24 -.56 1 -.4L6 0Q.42 .37 .36 .98L0 9Q-.3 .42 -1 .36L-6 0Q-.36 -.36 -.3 -1Z"
        fill={cold ? '#cedfff' : '#ffe5b3'}
      />
      <circle r="1.14" fill="#fffcf4" />
    </g>
  </g>
);

export const NightSky = memo(function NightSky() {
  return (
    <div className="night" aria-hidden="true">
      <div className="far-nebula" />
      <svg
        width="100%"
        height="100%"
        viewBox="0 0 1560 1000"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
      >
        <defs>
          <radialGradient id="cobalt-glow">
            <stop stopColor="#e9f5ff" />
            <stop offset=".23" stopColor="#739fff" stopOpacity=".46" />
            <stop offset="1" stopColor="#476fff" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="topaz-glow">
            <stop stopColor="#fffacf" />
            <stop offset=".23" stopColor="#ffba68" stopOpacity=".45" />
            <stop offset="1" stopColor="#e68d4c" stopOpacity="0" />
          </radialGradient>
        </defs>
        <g strokeLinecap="round">
          {layers.map(([d, w, c, opacity], i) => (
            <path key={i} d={d} stroke={c} strokeWidth={w} opacity={opacity} />
          ))}
        </g>
        {[
          [64, 178, 1.03],
          [690, 68, 0.5],
          [552, 113, 0.76],
          [1002, 123, 0.46],
          [865, 64, 0.45],
          [1421, 77, 0.46],
          [1510, 385, 0.82],
          [1486, 800, 1.1],
          [919, 593, 0.82],
          [1520, 656, 0.47],
          [56, 854, 0.55],
          [491, 903, 0.55],
          [483, 336, 0.57],
          [294, 139, 0.43],
          [328, 891, 0.83],
          [665, 962, 0.42],
          [1202, 923, 0.6],
          [1118, 841, 0.97],
          [295, 448, 0.45],
          [395, 719, 0.45],
          [752, 552, 0.3],
        ].map(([x, y, size], i) => (
          <Flare key={i} x={x} y={y} size={size} index={i} cold={i % 3 !== 0} />
        ))}
      </svg>
    </div>
  );
});
// Project four belts of orbiting stars onto the inclined galaxy. The distant sky stays fixed.
const arms = [236, 402, 536, 688].map((radius, band) => {
  const trace = Array.from({ length: 145 }, (_, i) => {
    const key = i * 12 + band * 617;
    const t = 2 * Math.PI * sample(key);
    const r = radius + (sample(key + 2) - 0.5) * 127 + 34 * Math.sin(t * 3);
    return 'M' + Math.round(r * Math.cos(t)) + ' ' + Math.round(r * Math.sin(t)) + 'h.05';
  }).join('');
  return { trace, radius, period: [27, 42, 59, 89][band], light: band % 2 ? '#c4e1ff' : '#ffe1a1' };
});
export function StarDust() {
  return (
    <g transform="translate(887 418) rotate(-17) scale(1 .44)" strokeLinecap="round">
      {arms.map(({ radius, trace, period, light }, index) => (
        <g
          key={radius}
          className="dust"
          style={{ animationDuration: period + 's', animationDelay: -17 * index + 's' }}
        >
          <path d={trace} stroke={light} opacity=".83" strokeWidth={index === 3 ? 3.3 : 4.2} />
          <circle r="8" cx={radius} fill={light} opacity=".95" />
          <circle r="20" cx={radius} fill={index % 2 ? 'url(#cobalt-glow)' : 'url(#topaz-glow)'} />
        </g>
      ))}
    </g>
  );
}
