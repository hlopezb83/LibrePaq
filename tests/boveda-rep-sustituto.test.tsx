import { expect, spyOn, test } from 'bun:test';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import * as session from '../src/context/CompanyContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { filterCfdis, isCfdiPendingForPoliza } from '../src/lib/services/cfdi-filter';
import { isCfdiNonContabilizable } from '../src/lib/services/cfdi-display.helpers';
import { useVistaBoveda } from '../src/views/AddCfdiView';
import { DialogosDeComprobantes } from '../src/views/DialogosDeComprobantes';
import { CfdiBatchPreviewModal } from '../src/views/cfdi/CfdiBatchPreviewModal';
import { CfdiContabilizarModal } from '../src/views/cfdi/CfdiContabilizarModal';
import { CfdiPolizaTab } from '../src/views/cfdi/preview/CfdiPolizaTab';
import { RepSustituto } from '../src/views/cfdi/RepSustituto';
import { useTablaCfdi } from '../src/views/cfdi/CfdiTable';
import { TablaCfdiContenido } from '../src/views/cfdi/TablaCfdiContenido';
import { controls } from './fiscal-bancos-elementos';
import { render, screenState } from './fiscal-bancos-render';
import { accounts, makeCfdi, modal, noop, previewMovements, table } from './cfdi-escenarios';
import { entry, scope } from './conciliacion-contexto-datos';
import { conPantalla } from './piloto-dom';
import { button } from './recepcion-bancaria-datos';

const rep = makeCfdi({
  companyId: scope.company, tipoComprobante: 'P', direction: 'EMITIDO', serie: 'P', folio: '21',
  fechaPago: '2026-08-14', fecha: '2026-08-19', estatusCancelacion: 'En proceso',
  repSustituto: { uuid: '22222222-2222-4222-8222-222222222222', folio: 'P187', polizaId: 'ingreso-5' }
});
const next = { ...rep, uuid: rep.repSustituto!.uuid, folio: '187', id: 'otro', fecha: '2026-12-28',
  repSustituto: null, estatusCancelacion: null, polizaId: null };

test('El REP original conserva su vigencia en la Bóveda, pero sólo el sustituto puede quedar pendiente', () => {
  expect(isCfdiPendingForPoliza(rep)).toBe(false);
  expect(isCfdiNonContabilizable(rep)).toBe(true);
  expect(isCfdiNonContabilizable(next)).toBe(false);
  const documents = [rep, next];
  expect(filterCfdis(documents, 'PENDING', 'P', '', 'CURRENT', '2026-08')).toEqual([next]);
  expect(filterCfdis(documents, 'ALL', 'P', '', 'CURRENT', '2026-08', 'ALL', 'VIGENTE')).toEqual(documents);
  const state = screenState(() => useTablaCfdi({ ...table, filteredCfdis: documents, isPeriodLocked: false }));
  const virtualRows = documents.map((_, index) => ({ index, key: index, size: 70, start: index * 70, end: index * 70 + 70, lane: 0 }));
  const html = render(<TablaCfdiContenido {...state} virtualRows={virtualRows} />);
  expect(html).toContain('Cancelación en proceso');
  expect(html).toContain('Abrir póliza de P187');
  expect(html).not.toContain('Contabilizar P-21');
  expect(html).toContain('Contabilizar P-187');
  expect(html).not.toContain('Cancelado SAT');
});

test('La Bóveda indica cuándo puede cambiarse el REP desde la póliza original', () => {
  const row = { ...rep, polizaId: 'original', polizaFolio: 'INGRESO-5',
    repSustituto: { ...rep.repSustituto!, polizaId: null } };
  const pending = render(<RepSustituto row={row} detail />);
  expect(pending).toContain('Revisar INGRESO-5');
  expect(pending).toContain('al confirmar la baja del original');
  const ready = render(<RepSustituto row={{ ...row, statusSat: 'CANCELADO' }} detail />);
  expect(ready).toContain('elige Editar');
  expect(ready).not.toContain('al confirmar la baja del original');
  expect(render(<RepSustituto row={row} detail bankReview />)).not.toContain('Revisar INGRESO-5');
});

test('El inspector y el formulario omiten la proyección de un REP con sustituto sin póliza', () => {
  const row = { ...rep, repSustituto: { ...rep.repSustituto!, polizaId: null } };
  const html = render(<CfdiPolizaTab cfdi={row} onClose={noop} autoPlan={null} onContabilizar={noop} />);
  expect(html).toContain('Sustituto sin póliza');
  expect(html).toContain(rep.repSustituto!.uuid);
  expect(html).not.toContain('Vista Previa Sugerida');
  expect(html).not.toContain('Abrir póliza');
  const form = render(<CfdiContabilizarModal {...modal} {...accounts} selectedCfdi={row}
    previewMovements={previewMovements} allCfdis={[row]} isPeriodLocked={false} />);
  expect(form).toContain('evitar duplicar el cobro');
  expect(form).not.toContain('Confirmar y Generar Póliza');
});

test('Varios sustitutos requieren revisión sin atribuir UUID, póliza o vigencia a un candidato', () => {
  const row = { ...rep, repSustituto: { uuid: '', folio: 'Varios REP por revisar', polizaId: null } };
  expect(isCfdiPendingForPoliza(row)).toBe(false);
  expect(isCfdiNonContabilizable(row)).toBe(true);
  expect(render(<RepSustituto row={row} />)).toContain('Varios REP por revisar');
  const html = render(<RepSustituto row={row} detail />);
  expect(html).toContain('Hay varios REP');
  expect(html).not.toContain('UUID');
  expect(html).not.toContain('sin póliza');
  expect(html).not.toContain('Abrir');
});

test('Un lote mixto descarta el original tanto en el resumen como al confirmar', () => {
  const cfdis = [rep, next];
  const html = render(<CfdiBatchPreviewModal {...modal} companyId={rep.companyId} selectedCfdis={cfdis}
    isPeriodLocked={false} groupingMode="PER_CFDI" businessSegmentId="" businessSegments={[]} />);
  expect(html).toContain('Se omite 1 REP con sustituto');
  expect(html).toContain('1 elegible(s)');
  const state = screenState(useVistaBoveda);
  const writes: unknown[] = [];
  const tree = DialogosDeComprobantes({
    ...state, cfdis, contabilizarCfdi: rep, selectedCfdiIds: new Set(cfdis.map(c => c.id)),
    autoPolizaMutation: { ...state.autoPolizaMutation, mutate: o => writes.push(o) },
    batchContabilizarMutation: { ...state.batchContabilizarMutation, mutate: o => writes.push(o) }
  });
  controls(tree, CfdiContabilizarModal)[0]!.onConfirm({});
  controls(tree, CfdiBatchPreviewModal)[0]!.onConfirm({});
  expect(writes).toMatchObject([{ ids: [next.id] }]);
});

test('El enlace del sustituto abre su póliza de la empresa activa aunque el pago sea de otro periodo', async () => {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory({ initialEntries: ['/'] }) });
  const navigation = spyOn(router, 'navigate').mockResolvedValue(undefined);
  const journal = { ...entry, id: 'ingreso-5', folio: 5, tipo: 'INGRESO' as const, periodo: 8 };
  const ctx = { ...screenState(() => session.useCompany()), activeCompanyId: scope.company, actorId: scope.actor };
  const spies = [navigation, spyOn(session, 'useOptionalCompany').mockReturnValue(ctx),
    ...[localApiClient, supabaseCloudApi].map(api => spyOn(api, 'getPolizas').mockImplementation(async (company, year, month, id) =>
      company === scope.company && year === undefined && month === 'ALL' && id === journal.id ? [journal] : []))];
  try {
    await conPantalla(async p => {
      const show = (companyId: string) => p.render(<RouterContextProvider router={router}>
        <RepSustituto row={{ ...rep, companyId, repSustituto: { ...rep.repSustituto!, polizaFolio: 'INGRESO-5' } }} />
      </RouterContextProvider>);
      await show('otra');
      expect(button(p, 'Abrir P187 · INGRESO-5').disabled).toBe(true);
      await show(scope.company);
      await p.click(button(p, 'Abrir P187 · INGRESO-5'));
      expect(navigation).toHaveBeenCalledTimes(1);
      expect(navigation.mock.calls[0]?.[0]).toMatchObject({
        to: '/polizas', search: { polizaId: journal.id, companyId: scope.company, periodo: '8', ejercicio: '2026' }
      });
    });
  } finally { spies.forEach(s => s.mockRestore()); }
});
