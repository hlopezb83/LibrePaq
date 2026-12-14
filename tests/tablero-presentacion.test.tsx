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
