import { type Data, financial } from "./finance.ts";
import { audit } from "./audit.ts";
import { type Sources } from "./audit-model.ts";
import { bankLine, journalUrl, vaultUrl } from "./links.ts";

function linkRows(value: unknown, base: string, scope: Data): Data[] {
  if (!Array.isArray(value)) return [];
  return value.map((item: Data) => {
    const journal = scope.simulation ? {} : journalUrl(base, item, scope.company);
    const document = vaultUrl(base, scope.company, item);
    return {
      ...item,
      ...journal,
      ...(scope.simulation ? {} : bankLine(base, scope.company, item, item)),
      ...(item.journalId ? (document.url ? { documentUrl: document.url } : {}) : document),
      ...(Array.isArray(item.journals) ? { journals: linkRows(item.journals, base, scope) } : {}),
      ...(Array.isArray(item.documents) ? { documents: linkRows(item.documents, base, scope) } : {}),
      ...(Array.isArray(item.evidence) ? { evidence: linkRows(item.evidence, base, scope) } : {}),
      ...(scope.simulation && item.journalId
        ? {
          lookup: {
            book: "reconstructed",
            bookId: scope.id,
            year: scope.year,
            generation: scope.generation,
            revision: scope.revision,
            fromPeriod: item.month,
            toPeriod: item.month,
            journalId: item.journalId,
          },
        }
        : {}),
    };
  });
}

// El payload interno se consume aquí. No reenviar la matriz de cálculo, las
// fuentes de auditoría ni el cursor siguiente si la página ya es la última.
export async function project(action: string, args: Data, input: Data, base: string) {
  const { scope, asOf, dataVersion, ledgerVersion, page, payload } = input as {
    scope: Data;
    asOf: string;
    dataVersion: string;
    ledgerVersion: string;
    page: { size: number; skip: number; next: string };
    payload: Data;
  };
  const data = payload.audit
    ? await audit(action, payload.audit as Sources, args, scope, page.skip, page.size)
    : payload.finance
    ? financial(action, payload, args, page.skip, page.size)
    : payload;
  if (!Array.isArray(data.rows) || data.rows.length > page.size || !Number.isSafeInteger(data.matchedCount)) {
    throw Error("MCP_EVIDENCE");
  }
  const missing = Array.isArray(data.missing) ? data.missing : [];
  const rows = linkRows(data.rows, base, scope);
  return {
    scope: { ...scope, ...(args.accountId ? { accountId: args.accountId } : {}) },
    asOf,
    dataVersion,
    ledgerVersion,
    dateBasis: data.dateBasis,
    level: data.level,
    coverage: {
      source: data.source,
      universe: data.universe,
      returned: rows.length,
      missing,
      status: missing.length ? "partial" : data.universe || payload.audit ? "complete" : "empty",
      rules: data.rules,
      months: data.months,
    },
    matchedCount: data.matchedCount,
    totals: data.totals,
    rows,
    nextCursor: page.skip + page.size < Number(data.matchedCount) ? page.next : null,
  };
}
