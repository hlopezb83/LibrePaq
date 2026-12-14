import { expect, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { render } from './fiscal-bancos-render';
import { AuxiliaresAccountBlocks } from '../src/views/reportes/AuxiliaresDiarioTables';
import { buildAuxiliarAccountBlocks } from '../src/views/reportes/auxiliaresDiarioExport';
import { DeclaracionAnualTab } from '../src/views/reportes/DeclaracionAnualTab';
import { BalanzaTab, useBalanza } from '../src/views/reportes/BalanzaTab';
import { ContenidoBalanza } from '../src/views/reportes/ContenidoBalanza';
import { EstadoResultados12ColView } from '../src/views/reportes/EstadoResultados12ColView';

const { common, current, polizas, client, annual } = reportData();
const companyId = common.company.id;
const key = ['annual-tax', companyId, 2026];
const view = <DeclaracionAnualTab companyId={companyId} ejercicio={2026}/>;

test('La declaración distingue falta de empresa, cálculo en curso y consulta fallida', async () => {
  expect(render(<DeclaracionAnualTab companyId="" ejercicio={2026}/>)).toContain('Sin empresa seleccionada');
  expect(render(view)).toContain('Calculando Declaración Anual');
  const q = client();
  q.setDefaultOptions({ queries: { retryOnMount: false, refetchOnMount: false } });
  q.removeQueries({ queryKey: key });
  await q.prefetchQuery({ queryKey: key, retry: false, queryFn: () => Promise.reject(Error('Sin red')) });
  const html = render(view, false, q);
  expect(html).toContain('Error al calcular la Declaración Anual');
  expect(html).toContain('Reintentar');
  expect(html).not.toContain('Guardar y Recalcular');
});

test('La base de PF distingue la tarifa anual y RESICO', () => {
  for (const tipoRegimenAnual of ['PF_ART152', 'PF_RESICO'] as const) {
    const q = client();
    q.setQueryData(key, { ...annual, determination: { ...annual.determination, tipoRegimenAnual } });
    const html = render(view, false, q);
    expect(html).toContain('Integración de Base Gravable');
    expect(html.includes('RESICO PF (Art. 113-F)')).toBe(tipoRegimenAnual === 'PF_RESICO');
    expect(html.includes('Deducciones Personales Art. 151')).toBe(tipoRegimenAnual === 'PF_ART152');
  }
});

test('El auxiliar de banco conserva saldos e incluye ambos lados del mes', () => {
  const blocks = buildAuxiliarAccountBlocks({
    accountsStart: current.trialBalance, polizas: polizas.filter(p => p.periodo === 10),
    codeFrom: '102', codeTo: '102.9999', onlyWithActivity: true,
  });
  const html = render(<AuxiliaresAccountBlocks {...common} auxiliarBlocks={blocks}/>);
  expect(html).toContain('1,840.23');
  expect(html).toContain('520.04');
  expect(html).toContain('1,721.24');
  expect(render(<AuxiliaresAccountBlocks {...common} auxiliarBlocks={[]}/>)).toContain('Sin cuentas con movimiento');
});

test('La balanza guía a crear cuentas o muestra las filas visibles de octubre', () => {
  expect(render(<BalanzaTab {...common} trialBalance={[]}/>)).toContain('La empresa aún no tiene cuentas');
  const [state] = exercise(() => useBalanza({ ...common, trialBalance: current.trialBalance }), [], client());
  if (!state) throw Error('Sin estado de balanza');
  const items = state.rows.map((row, index) => ({
    index, key: row.id, start: index * 40, end: (index + 1) * 40, size: 40, lane: 0,
  }));
  const html = render(<ContenidoBalanza {...state} virtualItems={items}/>);
  expect(items.length).toBeGreaterThan(0);
  expect(html.match(/data-index=/g)).toHaveLength(items.length);
  expect(html).toContain('1,721.24');
});

test('El resultado mensual espera las pólizas antes de mostrar totales', () => {
  expect(render(<EstadoResultados12ColView {...common}/>)).toContain('Calculando Estado de Resultados');
});
