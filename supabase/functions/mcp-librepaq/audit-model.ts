import type { Data } from "./finance.ts";
import { cash, cents } from "./money.ts";

import type { Rule } from "./audit-rules.ts";
export { type Rule, rules } from "./audit-rules.ts";

export type Priority = "critical" | "high" | "medium";
export type Line = {
  id: string;
  account: string;
  dr: string;
  cr: string;
  ref: string | null;
  currency: string;
  unit: string | null;
  rate: string | null;
  type: string;
  code: string;
};
export type Journal = {
  id: string;
  month: number;
  date: string | null;
  type: string;
  origin: string;
  status: string;
  active: boolean;
  reverses: string | null;
  lines: Line[];
  docs: string[];
};
export type Payment = {
  invoice: string;
  date: string;
  part: string;
  amount: string;
  unit: string;
  currency: string;
  rate: string;
  source: string;
};
export type Doc = {
  id: string;
  uuid: string;
  type: string;
  date: string;
  paid: string;
  status: string;
  checkedAt: string | null;
  direction: string;
  foreign: boolean;
  method: string;
  counterparty: string;
  currency: string;
  rate: string;
  amount: string;
  related: string;
  replacements: string[];
  payments: Payment[];
};
export type BankLine = {
  bankId: string;
  accountId: string;
  statementId: string;
  version: number;
  currency: string;
  sourceId: string;
  lineId: string;
  date: string;
  settled: string | null;
  amount: string;
  applied: string | null;
  posted: string | null;
  reserved: string | null;
  journals: string[];
};
type Cut = {
  period: string;
  cutoff: string;
  coverage: { unmapped: string[] };
  origin: null | {
    period: string;
    cutoff: string;
    stale: boolean;
    asOf: string;
    sources: number;
    covered: number;
    incomplete: number;
    unacknowledged: number;
    expected: Record<string, number>;
  };
  actual: Record<string, number>;
  difference: Record<string, number>;
};
type Event = {
  id: string;
  kind: string;
  version: string;
  current: boolean;
  date: string;
  paymentDate: string;
  status: string;
  journalId: string | null;
  outsidePeriod?: boolean;
  uuid: string;
  amount: string;
  rate: string;
  currency: string;
  xml: { rate: string; currency: string; paymentDate: string } | null;
};
type TaxDoc = {
  id: string;
  month: number;
  kind: string;
  filedOn: string;
  paidOn: string;
  folio: string;
  concepts: { code: string; cents: string; favor: string }[];
};
export type Sources = {
  journals: Journal[];
  documents: Doc[];
  bankLines?: BankLine[];
  accounts: { id: string; code: string; role: string; nature: string; opening: string | null }[];
  banks?: { bankId: string; currency: string; accountId: string }[];
  statements?: {
    bankId: string;
    statementId: string;
    verified: boolean;
    start: string;
    end: string;
    currency: string;
  }[];
  cutoff: string;
  paused: boolean;
  events: Event[];
  cuts: Cut[];
  fiscal: TaxDoc[] | null;
  fiscalAllowed: boolean;
};
export type Signal = {
  key: string;
  rule: Rule;
  month: number;
  priority: Priority;
  date: string;
  amount: string | null;
  currency: string;
  fact: string;
  hypothesis: string;
  missing: string | null;
  evidence: Data[];
  detail: Data;
};
export type Coverage = {
  universe: number;
  evaluated: number;
  excluded: number;
  notEvaluated: number;
  reasons: Record<string, number>;
  findings: number;
};
export const tally = (): Coverage => ({
  universe: 0,
  evaluated: 0,
  excluded: 0,
  notEvaluated: 0,
  reasons: {},
  findings: 0,
});
export const delta = (l: Line) => cents(l.dr) - cents(l.cr);
export const journalAmount = (j: Journal) => j.lines.reduce((n, l) => n + cents(l.dr), 0);
export const signature = (j: Journal, sign = 1) =>
  JSON.stringify(j.lines.map((l) => [l.account, sign * delta(l)]).sort());
export const bankEvidence = (l: BankLine) => ({
  bankId: l.bankId,
  accountId: l.accountId,
  statementId: l.statementId,
  version: l.version,
  lineId: l.lineId,
  sourceId: l.sourceId,
  date: l.date,
  currency: l.currency,
  amount: l.amount,
});
export class Month {
  counts = new Map<Rule, Coverage>();
  signals: Signal[] = [];
  notices: Data[] = [];
  docs: Map<string, Doc>;
  active: Journal[];
  journals: Journal[];
  lines: BankLine[];
  start: string;
  end: string;
  constructor(
    public s: Sources,
    public year: number,
    public period: number,
    public selected: string | undefined,
    requested: Rule[],
  ) {
    for (const r of requested) this.counts.set(r, tally());
    const month = Math.min(12, period);
    this.start = new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
    this.end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    this.docs = new Map(s.documents.map((d) => [d.uuid, d]));
    const posted = s.journals.filter((j) => j.active && j.month <= period);
    const reversed = new Set(posted.filter((j) => j.reverses).map((j) => j.reverses));
    const removed = new Set<string>();
    for (const j of posted) {
      if (reversed.has(j.id)) {
        const reversal = posted.find((x) => x.reverses === j.id && signature(x, -1) === signature(j));
        if (reversal) {
          removed.add(j.id);
          removed.add(reversal.id);
        }
      }
    }
    this.active = posted.filter((j) => !removed.has(j.id));
    this.journals = this.active.filter((j) => j.month === period && this.inScope(j));
    this.lines = (s.bankLines ?? []).filter((l) =>
      this.within(l.date) && (!selected || l.accountId === selected)
    );
  }
  within(date: string | null) {
    return this.period <= 12 && !!date && date >= this.start && date <= this.end;
  }
  inScope(j: Journal) {
    return !this.selected || j.lines.some((l) => l.account === this.selected);
  }
  ref(j: Journal) {
    return { journalId: j.id, year: this.year, month: j.month, date: j.date };
  }
  count(rule: Rule, state: "evaluated" | "excluded" | "notEvaluated" = "evaluated", reason?: string, n = 1) {
    const v = this.counts.get(rule);
    if (!v) return;
    v.universe += n;
    v[state] += n;
    if (reason) v.reasons[reason] = (v.reasons[reason] || 0) + n;
  }
  skip(r: Rule, reason: string, n = 1) {
    this.count(r, "excluded", reason, n);
  }
  pending(r: Rule, reason: string, n = 1) {
    this.count(r, "notEvaluated", reason, n);
  }
  alert(
    rule: Rule,
    key: string,
    priority: Priority,
    date: string | null,
    amount: number | null,
    fact: string,
    hypothesis: string,
    evidence: Data[],
    detail: Data = {},
    missing: string | null = null,
    currency = "MXN",
  ) {
    const v = this.counts.get(rule);
    if (!v) return;
    v.findings++;
    this.signals.push({
      key,
      rule,
      priority,
      date: date ?? this.end,
      month: this.period,
      amount: amount === null ? null : cash(amount),
      currency,
      fact,
      hypothesis,
      evidence,
      detail,
      missing,
    });
  }
}
