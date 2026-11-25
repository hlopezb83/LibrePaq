import { describe, expect, test } from 'bun:test';
import type { AccountWithBalance, CfdiDocument, Company, DiotReportResponse, Poliza } from '../src/shared/types';
import { computeThreeWayTieout } from '../src/shared/engine/three-way-tieout.engine';
import { detectCancelledCfdisWithLivePoliza } from '../src/shared/engine/three-way-tieout.helpers';
import {
  computeContabilidadPillar,
  sumDiotDevolucionesCents
} from '../src/shared/engine/three-way-tieout-libros';

const company: Company = {
  id: 'comp_r16_tie',
  rfc: 'R16260101AA1',
  name: 'Empresa R16 Tieout',
  regimenFiscal: '626',
  codigoPostal: '06700',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 6,
  createdAt: '2026-01-01T00:00:00Z'
};

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi_1',
    companyId: company.id,
    uuid: '11111111-1111-4111-8111-111111111111',
    fecha: '2026-06-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PRO010101AA1',
    emisorNombre: 'Proveedor',
    receptorRfc: company.rfc,
    receptorNombre: company.name,
    conceptoPrincipal: 'Servicios',
    claveProdServ: '81112100',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 1_000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1_160,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    polizaId: 'pol_1',
    xmlRaw: '',
    ...overrides
  };
}

function makePoliza(overrides: Partial<Poliza> = {}): Poliza {
  return {
    id: 'pol_1',
    companyId: company.id,
    tipo: 'EGRESO',
    folio: 1,
    fecha: '2026-06-15',
    ejercicio: 2026,
    periodo: 6,
    concepto: 'Gasto',
    cfdiUuid: '11111111-1111-4111-8111-111111111111',
    origin: 'ADD_AUTO',
    totalCargos: 0,
    totalAbonos: 0,
    isBalanced: true,
    createdAt: '2026-06-15',
    movements: [],
    ...overrides
  } as Poliza;
}

function acc(code: string, charges: number, credits: number): AccountWithBalance {
  return {
    id: `acc_${code}`,
    companyId: company.id,
    code,
    name: code,
    isAffectable: true,
    periodCharges: charges,
    periodCredits: credits,
    initialBalanceComputed: 0,
    finalBalance: 0
  } as unknown as AccountWithBalance;
}

describe('Ronda 16 Ola 4 - Amarre 3-Vías', () => {
  test('P0-15: IVA acreditable SAT respeta deductiblePct del CFDI recibido', () => {
    const cfdi = makeCfdi({ deductiblePct: 50 });
    const tie = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [cfdi],
      polizas: [makePoliza()],
      trialBalance: [acc('118-01-001', 80, 0), acc('601-01-001', 1_000, 0)]
    });
    expect(tie.satAdd.ivaAcreditable).toBe(80);
    expect(tie.deltas.deltaIvaAcreditable).toBe(0);
  });

  test('P0-15: REP multimoneda usa resolveDrPaidMxnForDiot (equivalencia y TC del pago)', () => {
    const rep = makeCfdi({
      id: 'rep_1',
      uuid: '22222222-2222-4222-8222-222222222222',
      tipoComprobante: 'P',
      moneda: 'MXN',
      subtotal: 0,
      ivaTrasladado: 0,
      total: 0,
      relatedDocs: [
        {
          idDocumento: 'AAAA',
          numParcialidad: 1,
          impSaldoAnt: 100,
          impPagado: 100,
          impSaldoInsoluto: 0,
          monedaDr: 'USD',
          equivalenciaDr: 0.05,
          pagoMoneda: 'MXN'
        }
      ]
    });
    const tie = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [rep],
      polizas: [],
      trialBalance: []
    });
    // 100 USD con equivalencia 0.05 (USD por MXN) => 2000 MXN brutos
    expect(tie.satAdd.gastosNetos).toBe(2_000);
  });

  test('P0-15: Libros incluye 503 (netea), 701 y 702', () => {
    const libros = computeContabilidadPillar({
      trialBalance: [
        acc('501-01-001', 1_000, 0),
        acc('503-01-001', 0, 200),
        acc('701-01-001', 300, 0),
        acc('702-01-001', 0, 500)
      ],
      polizas: [],
      cfdis: [],
      ejercicio: 2026,
      periodo: 6
    });
    expect(libros.gasCents).toBe(110_000);
    expect(libros.ingCents).toBe(50_000);
  });

  test('P0-15: DIOT netea devoluciones de actosPagadosTotal', () => {
    const cols = new Array<string>(54).fill('0');
    cols[11] = '1000';
    cols[12] = '100';
    const batchLine = cols.join('|');
    expect(sumDiotDevolucionesCents([{ batchLine }])).toBe(10_000);
    const diotReport = {
      company,
      ejercicio: 2026,
      periodo: 6,
      rows: [
        {
          rfc: 'PRO010101AA1',
          nombre: 'Proveedor',
          tipoTercero: '04',
          tipoOperacion: '85',
          actosPagados16: 1_000,
          ivaAcreditable16: 160,
          ivaRetenido: 0,
          isrRetenido: 0,
          totalPagado: 1_160,
          cfdiCount: 1,
          batchLine
        }
      ],
      totals: {
        actosPagados16: 1_000,
        ivaAcreditable16: 160,
        ivaRetenido: 0,
        isrRetenido: 0,
        ivaTrasladadoCobrado: 0,
        ivaNetoCargoFavor: 0
      },
      batchTxtContent: '',
      filename: 'x.txt'
    } as DiotReportResponse;
    const tie = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [],
      polizas: [],
      trialBalance: [],
      diotReport
    });
    expect(tie.diot.actosPagadosTotal).toBe(900);
  });

  test('P1-18: alerta cancelados con póliza viva en periodos 1..periodo', () => {
    const cancelled = makeCfdi({
      id: 'canc_jan',
      uuid: '99990000-0000-4000-8000-000000000099',
      fecha: '2026-01-10',
      statusSat: 'CANCELADO',
      polizaId: 'pol_jan'
    });
    const polJan = makePoliza({ id: 'pol_jan', periodo: 1, fecha: '2026-01-10', cfdiUuid: cancelled.uuid, folio: 7 });
    expect(detectCancelledCfdisWithLivePoliza([cancelled], [polJan], 2026, 6)).toHaveLength(1);
    expect(detectCancelledCfdisWithLivePoliza([cancelled], [polJan], 2026, 1)).toHaveLength(1);
    const polJul = makePoliza({ id: 'pol_jan', periodo: 7, cfdiUuid: cancelled.uuid });
    expect(detectCancelledCfdisWithLivePoliza([cancelled], [polJul], 2026, 6)).toHaveLength(0);
    const tie = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [cancelled],
      polizas: [polJan],
      trialBalance: []
    });
    expect(tie.causes.some((c) => c.code === 'CFDIS_CANCELADOS_CON_POLIZA')).toBe(true);
    expect(tie.status).toBe('ROJO');
  });

  test('P1-18: alerta desfase entre periodo del CFDI y de su póliza', () => {
    const cfdi = makeCfdi({ fecha: '2026-05-20' });
    const tie = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [cfdi],
      polizas: [makePoliza()],
      trialBalance: []
    });
    expect(tie.periodMismatch).toHaveLength(1);
    expect(tie.causes.some((c) => c.code === 'CFDIS_DESFASE_PERIODO')).toBe(true);

    const ok = computeThreeWayTieout({
      company,
      ejercicio: 2026,
      periodo: 6,
      cfdis: [makeCfdi()],
      polizas: [makePoliza()],
      trialBalance: []
    });
    expect(ok.periodMismatch).toHaveLength(0);
  });
});
