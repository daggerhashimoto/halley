export const symbols = ['tUSDC', 'tEURC', 'tCETES', 'tAAPL', 'tNVDA'];
export const names = ['USD Coin', 'Euro Coin', 'Mexican T-bills', 'Apple', 'NVIDIA'];
export const initial = () => ({
  supply: 12500,
  liquid: 100,
  locked: 100,
  free: 2500,
  prices: [1, 1.1, 0.05, 200, 125],
  units: [0.35, 0.25 / 1.1, 4, 0.12 / 200, 0.08 / 125],
  events: [],
});
const sum = (a) => a.reduce((x, y) => x + y, 0);
export function model(v, pct = 0, market = -1) {
  const prices = v.prices.map((p, i) => p * (1 + (market === -1 || market === i ? pct / 100 : 0)));
  const values = prices.map((p, i) => p * v.units[i]);
  const rate = sum(values),
    weights = values.map((x) => x / rate);
  return {
    prices,
    rate,
    weights,
    total: rate * v.supply,
    balance: v.liquid * rate,
    capacity: v.free * rate,
    worth: (v.liquid + v.locked) * rate,
  };
}
export function limit(v, action) {
  const m = model(v);
  return { Mint: m.capacity, Redeem: m.balance, Wrap: m.balance, Unwrap: v.locked }[action] ?? 0;
}
export function apply(v, action, n) {
  if (!Number.isFinite(n) || n <= 0 || n > limit(v, action) + 1e-9) throw Error('Invalid amount');
  const s = action === 'Unwrap' ? n : n / model(v).rate;
  if (action === 'Mint' || action === 'Redeem') {
    const change = s * (action === 'Mint' ? 1 : -1);
    v.supply += change;
    v.liquid += change;
    v.free -= change;
  } else {
    const change = s * (action === 'Wrap' ? 1 : -1);
    v.liquid -= change;
    v.locked += change;
  }
  for (let k of ['liquid', 'locked', 'free']) if (Math.abs(v[k]) < 1e-9) v[k] = 0;
}

export function split(change) {
  const collateral = 150 + change * 1.5;
  const senior = Math.min(100, collateral);
  return { collateral, senior, junior: collateral - senior };
}

export function transact(v, kind, value, market = -1) {
  const next = { ...v },
    before = model(v);
  if (kind === 'Rebase') {
    if (!Number.isInteger(value) || value === 0 || Math.abs(value) > 30)
      throw Error('Choose a change from −30% to +30%.');
    if (!Number.isInteger(market) || market < -1 || market >= symbols.length)
      throw Error('Choose an asset in the reserve.');
    const projected = model(v, value, market);
    if (projected.rate < 0.05 || projected.rate > 10) throw Error('Outside the demo range.');
    next.prices = projected.prices;
  } else apply(next, kind, value);
  const event = {
    kind,
    market,
    value,
    before,
    after: model(next),
    oldWrapped: v.locked,
    newWrapped: next.locked,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  };
  return { ...next, events: [event, ...v.events] };
}
