import { saldosEnCero } from './datos-contables';
import { readFiscalPanel } from './fiscal-bancos-codigo';
import { afterEach, describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import {
  computeManualIvaControlSummary
} from '../src/shared/engine/poliza-iva-summary.helper';
import {
  computeProgressiveLedgerEntries,
  rollbackPostCutoffAccountBalances
} from '../src/shared/engine/ledger-balance.engine';
import { summarizeDiotPaidBasesCents } from '../src/shared/engine/diot-txt';
import { parseBankXlsxRows, parseBankXlsxToCsv } from '../src/shared/xlsx-bank-parser';
import {
  extractBankStatementMovements,
  validateBankPdfRequest
} from '../src/shared/gemini-bank-extractor';
import {
  buildPapelFiscalCsvRows,
  buildResumenEjecutivoCsvRows,
  computeIsrSaldoNoAplicado
} from '../src/shared/engine/deliverables-summary.helper';
import {
  buildBankReconciliationViewRows,
  deduplicateBankLinesByOccurrence,
  validateBankLineAmounts,
  validateBankNmMatchGroup
} from '../src/shared/engine/bank-reconciliation-validation.engine';
import {
  accumulateCompanyCfdisForMonitor,
  parseValidMonitorCalendarDate
} from '../src/shared/engine/despacho-monitor-cfdi.helper';
import { getSuperAdminEmails, isSuperAdminEmail, normalizePlatformRole } from '../src/shared/superadmin';
import { checkRfc69BStatus, reset69BDatabaseCache, save69BDatabase } from '../src/shared/sat-69b';
import { browserSat69BStorage, installBrowserSat69BStorage } from '../src/lib/sat-69b-storage';
import { querySatCfdiStatusSoap } from '../src/lib/sat-cfdi-status-client';
import { extractCsfWithGemini } from '../src/lib/gemini-csf-client';
import { guestDemoApi } from '../src/lib/sandbox/guest-demo-api';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { BASE_COMPANY_ACCOUNTS } from '../src/shared/catalogs/base-accounts.seed';
import { buildCfdi40Xml } from '../src/shared/cfdi-xml-builder';
import type { AccountWithBalance, CfdiDocument, Poliza } from '../src/shared/types';

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeMiniXlsx(rows: string[][]): ArrayBuffer {
  const sheetRows = rows
    .map((r, rIdx) => {
      const cells = r
        .map((val, cIdx) => {
          const col = String.fromCharCode(65 + cIdx);
          return `<c r="${col}${rIdx + 1}" t="inlineStr"><is><t>${val}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${sheetRows}</sheetData></worksheet>`;
  const zipped = zipSync({ 'xl/worksheets/sheet1.xml': strToU8(xml) });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('Ola 3 Worker 3 — Extracted Engines, Purification & Demo Parity', () => {
  afterEach(() => {
    resetGuestDemoState();
    reset69BDatabaseCache();
  });

  it('1. ledger-balance.engine computes cent-exact progressive running balances & post-cutoff rollback', () => {
    const out = computeProgressiveLedgerEntries({
      initialBalance: 100.1,
      nature: 'DEUDORA',
      sortChronologically: true,
      entries: [
        { movementId: 'm2', periodo: 2, fecha: '2026-02-05', folioPoliza: 2, cargo: 0.2, abono: 0 },
        { movementId: 'm1', periodo: 1, fecha: '2026-01-10', folioPoliza: 1, cargo: 0.3, abono: 0.1 }
      ]
    });
    expect(out.entries.map((e) => e.movementId)).toEqual(['m1', 'm2']);
    expect(out.entries[0]?.runningBalance).toBe(100.3);
    expect(out.entries[1]?.runningBalance).toBe(100.5);
    expect(out.finalBalance).toBe(100.5);

    const tb: AccountWithBalance[] = [
      {
        id: 'acc_105', companyId: 'c1', code: '105-01-001', name: 'Clientes',
        parentCode: '105-00-000', type: 'ACTIVO', nature: 'DEUDORA',
        level: 3, isAffectable: true, satGroupCode: '105.01',
        ...saldosEnCero,
        periodCharges: 500, finalBalance: 500
      }
    ];
    const futurePol: Poliza[] = [{
      id: 'p_future', companyId: 'c1', tipo: 'INGRESO', folio: 1, fecha: '2026-10-25', ejercicio: 2026, periodo: 10,
      concepto: 'Venta posterior', cfdiUuid: null, origin: 'MANUAL', totalCargos: 200, totalAbonos: 200, isBalanced: true,
      createdAt: '', movements: [{
        id: 'mf1', polizaId: 'p_future', accountId: 'acc_105', accountCode: '105-01-001', accountName: 'Clientes',
        referencia: '', concepto: '', cfdiUuid: null, cargo: 200, abono: 0
      }]
    }];
    const aligned = rollbackPostCutoffAccountBalances(tb, futurePol, '2026-10-20');
    expect(aligned[0]?.finalBalance).toBe(300);
    expect(aligned[0]?.periodCharges).toBe(300);
  });

  it('2. poliza-iva-summary.helper uses cent integer math without floating-point drift', () => {
    const accounts = [
      { id: 'g', code: '601-01-001', satGroupCode: '601.01', name: 'Gasto' },
      { id: 'iva118', code: '118-01-001', satGroupCode: '118.01', name: 'IVA Acred' },
      { id: 'iva208', code: '208-01-001', satGroupCode: '208.01', name: 'IVA Tras' }
    ];
    const res = computeManualIvaControlSummary(
      [
        { accountId: 'g', cargo: 0.1, abono: 0 },
        { accountId: 'g', cargo: 0.2, abono: 0 },
        { accountId: 'iva118', cargo: 0.14, abono: 0 },
        { accountId: 'iva118', cargo: 0.28, abono: 0 },
        { accountId: 'iva208', cargo: 0, abono: 1.16 }
      ],
      accounts
    );
    expect(res).toEqual({ baseOperacion: 0.3, ivaAcreditable: 0.42, ivaTrasladado: 1.16 });
  });

  it('3. diot-txt exports typed summary helper & DiotDeclaracionTab removes batchLine.split JSX indexing', () => {
    const sum = summarizeDiotPaidBasesCents([
      {
        actosPagados16: 1000,
        actosPagados8: 250,
        importacionesTangibles16: 400,
        importacionesIntangibles16: 100,
        batchLine: ''
      }
    ]);
    expect(sum.totalBasePagadaCents).toBe(175000);
    const tabSrc = readFiscalPanel('DiotDeclaracionTab');
    expect(tabSrc).not.toContain('batchLine.split');
    expect(tabSrc).toContain('summarizeDiotPaidBasesCents');
  });

  it('4. xlsx-bank-parser & gemini-bank-extractor work in src/shared and routes import from shared', async () => {
    const buf = makeMiniXlsx([
      ['Fecha', 'Concepto', 'Cargo', 'Abono'],
      ['2026-10-01', 'Pago servicio', '150.00', '0']
    ]);
    expect(parseBankXlsxRows(buf)).toHaveLength(2);
    expect(parseBankXlsxToCsv(buf)).toContain('Pago servicio,150,0');

    expect(validateBankPdfRequest('', 'application/pdf')).toBe('INVALID_INPUT');
    expect(validateBankPdfRequest('abc', 'application/pdf')).toBeNull();
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({
            banco: 'BBVA', cuenta: '1234', moneda: 'MXN', periodo: '2026-10',
            movimientos: [{ fecha: '05/10/2026', referencia: 'R1', descripcion: 'SPEI', cargo: 0, abono: 500 }]
          }) }] } }]
        }),
        { status: 200 }
      )) as unknown as typeof fetch;
    const ext = await extractBankStatementMovements('YWJj', 'application/pdf', 'k', mockFetch);
    expect(ext.ok).toBe(true);
    if (ext.ok) expect(ext.movimientos[0]?.fecha).toBe('2026-10-05');

    const routeSrc = readSrc('src/server/routes/bank-n1.routes.ts');
    expect(routeSrc).toContain('../../shared/gemini-bank-extractor');
    expect(routeSrc).not.toContain('supabase/functions/extract-bank-statement');
  });

  it('5. deliverables-summary, bank-reconciliation-validation & despacho-monitor-cfdi helpers behave identically', () => {
    const fiscalStub = {
      company: {
        id: 'c1', name: 'Test SA', rfc: 'TES010101AA1', regimenFiscal: '601',
        codigoPostal: '06600', maskFormat: 'XXX-XX-XXX', currentYear: 2026, currentPeriod: 10, createdAt: ''
      },
      ejercicio: 2026, periodo: 10,
      parameters: { companyId: 'c1', ejercicio: 2026, coeficienteUtilidad: 0.1, perdidasFiscalesPendientes: 0, pagosProvisionalesAnteriores: 0, saldoFavorIvaAnterior: 0, tipoCambioDofCierre: 20 },
      isrProvisional: { regimenClave: '601', esResico: false, ingresosPeriodo: 1000, ingresosAcumuladosEjercicio: 1000, deduccionesAutorizadasPeriodo: 0, coeficienteUtilidadAplicado: 0.1, utilidadFiscalEstimada: 100, perdidasFiscalesAplicadas: 0, baseGravableIsr: 100, tasaIsrPct: 30, isrCausado: 30, pagosProvisionalesPrevios: 25, isrRetenidoPeriodo: 10, isrNetoAPagar: 0 },
      ivaDefinitivo: { actosGravadosCobrado16: 1000, ivaTrasladadoCobrado: 160, ivaAcreditablePagado: 80, ivaRetenidoPorPagar: 0, saldoFavorIvaAcreditable: 0, ivaNetoAPagar: 80, saldoFavorIvaRemanente: 0 },
      fluctuacionCambiaria: { cfdisUsdCount: 0, saldoMonedaExtranjeraUsd: 0, tipoCambioPromedioRegistro: 0, tipoCambioDofCierre: 0, valuacionLibrosMxn: 0, valuacionCierreDofMxn: 0, diferenciaCambiariaMxn: 0, tipoDiferencia: 'SIN_CAMBIO' as const },
      resumenLineaCapturaSat: { isrProvisionalAPagar: 0, ivaDefinitivoAPagar: 80, retencionesIsrPorEnterar: 0, retencionesIvaPorEnterar: 0, totalEstimadoDia17: 80 }
    };
    expect(computeIsrSaldoNoAplicado(fiscalStub, fiscalStub.company.rfc)).toBe(5);
    expect(buildPapelFiscalCsvRows(fiscalStub.company, fiscalStub).some((r) => r[0] === 'TOTAL ESTIMADO DÍA 17 (ISR + IVA + Retenciones)')).toBe(true);
    expect(typeof buildResumenEjecutivoCsvRows).toBe('function');

    expect(validateBankLineAmounts(100, 0)).toEqual({ cargo: 100, abono: 0 });
    expect(() => validateBankLineAmounts(100, 50)).toThrow();
    expect(deduplicateBankLinesByOccurrence(
      [{ fecha: '2026-10-01', referencia: 'R1', descripcion: 'Pago', cargoBanco: 100, abonoBanco: 0 }],
      [{ fecha: '2026-10-01', referencia: 'R1', descripcion: 'Pago', cargo_banco: 100, abono_banco: 0 }]
    )).toHaveLength(0);
    expect(validateBankNmMatchGroup({
      lines: [
        { id: 'l1', accountId: 'a1', cargoBanco: 0, abonoBanco: 100, ejercicio: 2026, periodo: 10 },
        { id: 'l2', accountId: 'a1', cargoBanco: 0, abonoBanco: 200, ejercicio: 2026, periodo: 10 }
      ],
      movements: [{ movementId: 'm1', polizaId: 'p1', accountId: 'a1', cargo: 300, abono: 0 }],
      accountId: 'a1'
    }).ok).toBe(true);
    expect(typeof buildBankReconciliationViewRows).toBe('function');
    expect(parseValidMonitorCalendarDate('2026-10-05')).toEqual({ year: 2026, month: 10 });
    expect(accumulateCompanyCfdisForMonitor([], 'c1', 2026, 10, true).monthCfdisCount).toBe(0);
  });

  it('6. src/shared/ is purified of localStorage, import.meta.env, and direct hardcoded fetch', async () => {
    const sat69bSrc = readSrc('src/shared/sat-69b.ts');
    expect(sat69bSrc).not.toContain('localStorage');
    expect(sat69bSrc).not.toContain('window.');
    save69BDatabase([{ rfc: 'TST010101AA1', nombre: 'Test', situacion: 'PRESUNTO', status: 'PRESUNTO_EFOS' }]);
    expect(checkRfc69BStatus('TST010101AA1').isEfos).toBe(true);
    expect(typeof browserSat69BStorage.saveRecords).toBe('function');
    expect(typeof installBrowserSat69BStorage).toBe('function');

    const superSrc = readSrc('src/shared/superadmin.ts');
    expect(superSrc).not.toContain('import.meta');
    expect(getSuperAdminEmails('custom@firm.mx')).toEqual(['custom@firm.mx']);
    expect(isSuperAdminEmail('custom@firm.mx', 'custom@firm.mx')).toBe(true);
    expect(normalizePlatformRole('NONE', false, 'custom@firm.mx', 'custom@firm.mx')).toBe('SUPERADMIN');

    const soapClientRes = await querySatCfdiStatusSoap({
      rfcEmisor: 'AAA010101AAA',
      rfcReceptor: 'BBB010101BBB',
      total: 116,
      uuid: '11111111-1111-4111-8111-111111111111'
    }, (async () =>
      new Response(
        `<s:Envelope><s:Body><ConsultaResponse><ConsultaResult><a:Estado>Vigente</a:Estado><a:ValidacionEFOS>200</a:ValidacionEFOS></ConsultaResult></ConsultaResponse></s:Body></s:Envelope>`,
        { status: 200 }
      )) as unknown as typeof fetch);
    expect(soapClientRes.modoConsulta).toBe('SAT_LIVE');
    expect(soapClientRes.estadoSat).toBe('VIGENTE');

    const prevKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'test-key';
    try {
      const csfRes = await extractCsfWithGemini(new Uint8Array([1, 2]), 'application/pdf', (async () =>
        new Response(JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ rfc: 'ABC220101AA1', name: 'EMPRESA PRUEBA', codigoPostal: '06600', regimenFiscal: '601' }) }] } }]
        }), { status: 200 })) as unknown as typeof fetch);
      expect(csfRes?.rfc).toBe('ABC220101AA1');
    } finally {
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
    }
  });

  it('7. Guest Demo parity: rules + thirdParties + groupingMode, roundArt20Cff + duplicate provision, transit, inventory, descendants', async () => {
    const s = getGuestDemoState();
    const comp = s.companies[0]!;
    const nominaBaseAcc = s.accounts.find((a) => a.companyId === comp.id && a.isAffectable && a.code.startsWith('601'));
    const parentCashAcc = s.accounts.find((a) => a.companyId === comp.id && !a.isAffectable && a.code === '102-00-000')
      ?? s.accounts.find((a) => a.companyId === comp.id && !a.isAffectable);

    // 7a. Accounting rule + thirdParty + concentrated batch groupingMode (BY_DAY, BY_RFC, CONCENTRATED_NOMINA)
    const customExpenseAcc = s.accounts.find((a) => a.companyId === comp.id && a.isAffectable && a.code.startsWith('601')) ?? nominaBaseAcc!;
    s.accountingRules.push({
      id: 'rule_demo_1',
      companyId: comp.id,
      name: 'Regla Demo Honorarios',
      matchRfc: 'RUL010101AA1',
      matchClaveProdServ: null,
      matchUsoCfdi: null,
      direction: 'RECIBIDO',
      operationAccountCode: customExpenseAcc.code,
      counterAccountCode: '102-01-001',
      deductiblePct: 100,
      priority: 1,
      autoLearned: false,
      createdAt: '',
      updatedAt: ''
    });

    const xml1 = buildCfdi40Xml({
      uuid: '11111111-AAAA-4111-8111-111111111111',
      fecha: `${comp.currentYear}-${String(comp.currentPeriod).padStart(2, '0')}-10T10:00:00`,
      tipoComprobante: 'I', serie: 'A', folio: '101',
      emisorRfc: 'RUL010101AA1', emisorNombre: 'Proveedor Regla',
      receptorRfc: comp.rfc, receptorNombre: comp.name,
      conceptoPrincipal: 'Servicio demo 1', claveProdServ: '80101500',
      moneda: 'MXN', tipoCambio: 1, subtotal: 100, descuento: 0, ivaTrasladado: 16,
      isrRetenido: 0, ivaRetenido: 0, total: 116, metodoPago: 'PUE', formaPago: '03', usoCfdi: 'G03'
    });
    const xml2 = buildCfdi40Xml({
      uuid: '22222222-BBBB-4222-8222-222222222222',
      fecha: `${comp.currentYear}-${String(comp.currentPeriod).padStart(2, '0')}-10T12:00:00`,
      tipoComprobante: 'I', serie: 'A', folio: '102',
      emisorRfc: 'RUL010101AA1', emisorNombre: 'Proveedor Regla',
      receptorRfc: comp.rfc, receptorNombre: comp.name,
      conceptoPrincipal: 'Servicio demo 2', claveProdServ: '80101500',
      moneda: 'MXN', tipoCambio: 1, subtotal: 200, descuento: 0, ivaTrasladado: 32,
      isrRetenido: 0, ivaRetenido: 0, total: 232, metodoPago: 'PUE', formaPago: '03', usoCfdi: 'G03'
    });
    const up = await guestDemoApi.batchUploadCfdiXmls(comp.id, [xml1, xml2]);
    const batchDay = await guestDemoApi.batchAutoPolizaFromCfdis(
      up.uploaded.map((c) => c.id),
      { groupingMode: 'BY_DAY', counterAccountCode: '102-01-001' }
    );
    expect(batchDay.count).toBe(1);
    expect(batchDay.createdPolizas[0]?.reviewStatus).toBe('BORRADOR');
    expect(batchDay.createdPolizas[0]?.cfdiUuids).toHaveLength(2);
    expect(batchDay.createdPolizas[0]?.movements.some((m) => m.accountCode === customExpenseAcc.code)).toBe(true);

    // Also verify CONCENTRATED_NOMINA alias works
    const nomina1: CfdiDocument = {
      ...up.uploaded[0]!,
      id: 'cfdi_nom_1',
      uuid: '33333333-CCCC-4333-8333-333333333333',
      tipoComprobante: 'N',
      direction: 'EMITIDO',
      emisorRfc: comp.rfc,
      receptorRfc: 'EMP010101AA1',
      conceptoPrincipal: 'Nómina Quincenal',
      subtotal: 1000,
      ivaTrasladado: 0,
      isrRetenido: 100,
      total: 900,
      polizaId: null,
      polizaFolio: null
    };
    const nomina2: CfdiDocument = { ...nomina1, id: 'cfdi_nom_2', uuid: '44444444-DDDD-4444-8444-444444444444', receptorRfc: 'EMP020202BB2' };
    s.cfdis.push(nomina1, nomina2);
    const nomRes = await guestDemoApi.batchAutoPolizaFromCfdis(
      ['cfdi_nom_1', 'cfdi_nom_2'],
      { groupingMode: 'CONCENTRATED_NOMINA' as never, counterAccountCode:'102-01-002' }
    );
    expect(nomRes.count).toBe(1);

    // 7b. Tax provision roundArt20Cff + duplicate check
    const prov = await guestDemoApi.generateTaxProvisionPoliza(comp.id, comp.currentYear, comp.currentPeriod);
    const payableLines = prov.movements.filter((m) => m.concepto.includes('SAT Día 17'));
    expect(payableLines.length).toBeGreaterThan(0);
    expect(payableLines.every((m) => Number.isInteger(m.abono))).toBe(true);
    await expect(
      guestDemoApi.generateTaxProvisionPoliza(comp.id, comp.currentYear, comp.currentPeriod)
    ).rejects.toThrow(/Ya existe una póliza de provisión/);

    // 7c. Bank reconciliation carries forward prior-month unreconciled transit items
    const bankAcc = s.accounts.find((a) => a.companyId === comp.id && a.code.startsWith('102') && a.isAffectable)!;
    const prevP = comp.currentPeriod > 1 ? comp.currentPeriod - 1 : 12;
    const prevY = comp.currentPeriod > 1 ? comp.currentYear : comp.currentYear - 1;
    s.bankLines.push({
      id: 'bl_prior_unreconciled',
      companyId: comp.id,
      accountId: bankAcc.id,
      fecha: `${prevY}-${String(prevP).padStart(2, '0')}-15`,
      ejercicio: prevY,
      periodo: prevP,
      referencia: 'TRANSITO-ANT',
      descripcion: 'Partida en tránsito mes anterior',
      cargoBanco: 123.45,
      abonoBanco: 0,
      matchedMovementId: null,
      matchedPolizaFolio: null
    });
    const recon = await guestDemoApi.getBankReconciliation(comp.id, bankAcc.id, comp.currentYear, comp.currentPeriod);
    expect(recon.statementLines.some((l) => l.id === 'bl_prior_unreconciled')).toBe(true);

    // 7d. Inventory period computes purchasesFromBalance from period movements
    const costAcc = s.accounts.find((a) => a.companyId === comp.id && a.isAffectable && (a.code.startsWith('501') || a.type === 'COSTOS'))!;
    const cashAcc = s.accounts.find((a) => a.companyId === comp.id && a.isAffectable && a.code.startsWith('102'))!;
    await guestDemoApi.createPoliza({
      companyId: comp.id,
      tipo: 'DIARIO',
      fecha: `${comp.currentYear}-${String(comp.currentPeriod).padStart(2, '0')}-12`,
      ejercicio: comp.currentYear,
      periodo: comp.currentPeriod,
      concepto: 'Compra mercancía inventario',
      movements: [
        { accountId: costAcc.id, accountCode: costAcc.code, accountName: costAcc.name, referencia: 'COMP', concepto: 'Compra', cargo: 750, abono: 0 },
        { accountId: cashAcc.id, accountCode: cashAcc.code, accountName: cashAcc.name, referencia: 'COMP', concepto: 'Pago', cargo: 0, abono: 750 }
      ]
    });
    const inv = await guestDemoApi.getInventoryPeriod(comp.id, comp.currentYear, comp.currentPeriod);
    expect(inv.purchasesFromBalance).toBeGreaterThanOrEqual(750);

    // 7e. getAccountLedger aggregates descendant accounts
    if (parentCashAcc) {
      const parentLedger = await guestDemoApi.getAccountLedger(
        comp.id,
        parentCashAcc.id,
        comp.currentYear,
        comp.currentPeriod
      );
      expect(parentLedger).not.toBeNull();
      expect((parentLedger?.entries.length ?? 0)).toBeGreaterThan(0);
    }
  });

  it('8. All Ola 3 Worker 3 src/ files stay <= 350 lines with zero : any / as any', () => {
    const ownedFiles = [
      'src/shared/engine/ledger-balance.engine.ts',
      'src/shared/engine/poliza-iva-summary.helper.ts',
      'src/shared/engine/diot-summary.helper.ts',
      'src/shared/engine/diot-txt.ts',
      'src/shared/xlsx-bank-parser.ts',
      'src/shared/gemini-bank-extractor.ts',
      'src/shared/engine/deliverables-summary.helper.ts',
      'src/shared/engine/bank-reconciliation-validation.engine.ts',
      'src/shared/engine/despacho-monitor-cfdi.helper.ts',
      'src/shared/sat-69b.ts',
      'src/lib/sat-69b-storage.ts',
      'src/shared/superadmin.ts',
      'src/lib/superadmin-env.ts',
      'src/shared/sat-cfdi-status.ts',
      'src/lib/sat-cfdi-status-client.ts',
      'src/shared/gemini-csf-extractor.ts',
      'src/lib/gemini-csf-client.ts',
      'src/lib/sandbox/guest-demo-polizas-cfdi.ts',
      'src/lib/sandbox/guest-demo-polizas-batch.helper.ts',
      'src/lib/sandbox/guest-demo-bank-and-ops.ts',
      'src/lib/sandbox/guest-demo-trial-balance.ts',
      'src/lib/sandbox/guest-demo-bank-reconciliation.ts',
      'src/lib/sandbox/guest-demo-fiscal-ops.ts',
      'src/lib/sandbox/guest-demo-annual-inventory.ts',
      'src/lib/sandbox/guest-demo-api.ts',
      'src/components/account-ledger/useAccountLedger.ts',
      'src/views/reportes/auxiliaresRangeBuilder.ts',
      'src/views/fiscal-bancos/cxcCxpTabHelpers.ts',
      'src/views/polizas/polizaEditorHelpers.ts',
      'src/views/fiscal-bancos/DiotDeclaracionTab.tsx',
      'src/views/fiscal-bancos/ConciliacionToolbar.tsx',
      'src/views/reportes/deliverables/deliverableCsvExport.ts',
      'src/views/reportes/deliverables/useExecutiveDeliverables.ts',
      'src/lib/supabase/supabase-bank-n1.ts',
      'src/lib/supabase/supabase-bank-validation.ts',
      'src/lib/supabase/supabase-bank-helpers.ts',
      'src/lib/supabase/supabase-despacho-monitor-cloud.helper.ts',
      'src/server/routes/bank-n1.routes.ts'
    ];
    for (const rel of ownedFiles) {
      const content = readSrc(rel);
      const lineCount = content.split(/\r?\n/).length;
      expect(lineCount).toBeLessThanOrEqual(350);
      expect(content).not.toMatch(/:\s*any\b/);
      expect(content).not.toMatch(/\bas\s+any\b/);
    }
    expect(BASE_COMPANY_ACCOUNTS.length).toBeGreaterThan(0);
  });
});
