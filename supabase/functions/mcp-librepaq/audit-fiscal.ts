import { computeCxcCxpAging } from "./engine.generated.mjs";
import { delta, type Doc, type Month } from "./audit-model.ts";
import { cash, cents, validApplication } from "./money.ts";

function document(d: Doc) {
  return {
    id: d.id,
    uuid: d.uuid,
    fecha: d.date,
    fechaPago: d.paid,
    tipoComprobante: d.type,
    direction: d.direction,
    statusSat: d.status,
    metodoPago: d.method,
    moneda: d.currency,
    tipoCambio: Number(d.rate),
    total: Number(d.amount),
    uuidRelacionado: d.related,
    relatedDocs: d.payments.map((p) => ({
      idDocumento: p.invoice,
      numParcialidad: Number(p.part),
      fechaPago: p.date,
      impPagado: Number(p.amount),
      monedaDr: p.unit,
      pagoMoneda: p.currency,
      pagoTipoCambio: Number(p.rate),
    })),
  };
}
function portfolio(m: Month) {
  const docs = m.s.documents.filter((d) => !d.replacements.length && (d.paid ?? d.date) <= m.end);
  const related = new Map<string, Doc[]>();
  for (const d of docs) {
    if (!["P", "E"].includes(d.type) || d.status === "CANCELADO") continue;
    const ids = d.type === "P" ? d.payments.map((p) => p.invoice) : (d.related ?? "").split(/[\s,;]+/);
    for (const id of new Set(ids)) {
      if (!related.has(id)) related.set(id, []);
      related.get(id)!.push(d);
    }
  }
  const journals = new Map<string, typeof m.active>();
  for (const j of m.active) {
    for (const id of j.docs) {
      if (!journals.has(id)) journals.set(id, []);
      journals.get(id)!.push(j);
    }
  }
  for (const inv of docs) {
    if (inv.type !== "I" || inv.method !== "PPD" || inv.status === "CANCELADO") continue;
    const supports = related.get(inv.uuid) ?? [];
    const chain = [inv, ...supports];
    const entries = [...new Set(chain.flatMap((d) => journals.get(d.uuid) ?? []))].filter((j) =>
      m.inScope(j)
    );
    if (m.selected && !entries.length) continue;
    const outgoing = inv.direction === "EMITIDO";
    const prefix = outgoing ? "105" : "201";
    const ledger = entries.flatMap((j) =>
      j.lines.filter((l) => l.code.startsWith(prefix) && (!m.selected || m.selected === l.account))
    );
    if (
      !ledger.length || !journals.has(inv.uuid) || !chain.every((d) =>
        d.status === "VIGENTE" && d.counterparty === inv.counterparty &&
        (d.type === "P" || d.currency === "MXN" || Number(d.rate) > 0)
      ) || supports.some((d) =>
        d.type === "P"
          ? d.payments.some((p) =>
            p.invoice !== inv.uuid || !p.date || !validApplication(p.amount) || !p.currency || !p.unit ||
            (p.currency !== "MXN" && !(Number(p.rate) > 0))
          )
          : d.related !== inv.uuid
      ) ||
      entries.some((j) =>
        j.docs.some((id) =>
          !chain.some((d) => d.uuid === id)
        )
      )
    ) {
      m.pending("H11", "incompleteAllocation");
      continue;
    }
    const result = computeCxcCxpAging({ companyId: "", cfdis: chain.map(document), asOfIso: m.end });
    let balance = cents(outgoing ? result.cxcTotal : result.cxpTotal);
    // El reporte de antigüedad oculta residuos de un centavo. En auditoría
    // preservar ese centavo cuando todas las aplicaciones están expresadas en pesos.
    if (
      !balance && inv.currency === "MXN" && supports.every((d) =>
        d.type === "P"
          ? d.payments.every((p) => p.unit === "MXN" && p.currency === "MXN")
          : d.currency === "MXN"
      )
    ) {
      const paid = supports.reduce(
        (n, d) =>
          n + (d.type === "P" ? d.payments.reduce((a, p) => a + cents(p.amount), 0) : cents(d.amount)),
        0,
      );
      balance = Math.max(0, cents(inv.amount) - paid);
    }
    const book = ledger.reduce((n, l) => n + delta(l) * (outgoing ? 1 : -1), 0);
    m.count("H11");
    if (book !== balance) {
      m.alert(
        "H11",
        "portfolio:" + inv.uuid,
        "high",
        inv.date,
        Math.abs(book - balance),
        "El saldo documental neto difiere de las partidas vinculadas de cartera.",
        "Puede existir un pago aún no vinculado o una nota de crédito pendiente de revisión.",
        [...chain.slice(0, 12).map((d) => ({ uuid: d.uuid })), ...entries.slice(0, 12).map((j) => m.ref(j))],
        {
          documentary: cash(balance),
          ledger: cash(book),
          difference: cash(book - balance),
          basis: "linkedEntries",
        },
      );
    }
  }
}
function tax(m: Month) {
  if (!m.s.fiscalAllowed || !m.s.fiscal) {
    m.pending("H12", m.s.fiscalAllowed ? "scopeUnavailable" : "restricted");
    return;
  }
  const docs = m.s.fiscal.filter((d) => d.month === m.period);
  const entries = m.s.journals.filter((j) => j.month === m.period && j.active);
  const all = entries.flatMap((j) => j.lines);
  const codes = ["IVA-RET", "IVA", "ISR-RET"];
  const due = codes.filter((id) =>
    docs.some((d) => d.concepts.some((x) => x.code === id)) ||
    (id === "IVA-RET" && all.some((l) => l.code === "216-01-002")) ||
    (id === "IVA" && all.some((l) => /^(213-01-001|113-01-001)$/.test(l.code))) ||
    (id === "ISR-RET" && all.some((l) => /^216-01-00[13456]$/.test(l.code)))
  );
  if (!due.length) {
    m.pending("H12", "taxEvidence");
    return;
  }
  for (const code of due) {
    const postings = all.filter((l) =>
      code === "IVA-RET"
        ? l.code === "216-01-002" && !/^(IVA|ISR)-M\d+$/i.test(l.ref ?? "")
        : code === "IVA"
        ? /^(213-01-001|113-01-001)$/.test(l.code)
        : /^216-01-00[13456]$/.test(l.code)
    );
    const relevant = docs.filter((d) => d.concepts.some((v) => v.code === code));
    const declarations = relevant.filter((d) => d.kind === "declaration");
    const declaration = declarations[0];
    const receipts = relevant.filter((d) => d.kind === "receipt" && d.folio === declaration?.folio);
    const papers = relevant.filter((d) => d.kind === "support");
    const ack = docs.find((d) =>
      d.kind === "ack" && d.folio === declaration?.folio && d.filedOn && d.filedOn === declaration?.filedOn
    );
    const amount = (d: typeof declaration) =>
      d.concepts.filter((x) => x.code === code).reduce(
        (n, x) => n + Number(x.cents) - Number(x.favor ?? 0),
        0,
      );
    if (
      !postings.length || declarations.length !== 1 || papers.length !== 1 || !ack ||
      (!receipts.length && amount(declaration) > 0)
    ) {
      m.pending(
        "H12",
        !postings.length
          ? "ledger"
          : declarations.length !== 1
          ? "declaration"
          : papers.length !== 1
          ? "worksheet"
          : !ack
          ? "acknowledgement"
          : "receipt",
      );
      continue;
    }
    const book = postings.reduce((n, l) => n + (code === "IVA" ? -delta(l) : cents(l.cr)), 0);
    const amounts = [
      book,
      amount(papers[0]),
      amount(declaration),
      receipts.reduce((n, d) => n + amount(d), 0),
    ];
    const labels = ["booksToWorksheet", "worksheetToReturn", "returnToPayments"];
    const stages = labels.map((stage, i) => ({ stage, difference: cash(amounts[i] - amounts[i + 1]) }))
      .filter((r) => r.difference !== "0.00");
    m.count("H12");
    if (stages.length) {
      m.alert(
        "H12",
        "tax:" + m.end + ":" + code,
        "high",
        m.end,
        null,
        "Hay diferencias entre etapas de la misma obligación. No se suman entre sí.",
        "Revisar complementarias, fechas y aplicaciones antes de concluir.",
        [
          ...entries.filter((j) => j.lines.some((l) => postings.includes(l))).slice(0, 8).map((j) =>
            m.ref(j)
          ),
          ...[papers[0], declaration, ack, ...receipts].slice(0, 12).map((d) => ({
            kind: d.kind,
            evidenceId: d.id,
          })),
        ],
        {
          obligation: code,
          book: cash(book),
          worksheet: cash(amounts[1]),
          declared: cash(amounts[2]),
          paid: cash(amounts[3]),
          stages,
        },
      );
    }
  }
}
export function fiscal(m: Month) {
  if (m.period === 13) {
    m.skip("H11", "closingPeriod");
    m.skip("H12", "closingPeriod");
    return;
  }
  if (m.counts.has("H11")) portfolio(m);
  if (m.counts.has("H12")) tax(m);
}
