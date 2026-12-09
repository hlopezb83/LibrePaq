import { describe, expect, it } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { DeliverableCoverAndRatiosDoc } from '../src/views/reportes/deliverables/DeliverableCoverAndRatiosDoc';
import {
  DeliverableBancosCxcDoc,
  computeCxcCxpBalanzaTieOut
} from '../src/views/reportes/deliverables/DeliverableBancosCxcDoc';
import { EstadoResultadosTab } from '../src/views/reportes/EstadoResultadosTab';
import { BalanceGeneralTab } from '../src/views/reportes/BalanceGeneralTab';
import type {
  AccountWithBalance,
  Company,
  CxcCxpAgingResponse,
  FinancialStatementsResponse,
  FiscalWorkpaperResponse
} from '../src/shared/types';

const COMPANY: Company = {
  id: 'comp-1',
  name: 'Empresa Demo SA de CV',
  rfc: 'EDE200101XY9',
  regimenFiscal: '601',
  codigoPostal: '06600',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00Z',
  organizationId: 'org-1'
};

function makeAcc(overrides: Partial<AccountWithBalance>): AccountWithBalance {
  return {
    id: 'a1',
    companyId: 'comp-1',
    code: '101-01-001',
    name: 'Caja',
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '101.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0,
    ...overrides
  };
}

const REPORTS: FinancialStatementsResponse = {
  company: COMPANY,
  ejercicio: 2026,
  periodo: 10,
  trialBalance: [
    makeAcc({ id: 'c1', code: '101-01-001', name: 'Caja', finalBalance: 10_000, satGroupCode: '101.01' }),
    makeAcc({ id: 'c2', code: '102-01-001', name: 'Bancos', finalBalance: 50_000, satGroupCode: '102.01' }),
    makeAcc({ id: 'c3', code: '103-01-001', name: 'Inversiones', finalBalance: 40_000, satGroupCode: '103.01' }),
    makeAcc({ id: 'c4', code: '105-01-001', name: 'Clientes', finalBalance: 25_000, satGroupCode: '105.01' }),
    makeAcc({ id: 'c5', code: '201-01-001', name: 'Proveedores', type: 'PASIVO', nature: 'ACREEDORA', finalBalance: 15_000, satGroupCode: '201.01' })
  ],
  totals: { initialDeudor: 0, initialAcreedor: 0, totalCargos: 0, totalAbonos: 0, finalDeudor: 125_000, finalAcreedor: 15_000 },
  incomeStatement: {
    ingresos: [],
    costos: [],
    gastos: [],
    totalIngresos: 200_000,
    totalCostos: 80_000,
    utilidadBruta: 120_000,
    totalGastos: 50_000,
    utilidadOperativa: 70_000,
    utilidadNeta: 55_000,
    periodTotals: {
      totalIngresos: 30_000,
      totalCostos: 12_000,
      utilidadBruta: 18_000,
      totalGastos: 8_000,
      utilidadOperativa: 10_000,
      totalRifProductos: 0,
      totalRifGastos: 0,
      rifNeto: 0,
      utilidadAntesImpuestos: 10_000,
      totalIsr: 0,
      utilidadNeta: 10_000
    }
  },
  balanceSheet: {
    activos: [],
    totalActivo: 125_000,
    pasivos: [],
    totalPasivo: 15_000,
    capital: [],
    totalCapitalBase: 55_000,
    utilidadEjercicio: 55_000,
    totalPasivoMasCapital: 125_000,
    isBalanced: true
  }
};

describe('Ola 3: Branding, Cover KPIs/SVG, CxC/CxP Tie-Out & Report Signatures', () => {
  it('renders unified 101+102+103 Cash KPI, Día 17 mini-breakdown, and SVG chart on Cover', () => {
    const fiscalData = {
      resumenLineaCapturaSat: {
        isrProvisionalAPagar: 4500,
        ivaDefinitivoAPagar: 3200,
        retencionesIsrPorEnterar: 1200,
        retencionesIvaPorEnterar: 800,
        totalEstimadoDia17: 9700
      }
    } as unknown as FiscalWorkpaperResponse;

    const html = renderToStaticMarkup(
      createElement(DeliverableCoverAndRatiosDoc, {
        company: COMPANY,
        year: 2026,
        period: 10,
        mesNombre: 'Octubre',
        firmName: 'Despacho Test SC',
        issuanceDate: '2026-10-31',
        reportsData: REPORTS,
        fiscalData,
        auditorName: 'C.P. Test Auditor',
        auditorCedula: 'Céd. 123456',
        legalRepName: 'Rep Legal Test',
        legalRepTitle: 'Director General'
      })
    );

    expect(html).toContain('Efectivo y Bancos (101–103)');
    expect(html).toContain('100,000.00');
    expect(html).toContain('ISR Provisional');
    expect(html).toContain('IVA Definitivo');
    expect(html).toContain('Retenciones ISR');
    expect(html).toContain('Retenciones IVA');
    expect(html).toContain('<svg');
    expect(html).toContain('Tendencia Acumulada del Ejercicio');
  });

  it('computes and renders CxC/CxP vs Balanza (105 / 201) tie-out in DeliverableBancosCxcDoc', () => {
    const agingData: CxcCxpAgingResponse = {
      company: COMPANY,
      corteFecha: '2026-10-31',
      cxcItems: [{ saldoInsolutoMxn: 25_000, rfc: 'XAXX010101000', nombre: 'Cliente A', maxDaysPast: 15, vencidoMas30Mxn: 0 } as never],
      cxpItems: [{ saldoInsolutoMxn: 14_500, rfc: 'PRO010101AAA', nombre: 'Proveedor B', maxDaysPast: 40, vencidoMas30Mxn: 14_500 } as never]
    } as unknown as CxcCxpAgingResponse;

    const tieOut = computeCxcCxpBalanzaTieOut(REPORTS.trialBalance, agingData);
    expect(tieOut.cxcAuxTotal).toBe(25_000);
    expect(tieOut.balanza105Total).toBe(25_000);
    expect(tieOut.cxcDiff).toBe(0);
    expect(tieOut.cxpAuxTotal).toBe(14_500);
    expect(tieOut.balanza201Total).toBe(15_000);
    expect(tieOut.cxpDiff).toBe(500);

    const html = renderToStaticMarkup(
      createElement(DeliverableBancosCxcDoc, {
        company: COMPANY,
        year: 2026,
        period: 10,
        mesNombre: 'Octubre',
        firmName: 'Despacho Test SC',
        issuanceDate: '2026-10-31',
        agingData,
        trialBalance: REPORTS.trialBalance,
        auditorName: 'C.P. Test Auditor',
        auditorCedula: 'Céd. 123456',
        legalRepName: 'Rep Legal Test',
        legalRepTitle: 'Director General'
      })
    );

    expect(html).toContain('Amarre CxC vs Balanza (105 Clientes)');
    expect(html).toContain('Amarre CxP vs Balanza (201 Proveedores)');
  });

  it('uses branding signatures in EstadoResultadosTab and BalanceGeneralTab', () => {
    const qc = new QueryClient();
    const customBranding = {
      preparerName: 'L.C. Juan Pérez',
      auditorName: 'C.P.C. Sofía Ramírez',
      auditorCedula: 'Céd. Prof. 9988776',
      legalRepName: 'Lic. Carlos Mendoza',
      legalRepTitle: 'Administrador Único'
    };

    const erHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(EstadoResultadosTab, {
            company: COMPANY,
            ejercicio: 2026,
            periodo: 10,
            mesNombre: 'Octubre',
            incomeStatement: REPORTS.incomeStatement,
            onSelectAccount: () => {},
            branding: customBranding
          })
        )
      )
    );
    expect(erHtml).toContain('L.C. Juan Pérez');
    expect(erHtml).toContain('C.P.C. Sofía Ramírez');
    expect(erHtml).toContain('Céd. Prof. 9988776');
    expect(erHtml).toContain('Lic. Carlos Mendoza');

    const bgHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(BalanceGeneralTab, {
          company: COMPANY,
          ejercicio: 2026,
          periodo: 10,
          mesNombre: 'Octubre',
          balanceSheet: REPORTS.balanceSheet,
          onSelectAccount: () => {},
          branding: customBranding
        })
      )
    );
    expect(bgHtml).toContain('L.C. Juan Pérez');
    expect(bgHtml).toContain('C.P.C. Sofía Ramírez');
    expect(bgHtml).toContain('Lic. Carlos Mendoza');
  });
});
