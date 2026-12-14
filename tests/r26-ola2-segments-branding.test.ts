import { readReportComponent } from './reportes-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { DeliverableConfigTab } from '../src/views/reportes/deliverables/DeliverableConfigTab';
import {
  DEFAULT_DELIVERABLE_CONFIG,
  saveDeliverableBranding
} from '../src/lib/supabase/supabase-deliverables-branding';
import type { AccountWithBalance, BusinessSegment, Company, FinancialStatementsResponse } from '../src/shared/types';
import { BalanceGeneralTab } from '../src/views/reportes/BalanceGeneralTab';
import { BalanzaTab } from '../src/views/reportes/BalanzaTab';
import { ReportSegmentFilterBar } from '../src/views/reportes/ReportSegmentFilterBar';

const readSrc = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

const COMPANY: Company = {
  id: 'comp-r26-seg',
  name: 'Grupo Industrial Norte SA de CV',
  rfc: 'GIN210101AB1',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00.000Z',
  organizationId: 'org-despacho-1'
};

const SEGMENTS: BusinessSegment[] = [
  { id: 'seg-1', companyId: COMPANY.id, code: 'SUC-MTY', name: 'Sucursal Monterrey', isActive: true },
  { id: 'seg-2', companyId: COMPANY.id, code: 'SUC-CDMX', name: 'Sucursal CDMX', isActive: false }
];

const ACCOUNTS: AccountWithBalance[] = [
  {
    id: 'a102',
    companyId: COMPANY.id,
    code: '102-01-001',
    name: 'Bancos Nacionales',
    parentCode: null,
    type: 'ACTIVO',
    nature: 'DEUDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '102.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 50_000,
    periodCharges: 20_000,
    periodCredits: 5_000,
    finalBalance: 65_000
  },
  {
    id: 'c301',
    companyId: COMPANY.id,
    code: '301-01-001',
    name: 'Capital Social',
    parentCode: null,
    type: 'CAPITAL',
    nature: 'ACREEDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: '301.01',
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 50_000,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 50_000
  }
];

const BALANCE_SHEET: FinancialStatementsResponse['balanceSheet'] = {
  activos: [ACCOUNTS[0]!],
  totalActivo: 65_000,
  pasivos: [],
  totalPasivo: 0,
  capital: [ACCOUNTS[1]!],
  totalCapitalBase: 50_000,
  utilidadEjercicio: 15_000,
  totalPasivoMasCapital: 65_000,
  isBalanced: true
};

describe('Ronda 26 Ola 2: Segmentos en Balanza/Balance/Dossier y Membrete 1-Clic Despacho', () => {
  it('ReportSegmentFilterBar oculta con segments vacío y renderiza selector accesible, badge, loading y error', () => {
    const emptyHtml = renderToStaticMarkup(
      createElement(ReportSegmentFilterBar, {
        segments: [],
        selectedSegmentId: '',
        onSelectSegment: () => {}
      })
    );
    expect(emptyHtml).toBe('');

    const consolidatedHtml = renderToStaticMarkup(
      createElement(ReportSegmentFilterBar, {
        id: 'test-seg-select',
        segments: SEGMENTS,
        selectedSegmentId: '',
        onSelectSegment: () => {}
      })
    );
    expect(consolidatedHtml).toContain('for="test-seg-select"');
    expect(consolidatedHtml).toContain('Segmento de Negocio');
    expect(consolidatedHtml).toContain('Consolidado (Toda la empresa)');
    expect(consolidatedHtml).toContain('SUC-MTY — Sucursal Monterrey');
    expect(consolidatedHtml).toContain('SUC-CDMX — Sucursal CDMX (Inactivo)');

    const activeHtml = renderToStaticMarkup(
      createElement(ReportSegmentFilterBar, {
        segments: SEGMENTS,
        selectedSegmentId: 'seg-1',
        onSelectSegment: () => {},
        isLoading: true,
        isError: true,
        errorMessage: 'Fallo temporal de red'
      })
    );
    expect(activeHtml).toContain('SUC-MTY — Sucursal Monterrey');
    expect(activeHtml).toContain('role="status"');
    expect(activeHtml).toContain('Cargando segmento...');
    expect(activeHtml).toContain('role="alert"');
    expect(activeHtml).toContain('Fallo temporal de red');
  });

  it('BalanzaTab y BalanceGeneralTab renderizan correctamente con QueryClientProvider y conectan segmentos sin : any', () => {
    const qc = new QueryClient();
    const balanzaHtml = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(
          QueryClientProvider,
          { client: qc },
          createElement(BalanzaTab, {
            trialBalance: ACCOUNTS,
            company: COMPANY,
            ejercicio: 2026,
            periodo: 10,
            mesNombre: 'Octubre',
            onSelectAccount: () => {}
          })
        )
      )
    );
    expect(balanzaHtml).toContain('Balanza de comprobación de Grupo Industrial Norte SA de CV');
    expect(balanzaHtml).toContain('Mostrando 2 de 2 cuentas');
    expect(balanzaHtml).toContain('65,000.00');

    const balanceHtml = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(BalanceGeneralTab, {
          company: COMPANY,
          ejercicio: 2026,
          periodo: 10,
          mesNombre: 'Octubre',
          balanceSheet: BALANCE_SHEET,
          onSelectAccount: () => {}
        })
      )
    );
    expect(balanceHtml).toContain('Estado de Situación Financiera / Balance General (NIF B-6)');
    expect(balanceHtml).toContain('65,000.00');

    const balanzaSrc = readReportComponent('src/views/reportes/BalanzaTab.tsx');
    const balanceSrc = readReportComponent('src/views/reportes/BalanceGeneralTab.tsx');
    for (const src of [balanzaSrc, balanceSrc]) {
      expect(src).toContain('apiClient.listBusinessSegments(company.id)');
      expect(src).toContain('apiClient.getSegmentFinancialStatements(company.id, ejercicio, effectivePeriod, selectedSegmentId)');
      expect(src).toContain("setSelectedSegmentId('')");
      expect(src).toContain('enabled: Boolean(company.id && selectedSegmentId)');
      expect(src).toContain('ReportSegmentFilterBar');
    }
  });

  it('DeliverableConfigTab muestra botón 1-clic "Aplicar a todo el Despacho" solo cuando canSaveAtOrgLevel && onSaveOrgBranding', () => {
    const baseProps = {
      firmName: DEFAULT_DELIVERABLE_CONFIG.firmName,
      setFirmName: () => {},
      preparerName: DEFAULT_DELIVERABLE_CONFIG.preparerName,
      setPreparerName: () => {},
      issuanceCity: DEFAULT_DELIVERABLE_CONFIG.issuanceCity,
      setIssuanceCity: () => {},
      issuanceDate: '31 de octubre de 2026',
      setIssuanceDate: () => {},
      auditorName: DEFAULT_DELIVERABLE_CONFIG.auditorName,
      setAuditorName: () => {},
      auditorCedula: DEFAULT_DELIVERABLE_CONFIG.auditorCedula,
      setAuditorCedula: () => {},
      legalRepName: DEFAULT_DELIVERABLE_CONFIG.legalRepName,
      setLegalRepName: () => {},
      legalRepTitle: DEFAULT_DELIVERABLE_CONFIG.legalRepTitle,
      setLegalRepTitle: () => {},
      logoDataUrl: '',
      setLogoDataUrl: () => {},
      accountantNotes: '',
      setAccountantNotes: () => {},
      includeCoverRatios: true,
      setIncludeCoverRatios: () => {},
      includeBalanza: true,
      setIncludeBalanza: () => {},
      includeResultados: true,
      setIncludeResultados: () => {},
      includeBalance: true,
      setIncludeBalance: () => {},
      includeNifAging: true,
      setIncludeNifAging: () => {},
      includeDia17: true,
      setIncludeDia17: () => {},
      onSaveBranding: () => {},
      onPreviewDossier: () => {}
    };

    const withOrgHtml = renderToStaticMarkup(
      createElement(DeliverableConfigTab, {
        ...baseProps,
        canSaveAtOrgLevel: true,
        isSavingOrgBranding: false,
        onSaveOrgBranding: () => {}
      })
    );
    expect(withOrgHtml).toContain('Aplicar a todo el Despacho');
    expect(withOrgHtml).toContain('heredarán automáticamente');

    const savingOrgHtml = renderToStaticMarkup(
      createElement(DeliverableConfigTab, {
        ...baseProps,
        canSaveAtOrgLevel: true,
        isSavingOrgBranding: true,
        onSaveOrgBranding: () => {}
      })
    );
    expect(savingOrgHtml).toContain('Aplicando al Despacho...');

    const withoutOrgHtml = renderToStaticMarkup(
      createElement(DeliverableConfigTab, {
        ...baseProps,
        canSaveAtOrgLevel: false,
        onSaveOrgBranding: () => {}
      })
    );
    expect(withoutOrgHtml).not.toContain('Aplicar a todo el Despacho');

    const readOnlyHtml = renderToStaticMarkup(
      createElement(DeliverableConfigTab, {
        ...baseProps,
        isReadOnly: true,
        canSaveAtOrgLevel: true,
        onSaveOrgBranding: () => {}
      })
    );
    expect(readOnlyHtml).not.toContain('Aplicar a todo el Despacho');
  });

  it('useDeliverableBranding, useExecutiveDeliverables y ExecutiveDeliverablePackageModal conectan org branding y segmentos en Dossier', async () => {
    const brandingSrc = readReportComponent('src/views/reportes/deliverables/useDeliverableBranding.ts');
    expect(brandingSrc).toContain('const canSaveAtOrgLevel = Boolean(company.organizationId) && !isReadOnly');
    expect(brandingSrc).toContain('isSavingOrgBranding');
    expect(brandingSrc).toContain('handleSaveOrgBranding');
    expect(brandingSrc).toContain('saveAtOrgLevel');
    expect(brandingSrc).toContain('Membrete aplicado a nivel Despacho y empresa actual');

    const execSrc = readReportComponent('src/views/reportes/deliverables/useExecutiveDeliverables.ts');
    expect(execSrc).toContain('apiClient.listBusinessSegments(company.id)');
    expect(execSrc).toContain('apiClient.getSegmentFinancialStatements');
    expect(execSrc).toContain('selectedSegmentId');
    expect(execSrc).toContain('setSelectedSegmentId');
    expect(execSrc).toContain('selectedSegmentLabel');
    expect(execSrc).toContain("setSelectedSegmentId('')");

    const modalSrc = readReportComponent('src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx');
    expect(modalSrc).toContain('ReportSegmentFilterBar');
    expect(modalSrc).toContain('canSaveAtOrgLevel={d.canSaveAtOrgLevel}');
    expect(modalSrc).toContain('isSavingOrgBranding={d.isSavingOrgBranding}');
    expect(modalSrc).toContain('onSaveOrgBranding={d.handleSaveOrgBranding}');

    const res = await saveDeliverableBranding(COMPANY.id, DEFAULT_DELIVERABLE_CONFIG, {
      organizationId: COMPANY.organizationId,
      saveAtOrgLevel: true,
      isReadOnly: false
    });
    expect(res).toEqual({ savedToCloud: false });
  });

  it('Respeta límites estrictos de líneas y 0 `: any` en todos los archivos src/ asignados', () => {
    const limits: Array<[string, number]> = [
      ['src/views/reportes/ReportSegmentFilterBar.tsx', 120],
      ['src/views/reportes/BalanzaTab.tsx', 348],
      ['src/views/reportes/BalanceGeneralTab.tsx', 348],
      ['src/views/reportes/deliverables/useDeliverableBranding.ts', 240],
      ['src/views/reportes/deliverables/DeliverableConfigTab.tsx', 320],
      ['src/views/reportes/deliverables/useExecutiveDeliverables.ts', 345],
      ['src/views/reportes/deliverables/ExecutiveDeliverablePackageModal.tsx', 350]
    ];
    for (const [rel, maxLines] of limits) {
      const content = readSrc(rel);
      const lines = content.trimEnd().split(/\r?\n/).length;
      expect(lines).toBeLessThanOrEqual(maxLines);
      expect(content).not.toMatch(/:\s*any\b/);
    }
  });
});
