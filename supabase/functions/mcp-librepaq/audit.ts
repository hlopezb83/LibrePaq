import { ruleVersion } from "./audit-rules.ts";
import { accounting } from "./audit-accounting.ts";
import { bank } from "./audit-bank.ts";
import { fiscal } from "./audit-fiscal.ts";
import {
  type Coverage,
  Month,
  type Priority,
  type Rule,
  rules,
  type Signal,
  type Sources,
  tally,
} from "./audit-model.ts";
import type { Data } from "./finance.ts";
import { cash, cents } from "./money.ts";

const rank = { critical: 0, high: 1, medium: 2 };
const encoder = new TextEncoder();
async function fingerprint(value: unknown) {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, "0")).join("");
}
function combine(dst: Coverage, src: Coverage) {
  for (const field of ["universe", "evaluated", "excluded", "notEvaluated", "findings"] as const) {
    dst[field] += src[field];
  }
  for (const [k, n] of Object.entries(src.reasons)) dst.reasons[k] = (dst.reasons[k] ?? 0) + n;
}
function evidence(group: Signal[]) {
  const values = new Map<string, Data>();
  for (const item of group) for (const v of item.evidence) values.set(JSON.stringify(v), v);
  return [...values.values()];
}
async function finding(scope: Data, group: Signal[]) {
  group.sort((a, b) =>
    rank[a.priority] - rank[b.priority] || a.rule.localeCompare(b.rule) || b.month - a.month
  );
  const first = group[0];
  const ruleSet = [...new Set(group.map((v) => v.rule))];
  const areas = [...new Set(ruleSet.map((id) => rules[id][0]))];
  const cases = [...new Map(group.map((v) => [v.rule, v])).keys()].map((id) =>
    group.find((v) => v.rule === id)!
  );
  const records = evidence(group);
  const caseId = await fingerprint([scope.company, scope.kind, scope.id, scope.year, first.key]);
  const revision = await fingerprint(group);
  return {
    caseId,
    revision,
    priority: first.priority,
    date: first.date,
    amount: first.amount,
    currency: first.currency,
    area: areas[0],
    areas,
    months: [...new Set(group.map((v) => v.month))].sort((a, b) => a - b),
    rules: ruleSet,
    title: rules[first.rule][1],
    fact: first.fact,
    hypothesis: first.hypothesis,
    missing: first.missing,
    recommendation: rules[first.rule][2],
    resolution: rules[first.rule][3],
    reasons: cases.map((v) => ({
      rule: v.rule,
      fact: v.fact,
      hypothesis: v.hypothesis,
      missing: v.missing,
      detail: v.detail,
      area: rules[v.rule][0],
      recommendation: rules[v.rule][2],
      resolution: rules[v.rule][3],
    })),
    evidence: records.slice(0, 30),
    evidenceCount: records.length,
  };
}
type Finding = Awaited<ReturnType<typeof finding>>;
function totals(items: Finding[], sources: Sources) {
  const byPriority: Record<Priority, number> = { critical: 0, high: 0, medium: 0 };
  const sums = new Map<string, number>();
  let unquantified = 0, overlapping = 0;
  const used = new Set<string>();
  for (const f of items) {
    byPriority[f.priority]++;
    if (f.amount === null) {
      unquantified++;
      continue;
    }
    // Los comparativos contra el corte y los saldos de control son diagnósticos.
    // No se vuelven a sumar como movimientos independientes.
    const keys = f.evidence.flatMap((e) => [e.journalId, e.uuid, e.sourceId].filter(Boolean).map(String));
    if (f.rules.some((r) => ["H10", "H11"].includes(r)) || keys.some((k) => used.has(k))) {
      overlapping++;
      continue;
    }
    for (const k of keys) used.add(k);
    sums.set(f.currency, (sums.get(f.currency) ?? 0) + Math.abs(cents(f.amount)));
  }
  return {
    ruleVersion,
    cases: items.length,
    byPriority,
    unquantified,
    excludedFromExposure: overlapping,
    exposureByCurrency: Object.fromEntries([...sums].map(([k, n]) => [k, cash(n)])),
    sourceInventoryConfirmed: false,
    sourcePaused: sources.paused ?? null,
  };
}
export async function audit(
  action: string,
  s: Sources,
  args: Data,
  scope: Data,
  skip: number,
  size: number,
): Promise<Data> {
  const filter = args.rules ?? Object.keys(rules);
  if (
    !Array.isArray(filter) || !filter.length ||
    !filter.every((r): r is Rule => typeof r === "string" && Object.hasOwn(rules, r))
  ) throw Error("MCP_INPUT");
  const requested = [...new Set(filter)].sort();
  const selected = args.accountId as string | undefined;
  const coverage = new Map(requested.map((r) => [r, tally()]));
  const months: Data[] = [];
  const groups = new Map<string, Signal[]>();
  for (let i = Number(args.fromPeriod); i <= Number(args.toPeriod); i++) {
    const m = new Month(s, Number(args.year), i, selected, requested);
    accounting(m);
    bank(m);
    fiscal(m);
    for (const [r, v] of m.counts) combine(coverage.get(r)!, v);
    for (const v of m.signals) {
      if (!groups.has(v.key)) groups.set(v.key, []);
      groups.get(v.key)!.push(v);
    }
    months.push({
      period: i,
      closing: i === 13,
      rules: Object.fromEntries(m.counts),
      cases: new Set(m.signals.map((v) => v.key)).size,
      notices: m.notices.slice(0, 10),
      noticeCount: m.notices.length,
    });
  }
  const missing = [...coverage].filter(([, v]) => v.notEvaluated > 0).map(([r]) => r);
  const all = await Promise.all([...groups.values()].map((group) => finding(scope, group)));
  const items = all.filter((f) =>
    (!args.rule || f.rules.includes(args.rule as Rule)) && (!args.priority || f.priority === args.priority) &&
    (!args.area || f.areas.some((a) => a.toLowerCase() === String(args.area).toLowerCase())) &&
    (!args.period || f.months.includes(Number(args.period))) && (!args.caseId || args.caseId === f.caseId)
  );
  items.sort((a, b) =>
    rank[a.priority] - rank[b.priority] || a.currency.localeCompare(b.currency) ||
    (b.amount ? cents(b.amount) : 0) - (a.amount ? cents(a.amount) : 0) || a.date.localeCompare(b.date) ||
    a.caseId.localeCompare(b.caseId)
  );
  const rows = items.slice(skip, skip + size).map((f) => {
    if (action === "consultar_hallazgos") return f;
    const { reasons, ...main } = f;
    return { ...main, evidence: main.evidence.slice(0, 4), reasonCount: reasons.length };
  });
  return {
    source: "audit",
    dateBasis: "accountingAndEvidence",
    universe: all.length,
    missing,
    matchedCount: items.length,
    rows,
    totals: totals(items, s),
    months,
    rules: Object.fromEntries(coverage),
  };
}
