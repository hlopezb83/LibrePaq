import { describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToastProvider } from '../../../context/ToastContext';
import type { Company, FielCredentialStatus } from '../../../shared/types';
import { AjustesDirectorioCompanyCard } from '../AjustesDirectorioCompanyCard';
import { AjustesEfirmaAutoSyncCard } from '../AjustesEfirmaAutoSyncCard';
import { AjustesEfirmaTab } from '../AjustesEfirmaTab';
import { AjustesFiscalTab } from '../AjustesFiscalTab';

const SAMPLE_COMPANY: Company = {
  id: 'comp-palette-1',
  name: 'Comercializadora Ejemplo S.A. de C.V.',
  rfc: 'CEJ2106158A0',
  regimenFiscal: '601 - General de Ley Personas Morales',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 12,
  createdAt: '2026-01-01T00:00:00Z'
};

const ACTIVE_FIEL: FielCredentialStatus = {
  companyId: 'comp-palette-1',
  hasCredentials: true,
  hasPrivateKey: true,
  isExpired: false,
  rfcTitular: 'CEJ2106158A0',
  nombreTitular: 'Comercializadora Ejemplo S.A. de C.V.',
  numeroSerieCertificado: '30001000000500003416',
  validFrom: '2024-01-01',
  validTo: '2028-01-01',
  sha1Fingerprint: 'AABBCCDD',
  certificateBase64: null,
  updatedAt: '2026-12-06T00:00:00Z',
  autoSyncEnabled: true,
  autoSyncFrequency: 'WEEKLY',
  lastAutoSyncEndDate: '2026-12-06',
  nextAutoSyncAt: '2026-12-13T11:00:00Z'
};

function renderWithProviders(node: React.ReactNode): string {
  const rootRoute = createRootRoute();
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ['/ajustes'] })
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <RouterContextProvider router={router}>{node}</RouterContextProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

describe('Palette Ajustes — Micro-UX, WCAG AA & Keyboard Ergonomics', () => {
  test('AjustesEfirmaTab enlaza aria-describedby en dropzones y advierte par incompleto', () => {
    const mockCer = new File(['cer'], 'fiel.cer', { type: 'application/x-x509-ca-cert' });
    const html = renderWithProviders(
      <AjustesEfirmaTab
        activeCompany={SAMPLE_COMPANY}
        fielStatus={ACTIVE_FIEL}
        isUploadingFiel={false}
        handleGenerateTestFiel={() => {}}
        handleUploadFiel={() => {}}
        cerFile={mockCer}
        setCerFile={() => {}}
        keyFile={null}
        setKeyFile={() => {}}
        fielPass="secreto123"
        setFielPass={() => {}}
        showFielPass={false}
        setShowFielPass={() => {}}
      />
    );
    expect(html).toContain('aria-describedby="efirma-cer-hint"');
    expect(html).toContain('aria-describedby="efirma-key-hint"');
    expect(html).toContain('Falta seleccionar la clave privada .key');
    expect(html).toContain('Selecciona ambos archivos (.cer y .key) para actualizar tu e.firma');
    expect(html).not.toContain('Credenciales listas para cifrar y validar');
    expect(html).toContain('Cifrado Local en Memoria');
    expect(html).toContain('Conexión Cifrada SAT');
    expect(html).toContain('Art. 17-D CFF Oficial');
    expect(html).toContain('aria-label="Mostrar contraseña de clave privada"');
  });

  test('AjustesEfirmaAutoSyncCard usa tabular-nums en fechas y title explicativo en solo lectura', () => {
    const html = renderWithProviders(
      <AjustesEfirmaAutoSyncCard
        companyId={SAMPLE_COMPANY.id}
        fielStatus={ACTIVE_FIEL}
        isDemoCompany={false}
        isReadOnly={true}
      />
    );
    expect(html).toContain('font-mono tabular-nums');
    expect(html).toContain('Modo solo lectura: no puedes modificar la programación SAT');
  });

  test('AjustesFiscalTab muestra estado limpio, alerta de error y aviso cuando C.U. > 1', () => {
    const cleanHtml = renderWithProviders(
      <AjustesFiscalTab
        companyId={SAMPLE_COMPANY.id}
        currentYear={2026}
        currentPeriod={12}
        coefUtilidad="0.145"
        setCoefUtilidad={() => {}}
        tcDof="20.15"
        setTcDof={() => {}}
        perdidasAnt="0"
        setPerdidasAnt={() => {}}
        pagosAnt="0"
        setPagosAnt={() => {}}
        saldoIvaAnt="0"
        setSaldoIvaAnt={() => {}}
        ptuPagada="0"
        setPtuPagada={() => {}}
        ivaRetEnteradoAnt="0"
        setIvaRetEnteradoAnt={() => {}}
        regimenFiscal="601"
        rfc={SAMPLE_COMPANY.rfc}
        isFiscalDirty={false}
        onResetFiscal={() => {}}
        saveFiscalParamsMutation={{ mutate: () => {}, isPending: false }}
        isErrorFiscalWp={true}
      />
    );
    expect(cleanHtml).toContain('Parámetros fiscales al día');
    expect(cleanHtml).toContain('No disponible: ocurrió un error al consultar la cédula del periodo.');

    const invalidHtml = renderWithProviders(
      <AjustesFiscalTab
        companyId={SAMPLE_COMPANY.id}
        currentYear={2026}
        currentPeriod={12}
        coefUtilidad="1.5"
        setCoefUtilidad={() => {}}
        tcDof="20.15"
        setTcDof={() => {}}
        perdidasAnt="0"
        setPerdidasAnt={() => {}}
        pagosAnt="0"
        setPagosAnt={() => {}}
        saldoIvaAnt="0"
        setSaldoIvaAnt={() => {}}
        ptuPagada="0"
        setPtuPagada={() => {}}
        ivaRetEnteradoAnt="0"
        setIvaRetEnteradoAnt={() => {}}
        regimenFiscal="601"
        rfc={SAMPLE_COMPANY.rfc}
        isFiscalDirty={true}
        onResetFiscal={() => {}}
        saveFiscalParamsMutation={{ mutate: () => {}, isPending: false }}
      />
    );
    expect(invalidHtml).toContain('Corrige el Coeficiente de Utilidad antes de guardar');
  });

  test('AjustesDirectorioCompanyCard envuelve el pie en móviles y agrega title en Opciones de baja', () => {
    const html = renderToStaticMarkup(
      <AjustesDirectorioCompanyCard
        company={SAMPLE_COMPANY}
        isCurrent={true}
        companiesCount={2}
        canDeleteCompany={true}
        confirmDeleteCompany={false}
        setConfirmDeleteCompany={() => {}}
        onSelectCompany={() => {}}
        onConfigureFicha={() => {}}
        onRequestDeleteCompany={() => {}}
      />
    );
    expect(html).toContain('flex-wrap items-center justify-between gap-2');
    expect(html).toContain('Abrir opciones para dar de baja esta empresa');
  });
});
