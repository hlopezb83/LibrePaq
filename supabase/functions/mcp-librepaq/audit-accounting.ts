import { bankEvidence, delta, type Journal, journalAmount, type Month, signature } from "./audit-model.ts";
import { cash, cents, validApplication } from "./money.ts";

const cost = (j: Journal) =>
  j.lines.reduce((n, l) => n + (["GASTOS", "COSTOS"].includes(l.type) ? delta(l) : 0), 0);
const refs = (j: Journal) =>
  new Set(j.lines.map((l) => l.ref?.trim().toUpperCase()).filter((v): v is string => !!v));
const overlap = (first: string[], second: string[]) => first.some((v) => second.includes(v));
function duplicates(m: Month) {
  const groups = new Map<string, Journal[]>();
  for (const j of m.active) {
    const k = signature(j);
    const list = groups.get(k) ?? [];
    list.push(j);
    groups.set(k, list);
  }
  for (const j of m.journals) {
    if (j.reverses || j.origin === "CIERRE_ANUAL" || !j.lines.length) {
      m.skip("H01", "reversalOrClosing");
      continue;
    }
    const signs = refs(j);
    if (!j.docs.length && !signs.size) {
      m.pending("H01", "missingIdentity");
      continue;
    }
    m.count("H01");
    const list = groups.get(signature(j))!;
    const index = list.indexOf(j);
    if (!index) continue;
    const earlier = list.slice(0, index).find((a) => {
      if (a.reverses) return false;
      const sameDoc = overlap(a.docs, j.docs);
      if (!sameDoc && (a.docs.length && j.docs.length || ![...refs(a)].some((t) => signs.has(t)))) {
        return false;
      }
      const sameMoney = j.lines.every((l) =>
        a.lines.some((x) => x.account === l.account && x.currency === l.currency && x.unit === l.unit)
      );
      const paid = (m.s.bankLines ?? []).filter((l) =>
        l.journals.includes(a.id) || l.journals.includes(j.id)
      );
      return sameMoney && (sameDoc || (paid.length === 1 && a.date === j.date));
    });
    if (!earlier) continue;
    const evidence = (m.s.bankLines ?? []).filter((l) =>
      l.journals.includes(earlier.id) || l.journals.includes(j.id)
    );
    const total = journalAmount(j), expense = cost(j);
    m.alert(
      "H01",
      "journal:" + j.id,
      "high",
      j.date,
      total,
      "Dos pólizas con partidas coincidentes y una referencia o soporte común.",
      "Podrían corresponder al mismo servicio. Descartar una segunda operación.",
      [
        m.ref(earlier),
        m.ref(j),
        ...[...new Set([...earlier.docs, ...j.docs])].slice(0, 10).map((uuid) => ({ uuid })),
        ...evidence.slice(0, 10).map(bankEvidence),
      ],
      {
        bankEntries: evidence.length,
        expense: cash(expense),
        otherDebits: cash(total - expense),
        vat: cash(j.lines.filter((l) => /^11[89]/.test(l.code)).reduce((n, l) => n + delta(l), 0)),
      },
      "Confirmación de que se trata de un solo hecho económico.",
    );
  }
}
function support(m: Month) {
  for (const j of m.journals) {
    if (j.reverses || j.origin === "CIERRE_ANUAL" || cost(j) <= 0 || !["EGRESO", "DIARIO"].includes(j.type)) {
      m.skip("H02", "notPurchase");
      continue;
    }
    const documents = j.docs.map((d) => m.docs.get(d)).filter((d) =>
      d?.direction === "RECIBIDO" && (d.type === "I" || d.foreign)
    );
    m.count("H02");
    if (documents.length) continue;
    m.alert(
      "H02",
      "journal:" + j.id,
      "medium",
      j.date,
      journalAmount(j),
      "Egreso con cargo a gastos o costos sin soporte de compra vinculado en la Bóveda.",
      "Podría existir una factura o invoice archivada por otra vía.",
      [m.ref(j)],
      { expense: cash(cost(j)) },
      "Comprobante de la compra o evidencia alternativa aceptada.",
    );
  }
}
function cancellations(m: Month) {
  const docs = new Map<string, Journal[]>();
  for (const j of m.active.filter((j) => m.inScope(j))) {
    for (const id of j.docs) {
      if (j.month !== m.period && !m.within(m.docs.get(id)?.checkedAt?.slice(0, 10) ?? null)) continue;
      if (!docs.has(id)) docs.set(id, []);
      docs.get(id)!.push(j);
    }
  }
  for (const [uuid, entries] of docs) {
    const d = m.docs.get(uuid);
    if (d?.foreign) {
      m.skip("H03", "foreign");
      continue;
    }
    if (!d || !["VIGENTE", "CANCELADO"].includes(d.status)) {
      m.pending("H03", "unchecked");
      continue;
    }
    m.count("H03");
    if (d.status === "CANCELADO") {
      m.alert(
        "H03",
        "document:" + uuid,
        "high",
        d.date,
        entries.length === 1 ? journalAmount(entries[0]) : null,
        "El estado local es cancelado y existe efecto contable sin reversa completa.",
        "Podría faltar vincular la sustitución o revisar la reversa.",
        [
          { uuid },
          ...entries.slice(0, 15).map((j) => m.ref(j)),
          ...d.replacements.slice(0, 5).map((uuid) => ({ uuid })),
        ],
        { satStatus: d.status, checkedAt: d.checkedAt, journals: entries.length },
        d.checkedAt ? null : "Fecha de verificación local.",
      );
    }
  }
}
function payments(m: Month) {
  for (const doc of m.s.documents) {
    if (doc.type !== "P" || !doc.replacements.length) continue;
    for (const uuid of doc.replacements) {
      const next = m.docs.get(uuid);
      if (!next) {
        if (m.within(doc.paid ?? doc.date)) m.pending("H04", "replacementUnavailable");
        continue;
      }
      if (!m.within(next.paid ?? next.date)) continue;
      if (
        m.selected &&
        !m.active.some((j) => m.inScope(j) && (j.docs.includes(doc.uuid) || j.docs.includes(uuid)))
      ) continue;
      if (
        [doc, next].some((d) =>
          d.payments.some((p) =>
            !p.invoice || !p.date || !p.part ||
            !p.currency || !p.unit || !validApplication(p.amount)
          )
        )
      ) {
        m.pending("H04", "incompleteApplication");
        continue;
      }
      const entries = m.active.filter((j) =>
        m.inScope(j) && (j.docs.includes(doc.uuid) || j.docs.includes(uuid))
      );
      const matches = doc.payments.filter((p) =>
        next.payments.some((q) =>
          p.invoice === q.invoice && q.part === p.part &&
          p.date === q.date && p.currency === q.currency && p.unit === q.unit && p.amount && q.amount &&
          cents(p.amount) === cents(q.amount)
        )
      );
      if (!matches.length) {
        m.pending("H04", "nonComparablePayment");
        continue;
      }
      const original = entries.filter((j) => j.docs.includes(doc.uuid));
      const replacements = entries.filter((j) => j.docs.includes(uuid));
      const duplicate = original.some((a) =>
        replacements.some((r) => a.id !== r.id && signature(a) === signature(r))
      );
      m.count("H04");
      if (!duplicate) {
        m.notices.push({ rule: "H04", original: doc.uuid, replacement: uuid, postings: entries.length });
        continue;
      }
      const sameUnit = matches.every((p) => p.unit === matches[0].unit);
      m.alert(
        "H04",
        "rep:" + doc.uuid,
        "high",
        next.paid,
        sameUnit ? matches.reduce((n, p) => n + cents(p.amount), 0) : null,
        "El REP original y su sustituto conservan asientos distintos para la misma parcialidad.",
        "Podría haberse aplicado dos veces el cobro.",
        [{ uuid: doc.uuid }, { uuid }, ...entries.slice(0, 12).map((j) => m.ref(j))],
        { applications: matches.length, partial: matches[0].part, invoice: matches[0].invoice },
        null,
        sameUnit ? matches[0].unit : "unknown",
      );
    }
  }
}
function temporary(m: Month) {
  if (!m.s.accounts.some((a) => a.role)) {
    m.pending("H08", "temporaryMapping");
    return;
  }
  if (m.selected && !m.s.accounts.some((a) => a.role && a.id === m.selected)) {
    m.skip("H08", "notTemporary");
    return;
  }
  for (const a of m.s.accounts) {
    if (!a.role || m.selected && m.selected !== a.id) continue;
    const entries = m.s.journals.filter((j) =>
      j.active && j.month <= m.period && j.lines.some((l) => l.account === a.id)
    );
    if (a.opening === null) {
      m.pending("H08", "opening");
      continue;
    }
    let total = cents(a.opening);
    for (const j of entries) {
      for (const l of j.lines) {
        if (l.account === a.id) total += delta(l) * (a.nature === "DEUDORA" ? 1 : -1);
      }
    }
    m.count("H08");
    if (!total) continue;
    // La fecha más antigua del catálogo no mide el saldo abierto. Empezar
    // después de la última liquidación y no inventar la edad de una apertura.
    let running = cents(a.opening), start = 0, opening = running !== 0;
    for (let i = 0; i < entries.length; i++) {
      for (const l of entries[i].lines) {
        if (l.account === a.id) running += delta(l) * (a.nature === "DEUDORA" ? 1 : -1);
      }
      if (!running) {
        start = i + 1;
        opening = false;
      }
    }
    const current = entries.slice(start);
    const first = opening ? null : current[0]?.date ?? null;
    m.alert(
      "H08",
      "temporary:" + a.id,
      "medium",
      first,
      Math.abs(total),
      "Saldo pendiente en una cuenta temporal configurada.",
      "Revisar la aplicación definitiva de las partidas.",
      [{ accountId: a.id }, ...current.slice(0, 15).map((j) => m.ref(j))],
      {
        role: a.role,
        balance: cash(total),
        journals: current.length,
        daysSinceFirstMovement: first
          ? Math.max(0, (Date.parse(m.end) - Date.parse(first)) / 86400000)
          : null,
      },
      "Destino acreditado de las partidas pendientes.",
    );
  }
}
export function accounting(m: Month) {
  for (const j of m.s.journals) {
    if (j.month === m.period && m.inScope(j) && !m.journals.includes(j)) {
      for (const rule of ["H01", "H02", "H03"] as const) m.skip(rule, "noCurrentEffect");
    }
  }
  if (m.counts.has("H01")) duplicates(m);
  if (m.counts.has("H02")) support(m);
  if (m.counts.has("H03")) cancellations(m);
  if (m.counts.has("H04")) payments(m);
  if (m.counts.has("H08")) temporary(m);
}
