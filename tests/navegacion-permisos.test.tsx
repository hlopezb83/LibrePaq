import { expect, mock, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { filterNavItemsForRole } from '../src/components/shell/AppShellSidebar';
import * as companyContext from '../src/context/CompanyContext';
import { usePersonal605RouteGuard } from '../src/lib/regime-605-mode';
import { withOperationalRouteGuard } from '../src/routerShell';
import { DespachoMonitorRoutePage } from '../src/views/despacho/DespachoMonitorRoutePage';
import { company } from './fiscal-bancos-escenarios';
import { navItems } from './navegacion-escenarios';
import { conPantalla } from './piloto-dom';

const noop = () => {};
const user: ReturnType<typeof companyContext.useCompany> = {
  companies: [company], activeCompany: company, activeCompanyId: company.id,
  effectiveCompanyRole: 'AUXILIAR', isReadOnlyClient: false, isReadOnlySupportMode: false,
  isRoleResolving: false, isUpdatingPeriod: false, isLoading: false, canManageFiscalConfig: false,
  workspace: null, renameWorkspace: async () => {}, setActiveCompanyId: noop, updatePeriod: noop
};

test('El acceso directo espera el rol y reemplaza la ruta del despacho o la operación sin permiso', async () => {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/despacho'] }) });
  const navigate = spyOn(router, 'navigate').mockResolvedValue(undefined);
  const session = spyOn(companyContext, 'useCompany');
  const Screen = withOperationalRouteGuard(() => <span>Captura</span>);
  try {
    await conPantalla(async p => {
      for (const [View, to, readOnly] of [
        [DespachoMonitorRoutePage, '/', false],
        [Screen, '/reportes', true]
      ] as const) {
        const context = { ...user, isReadOnlyClient: readOnly };
        const show = () => p.render(<RouterContextProvider router={router}><View /></RouterContextProvider>);
        session.mockReturnValue({ ...context, isRoleResolving: true });
        await show();
        expect(p.root.textContent).toContain('Verificando permisos');
        expect(navigate).not.toHaveBeenCalled();
        session.mockReturnValue(context);
        await show();
        expect(p.root.textContent).toBe('');
        expect(navigate).toHaveBeenCalledTimes(1);
        expect(navigate.mock.calls[0]?.[0]).toMatchObject({ to, replace: true });
        navigate.mockClear();
      }
      session.mockReturnValue(user);
      await p.render(<RouterContextProvider router={router}><Screen /></RouterContextProvider>);
      expect(p.root.textContent).toBe('Captura');
      expect(navigate).not.toHaveBeenCalled();
    });
  } finally {
    session.mockRestore();
    navigate.mockRestore();
  }
});

test('El menú por rol y la redirección personal 605 mantienen los accesos de cada perfil', async () => {
  const paths = (role: NonNullable<typeof user.effectiveCompanyRole>) =>
    filterNavItemsForRole(navItems, role === 'CLIENTE_LECTURA', false, role).map(item => item.to);
  expect(paths('CLIENTE_LECTURA')).toEqual(['/', '/reportes', '/fiscal-bancos']);
  for (const role of ['SOCIO', 'OWNER'] as const) expect(paths(role)).toContain('/despacho');
  for (const role of ['CONTADOR', 'AUXILIAR'] as const) expect(paths(role)).not.toContain('/despacho');
  const redirect = mock(noop);
  function Route({ path, owner = false }: { path: string; owner?: boolean }) {
    usePersonal605RouteGuard({ isPersonal605Active: true, isOwner: owner, currentPath: path, onRedirect: redirect });
    return null;
  }
  await conPantalla(async p => {
    for (const path of ['/cuentas', '/polizas', '/fiscal-bancos']) {
      await p.render(<Route path={path} />);
      expect(redirect).toHaveBeenCalledTimes(1);
      redirect.mockClear();
      await p.render(<Route path={path} owner />);
      expect(redirect).not.toHaveBeenCalled();
    }
    for (const path of ['/', '/add', '/reportes']) await p.render(<Route path={path} />);
    expect(redirect).not.toHaveBeenCalled();
  });
});
