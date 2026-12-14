import { XMLParser } from 'fast-xml-parser';
import { normalizeParentCode } from '../../shared/catalogs/account-classification';
import { SAFETY_BOUNDS } from '../../shared/sat-constants';
import type { AccountWithBalance } from '../../shared/types';
import type { CatalogoCsvSkippedRow, ParsedCatalogoCsvRow } from './catalogo-csv.service';
import { inferLevelFromCode, inferNatureFromType, inferTypeFromCode, normalizeMigrationAccountCode, type CatalogoMigrationParseResult } from './catalogo-migration-parsers';
import { isValidAnexo24AccountCode, asArray } from './catalogo-anexo24-nodos';
import { parseAnexo24Balance } from './catalogo-anexo24-balanza';

export function parseAnexo24XmlCatalogOrBalanza(
  xmlText: string,
  existingAccounts: readonly AccountWithBalance[] = [],
  options?: { bnBalanceField?: 'SaldoIni' | 'SaldoFin' }
): CatalogoMigrationParseResult {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    isArray: (name) => name === 'Ctas'
  });
  const parsed = parser.parse(xmlText) as Record<string, unknown>;

  if (parsed.Catalogo && typeof parsed.Catalogo === 'object') {
    const cat = parsed.Catalogo as Record<string, unknown>;
    const anio = cat['@_Anio'] ? String(cat['@_Anio']) : undefined;
    const mes = cat['@_Mes'] ? String(cat['@_Mes']).padStart(2, '0') : undefined;
    const ctas = asArray(cat.Ctas as Record<string, unknown>[]);
    const rawRows: ParsedCatalogoCsvRow[] = [];
    const skipped: CatalogoCsvSkippedRow[] = [];

    ctas.forEach((node, idx) => {
      const code = normalizeMigrationAccountCode(String(node['@_NumCta'] ?? ''));
      const name = String(node['@_Desc'] ?? '').trim();
      if (!isValidAnexo24AccountCode(code) || !name) {
        skipped.push({
          lineNumber: idx + 1,
          rawLine: `${code} ${name}`.trim(),
          reason: 'Nodo Ctas de CT.xml sin NumCta válido o Desc'
        });
        return;
      }
      const subCtaDe = normalizeParentCode(
        code,
        node['@_SubCtaDe'] ? normalizeMigrationAccountCode(String(node['@_SubCtaDe'])) : null
      );
      const nivelNum = Number(node['@_Nivel'] ?? 0);
      const level =
        Number.isInteger(nivelNum) && nivelNum >= 1 && nivelNum <= SAFETY_BOUNDS.MAX_ACCOUNT_LEVEL
          ? nivelNum
          : inferLevelFromCode(code);
      const satGroupCode = node['@_CodAgrup'] ? String(node['@_CodAgrup']).trim() : undefined;
      const type = inferTypeFromCode(code, undefined, satGroupCode);
      const nature = inferNatureFromType(type, String(node['@_Natur'] ?? ''), code, satGroupCode);

      rawRows.push({
        code,
        name,
        parentCode: subCtaDe,
        satGroupCode,
        type,
        nature,
        level,
        initialBalance: 0
      });
    });

    const parentSet = new Set(rawRows.map((r) => r.parentCode).filter((p): p is string => Boolean(p)));
    const rows = rawRows.map((r) => ({
      ...r,
      isAffectable: !parentSet.has(r.code)
    }));

    return {
      format: 'ANEXO24_CT_XML',
      rows,
      skipped,
      fechaInicioOperaciones: anio && mes ? `${anio}-${mes}` : undefined
    };
  }

  if (parsed.Balanza && typeof parsed.Balanza === 'object') {
    const bal = parsed.Balanza as Record<string, unknown>;
    return parseAnexo24Balance(bal, existingAccounts, options);
  }

  return {
    format: 'ANEXO24_CT_XML',
    rows: [],
    skipped: [{ lineNumber: 1, rawLine: '', reason: 'El XML no corresponde a un Catálogo de Cuentas (CT.xml) ni Balanza de Comprobación (BN.xml) Anexo 24 del SAT.' }]
  };
}
