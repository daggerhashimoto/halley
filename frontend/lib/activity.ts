import { assets, type Receipt, type SymbolName } from "./model.ts";
import { defaultVault, tokenLabel, type VaultConfig } from "./vaults.ts";
import { formatUnits, quantity, SHARES, USD } from "./units.ts";

type RecordLabel = { token?: Receipt["token"]; title: string; subtitle?: string };
export function inputLabel(item: Receipt, exact = false, cfg: VaultConfig = defaultVault) {
  if (!item.input) return;
  const fmt = exact ? formatUnits : quantity;
  const { method, token } = item;
  const unit = method === "zap_out" ? token :
    method === "wrap_shares" || method === "redeem_shares" ? "eUSD" :
      method === "wrap_amount" || method === "redeem_amount" ? "eUSD" :
        method === "unwrap" || method === "mint_senior" || method === "mint_junior" ? "weUSD" :
          method === "redeem_senior" ? "sUSD" : method === "redeem_junior" ? "xBASKET" : undefined;
  if (!unit) return;
  const nominal = method === "wrap_amount" || method === "redeem_amount";
  const shares = !nominal && (unit === "eUSD" || unit === "sUSD");
  return fmt(BigInt(item.input), nominal ? USD : SHARES) + " " + tokenLabel(cfg, unit) + (shares ? " shares" : "");
}

// Receipts from earlier versions may lack an input or a nominal transfer event.
// Never turn the original review's estimated output into a confirmed quantity.
export function recordLabel(item: Receipt, cfg: VaultConfig = defaultVault): RecordLabel {
  const { method, token, zap, returned, nominal, minted, unwrapped } = item;
  const t = (role: string) => tokenLabel(cfg, role);
  const secondary = item.claimsCreated?.length ? "Tokens set aside at redemption" : undefined;
  const fallback = { title: item.label, token, subtitle: secondary };
  if (item.phase !== "Confirmed") return fallback;
  const input = inputLabel(item, false, cfg);
  const output = returned?.length === 1 ? quantity(BigInt(returned[0]), SHARES) : undefined;
  if (method === "faucet_usdc") return {
    token: "USDC", title: "Received " + (item.input ? quantity(BigInt(item.input)) : "1,000") + " USDC",
    subtitle: "Stellar Testnet faucet",
  };
  if (method === "mint_basket_pack") return { title: "Received basket tokens", subtitle: cfg.name + " basket" };
  if (method === "zap_in" && token) {
    const label = t(token);
    if (!zap) return { token, title: "Minted " + label, subtitle: "Paid with USDC" };
    const amount = token === "eUSD" || token === "sUSD" ?
      nominal && quantity(BigInt(nominal)) : zap.targetOut && quantity(BigInt(zap.targetOut), SHARES);
    return { token, title: "Minted " + (amount ? amount + " " : "") + label, subtitle: "Spent " + quantity(BigInt(zap.usdc)) + " USDC" };
  }
  if (method === "zap_out") {
    const label = token ? t(token) : undefined;
    const source = nominal && (token === "eUSD" || token === "sUSD") ? quantity(BigInt(nominal)) + " " + label : input || label;
    if (!zap) return { token: "USDC", title: "Redeemed " + (source ?? "position"), subtitle: "Received USDC" };
    return { token: "USDC", title: "Received " + quantity(BigInt(zap.usdc)) + " USDC",
      subtitle: source ? "Redeemed " + source : "Redeemed position" };
  }
  if (method === "mint_shares" || method === "mint_senior" || method === "mint_junior") {
    const unit = method === "mint_shares" ? "eUSD" : method === "mint_senior" ? "sUSD" : "xBASKET";
    const amount = unit === "xBASKET" ? output : minted && quantity(BigInt(minted));
    return { token: unit, title: "Minted " + (amount ? amount + " " : "") + t(unit), subtitle:
      unit === "eUSD" ? "Used basket tokens" : input ? "Used " + input : "Used " + t("weUSD") };
  }
  if (method === "redeem_all" || method === "redeem_amount" || method === "redeem_shares") {
    const amount = nominal ? quantity(BigInt(nominal)) + " " + t("eUSD") : input;
    return { token: item.claimsCreated?.[0] || "eUSD", title: "Redeemed " + (amount || t("eUSD")),
      subtitle: secondary || (item.claimsCreated ? "Received basket tokens" : cfg.name + " basket") };
  }
  if (method === "redeem_senior" || method === "redeem_junior") {
    return { token: "weUSD", title: "Redeemed " + (input || t(method === "redeem_senior" ? "sUSD" : "xBASKET")),
      subtitle: output ? "Received " + output + " " + t("weUSD") : undefined };
  }
  if (method === "wrap_amount" || method === "wrap_shares" || method === "unwrap") {
    const unwrap = method === "unwrap";
    const received = unwrap ? unwrapped && quantity(BigInt(unwrapped)) + " " + t("eUSD") : output && output + " " + t("weUSD");
    return { token: unwrap ? "eUSD" : "weUSD", title: input ? (unwrap ? "Unwrapped " : "Wrapped ") + input : item.label,
      subtitle: received ? "Received " + received : undefined };
  }
  if (method === "claim" && token && token in assets && returned?.length) return {
    token, title: "Claimed " + quantity(BigInt(returned[0]), assets[token as SymbolName].decimals) + " " + token,
    subtitle: "From your redemption",
  };
  return { ...fallback, subtitle: item.outcome };
}

export function groupActivity(history: Receipt[], now = new Date()) {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const groups = new Map<string, Receipt[]>();
  for (const item of history) {
    const date = new Date(item.time);
    const title = date.toDateString() === now.toDateString() ? "Today" :
      date.toDateString() === yesterday.toDateString() ? "Yesterday" :
        date.toLocaleDateString(undefined, { month: "short", day: "numeric",
          year: date.getFullYear() === now.getFullYear() ? undefined : "numeric" });
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title)!.push(item);
  }
  return Array.from(groups);
}
