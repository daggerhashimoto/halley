export function fmt(n, precision = 2) {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
  });
}
export function nice(n, d = 7) {
  return n.toLocaleString('en-US', { maximumFractionDigits: d });
}
export function usd(n) {
  return '$' + fmt(n);
}
export function money(n) {
  return n > 0 && n < 0.005 ? '<$0.01' : usd(n);
}
export function pct(n, dec = 2) {
  return (n < 0 ? '−' : n > 0 ? '+' : '') + nice(Math.abs(n), dec) + '%';
}
export const price = (n) => '$' + fmt(n, n < 0.1 ? 4 : n < 1 ? 3 : 2);
export const bounded = (n) => String(Math.floor(n * 1e7 + 1e-5) / 1e7);
export const denomination = (kind) => (kind === 'Unwrap' ? 'weUSD' : 'eUSD');
