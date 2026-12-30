import { computeFinancialStatementsData, normalizePostCloseP13Accounts } from "./engine.generated.mjs";
import { cash, cents, checked, difference } from "./money.ts";

export type Data = Record<string, unknown>;
type Account = {
  id: string;
  code: string;
  name: string;
  type: string;
  level: number;
  parentCode: string | null;
  nature: string;
  currency: string;
  isAffectable: boolean;
  selected: boolean;
  satGroupCode: string;
  initialBalance: string | null;
};
type Balance = Omit<Account, "initialBalance"> & {
  initialBalanceComputed: number;
  periodCharges: number;
  periodCredits: number;
  finalBalance: number;
};
type Movement = {
  account_id: string;
  cargo: string;
  abono: string;
  polizas: { ejercicio: number; periodo: number; origin: string | null };
};
type Input = { accounts: Account[]; movements: Movement[] };
type Statement = {
  totalIngresos: number;
  totalCostos: number;
  totalGastos: number;
  utilidadNeta: number;
  totalRifProductos: number;
  totalRifGastos: number;
  totalIsr: number;
};
type Report = {
  trialBalance: Balance[];
  forIncome: Balance[];
  incomeStatement: Statement & { periodTotals: Statement; isPreCloseP13: boolean };
  balanceSheet: {
    totalActivo: number;
    totalPasivo: number;
    totalPasivoMasCapital: number;
    totalCapitalBase: number;
  };
};
const format = (n: number) => cash(cents(n));
function income(s: Statement) {
  return {
    revenue: format(s.totalIngresos),
    costs: format(s.totalCostos),
    expenses: format(s.totalGastos),
    financialIncome: format(s.totalRifProductos),
    financialCost: format(s.totalRifGastos),
    tax: format(s.totalIsr),
    profit: format(s.utilidadNeta),
  };
}
function compare(now: Record<string, string>, previous: Record<string, string>) {
  return Object.fromEntries(
    Object.keys(now).map((key) => [key, difference(cents(now[key]), cents(previous[key]))]),
  );
}
function roots(rows: Balance[], catalog: Balance[]) {
  const codes = new Set(rows.map((a) => a.code));
  const parents = new Map(catalog.map((a) => [a.code, a.parentCode]));
  return rows.filter((a) => {
    for (let code = a.parentCode; code; code = parents.get(code) ?? null) if (codes.has(code)) return false;
    return true;
  });
}
function add(rows: Balance[], missing: Set<string>, catalog = rows) {
  let debit = 0,
    credit = 0,
    initialDebit = 0,
    initialCredit = 0,
    finalDebit = 0,
    finalCredit = 0,
    known = true;
  for (const row of roots(rows, catalog)) {
    if (missing.has(row.id)) known = false;
    debit += cents(row.periodCharges);
    credit += cents(row.periodCredits);
    if (row.nature === "DEUDORA") {
      initialDebit += cents(row.initialBalanceComputed);
      finalDebit += cents(row.finalBalance);
    } else {
      initialCredit += cents(row.initialBalanceComputed);
      finalCredit += cents(row.finalBalance);
    }
  }
  return {
    debit: cash(debit),
    credit: cash(credit),
    difference: cash(debit - credit),
    initialDebit: known ? cash(initialDebit) : null,
    initialCredit: known ? cash(initialCredit) : null,
    finalDebit: known ? cash(finalDebit) : null,
    finalCredit: known ? cash(finalCredit) : null,
    finalDifference: known ? cash(finalDebit - finalCredit) : null,
  };
}
export function calculate(input: Input, year: number, first: number, last: number) {
  const byCode = new Map(input.accounts.map((a) => [a.code, a]));
  const ids = new Set(input.accounts.map((a) => a.id));
  const missing = new Set<string>();
  if (byCode.size !== input.accounts.length || ids.size !== byCode.size) throw Error("MCP_EVIDENCE");
  let magnitude = 0;
  for (const account of input.accounts) {
    let a = account;
    const incomplete = a.initialBalance === null && a.isAffectable;
    if (incomplete) missing.add(a.id);
    else if (a.initialBalance !== null) magnitude = checked(magnitude + Math.abs(cents(a.initialBalance)));
    while (a.parentCode) {
      const parent = byCode.get(a.parentCode);
      if (!parent || parent.level >= a.level || parent.isAffectable) throw Error("MCP_EVIDENCE");
      if (incomplete) missing.add(parent.id);
      a = parent;
    }
  }
  const accounts = input.accounts.map((a) => ({
    ...a,
    initialBalance: a.initialBalance === null ? 0 : cents(a.initialBalance) / 100,
  }));
  const movements = input.movements.map((m) => {
    if (!ids.has(m.account_id)) throw Error("MCP_EVIDENCE");
    magnitude = checked(magnitude + Math.abs(cents(m.cargo)) + Math.abs(cents(m.abono)));
    return { ...m, cargo: cents(m.cargo) / 100, abono: cents(m.abono) / 100 };
  });
  function compute(period: number, start = period): Report {
    // Concentrar sólo el intervalo solicitado. El cierre conserva su origen
    // y los años anteriores siguen la regla del motor de la aplicación.
    const rows = start === period ? movements : movements.map((m) =>
      m.polizas.ejercicio === year &&
        m.polizas.periodo >= start && m.polizas.periodo <= period
        ? { ...m, polizas: { ...m.polizas, periodo: period } }
        : m
    );
    const r: Omit<Report, "forIncome"> = computeFinancialStatementsData({}, accounts, rows, year, period);
    // La balanza mantiene el cierre real. Explicar el resultado con las mismas
    // partidas previas al cierre que emplea el estado de resultados.
    return { ...r, forIncome: normalizePostCloseP13Accounts(r.trialBalance, period).accounts };
  }
  const report = compute(last, first);
  return { report, compute, missing };
}

function running(raw: Data, args: Data, rows: Balance[], missing: Set<string>) {
  const account = rows.find((a) => a.id === args.accountId);
  if (!account || (!account.isAffectable && !args.includeDescendants)) throw Error("MCP_ACCOUNT");
  const sign = account.nature === "DEUDORA" ? 1 : -1;
  const start = missing.has(account.id) ? null : cents(account.initialBalanceComputed);
  const balance = (change: number) => start === null ? null : cash(start + sign * change);
  if (!Array.isArray(raw.rows)) throw Error("MCP_EVIDENCE");
  const totals = raw.totals as Data;
  const { previousNet, ...values } = totals;
  const issues = [
    ...(start === null ? ["opening"] : []),
    ...(Number(totals.withoutRate) > 0 ? ["exchangeRate"] : []),
  ];
  return {
    ...raw,
    missing: issues,
    totals: {
      ...values,
      nature: account.nature,
      opening: balance(0),
      pageOpening: balance(cents(previousNet)),
      closing: balance(cents(totals.debit) - cents(totals.credit)),
    },
    rows: raw.rows.map(({ net, ...line }: Data) => ({ ...line, balance: balance(cents(net)) })),
  };
}
function classify(a: Balance) {
  return a.type === "INGRESOS" || a.type === "COSTOS" || a.type === "GASTOS";
}
function contribution(a: Balance) {
  return classify(a) ? cents(a.periodCredits) - cents(a.periodCharges) : 0;
}
function statements(report: Report, prev: Report | null, month: Report, missing: Set<string>) {
  const { balanceSheet: bs, incomeStatement: er } = report;
  const previous = prev ? income(prev.incomeStatement.periodTotals) : null;
  const monthly = income(month.incomeStatement.periodTotals);
  const prior = prev ? new Map(prev.forIncome.map((a) => [a.id, a])) : null;
  const contributions = (prev ? month : report).forIncome.filter((a) => a.isAffectable && classify(a));
  const explained = contributions.reduce(
    (n, a) => n + contribution(a) - (prior ? contribution(prior.get(a.id)!) : 0),
    0,
  );
  const profit = cents(previous ? monthly.profit : er.periodTotals.utilidadNeta) -
    (previous ? cents(previous.profit) : 0);
  return {
    balance: missing.size ? null : {
      assets: format(bs.totalActivo),
      liabilities: format(bs.totalPasivo),
      baseCapital: format(bs.totalCapitalBase),
      equity: cash(cents(bs.totalPasivoMasCapital) - cents(bs.totalPasivo)),
      liabilitiesAndEquity: format(bs.totalPasivoMasCapital),
      difference: cash(cents(bs.totalActivo) - cents(bs.totalPasivoMasCapital)),
    },
    monthly,
    period: income(er.periodTotals),
    yearToDate: income(er),
    beforeClose: er.isPreCloseP13,
    comparison: previous ? { previous, change: compare(monthly, previous) } : null,
    explained: cash(explained),
    unexplained: cash(profit - explained),
  };
}
export function financial(action: string, raw: Data, args: Data, skip: number, size: number): Data {
  const { report, compute, missing } = calculate(
    raw.finance as Input,
    Number(args.year),
    Number(args.fromPeriod),
    Number(args.toPeriod),
  );
  const all = report.trialBalance;
  if (action === "consultar_auxiliar") return running(raw.ledger as Data, args, all, missing);
  const statement = action === "estados_financieros";
  const month = statement && args.fromPeriod !== args.toPeriod ? compute(Number(args.toPeriod)) : report;
  const previous = args.comparePeriod ? compute(Number(args.comparePeriod)) : null;
  const prevRows = new Map(previous?.trialBalance.map((a) => [a.id, a]));
  const filtered = all.filter((a) =>
    a.selected && (!args.code || a.code.startsWith(String(args.code))) &&
    (!args.text || a.name.toLowerCase().includes(String(args.text).toLowerCase())) &&
    (!args.category || a.type === args.category)
  );
  const currentIncome = new Map((previous ? month : report).forIncome.map((a) => [a.id, contribution(a)]));
  const priorIncome = new Map(previous?.forIncome.map((a) => [a.id, contribution(a)]));
  const delta = (a: Balance) => currentIncome.get(a.id)! - (priorIncome.get(a.id) ?? 0);
  if (statement) {
    filtered.sort((a, b) =>
      Math.abs(delta(b)) - Math.abs(delta(a)) || a.code.localeCompare(b.code) || a.id.localeCompare(b.id)
    );
  }
  const page = filtered.slice(skip, skip + size);
  return {
    source: statement ? "statements" : "trialBalance",
    dateBasis: "posting",
    matchedCount: filtered.length,
    universe: all.length,
    missing: missing.size ? ["opening"] : [],
    totals: {
      ...add(all, missing),
      filtered: add(filtered, missing, all),
      page: add(page, missing, all),
      ...(statement ? statements(report, previous, month, missing) : {}),
    },
    rows: page.map((a) => ({
      accountId: a.id,
      code: a.code,
      name: a.name,
      type: a.type,
      nature: a.nature,
      level: a.level,
      currency: a.currency,
      postable: a.isAffectable,
      parentCode: a.parentCode,
      satGroupCode: a.satGroupCode,
      opening: missing.has(a.id) ? null : format(a.initialBalanceComputed),
      debit: format(a.periodCharges),
      credit: format(a.periodCredits),
      closing: missing.has(a.id) ? null : format(a.finalBalance),
      ...(statement && a.isAffectable && classify(a) ? { profitContribution: cash(delta(a)) } : {}),
      ...(previous && !missing.has(a.id)
        ? { change: difference(cents(a.finalBalance), cents(prevRows.get(a.id)!.finalBalance)) }
        : {}),
    })),
  };
}
