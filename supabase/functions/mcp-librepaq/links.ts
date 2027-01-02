// El servidor determina el origen y la empresa. Ningún enlace lleva XML,
// archivos privados, referencias bancarias, permisos ni acciones fiscales.
type Data = Record<string, unknown>;
const guid = (v: unknown): v is string =>
  typeof v === "string" &&
  /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v);
const id = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 180;
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const bank = "/fiscal-bancos?tab=CONCILIACION";
const inbox = "/integraciones/librecarga";

export function journalUrl(base: string, row: Data, company?: unknown) {
  if (!id(row.journalId)) return {};
  const url = new URL("/polizas", base);
  url.searchParams.set("polizaId", row.journalId);
  if (id(company)) url.searchParams.set("companyId", company);
  if (positive(row.year) && positive(row.month)) {
    url.searchParams.set("ejercicio", String(row.year));
    url.searchParams.set("periodo", String(row.month));
  }
  return { url: url.href };
}

export function vaultUrl(base: string, company: unknown, row: Data) {
  if (!id(company) || !guid(row.uuid)) return {};
  const url = new URL("/add", base);
  url.searchParams.set("companyId", company);
  url.searchParams.set("uuid", row.uuid);
  return { url: url.href };
}

function verified(row: Data) {
  const { satCheckedAt: when, satSource } = row;
  if (typeof when !== "string" || !Number.isFinite(Date.parse(when))) {
    return "Registro local · sin fecha de verificación";
  }
  const source = satSource === "manual"
    ? "Consulta manual"
    : satSource === "metadata"
    ? "Metadatos SAT"
    : satSource === "uuid"
    ? "Consulta por UUID"
    : "Registro local";
  return source + " · " + when;
}

export function bankLine(base: string, company: unknown, statement: Data, row: Data) {
  const { accountId: account, statementId: id_, version, bankId: originBank } =
    statement;
  const { lineId: line, movementId: movement, date } = row;
  if (
    !id(company) || !id(account) || !guid(id_) || !guid(originBank) ||
    !positive(version) || !id(line) || typeof date !== "string" ||
    !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(date)
  ) return {};
  const target = {
    company,
    account,
    id: id_,
    version,
    originBank,
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    ...(id(movement) && row.individual !== false
      ? { cruce: { line, movement } }
      : { line }),
  };
  const value = "v1:" + JSON.stringify(target);
  return value.length <= 1024
    ? { url: base + bank + "&consultaBanco=" + encodeURIComponent(value) }
    : {};
}

function receiptUrl(base: string, company: unknown, row: Data, period: string) {
  if (
    !id(company) || company.length > 128 || !guid(row.statementId) ||
    !guid(row.bankId) || !positive(row.version) ||
    row.receiptMatches !== true ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)
  ) return;
  const url = new URL(inbox, base);
  url.searchParams.set("empresaBanco", company);
  url.searchParams.set("mesBanco", period);
  url.searchParams.set("cuentaOrigen", row.bankId);
  url.searchParams.set("acuse", row.statementId);
  url.searchParams.set("versionAcuse", String(row.version));
  return url.href;
}

function reception(base: string, data: Data) {
  const book = data.book as Data | undefined;
  const period = String(book?.year) + "-" + String(data.month).padStart(2, "0");
  const destination = new URL(inbox, base);
  if (
    id(data.company) && data.company.length <= 128 &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(period)
  ) {
    destination.searchParams.set("empresaBanco", data.company);
    destination.searchParams.set("mesBanco", period);
  }
  const url = destination.href;
  if (!Array.isArray(data.documents)) return { ...data, url };
  const documents = data.documents.map((row: Data) => {
    const exact = receiptUrl(base, data.company, row, period);
    return exact ? { ...row, url: exact } : row;
  });
  return {
    ...data,
    documents,
    url: documents.length === 1 ? documents[0].url ?? url : url,
  };
}

function reconciliation(base: string, data: Data) {
  const book = data.book as Data | undefined;
  const from = String(data.from).slice(0, 7);
  const start = positive(book?.year) && Number(from.slice(0, 4)) < book.year
    ? book.year + "-01"
    : from;
  const receipt = receiptUrl(base, data.company, data, start);
  const url = receipt ?? base + bank;
  if (!Array.isArray(data.lines)) return { ...data, url };
  return {
    ...data,
    url,
    lines: data.lines.map((row: Data) => {
      if (row.lineId) {
        return { ...row, ...bankLine(base, data.company, data, row) };
      }
      // Antes de incorporar, el único destino es la versión recibida del original.
      const exact = receiptUrl(
        base,
        data.company,
        data,
        String(row.date).slice(0, 7),
      );
      return exact ? { ...row, url: exact } : row;
    }),
  };
}

export function withLinks(data: Data, base: string): Data {
  if (guid(data.id)) {
    return { ...data, url: base + "/propuestas-mcp?mcp=" + data.id };
  }
  if (data.view === "shipment_dossier") {
    const url = new URL(inbox, base);
    if (guid(data.shipmentId)) url.searchParams.set("expediente", data.shipmentId);
    const documents = Array.isArray(data.documents)
      ? data.documents.map((row: Data) => ({
        ...row,
        vaultUrl: row.vaultUnique === true ? vaultUrl(base, data.company, row).url : undefined,
        journal: row.journal && typeof row.journal === "object"
          ? { ...row.journal, ...journalUrl(base, row.journal as Data, data.company) }
          : null,
      }))
      : undefined;
    return { ...data, ...(documents ? { documents } : {}), url: url.href };
  }
  if (data.view === "file" && Array.isArray(data.journals)) {
    return {
      ...data,
      ...(Array.isArray(data.documents)
        ? {
          documents: data.documents.map((d: Data) => ({
            ...d,
            satVerification: verified(d),
            ...vaultUrl(base, data.company, d),
          })),
        }
        : {}),
      ...(Array.isArray(data.candidates)
        ? {
          candidates: data.candidates.map((d: Data) => ({
            ...d,
            ...vaultUrl(base, data.company, d),
          })),
        }
        : {}),
      journals: data.journals.map((j: Data) => ({
        ...j,
        ...journalUrl(base, j, data.company),
        ...(Array.isArray(j.matches)
          ? {
            matches: j.matches.map((m: Data) => ({
              ...m,
              ...bankLine(base, data.company, m, m),
            })),
          }
          : {}),
      })),
    };
  }
  if (data.view === "inbox" && Array.isArray(data.events)) {
    return {
      ...data,
      url: base + inbox,
      events: data.events.map((e: Data) => ({
        ...e,
        ...journalUrl(base, e),
      })),
    };
  }
  if (data.view === "reconstruction") return { ...data, url: base + inbox };
  if (
    data.view === "reception" ||
    (data.view === "reconciliation" && Array.isArray(data.documents))
  ) {
    return reception(base, data);
  }
  if (data.view === "reconciliation") return reconciliation(base, data);
  return { ...data, url: base + (data.lines ? bank : "/cuentas") };
}
