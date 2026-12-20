import { expect, mock, spyOn, test } from 'bun:test';
import * as React from 'react';
import { QueryClient } from '@tanstack/react-query';
import { toast as sonnerToast } from 'sonner';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { controls } from './fiscal-bancos-elementos';
import { company } from './fiscal-bancos-escenarios';
import { reportData } from './reportes-escenarios';
import { useNavegacion } from '../src/components/AppShell';
import { useOnboardingAutofill } from '../src/components/onboarding/useOnboardingAutofill';
import { useSandboxDemoActions, useWorkspaceEmptyActions } from '../src/components/workspace/useWorkspaceActions';
import { AdminCompanySupportBar } from '../src/views/admin/AdminCompanySupportBar';
import { useAtribucion } from '../src/views/admin/SuperAdminAdsAttributionTable';
import { useWorkspaceQuotaForm } from '../src/views/admin/useWorkspaceQuotaForm';
import { useEquipoDespacho } from '../src/views/ajustes/AjustesEquipoTab';
import { useAjustesEfirma } from '../src/views/ajustes/useAjustesEfirma';
import { useDashboardDerivedAndMutations } from '../src/views/dashboard/useDashboardDerivedAndMutations';
import { useDeliverableBranding } from '../src/views/reportes/deliverables/useDeliverableBranding';
import { useReportesManager } from '../src/views/reportes/useReportesManager';
import { apiClient, localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as seeder from '../src/lib/sandbox-demo-seeder';
import * as libreAdmin from '../src/lib/librecarga/admin';
import * as formatters from '../src/lib/formatters';
import { Button } from '../src/components/ui';
import type { AdminUserSummary, WorkspaceQuota } from '../src/shared/admin-types';
import type { WorkspaceMemberRecord } from '../src/shared/types/despacho-rbac.types';

const noop = () => {};
const fakeEvent = () => ({ preventDefault: noop } as unknown as React.FormEvent<HTMLFormElement>);

function spyToasts() {
  const s = {
    success: spyOn(sonnerToast, 'success').mockReturnValue('s'),
    error: spyOn(sonnerToast, 'error').mockReturnValue('e'),
    warning: spyOn(sonnerToast, 'warning').mockReturnValue('w'),
    info: spyOn(sonnerToast, 'info').mockReturnValue('i')
  };
  return { ...s, restore: () => { s.success.mockRestore(); s.error.mockRestore(); s.warning.mockRestore(); s.info.mockRestore(); } };
}

test('AppShell.stepPeriod emite toast.info single-slot active-period', () => {
  const t = spyToasts();
  try {
    const [shell] = exercise(() => useNavegacion({ children: null }), []);
    shell!.stepPeriod(1);
    expect(t.info).toHaveBeenCalled();
    expect(t.info.mock.calls[0]?.[0]).toBe('Periodo contable actualizado');
    expect((t.info.mock.calls[0]?.[1] as { id?: string } | undefined)?.id).toBe('active-period');
  } finally { t.restore(); }
});

test('useOnboardingAutofill emite toast.warning al fallar lectura de .cer y .key', () => {
  const warnings: Array<[string, string | undefined]> = [];
  const origFR = globalThis.FileReader;
  class FailingReader {
    result: string | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL() { this.onerror?.(); }
  }
  globalThis.FileReader = FailingReader as unknown as typeof FileReader;
  try {
    const [autofill] = exercise(() => useOnboardingAutofill({
      setXmlCandidates: noop, applyXmlCandidate: noop,
      setFielCerName: noop, setFielCerBase64: noop, setFielKeyName: noop, setFielKeyBase64: noop,
      toast: { info: noop, success: noop, error: noop, warning: (title, desc) => warnings.push([title, desc]) }
    }), []);
    const cerEv = { target: { files: [new File(['x'], 'fiel.cer')] } } as unknown as React.ChangeEvent<HTMLInputElement>;
    const keyEv = { target: { files: [new File(['x'], 'fiel.key')] } } as unknown as React.ChangeEvent<HTMLInputElement>;
    autofill!.handleCerFileChange(cerEv);
    autofill!.handleKeyFileChange(keyEv);
    expect(warnings[0]?.[0]).toBe('No se pudo leer el certificado .cer');
    expect(warnings[1]?.[0]).toBe('No se pudo leer la llave privada .key');
  } finally { globalThis.FileReader = origFR; }
});

test('useWorkspaceActions cubre errores de demo/nombre, provisionDemo ok/fail y SyntaxError respaldo', async () => {
  const t = spyToasts();
  const delSpies = [localApiClient, supabaseCloudApi].map((c) => spyOn(c, 'deleteCompany').mockRejectedValue(new Error('falla baja')));
  const provSpy = spyOn(seeder, 'provisionSandboxDemoCompany');
  const origClient = apiClient.deleteCompany;
  try {
    const [demo] = exercise(() => useSandboxDemoActions(company.id, noop), []);
    await demo!.handleDeleteDemo();
    expect(t.error).toHaveBeenCalled();

    const [empty] = exercise(() => useWorkspaceEmptyActions({
      workspace: { id: 'ws1', name: 'Despacho', ownerEmail: 'owner@example.test' },
      onRenameWorkspace: async () => { throw new Error('sin red'); },
      onCompanyRestored: noop
    }), [s => s.setDraftName('Nuevo Nombre')]);
    await empty!.handleSaveName(fakeEvent());
    expect(t.error.mock.calls.some((c) => c[0] === 'No se pudo actualizar el nombre')).toBe(true);

    provSpy.mockResolvedValueOnce({ ...company, id: 'demo-new' });
    await empty!.handleProvisionDemo();
    expect(t.success.mock.calls.some((c) => c[0] === 'Empresa Ejemplo cargada')).toBe(true);

    provSpy.mockRejectedValueOnce(new Error('sin cuota'));
    await empty!.handleProvisionDemo();
    expect(t.error.mock.calls.some((c) => c[0] === 'No se pudo cargar la Empresa Ejemplo')).toBe(true);

    const badFile = new File(['{invalid-json'], 'bad.json', { type: 'application/json' });
    await empty!.handleRestoreFile({ target: { files: [badFile], value: 'bad.json' } } as unknown as React.ChangeEvent<HTMLInputElement>);
    expect(t.warning.mock.calls.some((c) => c[0] === 'Respaldo no válido')).toBe(true);
  } finally {
    t.restore();
    provSpy.mockRestore();
    for (const sp of delSpies) sp.mockRestore();
    void origClient;
  }
});

test('AdminCompanySupportBar muestra toast.error cuando cloudSupportSession falla', async () => {
  const t = spyToasts();
  const avail = spyOn(libreAdmin, 'cloudAdminAvailable').mockReturnValue(true);
  const start = spyOn(libreAdmin, 'cloudSupportSession').mockRejectedValue(new Error('denegado'));
  try {
    let btn: React.ReactElement<{ onClick?: () => void }> | undefined;
    function Capture() {
      const el = AdminCompanySupportBar({
        companyId: company.id, companyName: company.name, companyRfc: company.rfc,
        quotaDirty: false, blocked: false, enteringSupport: false,
        onEnteringSupportChange: noop, onCloseDrawer: noop
      });
      btn = controls(el, Button).find((p) => String(p.children).includes('Modo Soporte'))
        ? { props: controls(el, Button).find((p) => String(p.children).includes('Modo Soporte'))! } as unknown as React.ReactElement<{ onClick?: () => void }>
        : undefined;
      return el;
    }
    render(<Capture />);
    btn?.props.onClick?.();
    await new Promise((r) => setTimeout(r, 15));
    expect(t.error.mock.calls.some((c) => c[0] === 'No se pudo iniciar el Modo Soporte')).toBe(true);
  } finally { t.restore(); avail.mockRestore(); start.mockRestore(); }
});

test('SuperAdminAdsAttributionTable exporta CSV de GCLID y notifica toast.success', () => {
  const t = spyToasts();
  const dl = spyOn(formatters, 'downloadCsvFile').mockImplementation(noop);
  try {
    const lead: AdminUserSummary = {
      id: 'u1', email: 'lead@example.test', fullName: 'Lead', isSuperAdmin: false,
      provider: 'email', status: 'ACTIVO', platformRole: 'NONE', companiesCount: 1,
      acquisitionSource: 'google_ads', gclid: 'GCLID_TEST_123', utmCampaign: 'cmp',
      utmTerm: 'ter', createdAt: '2026-01-01'
    };
    const [attr] = exercise(() => useAtribucion({ users: [lead], companies: [] }), []);
    attr!.handleExportOfflineCsv();
    expect(dl).toHaveBeenCalledTimes(1);
    expect(t.success.mock.calls[0]?.[0]).toBe('CSV de conversiones exportado');
  } finally { t.restore(); dl.mockRestore(); }
});

test('useWorkspaceQuotaForm cubre onError en upsertWorkspaceQuota', async () => {
  const t = spyToasts();
  const spies = [localApiClient, supabaseCloudApi].map((c) =>
    spyOn(c, 'upsertWorkspaceQuota').mockRejectedValue(new Error('limite denegado'))
  );
  try {
    const qc = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false, gcTime: Infinity } } });
    const quota: WorkspaceQuota = {
      workspaceId: 'ws1', userId: 'u1', planTier: 'PRO',
      maxCompanies: 10, maxCfdisPerMonth: 3000, maxStorageMb: 1024, notes: null, updatedAt: '2026-01-01'
    };
    qc.setQueryData(['admin-workspace-quota', 'ws1'], quota);
    const [, updated] = exercise(() => useWorkspaceQuotaForm({ workspaceId: 'ws1', canEdit: true }), [
      s => s.setMaxCompaniesInput('12')
    ], qc);
    expect(updated!.editable).toBe(true);
    expect(updated!.isDirty).toBe(true);
    updated!.handleSubmit(fakeEvent());
    await new Promise((r) => setTimeout(r, 40));
    expect(t.error.mock.calls.some((c) => c[0] === 'No se pudo guardar la cuota')).toBe(true);
  } finally { t.restore(); for (const sp of spies) sp.mockRestore(); }
});

test('AjustesEquipoTab valida correo, cliente sin empresa y cambio de rol con warning', () => {
  const warns: Array<[string, string | undefined]> = [];
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const member: WorkspaceMemberRecord = {
    id: 'm1', workspaceId: 'test', userId: null, email: 'aux@example.test', role: 'AUXILIAR',
    status: 'ACTIVO', invitedBy: 'owner', createdAt: '2026-01-01', updatedAt: '2026-01-01', companyAccess: []
  };
  qc.setQueryData(['workspace-members', 'test'], [member]);
  const toastMock = { success: noop, error: noop, warning: (title: string, desc?: string) => warns.push([title, desc]) };
  const [badEmail, noComp] = exercise(() => useEquipoDespacho({ activeCompany: company, companies: [company], toast: toastMock }), [
    s => { s.setInviteEmail('invalido'); },
    s => { s.setInviteEmail('valido@despacho.mx'); s.setInviteRole('CLIENTE_LECTURA'); }
  ], qc);
  badEmail!.handleInviteSubmit(fakeEvent());
  noComp!.handleInviteSubmit(fakeEvent());
  noComp!.sharedRowProps.onChangeRole('m1', 'CLIENTE_LECTURA');
  expect(warns.length).toBeGreaterThanOrEqual(2);
  expect(warns.some((w) => w[0] === 'Correo electrónico no válido')).toBe(true);
  expect(warns.some((w) => w[0] === 'Asigna al menos una empresa')).toBe(true);
});

test('useAjustesEfirma emite toast.warning en validaciones de contraseña y par .cer/.key', async () => {
  const t = spyToasts();
  try {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['fiel-status', company.id], { hasCredentials: false, hasPrivateKey: false });
    const [emptyPass, onlyCer, missingBoth] = exercise(() => useAjustesEfirma(company.id), [
      s => { s.setFielPass('secreto'); s.setCerFile(new File(['c'], 'a.cer')); },
      s => { s.setCerFile(null); }
    ], qc);
    await emptyPass!.handleUploadFiel(fakeEvent());
    await onlyCer!.handleUploadFiel(fakeEvent());
    await missingBoth!.handleUploadFiel(fakeEvent());
    expect(t.warning.mock.calls.some((c) => c[0] === 'Contraseña requerida')).toBe(true);
    expect(t.warning.mock.calls.some((c) => c[0] === 'Falta un archivo de e.firma')).toBe(true);
    expect(t.warning.mock.calls.some((c) => c[0] === 'Archivos de e.firma requeridos')).toBe(true);
  } finally { t.restore(); }
});

test('useDashboardDerivedAndMutations cubre las 4 ramas de batchAutoPolizaMutation.onSuccess', async () => {
  const t = spyToasts();
  const batchMock = mock<typeof localApiClient.batchAutoPolizaFromCfdis>();
  const spies = [localApiClient, supabaseCloudApi].map((c) =>
    spyOn(c, 'batchAutoPolizaFromCfdis').mockImplementation(batchMock)
  );
  try {
    const [dash] = exercise(() => useDashboardDerivedAndMutations({
      companyId: company.id, data: undefined, bankRec: undefined,
      trialBalanceSummary: { totalCargos: 0, totalAbonos: 0, difference: 0, isBalanced: true },
      thirdParties: [], fiscalWorkpaper: undefined, accounts: [], isReadOnly: false, isPeriodLocked: false
    }), []);
    batchMock.mockResolvedValueOnce({ createdPolizas: [], count: 0, failedCount: 1, errors: [{ cfdiId: '1', uuid: 'U1', error: 'ERROR' }] });
    await dash!.batchAutoPolizaMutation.mutateAsync(['1']);
    batchMock.mockResolvedValueOnce({ createdPolizas: [], count: 0, failedCount: 0, errors: [] });
    await dash!.batchAutoPolizaMutation.mutateAsync(['1']);
    batchMock.mockResolvedValueOnce({ createdPolizas: [], count: 1, failedCount: 1, errors: [{ cfdiId: '2', uuid: 'U2', error: 'ERROR' }] });
    await dash!.batchAutoPolizaMutation.mutateAsync(['1', '2']);
    batchMock.mockResolvedValueOnce({ createdPolizas: [], count: 2, failedCount: 0, errors: [] });
    await dash!.batchAutoPolizaMutation.mutateAsync(['1', '2']);
    expect(t.error.mock.calls.some((c) => c[0] === 'Error en contabilización en lote')).toBe(true);
    expect(t.info.mock.calls.some((c) => c[0] === 'Sin pólizas nuevas')).toBe(true);
    expect(t.warning.mock.calls.some((c) => c[0] === 'Contabilización parcial')).toBe(true);
    expect(t.success.mock.calls.some((c) => c[0] === 'Contabilización en lote completada')).toBe(true);
  } finally { t.restore(); for (const sp of spies) sp.mockRestore(); }
});

test('useDeliverableBranding emite copy sin Supabase cuando savedToCloud es false', async () => {
  const t = spyToasts();
  const spies = [localApiClient, supabaseCloudApi].map((c) =>
    spyOn(c, 'saveDeliverableBranding').mockResolvedValue({ savedToCloud: false })
  );
  try {
    const orgCompany = { ...company, organizationId: 'org-1' };
    const [b] = exercise(() => useDeliverableBranding(orgCompany, false, 2026, 10), []);
    await b!.handleSaveOrgBranding();
    await b!.handleSaveBranding();
    expect(t.success.mock.calls.some((c) => c[0] === 'Membrete guardado en este equipo')).toBe(true);
    expect(t.success.mock.calls.some((c) => c[0] === 'Membrete guardado localmente.')).toBe(true);
  } finally { t.restore(); for (const sp of spies) sp.mockRestore(); }
});

test('useReportesManager avisa mientras calcula Estado de Resultados 12 Columnas', () => {
  const t = spyToasts();
  const { current, client } = reportData();
  try {
    const qc = client();
    qc.setQueryData(['reports', company.id, company.currentYear, company.currentPeriod], current);
    const [, ready] = exercise(() => useReportesManager(), [
      s => {
        s.setActiveTab('RESULTADOS');
        s.setResultadosExportContext({ viewMode: '12COL', selectedSegmentId: '', segmentLabel: null, data: null });
      }
    ], qc);
    ready!.handleExportBalanzaCsv();
    expect(t.info.mock.calls.some((c) => c[0] === 'Calculando Estado de Resultados 12 Columnas')).toBe(true);
  } finally { t.restore(); }
});
