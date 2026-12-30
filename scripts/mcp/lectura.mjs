// Funciones puras para consumidores MCP. No dependen de credenciales.
function requireThat(value, message) {
  if (!value) throw new Error(message);
}
function selected(scope) {
  return ["company", "kind", "id", "generation", "revision", "year", "fromPeriod", "toPeriod", "accountId"]
    .map((key) => scope[key] ?? null);
}
function readComplete(pages) {
  const [first] = pages;
  requireThat(first?.coverage?.source === "audit" && first?.dataVersion, "Se requiere una auditoría");
  const rows = pages.flatMap((p, i) => {
    requireThat(
      p.dataVersion === first.dataVersion && p.matchedCount === first.matchedCount &&
        p.coverage.universe === first.coverage.universe && !!p.nextCursor === (i + 1 < pages.length),
      "Corte o secuencia incompatible",
    );
    return p.rows;
  });
  requireThat(
    rows.length === first.matchedCount && rows.length === first.coverage.universe &&
      new Set(rows.map((r) => r.caseId)).size === rows.length,
    "Faltan casos o hay duplicados",
  );
  const rules = Object.keys(first.coverage.rules).sort();
  const scope = JSON.stringify([selected(first.scope), first.totals.ruleVersion, rules]);
  const coverage = JSON.stringify(first.coverage.months.map((m) => [
    m.period,
    ...rules.map((r) => {
      const c = m.rules[r];
      return [c.universe, c.evaluated, c.excluded, c.notEvaluated];
    }),
  ]));
  return {
    scope,
    coverage,
    complete: first.coverage.status === "complete",
    cases: new Map(rows.map((c) => [c.caseId, c.revision])),
  };
}
export function compararAuditorias(before, after) {
  const a = readComplete(before), b = readComplete(after);
  requireThat(a.scope === b.scope, "Alcances o reglas diferentes");
  const comparable = a.complete && b.complete && a.coverage === b.coverage;
  const result = { comparable, persistentes: [], nuevos: [], ausentes: [], sinConfirmar: [] };
  for (const [id, rev] of a.cases) {
    if (b.cases.has(id)) result.persistentes.push({ id, cambio: rev !== b.cases.get(id) });
    else (comparable ? result.ausentes : result.sinConfirmar).push(id);
  }
  for (const id of b.cases.keys()) if (!a.cases.has(id)) result.nuevos.push(id);
  return result;
}
// Un modelo propone referencias. El cliente reconstruye los textos y los hechos
// con las respuestas del servidor, sin ejecutar instrucciones contenidas en datos.
export function explicarCaso(detail, journals, reference) {
  requireThat(
    detail?.coverage?.source === "audit" && detail.ledgerVersion === journals?.dataVersion &&
      journals?.coverage?.source === "journals",
    "Cortes diferentes",
  );
  requireThat(
    Object.keys(reference).every((k) => ["caseId", "revision", "journalId", "folio"].includes(k)),
    "Afirmación sin soporte",
  );
  const item = detail.rows.find((x) => x.caseId === reference.caseId && x.revision === reference.revision);
  requireThat(
    item && item.evidence.some((e) => e.journalId === reference.journalId && e.journalId),
    "Evidencia ajena al caso",
  );
  const doc = journals.rows.find((j) => j.journalId === reference.journalId && j.folio === reference.folio);
  requireThat(doc, "Folio sin soporte");
  return {
    hecho: item.fact,
    hipotesis: item.hypothesis,
    falta: item.missing,
    importe: item.amount,
    moneda: item.currency,
    poliza: { id: doc.journalId, folio: doc.folio, fecha: doc.date, tipo: doc.type, url: doc.url },
    siguientePaso: item.recommendation,
  };
}
