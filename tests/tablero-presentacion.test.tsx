import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { DashboardKpisGrid } from '../src/views/dashboard/DashboardKpisGrid';
import { DashboardClientPortalSection } from '../src/views/dashboard/DashboardClientPortalSection';
import { conPantalla } from './piloto-dom';
import {test,expect} from 'bun:test';
import {dashboardFixture} from './tablero-escenarios';
import {render} from './fiscal-bancos-render';

test('El tablero conserva la consulta de cliente y el estado de carga', async()=>{
  const {views,client}=await dashboardFixture();
  const normal=render(views.tablero,false,client());
  const readonly=render(views.tablero,true,client());
  expect(normal).toContain('Conciliación Bancaria');
  expect(normal).toContain('Evolución Ingresos');
  expect(readonly).toContain('Portal Ejecutivo');
  expect(readonly).not.toContain('Capturar Póliza');
  expect(render(views.tablero,false,client(false))).toContain('Cargando tablero financiero');
});

test('Las secciones del tablero conservan sus estados y vistas de ejemplo',async()=>{
  const {views,client}=await dashboardFixture();
  for(const [key,view] of Object.entries(views)){
    const html=render(view,false,client());
    expect(html.length).toBeGreaterThan(100);
    expect(html).not.toContain('NaN');
    if(key==='auditoria')expect(html).toContain('No disponible');
    if(key==='cierre')expect(html).toContain('Cierre');
    if(key==='tarifas')expect(html).toContain('precios');
    if(key==='retorno')expect(html).toContain('calculadora');
  }
});

test('Sólo el tablero operativo abre auxiliares y cada rol conserva su enlace fiscal', () =>
  conPantalla(async p => {
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
    const { data } = await dashboardFixture();
    const cuentas: string[] = [];
    const resumen = {
      mesActualNombre: 'Octubre', proporcionGastoIngreso: '18', margenOperativo: '82', razonCoberturaBancos: 'S/D',
      kpis: { ...data.kpis, ingresosPeriodo: 500, utilidadNeta: -52.34, ivaPorPagarNeto: -12.35 }
    };
    const botones = () => [...p.root.querySelectorAll('button')].filter(b => b.textContent?.toLowerCase().includes('auxiliar'));
    const destinos = () => [...p.root.querySelectorAll('a')].map(a => a.getAttribute('href'));
    await p.render(<RouterContextProvider router={router}>
      <DashboardKpisGrid {...resumen} activeCompanyId="empresa" onOpenLedger={id => cuentas.push(id)} />
    </RouterContextProvider>);
    for (const boton of botones()) await p.click(boton);
    expect(cuentas).toEqual(['empresa_400-00-000', 'empresa_600-00-000', 'empresa_102-00-000', 'empresa_105-00-000', 'empresa_201-00-000']);
    expect(destinos()).toContain('/fiscal-bancos?tab=DIA17');
    expect(destinos()).toContain('/reportes?tab=RESULTADOS');
    expect(p.root.textContent).toContain('S/D');
    expect(p.root.textContent).toContain('-$52.34');
    expect(p.root.textContent).toContain('$12.35(A Favor)');
    for (const [ivaPorPagarNeto, estado] of [[-12.35, '$12.35(A Favor)'], [0, '$0.00(En ceros)'], [12, '$12.00(A Cargo)']] as const) {
      await p.render(<RouterContextProvider router={router}>
        <DashboardClientPortalSection {...resumen} kpis={{ ...resumen.kpis, ivaPorPagarNeto }} onOpenDeliverables={() => {}} />
      </RouterContextProvider>);
      expect(botones()).toHaveLength(0);
      expect(destinos()).toContain('/reportes?tab=RESULTADOS');
      expect(destinos()).toContain('/fiscal-bancos?tab=PAPEL_DIA_17');
      expect(destinos()).not.toContain('/add');
      expect(p.root.textContent).toContain(estado);
      expect(p.root.textContent).toContain('-$52.34');
    }
  }));
