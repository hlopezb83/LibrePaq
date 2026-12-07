import { describe, expect, test } from 'bun:test';
import {
  CANONICAL_DEMO_COMPANY_ID,
  PF605_DEMO_COMPANY_ID,
  RESICO_DEMO_COMPANY_ID,
  isSandboxDemoCompany
} from '../src/lib/sandbox-demo-constants';
import { getGuestDemoState, resetGuestDemoState } from '../src/lib/sandbox/guest-demo-store';
import { computeSueldos605AnnualSummary, isCompanyRegimen605 } from '../src/shared/engine/sueldos-605.engine';

describe('Guest Demo — 3 Organizaciones con Operación Anual Completa (12 Meses)', () => {
  test('inicializa 3 empresas demo: PyME (601), RESICO (626) y PF Sueldos/Anual (605)', () => {
    resetGuestDemoState();
    const s = getGuestDemoState();
    expect(s.companies.length).toBe(3);

    const pyme = s.companies.find((c) => c.id === CANONICAL_DEMO_COMPANY_ID);
    const resico = s.companies.find((c) => c.id === RESICO_DEMO_COMPANY_ID);
    const pf605 = s.companies.find((c) => c.id === PF605_DEMO_COMPANY_ID);

    expect(pyme?.regimenFiscal.startsWith('601')).toBe(true);
    expect(resico?.regimenFiscal.startsWith('626')).toBe(true);
    expect(pf605?.regimenFiscal.startsWith('605')).toBe(true);

    expect(isSandboxDemoCompany(pyme)).toBe(true);
    expect(isSandboxDemoCompany(resico)).toBe(true);
    expect(isSandboxDemoCompany(pf605)).toBe(true);
    expect(isCompanyRegimen605(pf605)).toBe(true);
  });

  test('PyME (601) cubre los 12 meses con pólizas cuadradas, CFDIs, bancos, activos y terceros', () => {
    resetGuestDemoState();
    const s = getGuestDemoState();
    const pymeCfdis = s.cfdis.filter((c) => c.companyId === CANONICAL_DEMO_COMPANY_ID);
    const pymePolizas = s.polizas.filter((p) => p.companyId === CANONICAL_DEMO_COMPANY_ID);

    const cfdiMonths = new Set(pymeCfdis.map((c) => Number(c.fecha.slice(5, 7))));
    const polizaMonths = new Set(pymePolizas.map((p) => p.periodo));
    for (let m = 1; m <= 12; m++) {
      expect(cfdiMonths.has(m)).toBe(true);
      expect(polizaMonths.has(m)).toBe(true);
    }

    expect(pymePolizas.every((p) => p.isBalanced && Math.abs(p.totalCargos - p.totalAbonos) < 0.01)).toBe(true);
    expect(pymeCfdis.some((c) => !c.polizaId)).toBe(true);
    expect(s.bankLines.filter((b) => b.companyId === CANONICAL_DEMO_COMPANY_ID).length).toBeGreaterThanOrEqual(4);
    expect(s.fixedAssets.filter((a) => a.companyId === CANONICAL_DEMO_COMPANY_ID).length).toBe(2);
    expect(s.thirdParties.filter((t) => t.companyId === CANONICAL_DEMO_COMPANY_ID).length).toBe(3);
  });

  test('RESICO (626) cubre los 12 meses con retención 1.25% a PM, tope < $3.5M y pólizas cuadradas', () => {
    resetGuestDemoState();
    const s = getGuestDemoState();
    const resicoCfdis = s.cfdis.filter((c) => c.companyId === RESICO_DEMO_COMPANY_ID);
    const resicoPolizas = s.polizas.filter((p) => p.companyId === RESICO_DEMO_COMPANY_ID);

    const months = new Set(resicoCfdis.map((c) => Number(c.fecha.slice(5, 7))));
    for (let m = 1; m <= 12; m++) expect(months.has(m)).toBe(true);

    const emitted = resicoCfdis.filter((c) => c.direction === 'EMITIDO');
    const annualIncome = emitted.reduce((sum, c) => sum + c.subtotal, 0);
    expect(annualIncome).toBeGreaterThan(500000);
    expect(annualIncome).toBeLessThan(3500000);
    expect(emitted.some((c) => c.isrRetenido > 0 && Math.abs(c.isrRetenido - Number((c.subtotal * 0.0125).toFixed(2))) < 0.02)).toBe(true);
    expect(resicoPolizas.every((p) => p.isBalanced && Math.abs(p.totalCargos - p.totalAbonos) < 0.01)).toBe(true);
  });

  test('PF 605 cubre 24 nóminas de 2 patrones en 12 meses y calcula Declaración Anual Art. 152 con deducciones D01–D10', () => {
    resetGuestDemoState();
    const s = getGuestDemoState();
    const pf605 = s.companies.find((c) => c.id === PF605_DEMO_COMPANY_ID)!;
    const pfCfdis = s.cfdis.filter((c) => c.companyId === PF605_DEMO_COMPANY_ID);

    const summary = computeSueldos605AnnualSummary({ cfdis: pfCfdis, ejercicio: pf605.currentYear });
    expect(summary.employers.length).toBe(2);
    expect(summary.recibosCount).toBe(24);
    expect(summary.totalGravado).toBeGreaterThan(500000);
    expect(summary.totalIsrRetenidoNomina).toBeGreaterThan(100000);
    expect(summary.totalDeduccionesRechazadasEfectivo).toBe(2400);
    expect(summary.totalDeduccionesAplicadas).toBeGreaterThan(40000);
    expect(summary.deductionRows.some((r) => r.code === 'D01')).toBe(true);
    expect(summary.deductionRows.some((r) => r.code === 'D10')).toBe(true);
  });
});
