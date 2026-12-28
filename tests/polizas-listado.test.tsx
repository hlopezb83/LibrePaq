import { linkedPolizaSearch } from '../src/lib/linked-poliza';
import * as print from '../src/views/polizas/polizaPrintDocument';
import { PolizaEditorModal } from '../src/views/polizas/PolizaEditorModal';
import { exercise } from './fiscal-bancos-transiciones';
import { controls } from './fiscal-bancos-elementos';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { localApiClient } from '../src/lib/api-client';
import { AsambleaTraspasoModal } from '../src/views/polizas/AsambleaTraspasoModal';
import { PolizaTemplatesModal } from '../src/views/polizas/PolizaTemplatesModal';
import { PedimentoEditorModal } from '../src/views/polizas/PedimentoEditorModal';
import { PolizaImportModal } from '../src/views/polizas/PolizaImportModal';
import { expect, test, mock, spyOn } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { render } from './fiscal-bancos-render';
import { PolizaCardMovementsTable } from '../src/views/polizas/PolizaCardMovementsTable';
import { PolizaCardItem } from '../src/views/polizas/PolizaCardItem';
import { PolizasFilterBar } from '../src/views/polizas/PolizasFilterBar';
import { PolizasView } from '../src/views/PolizasView';
import { queryKeys } from '../src/lib/query-keys';
import { company } from './fiscal-bancos-escenarios';

const noop=()=>{};
const { polizas, current, client } = reportData();
const pol = polizas.find(item=>item.periodo===10 && item.totalCargos===520.04)!;
const uuid = '706110BD-DC0F-4869-BC0F-000000000001';
const actions = {
  copiedPolizaId:null,confirmDeleteId:null,onToggleExpand:noop,onCopyPoliza:noop,onDuplicate:noop,
  onEdit:noop,onConfirmDelete:noop,onCancelDelete:noop,onRequestDelete:noop,onOpenLedger:noop,
  onConfirmReverse:noop,onRequestReverse:noop,onCancelReverse:noop,onPrintPoliza:noop,
  onTransitionReviewStatus:noop,
};
const filters = {
  polizas, filteredPolizas:[pol], setFilterTipo:noop,setOriginFilter:noop,setSearchQuery:noop,
  onClearFilters:noop,compactMode:false,setCompactMode:noop,filteredTotals:{cargos:pol.totalCargos,abonos:pol.totalAbonos},
  onNewPoliza:noop,onExportCsv:noop,onCloseYear:noop,isCloseYearPending:false,currentYear:2026,currentPeriod:10,
  onOpenTemplatesModal:noop,onOpenImportModal:noop,onOpenAsambleaModal:noop,onOpenPedimentoModal:noop,onPrintPdf:noop,
};

test('Los datos adicionales de una partida conservan el UUID y el segmento aunque se oculte el catálogo', () => {
  const segment = { id:'REPARTO-123', companyId:pol.companyId, code:'R01', name:'Reparto local', isActive:false };
  const movements = pol.movements.map((m,i) => i ? m : { ...m, businessSegmentId:segment.id, cfdiUuid:uuid });
  const html = (withCatalog:boolean) => render(<PolizaCardMovementsTable pol={{...pol,movements}}
    businessSegments={withCatalog ? [segment] : []} onOpenLedger={noop} />,true,client());
  const full = html(true);
  expect(full).toContain('Datos adicionales de la partida 1');
  expect(full).toContain('aria-expanded="false"');
  expect(full).toContain('Copiar UUID CFDI ' + uuid);
  expect(full).toContain('R01 — Reparto local');
  expect(html(false)).toContain('Segmento (REPARTO-)');
});

for (const closed of [true,false]) {
  test('Vista de pólizas por rol y periodo cerrado ' + closed, () => {
    const context = {isPeriodLocked:closed, isReadOnlyClient:closed};
    const cards = {
      borrador:<PolizaCardItem {...actions} {...context} pol={{...pol, reviewStatus:'BORRADOR',cfdiUuid:uuid,cfdiUuids:[uuid]}}
        isExpanded compactMode={false} isExactMatch showPeriodPrefix effectiveCompanyRole="OWNER"/>,
      historica:<PolizaCardItem {...actions} {...context} pol={{...pol, origin:'ADD_AUTO',reviewStatus:'APROBADA',approvedBy:null,approvedAt:null}}
        isExpanded={false} compactMode isExactMatch={false} effectiveCompanyRole="AUXILIAR"/>,
      aprobada:<PolizaCardItem {...actions} {...context} pol={{...pol, reviewStatus:'APROBADA'}}
        isExpanded={false} compactMode isExactMatch={false} effectiveCompanyRole="AUXILIAR"/>,
      reversa:<PolizaCardItem {...actions} {...context} pol={{...pol, reviewStatus:'REVISADA'}}
        isExpanded compactMode={false} isExactMatch={false} confirmReverseId={pol.id} effectiveCompanyRole="OWNER"/>,
      eliminar:<PolizaCardItem {...actions} {...context} pol={pol}
        isExpanded compactMode isExactMatch={false} confirmDeleteId={pol.id}/>,
      buscar:<PolizasFilterBar {...filters} {...context} filterTipo="DIARIO" originFilter="MANUAL" searchQuery="Prueba" hasAdvancedFilters/>,
      pantalla:<PolizasView/>,
    };
    for(const [title,view] of Object.entries(cards)) {
      const q = client();
      q.setQueryData(queryKeys.polizas(company.id,2025,10), polizas.filter(row=>row.periodo===10));
      q.setQueryData(['accounts',company.id,2025,10], current.trialBalance);
      const html = render(view,closed,q);
      const plain = html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
      const expected:Record<string,string[]> = {
        buscar:['Pólizas Contables','Diario'], pantalla:['Pólizas Contables','$2,360.27','Servicio de transporte'],
        borrador:['P10 · DIARIO','Borrador','706110BD-D','$520.04'],
        historica:['Auto ADD','Constancia pendiente'],
        aprobada:['Aprobada','$520.04'], reversa:['Revisada','Partida Doble','$520.04'],
        eliminar:['Aprobada','2 partidas'],
      };
      for(const label of expected[title]!) expect(plain).toContain(label);
      if (title === 'reversa' && !closed) expect(plain).toContain('Reverso en P10');
    }
  });
}

test('Cada acción abre y cierra su propio diálogo en Pólizas', () => {
  const screens = exercise(PolizasView, [
    t=>controls(t,PolizasFilterBar)[0]!.onOpenImportModal!(),
    t=>controls(t,PolizaImportModal)[0]!.onClose(),
    t=>controls(t,PolizasFilterBar)[0]!.onOpenPedimentoModal!(),
    t=>controls(t,PedimentoEditorModal)[0]!.onClose(),
    t=>controls(t,PolizasFilterBar)[0]!.onOpenTemplatesModal!(),
    t=>controls(t,PolizaTemplatesModal)[0]!.onClose(),
    t=>controls(t,PolizasFilterBar)[0]!.onOpenAsambleaModal!(),
    t=>controls(t,AsambleaTraspasoModal)[0]!.onClose(),
  ], client());
  for (const [i,tree] of screens.entries()) {
    expect(controls(tree,PolizaImportModal)[0]!.isOpen).toBe(i===1);
    expect(controls(tree,PedimentoEditorModal)[0]!.isOpen).toBe(i===3);
    expect(controls(tree,PolizaTemplatesModal)[0]!.isOpen).toBe(i===5);
    expect(controls(tree,AsambleaTraspasoModal)[0]!.isOpen).toBe(i===7);
  }
});

test('La barra de pólizas delega el cierre una sola vez y maneja su rechazo', async () => {
  const close = mock<typeof localApiClient.closeYearPoliza>().mockRejectedValue(new Error('Periodo cerrado'));
  const mocks = [supabaseCloudApi,localApiClient].map(api=>spyOn(api,'closeYearPoliza').mockImplementation(close));
  try {
    const [tree] = exercise(PolizasView,[],client());
    await controls(tree,PolizasFilterBar)[0]!.onCloseYear();
    expect(close.mock.calls).toEqual([[company.id,2025]]);
  } finally { mocks.forEach(m=>m.mockRestore()); }
});

test('La nueva póliza se abre y se descarta sin perder el modo de lista', () => {
  const screens = exercise(PolizasView, [
    t=>controls(t,PolizasFilterBar)[0]!.setCompactMode(()=>true),
    t=>{
      const saved = Object.getOwnPropertyDescriptor(globalThis,'requestAnimationFrame');
      try {
        Object.defineProperty(globalThis,'requestAnimationFrame',{configurable:true,value:()=>1});
        controls(t,PolizasFilterBar)[0]!.onNewPoliza();
      } finally {
        if(saved) Object.defineProperty(globalThis,'requestAnimationFrame',saved);
        else Reflect.deleteProperty(globalThis,'requestAnimationFrame');
      }
    },
    t=>controls(t,PolizaEditorModal)[0]!.actions.onClose(),
  ], client());
  expect(screens.map(t=>controls(t,PolizaEditorModal)[0]!.isOpen)).toEqual([false,false,true,false]);
  expect(controls(screens.at(-1),PolizasFilterBar)[0]!.compactMode).toBe(true);
});

test('La impresión recibe la lista filtrada y la empresa activa si se bloquea la ventana', () => {
  const printer=spyOn(print,'printPolizasFormalPdf').mockReturnValue(false);
  try {
    const [tree] = exercise(PolizasView,[],client());
    const actions = controls(tree,PolizasFilterBar)[0]!;
    actions.onPrintPdf!();
    expect(printer.mock.calls[0]?.[0]).toBe(actions.filteredPolizas);
    expect(printer.mock.calls[0]?.[1]?.id).toBe(company.id);
  } finally { printer.mockRestore(); }
});

test('La vista no envía el borrador vacío de alta', async () => {
  const create=mock<typeof localApiClient.createPoliza>().mockRejectedValue(new Error('No crear'));
  const mocks = [supabaseCloudApi,localApiClient].map(api=>spyOn(api,'createPoliza').mockImplementation(create));
  try {
    const [empty] = exercise(PolizasView,[],client());
    await controls(empty,PolizaEditorModal)[0]!.actions.onSave();
    expect(create).not.toHaveBeenCalled();
  } finally { mocks.forEach(m=>m.mockRestore()); }
});

test('La navegación desde un CFDI conserva el periodo y protege las pólizas de otro ejercicio', () => {
  const p = {...pol,companyId:company.id, ejercicio:2024};
  const url = '/polizas?' + new URLSearchParams(linkedPolizaSearch(p));
  const html = render(<PolizasView/>,false,client(),url);
  expect(html.replace(/<[^>]+>/g,' ')).toContain('Póliza vinculada al CFDI · P10/2024 · Consulta histórica de solo lectura');
  expect(html).toContain('Ver todas las pólizas del periodo activo');
});

test('El enlace de lp_expediente_poliza abre solo el asiento solicitado sin exigir texto de búsqueda', () => {
  const open = (params: string, year = company.currentYear) => {
    const selected = { ...pol, id:'pol_destino', companyId:company.id, ejercicio:year, periodo:8, concepto:'Asiento solicitado' };
    const q = client();
    q.setQueryData(queryKeys.polizas(company.id, year, 'ALL'), [
      { ...selected, id:'pol_otro', concepto:'Otro asiento del mes' },
      selected
    ]);
    return render(<PolizasView/>, false, q, '/polizas?ejercicio=' + year + '&periodo=8&' + params);
  };
  const html = open('polizaId=pol_destino');
  expect(html).toContain('Póliza solicitada · P08/' + company.currentYear);
  expect(html).not.toContain('Consulta histórica');
  expect(html).toContain('poliza-movements-pol_destino');
  expect(html).not.toContain('Otro asiento del mes');
  expect(html).toContain('Ver todas las pólizas del periodo activo');
  const historical = open('polizaId=pol_destino', 2024);
  expect(historical).toContain('P08/2024 · Consulta histórica de solo lectura');
  expect(historical).toContain('poliza-movements-pol_destino');
  for (const params of ['polizaId=pol_ausente', 'polizaId=pol_destino&companyId=otra']) {
    const missing = open(params);
    expect(missing).toContain('No se encontró la póliza vinculada');
    expect(missing).not.toContain('Asiento solicitado');
    expect(missing).not.toContain('Otro asiento del mes');
  }
});
