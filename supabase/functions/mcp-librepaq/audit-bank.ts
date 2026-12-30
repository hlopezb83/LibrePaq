import { bankEvidence, type Month } from "./audit-model.ts";
import { cash, cents, exchange, validApplication } from "./money.ts";

function coverage(m: Month) {
  const accounts = m.s.banks?.filter((a) => !m.selected || a.accountId === m.selected) ?? [];
  if (!accounts.length) {
    m.pending("H05", "bankCatalog");
    return;
  }
  if (!m.s.cutoff || m.s.cutoff > m.start) {
    m.pending("H05", "outsideCutoff", accounts.length);
    return;
  }
  for (const a of accounts) {
    const statements = m.s.statements?.filter((d) =>
      d.bankId === a.bankId && d.currency === a.currency && d.start <= m.end && d.end >= m.start
    ) ?? [];
    const days = [];
    for (let t = Date.parse(m.start); t <= Date.parse(m.end); t += 86400000) {
      const d = new Date(t).toISOString().slice(0, 10);
      if (
        !statements.some((s) =>
          s.verified && s.start <= d && s.end >= d
        )
      ) days.push(d);
    }
    m.count("H05");
    if (days.length) {
      m.alert(
        "H05",
        "bank:" + a.bankId + ":" + m.period,
        "medium",
        days[0],
        null,
        "Faltan días con estado bancario verificado en la versión vigente.",
        "Puede faltar una versión o la revisión del archivo.",
        [
          { bankId: a.bankId, accountId: a.accountId },
          ...statements.slice(0, 10).map((d) => ({ statementId: d.statementId, verified: d.verified })),
        ],
        { firstDay: days[0], lastDay: days.at(-1), days: days.length },
        "Estado vigente que cubra el intervalo.",
        a.currency,
      );
    }
  }
}
function applications(m: Month) {
  const banks = m.s.banks?.filter((a) => !m.selected || a.accountId === m.selected) ?? [];
  const verified = m.s.statements?.filter((s) => s.verified && s.end >= m.start && s.start <= m.end) ?? [];
  if (!banks.length) {
    m.pending("H06", "bankCatalog");
    return;
  }
  const missing = banks.filter((a) =>
    !verified.some((s) => s.bankId === a.bankId && s.currency === a.currency)
  );
  if (missing.length) m.pending("H06", "verifiedStatement", missing.length);
  for (const line of m.lines) {
    if (line.applied === null) {
      m.pending("H06", "notIncorporated");
      continue;
    }
    const available = Math.abs(cents(line.amount)), applied = cents(line.applied);
    const pending = available - applied, reserve = line.reserved === null ? 0 : cents(line.reserved);
    const excess = pending < 0;
    const inTransit = !!line.settled && line.settled > m.end;
    m.count("H06");
    if (!pending && !reserve && line.posted === line.applied) continue;
    const info = {
      available: cash(available),
      applied: line.applied,
      posted: line.posted,
      reserved: line.reserved,
      remaining: cash(pending),
      inTransit,
      settlementDate: line.settled,
    };
    if (!excess && (inTransit || (pending === 0 && reserve > 0))) {
      m.notices.push({ rule: "H06", sourceId: line.sourceId, ...info });
      continue;
    }
    m.alert(
      "H06",
      "bankLine:" + line.sourceId,
      excess ? "critical" : "medium",
      line.date,
      Math.abs(pending),
      excess
        ? "Las aplicaciones exceden el importe disponible."
        : "Hay un remanente o una aplicación pendiente de reflejar en libros.",
      excess
        ? "Verificar una aplicación repetida."
        : "Revisar si hay una reserva, un tránsito o un pago parcial.",
      [
        bankEvidence(line),
        ...line.journals.slice(0, 10).flatMap((id) => {
          const j = m.active.find((j) => j.id === id);
          return j ? [m.ref(j)] : [];
        }),
      ],
      info,
      null,
      line.currency,
    );
  }
}
function rates(m: Month) {
  for (const e of m.s.events) {
    if (e.kind !== "rep" || !e.current || !m.within(e.date)) continue;
    const d = m.docs.get(e.uuid);
    if (m.selected && !m.active.some((j) => m.inScope(j) && j.docs.includes(e.uuid))) continue;
    if (e.currency === "MXN" && d?.payments.every((p) => p.currency === "MXN")) {
      m.skip("H07", "domestic");
      continue;
    }
    if (!d || d.payments.length !== 1) {
      m.pending("H07", "paymentBreakdown");
      continue;
    }
    const p = d.payments[0];
    if (
      p.source !== "vault_xml" || p.currency !== e.currency || p.unit !== e.currency ||
      p.date !== (e.paymentDate ?? e.date) ||
      !validApplication(p.amount) || !e.xml || e.xml.currency !== p.currency ||
      e.xml.paymentDate !== p.date ||
      (e.amount && (!validApplication(e.amount) || cents(e.amount) !== cents(p.amount)))
    ) {
      m.pending("H07", "nonComparable");
      continue;
    }
    const amount = cents(p.amount), recorded = exchange(amount, e.rate), verified = exchange(amount, p.rate);
    const absent = recorded === null || verified === null;
    m.count("H07");
    if (!absent && Number(e.rate) === Number(p.rate)) continue;
    m.alert(
      "H07",
      "rate:" + e.id,
      absent ? "medium" : "high",
      e.date,
      absent ? null : Math.abs(recorded - verified),
      absent
        ? "Falta una paridad comprobable."
        : "La paridad del evento difiere de la observada en el XML para el mismo pago.",
      "Verificar la fecha de valuación y el tipo de cambio utilizado.",
      [{ eventId: e.id, version: e.version }, { uuid: e.uuid }],
      { paymentDate: p.date, nominal: p.amount, currency: p.currency, eventRate: e.rate, xmlRate: p.rate },
      absent ? "Tipo de cambio del pago." : null,
    );
  }
}
function events(m: Month) {
  for (const e of m.s.events) {
    if (!m.within(e.date)) continue;
    if (m.selected && !m.active.some((j) => m.inScope(j) && j.id === e.journalId)) continue;
    if (!e.current) {
      m.skip("H09", "superseded");
      continue;
    }
    if (["approved", "linked"].includes(e.status) && !e.journalId) {
      m.pending("H09", "unconfirmedJournal");
      continue;
    }
    if (e.status === "pending" || e.status === "blocked") {
      m.pending("H09", "pendingReview");
      continue;
    }
    const broken = ["approved", "linked"].includes(e.status) && e.journalId &&
      !m.s.journals.some((j) => j.id === e.journalId);
    if (broken && e.outsidePeriod) {
      m.pending("H09", "journalOutsidePeriod");
      continue;
    }
    m.count("H09");
    if (e.status === "rejected" || broken) {
      m.alert(
        "H09",
        "event:" + e.id,
        "high",
        e.date,
        null,
        broken
          ? "La póliza de la recepción no se encontró en el alcance."
          : "La versión más reciente recibida aparece rechazada.",
        "Puede existir una versión posterior aún no recibida.",
        [{ eventId: e.id, version: e.version }],
        { status: e.status, sourceInventoryConfirmed: false, paused: m.s.paused },
        "Confirmar el inventario en LibreCarga.",
      );
    }
  }
}
function cuts(m: Month) {
  const cut = m.s.cuts.find((v) => v.period === m.end), o = cut?.origin;
  if (
    !cut || !o || o.period !== m.end || o.cutoff !== cut.cutoff || cut.cutoff > m.start || o.stale ||
    o.sources <= 0 ||
    o.sources !== o.covered || o.incomplete || o.unacknowledged
  ) {
    m.pending("H10", !o ? "missingCut" : o.stale ? "staleCut" : "partialCut", 5);
    return;
  }
  for (const label of ["banks", "cxc", "cxp", "revenue", "costs"]) {
    const left = o.expected[label], right = cut.actual[label], diff = cut.difference?.[label];
    if (
      cut.coverage.unmapped.includes(label) || ![left, right, diff].every(Number.isFinite) ||
      cents(left) - cents(right) !== cents(diff)
    ) {
      m.pending("H10", "unmappedOrIncomplete");
      continue;
    }
    m.count("H10");
    if (cents(diff)) {
      m.alert(
        "H10",
        "cut:" + label + ":" + m.end,
        "high",
        m.end,
        Math.abs(cents(diff)),
        "El corte compartido y el auxiliar difieren en el mismo rubro y fecha.",
        "Comprobar diferencias de clasificación o de momento de registro.",
        [{ cut: m.end, category: label, asOf: o.asOf }],
        {
          category: label,
          source: cash(cents(left)),
          ledger: cash(cents(right)),
          difference: cash(cents(diff)),
        },
      );
    }
  }
}
export function bank(m: Month) {
  for (
    const [r, run] of [["H05", coverage], ["H06", applications], ["H07", rates], ["H09", events], [
      "H10",
      cuts,
    ]] as const
  ) {
    if (!m.counts.has(r)) continue;
    if (m.period === 13) {
      m.skip(r, "closingPeriod");
      continue;
    }
    run(m);
  }
}
