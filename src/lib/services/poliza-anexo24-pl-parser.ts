import { isJsonRecord } from '../../shared/json-record';
import { XMLParser } from 'fast-xml-parser';
import type { PolizaType } from '../../shared/types';
import { normalizePolizaImportDate, parseStrictImportAmount, type RawImportGroup } from './poliza-import-formats';

import { xmlNodes } from './catalogo-anexo24-nodos';

function inferPolizaTipoAndFolio(numUnIdenPol: string, fallbackIdx: number): {
  tipo: PolizaType;
  folio: string;
} {
  const clean = numUnIdenPol.trim().toUpperCase();
  const folioDigits = clean.match(/(\d+)$/)?.[1] || String(fallbackIdx + 1);
  if (/^(?:I|ING|INGRESO)/.test(clean)) return { tipo: 'INGRESO', folio: folioDigits };
  if (/^(?:E|EGR|EGRESO)/.test(clean)) return { tipo: 'EGRESO', folio: folioDigits };
  return { tipo: 'DIARIO', folio: folioDigits };
}

/**
 * Parsea XML Anexo 24 v1.3 de Pólizas del Periodo (`PL.xml` / `<PLZ:Polizas>`)
 * preservando UUIDs de `CompNal` / `CompExt`, fechas y movimientos Debe/Haber.
 */
export function parseAnexo24PolizasXmlGroups(
  xmlText: string,
  globalErrors: string[]
): RawImportGroup[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    isArray: (name) => ['Poliza', 'Transaccion', 'CompNal', 'CompExt'].includes(name)
  });

  let doc: unknown;
  try {
    doc = parser.parse(xmlText);
  } catch {
    globalErrors.push('No se pudo interpretar el archivo XML de pólizas Anexo 24 (PL.xml).');
    return [];
  }

  const root = isJsonRecord(doc) ? doc.Polizas : null;
  if (!isJsonRecord(root)) {
    globalErrors.push('El archivo XML no contiene un nodo raíz <PLZ:Polizas> válido.');
    return [];
  }

  const rootMes = root['@_Mes'] ? Number(root['@_Mes']) : undefined;
  const polizas = xmlNodes(root.Poliza);
  if (polizas.length === 0) {
    globalErrors.push('El archivo PL.xml no contiene nodos <PLZ:Poliza>.');
    return [];
  }

  return polizas.map((pol, idx) => {
    const numUnIdenPol = String(pol['@_NumUnIdenPol'] ?? idx + 1);
    const { tipo, folio } = inferPolizaTipoAndFolio(numUnIdenPol, idx);
    const fecha = normalizePolizaImportDate(String(pol['@_Fecha'] ?? ''));
    const concepto = String(pol['@_Concepto'] ?? '').trim() || `Póliza ${numUnIdenPol}`;
    const periodo =
      rootMes && Number.isInteger(rootMes) && rootMes >= 1 && rootMes <= 13 ? rootMes : undefined;

    const txs = xmlNodes(pol.Transaccion);
    const overflowUuids: Array<{ code: string; uuid: string }> = [];
    const rows = txs.map((tx) => {
      const compNal = xmlNodes(tx.CompNal);
      const compExt = xmlNodes(tx.CompExt);
      const txUuids = [
        ...compNal.map((n) => String(n?.['@_UUID_CFDI'] ?? '').trim().toUpperCase()),
        ...compExt.map((e) => String(e?.['@_NumFactExt'] ?? '').trim().toUpperCase())
      ].filter(Boolean);
      const code = String(tx['@_NumCta'] ?? '').trim();
      for (const extra of txUuids.slice(1)) {
        overflowUuids.push({ code, uuid: extra });
      }

      return {
        code,
        ref: numUnIdenPol,
        concepto: String(tx['@_Concepto'] ?? '').trim() || concepto,
        cargo: parseStrictImportAmount(tx['@_Debe']),
        abono: parseStrictImportAmount(tx['@_Haber']),
        uuid: txUuids[0] ?? null
      };
    });

    for (const item of overflowUuids) {
      const emptyRow = rows.find((r) => !r.uuid);
      if (emptyRow) {
        emptyRow.uuid = item.uuid;
      } else {
        rows.push({
          code: item.code,
          ref: numUnIdenPol,
          concepto,
          cargo: 0,
          abono: 0,
          uuid: item.uuid
        });
      }
    }

    return {
      key: `${fecha}_${tipo}_${folio}_${idx}`,
      fecha,
      tipo,
      folio,
      concepto,
      periodo,
      warnings: [],
      rows
    };
  });
}
