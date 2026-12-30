// El límite conservador también cubre las conversiones del motor compartido a pesos.
export function checked(n: number) {
  if (!Number.isSafeInteger(n) || Math.abs(n) > 4_000_000_000_000_000) throw Error("MCP_NARROW");
  return n;
}
export function cents(v: unknown): number {
  if (typeof v === "number") return checked(Math.round(v * 100));
  if (typeof v !== "string" || !/^-?\d{1,16}(\.\d{1,2}0*)?$/.test(v)) throw Error("MCP_EVIDENCE");
  const [whole, decimal = ""] = v.replace("-", "").split(".");
  return checked((v.startsWith("-") ? -1 : 1) * (Number(whole) * 100 + Number((decimal + "00").slice(0, 2))));
}
export function validApplication(amount: unknown): amount is string {
  if (typeof amount !== "string" || !/^\d{1,14}(\.\d{1,2}0*)?$/.test(amount)) return false;
  const value = Number(amount);
  return value > 0 && value <= 40_000_000_000_000;
}
export function cash(n: number) {
  const abs = Math.abs(checked(n));
  return (n < 0 ? "-" : "") + Math.floor(abs / 100) + "." + String(abs % 100).padStart(2, "0");
}
export function difference(value: number, previous: number) {
  const amount = checked(value - previous);
  if (!previous) return { amount: cash(amount), percent: null };
  const units = (BigInt(Math.abs(amount)) * 10000n + BigInt(Math.floor(Math.abs(previous) / 2))) /
    BigInt(Math.abs(previous));
  return { amount: cash(amount), percent: cash(Number(units) * Math.sign(amount)) };
}
export function exchange(n: number, rate: string) {
  if (!/^\d{1,12}(\.\d{1,10})?$/.test(rate) || !(Number(rate) > 0)) return null;
  const [unit, frac = ""] = rate.split(".");
  const factor = 10n ** BigInt(frac.length);
  return checked(Math.sign(n) * Number((BigInt(Math.abs(n)) * BigInt(unit + frac) + factor / 2n) / factor));
}
