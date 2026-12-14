import { readView } from './vistas-codigo';
import { readVaultComponent } from './cfdi-codigo';
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CfdiDocument } from '../src/shared/types';
import {
  computeCfdiTotals,
  filterCfdis,
  isCfdiPendingForPoliza
} from '../src/lib/services/cfdi-filter';
import { computeNextCfdiSelection } from '../src/views/cfdi/cfdiXmlUploadHelpers';
import {
  formatCfdiBatchError,
  formatSerieFolio,
  getCfdiContabilizarDisabledReason,
  isCfdiNonContabilizable,
  sortCfdis
} from '../src/lib/services/cfdi-display.helpers';
import {
  isInternalXmlPlaceholder,
  prettyPrintMinifiedXml
} from '../src/views/cfdi/preview/cfdiXmlHelpers';

const readSrc = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

function collectTsFiles(dirRel: string): string[] {
  const abs = resolve(process.cwd(), dirRel);
  const out: string[] = [];
  for (const entry of readdirSync(abs)) {
    const full = join(abs, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectTsFiles(join(dirRel, entry)));
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(join(dirRel, entry).replace(/\\/g, '/'));
    }
  }
  return out;
}

function makeCfdi(overrides: Partial<CfdiDocument>): CfdiDocument {
  return {
    id: 'cfdi-1',
    companyId: 'comp-1',
    uuid: '11111111-1111-4111-8111-111111111111',
    serie: 'A',
    folio: '100',
    fecha: '2026-10-15T12:00:00',
    direction: 'RECIBIDO',
    tipoComprobante: 'I',
    emisorRfc: 'AAA010101AAA',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'BBB010101BBB',
    receptorNombre: 'Mi Empresa SA',
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    moneda: 'MXN',
    tipoCambio: 1,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    conceptoPrincipal: 'Servicios contables',
    claveProdServ: '84111500',
    statusSat: 'VIGENTE',
    validacionEfos: 'NO_LISTADO',
    polizaId: null,
    xmlRaw: '',
    createdAt: '2026-10-15T12:00:00Z',
    ...overrides
  };
}

describe('Ronda 23 Ola 3 — Bóveda ADD (CFDI 4.0, REP 2.0, SAT SOAP y Vista Previa)', () => {
  test('0. Guardrails: todos los archivos en AddCfdiView y src/views/cfdi/* <= 350 líneas y 0 `: any`', () => {
    const files = ['src/views/AddCfdiView.tsx', ...collectTsFiles('src/views/cfdi')];
    for (const file of files) {
      const content = readSrc(file);
      const lines = content.split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });

  test('1. [UI-07] filterCfdis, isCfdiPendingForPoliza y computeCfdiTotals manejan TC_INVALIDO y tipoCambioInvalido', () => {
    const validMxn = makeCfdi({ id: 'mxn-ok', subtotal: 1000, ivaTrasladado: 160, total: 1160 });
    const validUsd = makeCfdi({
      id: 'usd-ok',
      moneda: 'USD',
      tipoCambio: 20,
      subtotal: 100,
      ivaTrasladado: 16,
      total: 116
    });
    const invalidTcFlag = makeCfdi({
      id: 'usd-bad-flag',
      moneda: 'USD',
      tipoCambio: 1,
      tipoCambioInvalido: true,
      subtotal: 500,
      ivaTrasladado: 80,
      total: 580
    });
    const invalidTcZero = makeCfdi({
      id: 'eur-bad-zero',
      moneda: 'EUR',
      tipoCambio: 0,
      subtotal: 200,
      ivaTrasladado: 32,
      total: 232
    });

    const list = [validMxn, validUsd, invalidTcFlag, invalidTcZero];

    const filteredInvalid = filterCfdis(list, 'ALL', 'ALL', '', 'CURRENT', '2026-10', 'ALL', 'TC_INVALIDO');
    expect(filteredInvalid.map((c) => c.id)).toEqual(['usd-bad-flag']);

    expect(isCfdiPendingForPoliza(validMxn)).toBe(true);
    expect(isCfdiPendingForPoliza(invalidTcFlag)).toBe(false);

    // Nunca suma dólares/euros sin TC válido como 1:1 en MXN: solo suma validMxn (1160) + validUsd (116*20=2320) = 3480
    const totals = computeCfdiTotals(list);
    expect(totals.subtotal).toBe(3000);
    expect(totals.iva).toBe(480);
    expect(totals.total).toBe(3480);

    expect(isCfdiNonContabilizable(invalidTcFlag)).toBe(true);
    expect(getCfdiContabilizarDisabledReason(invalidTcFlag, {})).toContain('tipo de cambio inválido');

    const nominaRecibida = makeCfdi({ id: 'nom-rec', tipoComprobante: 'N', direction: 'RECIBIDO' });
    expect(isCfdiNonContabilizable(nominaRecibida)).toBe(true);
    expect(getCfdiContabilizarDisabledReason(nominaRecibida, {})).toContain('Nómina recibida');
  });

  test('2. [UI-14] sortCfdis sincroniza el orden visual para Shift+Clic y CfdiTable prioriza ¡Al corriente!', () => {
    const c1 = makeCfdi({ id: 'c1', fecha: '2026-10-01T10:00:00', total: 300 });
    const c2 = makeCfdi({ id: 'c2', fecha: '2026-10-15T10:00:00', total: 100 });
    const c3 = makeCfdi({ id: 'c3', fecha: '2026-10-10T10:00:00', total: 200 });

    const sortedByTotalAsc = sortCfdis([c1, c2, c3], 'total', 'asc');
    expect(sortedByTotalAsc.map((c) => c.id)).toEqual(['c2', 'c3', 'c1']);

    // Shift+Clic desde c2 (menor total) hasta c3 (segundo en orden visual) NO debe incluir c1
    const afterFirst = computeNextCfdiSelection(new Set(), sortedByTotalAsc, 'c2', null, false);
    const afterShift = computeNextCfdiSelection(afterFirst, sortedByTotalAsc, 'c3', 'c2', true);
    expect(Array.from(afterShift)).toEqual(['c2', 'c3']);

    const tableSrc = readVaultComponent('CfdiTable');
    const pendingIdx = tableSrc.indexOf("props.tab === 'PENDING' && !hasSecondaryFilters");
    const activeIdx = tableSrc.indexOf('props.hasActiveFilters &&');
    expect(pendingIdx).toBeGreaterThan(-1);
    expect(activeIdx).toBeGreaterThan(pendingIdx);
  });

  test('3. [UI-04 / UI-11 / UI-12 / UI-21..24] Helpers de folio, errores EFOS, pretty-print XML y guardrails de UI', () => {
    expect(formatSerieFolio('F', '42')).toBe('F-42');
    expect(formatSerieFolio('', '42')).toBe('42');
    expect(formatSerieFolio('F', '')).toBe('F');
    expect(formatSerieFolio('', '')).toBe('S/F');

    const efosMsg = formatCfdiBatchError(
      'EFOS_69B_BLOCKED: El RFC AAA010101AAA figura como EFOS PRESUNTO (Art. 69-B CFF). Requiere confirmación explícita (allowEfos69B) para contabilizar.'
    );
    expect(efosMsg).not.toContain('EFOS_69B_BLOCKED');
    expect(efosMsg).not.toContain('allowEfos69B');
    expect(efosMsg).toContain('Art. 69-B');

    const minified = '<!-- PAC -->\n<cfdi:Comprobante><cfdi:Emisor/></cfdi:Comprobante>';
    expect(isInternalXmlPlaceholder(minified)).toBe(false);
    expect(isInternalXmlPlaceholder('<!-- XML no disponible -->')).toBe(true);
    expect(prettyPrintMinifiedXml('<!-- PAC --><cfdi:Comprobante><cfdi:Emisor/></cfdi:Comprobante>')).toContain(
      '>\n<'
    );

    const addView = readView('src/views/AddCfdiView.tsx', 'VistaBoveda', 'DialogosDeComprobantes');
    expect(addView).toContain('groupingMode: batchGroupingMode');
    expect(addView).toContain('onDownloadXml={(cfdi) => downloadCfdiXmlFile(cfdi, toast)}');
    expect(addView).not.toContain('void downloadCfdiXmlFile');

    const mutations = readVaultComponent('useAddCfdiMutations');
    expect(mutations).not.toContain('onError: (err: Error) => toast.error(err.message)');

    const modal = readVaultComponent('CfdiContabilizarModal');
    expect(modal).toContain('onRuleApplied: handleRuleApplied');
    expect(modal).toContain('CopyableChip');

    const sim = readVaultComponent('CfdiSimulatorModal');
    expect(sim).toContain('resetForm();');

    const downloadCard = readVaultComponent('SatSoapDownloadCard');
    expect(downloadCard).toContain("(!isDemoCompany || modoEjecucion === 'SAT_LIVE')");

    const pendingBanner = readSrc('src/views/cfdi/sat-soap/SatPendingStatusBanner.tsx');
    expect(pendingBanner).toContain('pendingRequests.length - 2');
  });
});
