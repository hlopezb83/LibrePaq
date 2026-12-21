import { expect, test } from 'bun:test';
import { preloadRequestedPage } from '../src/lib/requested-page';

test('La carga inicial sólo adelanta el módulo solicitado y deja libres las rutas públicas', async () => {
  expect(await preloadRequestedPage('/landing')).toBeUndefined();
  expect(await preloadRequestedPage('/admin')).toBeUndefined();
  expect(await preloadRequestedPage('/')).toHaveProperty('DashboardView');
  expect(await preloadRequestedPage('/add')).toHaveProperty('AddCfdiView');
  expect(await preloadRequestedPage('/polizas')).toHaveProperty('PolizasView');
});
