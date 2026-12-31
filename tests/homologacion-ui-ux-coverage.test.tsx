import * as React from 'react';
import { describe, expect, spyOn, test } from 'bun:test';
import * as ReactQuery from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { useInicioSesion } from '../src/components/auth/AuthModal';
import { user } from './identidad-escenarios';
import * as AuthContext from '../src/context/AuthContext';
import * as CompanyContext from '../src/context/CompanyContext';
import { ToastProvider } from '../src/context/ToastContext';
import { UIModalProvider } from '../src/context/UIModalContext';
import { WizardXmlAutofillBox } from '../src/components/onboarding/WizardXmlAutofillBox';
import { IndexView } from '../src/views/IndexView';
import { TermsOfServiceView } from '../src/views/TermsOfServiceView';
import { AdminIntegrations } from '../src/views/admin/AdminIntegrations';
import { IntegrationDetail } from '../src/views/admin/IntegrationDetail';
import { AjustesIntegraciones } from '../src/views/ajustes/AjustesIntegraciones';
import { AddCfdi605View } from '../src/views/cfdi/AddCfdi605View';
import { Dashboard605View } from '../src/views/dashboard/Dashboard605View';
import { ConciliacionN1Panel } from '../src/views/fiscal-bancos/ConciliacionN1Panel';
import { LandingComparisonSection } from '../src/views/landing/LandingComparisonSection';
import { LandingFeaturesSection } from '../src/views/landing/LandingFeaturesSection';
import { LandingFooterSection } from '../src/views/landing/LandingFooterSection';
import { LandingNavbar } from '../src/views/landing/LandingNavbar';
import { LibreCargaConcept } from '../src/views/polizas/LibreCargaConcept';
import { DeclaracionAnual605View } from '../src/views/reportes/DeclaracionAnual605View';
import { render } from './fiscal-bancos-render';
import { conPantalla } from './piloto-dom';
import { company, fiscalClient } from './fiscal-bancos-escenarios';
import type { AdminDetail, AdminLink } from '../src/lib/librecarga/admin';
import type { Poliza } from '../src/shared/types';

const noop = () => {};

const SAMPLE_LINK: AdminLink = {
  companyId: 'comp-1',
  rfc: 'AAA010101AAA',
  name: 'Empresa Demo S.A. de C.V.',
  enabled: true,
  orgId: 'org-1',
  revision: 'rev-1',
  cutoff: '2026-01-01',
  state: 'active',
  localSuspended: false,
  remoteSuspended: false,
  paused: false,
  lastContactAt: '2026-12-01T12:00:00Z',
  lastSuccessAt: '2026-12-01T12:00:00Z',
  queued: 2,
  failed: 1,
  pending: 3,
  blocked: 0,
  rejected: 0,
  alerts: ['delivery_failed']
};

const SAMPLE_DETAIL: AdminDetail = {
  ...SAMPLE_LINK,
  incidents: [{ code: 'delivery_failed', openedAt: '2026-12-01T10:00:00Z', resolvedAt: null }],
  history: [
    {
      action: 'suspend',
      at: '2026-12-01T11:00:00Z',
      actor: '11111111-2222-4333-8444-555555555555',
      reason: 'Mantenimiento programado'
    }
  ]
};

function renderWithRouter(node: React.ReactNode, route = '/') {
  const client = fiscalClient();
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [route] })
  });
  try {
    return renderToStaticMarkup(
      <RouterContextProvider router={router}>
        <ReactQuery.QueryClientProvider client={client}>
          <UIModalProvider>
            <ToastProvider>{node}</ToastProvider>
          </UIModalProvider>
        </ReactQuery.QueryClientProvider>
      </RouterContextProvider>
    );
  } finally {
    client.clear();
  }
}

const makeAuthValue = (
  user: ReturnType<typeof AuthContext.useAuth>['user'],
  loading: boolean
): ReturnType<typeof AuthContext.useAuth> => ({
  user,
  session: null,
  loading,
  isConfigured: true,
  isSuperAdmin: false,
  platformRole: 'NONE',
  hasAdminAccess: false,
  canUseSupportImpersonation: false,
  isGuest: false,
  isSuspended: false,
  suspendedMessage: null,
  startGuestDemo: async () => {},
  signInWithEmail: async () => ({ error: null }),
  signUpWithEmail: async () => ({ error: null }),
  signInWithGoogle: async () => ({ error: null }),
  signOut: async () => ({ error: null }),
  resetPassword: async () => ({ error: null })
});

describe('Homologación UI/UX — cobertura de componentes actualizados', () => {
  test('WizardXmlAutofillBox renderiza selector emisor/receptor con text-2xs', () => {
    const html = renderToStaticMarkup(
      <WizardXmlAutofillBox
        candidates={[
          { role: 'EMISOR', rfc: 'AAA010101AAA', name: 'Emisor SA', personType: 'MORAL', regimenFiscal: '601', codigoPostal: '64000' },
          { role: 'RECEPTOR', rfc: 'BBB020202BBB', name: 'Receptor SA', personType: 'MORAL', regimenFiscal: '601', codigoPostal: '64000' }
        ]}
        activeRole="EMISOR"
        onXmlLoaded={noop}
        onSelectCandidate={noop}
      />
    );
    expect(html).toContain('text-2xs');
    expect(html).toContain('Emisor de la Factura');
    expect(html).toContain('Receptor de la Factura');
  });

  test('IndexView cubre splash oscuro y fallback autenticado', () => {
    const prevStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const store = new Map<string, string>([[AuthContext.GUEST_DEMO_KEY, 'true']]);
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: { location: { search: '', hash: '', pathname: '/' } }
    });
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      writable: true,
      value: {
        get length() { return store.size; },
        key: (i: number) => [...store.keys()][i] ?? null,
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
        clear: () => { store.clear(); }
      }
    });
    const authSpy = spyOn(AuthContext, 'useAuth').mockReturnValue(makeAuthValue(null, true));
    try {
      const splash = renderWithRouter(<IndexView />);
      expect(splash).toContain('bg-[#0A1120]');
      expect(splash).toContain('Iniciando entorno fiscal seguro...');
      authSpy.mockReturnValue(makeAuthValue(AuthContext.GUEST_DEMO_USER, false));
      const authed = renderWithRouter(<IndexView />);
      expect(authed.length).toBeGreaterThan(0);
    } finally {
      authSpy.mockRestore();
      if (prevStorageDesc) Object.defineProperty(globalThis, 'localStorage', prevStorageDesc);
      else Reflect.deleteProperty(globalThis, 'localStorage');
      if (prevWindowDesc) Object.defineProperty(globalThis, 'window', prevWindowDesc);
      else Reflect.deleteProperty(globalThis, 'window');
    }
  });

  test('TermsOfServiceView renderiza encabezado min-h-16 y secciones sin duplicar', () => {
    const html = renderWithRouter(<TermsOfServiceView />, '/terms');
    expect(html).toContain('min-h-16');
    expect(html).toContain('Términos y Condiciones de Servicio');
    expect(html).toContain('Seguridad de la Firma Electrónica Avanzada');
  });

  test('AdminIntegrations cubre loading, filas en TableShell y estado vacío', () => {
    const loadingHtml = render(<AdminIntegrations actor="admin-1" />, false, fiscalClient(), '/admin');
    expect(loadingHtml).toContain('Verificando sesión');

    const dataClient = fiscalClient();
    dataClient.setQueryData(['admin-integrations', 'admin-1', 'support'], null);
    dataClient.setQueryData(['admin-integrations', 'admin-1', 'directory', '', 'all', 1], {
      items: [SAMPLE_LINK],
      total: 1,
      pageSize: 20,
      summary: { total: 1, active: 1, paused: 0, suspended: 0, alerts: 1, pending: 3 }
    });
    const tableHtml = render(<AdminIntegrations actor="admin-1" />, false, dataClient, '/admin');
    expect(tableHtml).toContain('Empresa Demo S.A. de C.V.');
    expect(tableHtml).toContain('AAA010101AAA');
    expect(tableHtml).toContain('Ver detalle');

    const emptyClient = fiscalClient();
    emptyClient.setQueryData(['admin-integrations', 'admin-1', 'support'], null);
    emptyClient.setQueryData(['admin-integrations', 'admin-1', 'directory', '', 'all', 1], {
      items: [],
      total: 0,
      pageSize: 20,
      summary: { total: 0, active: 0, paused: 0, suspended: 0, alerts: 0, pending: 0 }
    });
    const emptyHtml = render(<AdminIntegrations actor="admin-1" />, false, emptyClient, '/admin');
    expect(emptyHtml).toContain('Ninguna empresa ha activado LibreCarga.');
  });

  test('IntegrationDetail muestra bitácora con actor legible y formulario FormField', () => {
    const client = fiscalClient();
    client.setQueryData(['admin-integrations', 'admin-1', 'detail', 'comp-1'], {
      items: [],
      total: 0,
      pageSize: 20,
      detail: SAMPLE_DETAIL,
      summary: { total: 1, active: 1, paused: 0, suspended: 0, alerts: 1, pending: 3 }
    });
    const detailHtml = render(
      <IntegrationDetail actor="admin-1" company="comp-1" close={noop} />,
      false,
      client,
      '/admin'
    );
    expect(detailHtml).toContain('Administrador de plataforma');
    expect(detailHtml).toContain('11111111');
    expect(detailHtml).toContain('Mantenimiento programado');

    const origUseState = React.useState;
    const stateSpy = spyOn(React, 'useState').mockImplementation(((init?: unknown) => {
      if (init === undefined) {
        return [{ revision: 'rev-1', action: 'suspend', id: 'req-1' }, noop];
      }
      return origUseState(init);
    }) as unknown as typeof React.useState);
    try {
      const formClient = fiscalClient();
      formClient.setQueryData(['admin-integrations', 'admin-1', 'detail', 'comp-1'], {
        items: [],
        total: 0,
        pageSize: 20,
        detail: SAMPLE_DETAIL,
        summary: { total: 1, active: 1, paused: 0, suspended: 0, alerts: 1, pending: 3 }
      });
      const formHtml = render(
        <IntegrationDetail actor="admin-1" company="comp-1" close={noop} />,
        false,
        formClient,
        '/admin'
      );
      expect(formHtml).toContain('Confirmar suspensión');
      expect(formHtml).toContain('integration-reason');
    } finally {
      stateSpy.mockRestore();
    }
  });

  test('AjustesIntegraciones cubre alertas de error y éxito con AlertBanner', () => {
    const mutSpy = spyOn(ReactQuery, 'useMutation').mockReturnValue({
      mutate: noop,
      mutateAsync: async () => true,
      reset: noop,
      isPending: false,
      isError: true,
      isSuccess: true,
      isIdle: false,
      status: 'error',
      error: new Error('Error de red'),
      data: undefined,
      context: undefined,
      variables: undefined,
      failureCount: 1,
      failureReason: null,
      submittedAt: 0,
      isPaused: false
    } as unknown as ReturnType<typeof ReactQuery.useMutation>);
    try {
      const html = render(<AjustesIntegraciones company={{ ...company, libreCargaEnabled: true }} />);
      expect(html).toContain('Activada');
      expect(html).toContain('Error de red');
      expect(html).toContain('Configuración guardada para');
    } finally {
      mutSpy.mockRestore();
    }
  });

  test('LibreCargaConcept cubre edición de concepto y AlertBanner de error', () => {
    const pol = {
      id: 'pol-1',
      companyId: company.id,
      concepto: 'Honorarios contables',
      folio: 'D-001',
      tipo: 'DIARIO',
      fecha: '2026-12-01',
      period: 12,
      year: 2026,
      movements: []
    } as unknown as Poliza;
    const origUseState = React.useState;
    const stateSpy = spyOn(React, 'useState').mockImplementation(((init?: unknown) => {
      if (init === null) {
        return [{ previous: pol.concepto, value: 'Honorarios actualizados' }, noop];
      }
      return origUseState(init);
    }) as unknown as typeof React.useState);
    const mutSpy = spyOn(ReactQuery, 'useMutation').mockReturnValue({
      mutate: noop,
      mutateAsync: async () => undefined,
      reset: noop,
      isPending: false,
      isError: true,
      isSuccess: false,
      isIdle: false,
      status: 'error',
      error: new Error('No se pudo guardar'),
      data: undefined,
      context: undefined,
      variables: undefined,
      failureCount: 1,
      failureReason: null,
      submittedAt: 0,
      isPaused: false
    } as unknown as ReturnType<typeof ReactQuery.useMutation>);
    try {
      const client = fiscalClient();
      const html = renderToStaticMarkup(
        <ReactQuery.QueryClientProvider client={client}>
          <LibreCargaConcept pol={pol} disabled={false} />
        </ReactQuery.QueryClientProvider>
      );
      client.clear();
      expect(html).toContain('Concepto de la póliza');
      expect(html).toContain('No se pudo guardar');
      expect(html).toContain('Guardar concepto');
    } finally {
      mutSpy.mockRestore();
      stateSpy.mockRestore();
    }
  });

  test('Vistas 605 cubren estados vacíos con EmptyState e ícono', () => {
    const comp605 = { ...company, regimenFiscal: '605 - Sueldos y Salarios', currentYear: 2026 };
    const ctxSpy = spyOn(CompanyContext, 'useCompany').mockReturnValue({
      companies: [comp605],
      activeCompany: comp605,
      activeCompanyId: comp605.id,
      effectiveCompanyRole: 'OWNER',
      isReadOnlyClient: false,
      isReadOnlySupportMode: false,
      isRoleResolving: false,
      isUpdatingPeriod: false,
      isLoading: false,
      canManageFiscalConfig: true,
      workspace: null,
      renameWorkspace: async () => {},
      setActiveCompanyId: noop,
      updatePeriod: noop
    });
    const client = fiscalClient();
    client.setQueryData(['cfdis', comp605.id], []);
    const router = createRouter({
      routeTree: createRootRoute(),
      history: createMemoryHistory({ initialEntries: ['/'] })
    });
    const wrap = (node: React.ReactNode) =>
      renderToStaticMarkup(
        <RouterContextProvider router={router}>
          <ReactQuery.QueryClientProvider client={client}>
            <UIModalProvider>
              <ToastProvider>
                <AuthContext.AuthProvider>{node}</AuthContext.AuthProvider>
              </ToastProvider>
            </UIModalProvider>
          </ReactQuery.QueryClientProvider>
        </RouterContextProvider>
      );
    try {
      const dash = wrap(<Dashboard605View />);
      expect(dash).toContain('Sin recibos de nómina en el ejercicio');
      expect(dash).toContain('space-y-4');

      const add = wrap(<AddCfdi605View />);
      expect(add).toContain('No hay comprobantes en esta categoría para 2026');

      const decl = wrap(<DeclaracionAnual605View />);
      expect(decl).toContain('Sin deducciones personales');
    } finally {
      client.clear();
      ctxSpy.mockRestore();
    }
  });

  test('ConciliacionN1Panel muestra propuestas agrupadas con tipografía tabular', () => {
    const html = render(
      <ConciliacionN1Panel
        proposals={[
          {
            bankLineId: 'b1',
            bankFecha: '2026-12-05',
            bankReferencia: 'REF-10',
            bankDescripcion: 'Depósito concentrado',
            direction: 'DEPOSIT',
            bankAmount: 2000,
            booksTotalAmount: 2000,
            diffCents: 0,
            movements: [
              { movementId: 'm1', polizaId: 'p1', polizaFolio: 'I-001', fecha: '2026-12-05', referencia: 'R1', concepto: 'Cobro 1', amount: 1200 },
              { movementId: 'm2', polizaId: 'p2', polizaFolio: 'I-002', fecha: '2026-12-05', referencia: 'R2', concepto: 'Cobro 2', amount: 800 }
            ]
          }
        ]}
        isApplying={false}
        isLocked={false}
        onDiscardAll={noop}
        onRemoveProposal={noop}
        onApplyAll={noop}
      />
    );
    expect(html).toContain('Suma pólizas');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('Aplicar Grupos (1)');
  });

  for (const caso of ['inicio', 'registro', 'desmontar', 'confirmación'] as const) {
    test('El acceso respeta el cierre pendiente y la ruta al terminar ' + caso, () => conPantalla(async p => {
      const ruta = caso === 'registro' ? '/ayuda' : '/landing';
      const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: [ruta] }) });
      const state = makeAuthValue(null, false);
      if (caso === 'registro') state.signUpWithEmail = async () => ({
        error: null, data: { user, session: { user, access_token: '', refresh_token: '', expires_in: 0, token_type: 'bearer' } }
      });
      const current = spyOn(AuthContext, 'useAuth').mockReturnValue(state);
      const timer = spyOn(globalThis, 'setTimeout');
      let cierres = 0;
      function Acceso() {
        const s = useInicioSesion({
          dialogRef: { current: null }, isOpen: true, onClose: () => cierres++,
          initialMode: caso === 'registro' || caso === 'confirmación' ? 'signup' : 'signin',
        });
        React.useEffect(() => s.setFullName('Contador de prueba'), []);
        return <form onSubmit={s.handleSubmit}><button>Enviar</button>{s.message?.text}</form>;
      }
      try {
        await p.render(<RouterContextProvider router={router}><Acceso /></RouterContextProvider>);
        await p.click(p.root.querySelector('button')!);
        const confirmar = caso === 'confirmación';
        expect(p.root.textContent).toContain(confirmar ? 'confirmar tu correo' : 'Abriendo tu despacho');
        expect(timer.mock.calls.filter(([, ms]) => ms === 350)).toHaveLength(confirmar ? 0 : 1);
        expect(cierres).toBe(0);
        if (caso === 'desmontar') await p.render(null);
        await React.act(async () => { await new Promise(resolve => setTimeout(resolve, 390)); });
        expect(cierres).toBe(caso === 'desmontar' || confirmar ? 0 : 1);
        expect(router.history.location.pathname).toBe(caso === 'inicio' ? '/' : ruta);
      } finally {
        timer.mockRestore();
        current.mockRestore();
      }
    }));
  }

  test('El cierre de sesión espera la respuesta, bloquea otro clic y restablece el botón', () => conPantalla(async p => {
    const state = makeAuthValue(AuthContext.GUEST_DEMO_USER, false);
    let finish!: () => void;
    let calls = 0;
    state.signOut = async () => {
      calls++;
      await new Promise<void>(resolve => { finish = resolve; });
      return { error: null };
    };
    const current = spyOn(AuthContext, 'useAuth').mockReturnValue(state);
    try {
      const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
      await p.render(<RouterContextProvider router={router}>
        <LandingNavbar user={state.user} onOpenAuth={noop} />
      </RouterContextProvider>);
      const button = p.root.querySelector<HTMLButtonElement>('button[aria-label="Cerrar sesión"]')!;
      await p.click(button);
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('aria-label')).toBe('Cerrando sesión...');
      await p.click(button);
      expect(calls).toBe(1);
      await React.act(async () => finish());
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-label')).toBe('Cerrar sesión');
    } finally { current.mockRestore(); }
  }));

  test('Secciones públicas de landing renderizan con diseño homologado', () => {
    const html = render(
      <>
        <LandingNavbar
          user={AuthContext.GUEST_DEMO_USER}
          onOpenAuth={noop}
        />
        <LandingComparisonSection />
        <LandingFeaturesSection />
        <LandingFooterSection />
      </>
    );
    expect(html).toContain('Conectado:');
    expect(html).toContain('Comparativa Frente a Frente');
    expect(html).toContain('Cumplimiento Fiscal 100% SAT');
    expect(html).toContain('MÓDULO EXTRA INCLUIDO');
    expect(html).toContain('LibrePaq Pro');
  });
});
