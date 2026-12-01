import { describe, expect, it } from 'bun:test';
import { computeAnnualTaxSummary } from '../src/shared/engine/annual-tax.engine';
import type { AccountWithBalance, Company } from '../src/shared/types';

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp-r30-anual',
    name: 'Empresa Anual',
    rfc: 'PMG200101AB1',
    regimenFiscal: '601 - General',
    codigoPostal: '06600',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2025,
    currentPeriod: 12,
    createdAt: '2025-01-01T00:00:00Z',
    ...overrides
  };
}

function makeTrialBalance(): AccountWithBalance[] {
  return [
    {
      id: 'acc-401',
      companyId: 'comp-r30-anual',
      code: '401-01-001',
      name: 'Ingresos',
      type: 'INGRESOS',
      nature: 'ACREEDORA',
      level: 3,
      parentCode: '401-01',
      currency: 'MXN',
      satGroupCode: '401.01',
      initialBalance: 0,
      initialBalanceComputed: 0,
      isAffectable: true,
      periodCharges: 0,
      periodCredits: 500_000,
      finalBalance: 500_000
    },
    {
      id: 'acc-601',
      companyId: 'comp-r30-anual',
      code: '601-01-001',
      name: 'Gastos generales',
      type: 'GASTOS',
      nature: 'DEUDORA',
      level: 3,
      parentCode: '601-01',
      currency: 'MXN',
      satGroupCode: '601.01',
      initialBalance: 0,
      initialBalanceComputed: 0,
      isAffectable: true,
      periodCharges: 200_000,
      periodCredits: 0,
      finalBalance: 200_000
    }
  ];
}

function makeBankRetentionMonthlyBalances(): Record<number, AccountWithBalance[]> {
  return {
    1: [
      {
        id: 'acc-113-02',
        companyId: 'comp-r30-anual',
        code: '113-02-002',
        name: 'ISR retenido por bancos Art. 54',
        type: 'ACTIVO',
        nature: 'DEUDORA',
        level: 3,
        parentCode: '113-02',
        currency: 'MXN',
        satGroupCode: '113.02',
        initialBalance: 0,
        initialBalanceComputed: 0,
        isAffectable: true,
        periodCharges: 1_250,
        periodCredits: 0,
        finalBalance: 1_250
      }
    ]
  };
}

describe('Ronda 30 Ola 2 — Declaración Anual 4 Regímenes y Exclusión Art. 54 en PF_RESICO', () => {
  const trialBalance = makeTrialBalance();

  it('AUD-AL-11: fuerza bankRetChargesCents = 0 en PF_RESICO aunque existan retenciones bancarias Art. 54', () => {
    const pfResico = makeCompany({
      name: 'Persona Fisica RESICO',
      rfc: 'LOPH850101XX1',
      regimenFiscal: '626 - RESICO'
    });

    const resFromParam = computeAnnualTaxSummary({
      company: pfResico,
      ejercicio: 2025,
      trialBalance,
      monthlyBalancesByPeriod: {},
      fixedAssetsFiscalDeduction: 0,
      paymentsProvisioned: 2_000,
      inputs: {},
      isrRetenidoAcreditable: 500,
      bankIsrRetenidoAcreditable: 1_250
    });
    expect(resFromParam.determination.tipoRegimenAnual).toBe('PF_RESICO');
    expect(resFromParam.determination.isrRetenidoAcreditable).toBe(500);

    const resFromBalances = computeAnnualTaxSummary({
      company: pfResico,
      ejercicio: 2025,
      trialBalance,
      monthlyBalancesByPeriod: makeBankRetentionMonthlyBalances(),
      fixedAssetsFiscalDeduction: 0,
      paymentsProvisioned: 2_000,
      inputs: {},
      isrRetenidoAcreditable: 500
    });
    expect(resFromBalances.determination.isrRetenidoAcreditable).toBe(500);
  });

  it('determina correctamente los 4 regímenes anuales (PM_GENERAL, PM_RESICO, PF_ART152, PF_RESICO) y acredita Art. 54 en PF_ART152', () => {
    const base = {
      ejercicio: 2025,
      trialBalance,
      monthlyBalancesByPeriod: makeBankRetentionMonthlyBalances(),
      fixedAssetsFiscalDeduction: 0,
      paymentsProvisioned: 0,
      inputs: {}
    };

    const pmGeneral = computeAnnualTaxSummary({
      ...base,
      company: makeCompany({ id: 'c1', name: 'PM Gen', rfc: 'PMG200101AB1', regimenFiscal: '601 - General' })
    });
    expect(pmGeneral.determination.tipoRegimenAnual).toBe('PM_GENERAL');
    expect(pmGeneral.determination.tasaAplicablePct).toBe(30);

    const pmResico = computeAnnualTaxSummary({
      ...base,
      company: makeCompany({ id: 'c2', name: 'PM Resico', rfc: 'PMR200101AB1', regimenFiscal: '626 - RESICO PM' })
    });
    expect(pmResico.determination.tipoRegimenAnual).toBe('PM_RESICO');
    expect(pmResico.determination.tasaAplicablePct).toBe(30);

    const pfArt152 = computeAnnualTaxSummary({
      ...base,
      company: makeCompany({ id: 'c3', name: 'PF Act Emp', rfc: 'LOPH850101XX1', regimenFiscal: '612 - PF Act Emp' }),
      bankIsrRetenidoAcreditable: 1_250
    });
    expect(pfArt152.determination.tipoRegimenAnual).toBe('PF_ART152');
    expect(pfArt152.determination.isrRetenidoAcreditable).toBe(1_250);

    const pfResico = computeAnnualTaxSummary({
      ...base,
      company: makeCompany({ id: 'c4', name: 'PF Resico', rfc: 'LOPH850101XX1', regimenFiscal: '626 - RESICO PF' })
    });
    expect(pfResico.determination.tipoRegimenAnual).toBe('PF_RESICO');
    expect(pfResico.determination.isrAnualCausado).toBeGreaterThan(0);
  });
});
