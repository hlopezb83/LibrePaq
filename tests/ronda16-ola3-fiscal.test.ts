import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { computeAnnualFixedAssetFiscalDeduction, resolveAnnualXmlDeductedUuids } from '../src/shared/engine/annual-tax-assets.helper';
import { resolveRepBaseCents } from '../src/shared/engine/cash-basis-fiscal.helper';
import { extractIvaFavorPeriodDeductionsCents } from '../src/shared/engine/fiscal-trial-balance-retentions.helper';
import { capIvaRetenidoFavorCents, computeIsrProvisionApplication } from '../src/shared/engine/tax-provision-isr.helper';
import { isTaxProvisionPoliza } from '../src/shared/engine/tax-provision-detect.helper';
import type { Account, AccountWithBalance, CfdiDocument, FiscalWorkpaperResponse, Poliza } from '../src/shared/types';
import type { FixedAssetRecord } from '../src/shared/types/fiscal.types';

const asAcc = (v: Record<string, unknown>) => v as unknown as AccountWithBalance & Account;
const readSrc = (rel: string) => fs.readFileSync(path.join(import.meta.dir, '..', rel), 'utf8');

function buildWp(isr: Record<string, unknown>, esResico = false, rfc = 'AAA010101AAA'): FiscalWorkpaperResponse {
  return { company: { rfc }, isrProvisional: { esResico, ...isr } } as unknown as FiscalWorkpaperResponse;
}

describe('Ronda 16 · Ola 3 — P0-06 acreditamiento ISR acumulativo', () => {
  const acc113 = asAcc({ id: 'a113', code: '113-02-001', satGroupCode: '113.02', isAffectable: true, finalBalance: 300, periodCharges: 100, periodCredits: 0 });

  test('descuenta lo ya acreditado en meses previos (YTD 1000, saldo 300 => 700 ya acreditados)', () => {
    const wp = buildWp({ isrNetoAPagar: 0, isrCausado: 1000, pagosProvisionalesPrevios: 0, isrRetenidoPeriodo: 1000, isrRetenidoMesActual: 100 });
    const r = computeIsrProvisionApplication(wp, [acc113]);
    expect(r.alreadyAccredited113Cents).toBe(70000);
    expect(r.isrRetAplicadoMesCents).toBe(30000);
  });

  test('RESICO PF (RFC 13) no es acumulativo: no descuenta', () => {
    const wp = buildWp({ isrNetoAPagar: 0, isrCausado: 1000, pagosProvisionalesPrevios: 0, isrRetenidoPeriodo: 100, isrRetenidoMesActual: 100 }, true, 'AAAA010101AAA');
    expect(computeIsrProvisionApplication(wp, [acc113]).alreadyAccredited113Cents).toBe(0);
  });
});

describe('Ronda 16 · Ola 3 — P2-01 IVA retenido a favor (113-01-002)', () => {
  const acc = asAcc({ id: 'i1', code: '113-01-002', isAffectable: true, finalBalance: 50, periodCharges: 80, periodCredits: 30 });
  test('topa el abono al saldo contable disponible', () => {
    expect(capIvaRetenidoFavorCents(20000, [acc])).toBe(5000);
    expect(capIvaRetenidoFavorCents(2000, [acc])).toBe(2000);
    expect(capIvaRetenidoFavorCents(-5, [acc])).toBe(0);
  });
  test('sin actividad contable no topa', () => {
    const empty = asAcc({ id: 'i1', code: '113-01-002', isAffectable: true, finalBalance: 0, periodCharges: 0, periodCredits: 0 });
    expect(capIvaRetenidoFavorCents(2000, [empty])).toBe(2000);
  });
  test('depura abonos que no son provisión y conserva ISR-M/IVA-M', () => {
    const polizas = [{
      concepto: 'Cancelación CFDI',
      movements: [
        { accountId: 'i1', accountCode: '113-01-002', cargo: 0, abono: 30, referencia: 'NC-1', concepto: 'Nota de crédito' },
        { accountId: 'i1', accountCode: '113-01-002', cargo: 0, abono: 99, referencia: 'IVA-M5', concepto: 'Provisión IVA' }
      ]
    }] as unknown as Poliza[];
    expect(extractIvaFavorPeriodDeductionsCents(acc, polizas)).toBe(3000);
  });
});

describe('Ronda 16 · Ola 3 — P2-02 REP base reconstruye bruto antes de retenciones', () => {
  test('suma retenciones al monto pagado cuando no hay subtotal', () => {
    const doc = {
      tipoComprobante: 'P', total: 0, subtotal: 0, ivaTrasladado: 160, isrRetenido: 10, ivaRetenido: 10.67,
      moneda: 'MXN', tipoCambio: 1,
      relatedDocs: [{ idDocumento: 'U1', impPagado: 1139.33, monedaDr: 'MXN' }]
    } as unknown as CfdiDocument;
    expect(resolveRepBaseCents(doc, 1)).toBe(100000);
  });
});

describe('Ronda 16 · Ola 3 — P1-01 activos ya deducidos por CFDI (flujo)', () => {
  const asset = {
    id: 'fa1', nombre: 'Laptop', categoria: 'COMPUTO_30', fechaAdquisicion: '2025-01-15', cfdiUuid: 'uuid-g03',
    montoOriginalInversion: 12000, tasaAnualPct: 30, mesesDepreciadosPrevios: 0, inpcAdquisicion: 100,
    estatus: 'ACTIVO', fechaBaja: null
  } as unknown as FixedAssetRecord;
  test('excluye UUID deducido y mantiene el resto', () => {
    const base = computeAnnualFixedAssetFiscalDeduction([asset], 2026);
    expect(base).toBeGreaterThan(0);
    expect(computeAnnualFixedAssetFiscalDeduction([asset], 2026, undefined, new Set(['UUID-G03']))).toBe(0);
  });
  test('solo PM RESICO y PF Art. 152 usan xmlDeductedUuids', () => {
    const cfdi = {
      uuid: 'UUID-G03', direction: 'RECIBIDO', tipoComprobante: 'I', metodoPago: 'PUE', usoCfdi: 'G03',
      fecha: '2026-02-01', statusSat: 'VIGENTE'
    } as unknown as CfdiDocument;
    expect(resolveAnnualXmlDeductedUuids({ regimenFiscal: '601', rfc: 'AAA010101AAA' }, [cfdi], 2026)).toBeUndefined();
    expect(resolveAnnualXmlDeductedUuids({ regimenFiscal: '626', rfc: 'AAA010101AAA' }, [cfdi], 2026)?.has('UUID-G03')).toBe(true);
    expect(resolveAnnualXmlDeductedUuids({ regimenFiscal: '612', rfc: 'AAAA010101AAA' }, [cfdi], 2026)?.has('UUID-G03')).toBe(true);
    expect(resolveAnnualXmlDeductedUuids({ regimenFiscal: '626', rfc: 'AAAA010101AAA' }, [cfdi], 2026)).toBeUndefined();
  });
});

describe('Ronda 16 · Ola 3 — P1-02 detector unificado de provisión', () => {
  test('acepta concepto con/sin acento y referencias del periodo', () => {
    const mk = (concepto: string, referencia = '') => ({ concepto, movements: [{ referencia }] }) as unknown as Poliza;
    expect(isTaxProvisionPoliza(mk('Provisión de impuestos federales'), 5)).toBe(true);
    expect(isTaxProvisionPoliza(mk('provision de impuestos'), 5)).toBe(true);
    expect(isTaxProvisionPoliza(mk('Otro', 'ISR-M5'), 5)).toBe(true);
    expect(isTaxProvisionPoliza(mk('Otro', 'ISR-M4'), 5)).toBe(false);
  });
  test('ambas implementaciones usan el detector compartido', () => {
    expect(readSrc('src/server/repositories/tax-provision.repo.ts')).toContain('isTaxProvisionPoliza');
    expect(readSrc('src/lib/supabase/supabase-fiscal-workpaper.ts')).toContain('isTaxProvisionPoliza');
  });
});

describe('Ronda 16 · Ola 3 — P1-02 propagación de INPC manual y candados', () => {
  test('repos de workpaper pasan customInpcEntries al motor', () => {
    expect(readSrc('src/server/repositories/fiscal.repo.ts')).toContain('customInpcEntries');
    expect(readSrc('src/lib/supabase/supabase-fiscal-workpaper.ts')).toContain('customInpcEntries');
    expect(readSrc('src/shared/engine/fiscal-trial-balance.engine.ts')).toContain('normalizePostCloseP13Accounts');
  });
  test('pérdidas fiscales en Supabase validan candado de periodo 12 y 13', () => {
    const src = readSrc('src/lib/supabase/supabase-annual-tax.ts');
    expect(src.match(/assertSupabaseFiscalLossPeriodsOpen\(/g)?.length).toBe(2);
    const guard = readSrc('src/lib/supabase/supabase-annual-tax-losses-guard.ts');
    expect(guard).toContain('assertSupabasePeriodOpen(companyId, year, 12)');
    expect(guard).toContain('assertSupabasePeriodOpen(companyId, year, 13)');
  });
});
