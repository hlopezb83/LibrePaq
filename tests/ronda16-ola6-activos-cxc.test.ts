import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { initDatabase } from '../src/server/schema';
import { db } from '../src/server/connection';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import {
  createFixedAssetRecord,
  generateMonthlyDepreciationPoliza,
  getFixedAssetsResponse,
  retireFixedAssetRecord
} from '../src/server/repositories/fixed-assets.repo';
import { deletePolizaTransaction } from '../src/server/repositories/polizas.repo';
import { ensureAnnualAndInventoryTables } from '../src/server/repositories/annual-tax.repo';
import { resolveDisposalMedioMonth } from '../src/shared/engine/fixed-assets-disposal';
import { computeFixedAssetsTotals } from '../src/shared/engine/fixed-assets-totals';
import { computeCxcCxpAging } from '../src/shared/engine/cxc-cxp.engine';
import { resolveDrPaymentInfo } from '../src/shared/engine/cxc-cxp-helpers';
import type { CfdiDocument, FixedAssetWithCalculation } from '../src/shared/types';

const baseCfdi: Omit<CfdiDocument, 'id' | 'uuid'> = {
  companyId: 'c_r16',
  fecha: '2026-10-01',
  tipoComprobante: 'I',
  direction: 'EMITIDO',
  serie: 'F',
  folio: '1',
  emisorRfc: 'EMP260101AA1',
  emisorNombre: 'MI EMPRESA',
  receptorRfc: 'XEXX010101000',
  receptorNombre: 'CLIENT ALPHA',
  conceptoPrincipal: 'Servicio',
  claveProdServ: '80101500',
  moneda: 'USD',
  tipoCambio: 20,
  subtotal: 1000,
  descuento: 0,
  ivaTrasladado: 0,
  isrRetenido: 0,
  ivaRetenido: 0,
  total: 1000,
  metodoPago: 'PPD',
  formaPago: '99',
  usoCfdi: 'G03',
  statusSat: 'VIGENTE',
  polizaId: null,
  xmlRaw: ''
};

function repDoc(id: string, status: 'VIGENTE' | 'CANCELADO', saldoInsoluto: number, pagado: number): CfdiDocument {
  return {
    ...baseCfdi,
    id,
    uuid: `UUID-${id}`,
    tipoComprobante: 'P',
    fecha: '2026-10-15',
    moneda: 'MXN',
    tipoCambio: 1,
    total: 0,
    statusSat: status,
    relatedDocs: [
      {
        idDocumento: 'UUID-INV',
        numParcialidad: 1,
        impSaldoAnt: 1000,
        impPagado: pagado,
        impSaldoInsoluto: saldoInsoluto,
        monedaDr: 'USD',
        equivalenciaDr: 1,
        pagoMoneda: 'USD',
        pagoTipoCambio: 21
      }
    ]
  };
}

describe('Ronda 16 Ola 6 — Activos fijos y CxC/CxP', () => {
  const companies: string[] = [];
  beforeAll(() => initDatabase());
  afterAll(() => companies.forEach((id) => deleteCompanyRecord(id)));

  test('P0-22: mes medio de baja conforme Art. 31 LISR', () => {
    expect(resolveDisposalMedioMonth('2024-03-01', 2026, 12)).toBe(6);
    expect(resolveDisposalMedioMonth('2024-03-01', 2026, 7)).toBe(3);
    expect(resolveDisposalMedioMonth('2026-01-10', 2026, 12)).toBe(6);
    expect(resolveDisposalMedioMonth('2026-03-10', 2026, 12)).toBe(7);
    expect(resolveDisposalMedioMonth('2026-08-10', 2026, 10)).toBe(8);
    expect(resolveDisposalMedioMonth('2026-08-10', 2026, 8)).toBe(8);
    expect(resolveDisposalMedioMonth(undefined, 2026, 1)).toBe(1);
  });

  test('P1-10: totales excluyen activos en BAJA', () => {
    const mk = (estatus: 'ACTIVO' | 'BAJA', moi: number) =>
      ({
        estatus,
        montoOriginalInversion: moi,
        depreciacionMensualContable: moi / 100,
        depreciacionMensualFiscalActualizada: moi / 100,
        depreciacionAcumuladaTotal: moi / 10,
        valorNetoEnLibros: moi * 0.9
      }) as unknown as FixedAssetWithCalculation;
    const totals = computeFixedAssetsTotals([mk('ACTIVO', 1000), mk('BAJA', 5000)]);
    expect(totals.totalMoi).toBe(1000);
    expect(totals.totalDepreciacionAcumulada).toBe(100);
    expect(totals.totalValorNetoEnLibros).toBe(900);
  });

  test('P1-09: equivalenciaDr se evalúa antes que el total del REP (un solo DR)', () => {
    const payment = { ...repDoc('P1', 'VIGENTE', 0, 0), total: 1000 };
    const dr = { idDocumento: 'UUID-X', numParcialidad: 1, impSaldoAnt: 100, impPagado: 50, impSaldoInsoluto: 50, monedaDr: 'USD', equivalenciaDr: 0.04 };
    const info = resolveDrPaymentInfo({ ...payment, moneda: 'MXN' }, dr, undefined, true);
    expect(info.paidMxn).toBeCloseTo(1250, 2);
  });

  test('P1-09: REP cancelado ignora minInsolutoOrig de los REP vigentes', () => {
    const inv: CfdiDocument = { ...baseCfdi, id: 'INV', uuid: 'UUID-INV' };
    const withCancelled = computeCxcCxpAging({
      companyId: 'c_r16',
      cfdis: [inv, repDoc('R1', 'VIGENTE', 300, 400), repDoc('R2', 'CANCELADO', 300, 300)],
      asOfIso: '2026-10-31'
    });
    const without = computeCxcCxpAging({
      companyId: 'c_r16',
      cfdis: [inv, repDoc('R1', 'VIGENTE', 300, 400)],
      asOfIso: '2026-10-31'
    });
    // Con REP cancelado: saldo = 1000 - 400 = 600 USD * 21 ; sin cancelado se respeta el insoluto declarado (300).
    expect(withCancelled.cxcItems[0]?.saldoInsolutoMxn).toBe(12600);
    expect(without.cxcItems[0]?.saldoInsolutoMxn).toBe(6300);
  });

  test('P0-23 (SQLite): deletePoliza revierte depreciación, baja_poliza_id e inventory_periods.poliza_id', () => {
    const co = createCompanyRecord({
      name: 'Activos Delete R16',
      rfc: 'ADR260101AA1',
      regimenFiscal: '601',
      codigoPostal: '06000',
      currentYear: 2026,
      currentPeriod: 10
    });
    companies.push(co.id);
    createFixedAssetRecord(co.id, {
      codigo: 'AF-R16',
      nombre: 'Equipo R16',
      categoria: 'COMPUTO_30',
      fechaAdquisicion: '2026-01-10',
      montoOriginalInversion: 12000,
      tasaAnualPct: 30,
      inpcAdquisicion: 138.343
    });
    const getRow = () =>
      db.query('SELECT * FROM fixed_assets WHERE company_id = ?').get(co.id) as Record<string, unknown>;

    const dep = generateMonthlyDepreciationPoliza(co.id, 2026, 10);
    expect(Number(getRow().meses_depreciados_previos)).toBe(1);
    expect(deletePolizaTransaction(dep.id)).toBe(true);
    expect(Number(getRow().meses_depreciados_previos)).toBe(0);
    expect(getRow().estatus).toBe('ACTIVO');

    const asset = getFixedAssetsResponse(co.id, 2026, 10).assets[0]!;
    const retired = retireFixedAssetRecord(asset.id, { fechaBaja: '2026-10-20', precioVenta: 5000, ivaRatePct: 16 });
    const bajaId = retired!.poliza!.id;
    expect(getRow().estatus).toBe('BAJA');
    expect(getRow().baja_poliza_id).toBe(bajaId);

    ensureAnnualAndInventoryTables(db);
    db.prepare(
      'INSERT INTO inventory_periods (id, company_id, ejercicio, periodo, poliza_id) VALUES (?, ?, 2026, 10, ?)'
    ).run(`inv_${co.id}`, co.id, bajaId);

    expect(deletePolizaTransaction(bajaId)).toBe(true);
    const after = getRow();
    expect(after.baja_poliza_id).toBeNull();
    expect(after.estatus).toBe('ACTIVO');
    expect(after.fecha_baja).toBeNull();
    const inv = db.query('SELECT poliza_id FROM inventory_periods WHERE company_id = ?').get(co.id) as {
      poliza_id: string | null;
    };
    expect(inv.poliza_id).toBeNull();
  });
});
