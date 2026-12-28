import { expect, test } from 'bun:test';
import { filterCfdis } from '../src/lib/services/cfdi-filter';
import { useVistaBoveda } from '../src/views/AddCfdiView';
import { VistaBoveda } from '../src/views/VistaBoveda';
import { CfdiTable, useTablaCfdi } from '../src/views/cfdi/CfdiTable';
import { TablaCfdiContenido } from '../src/views/cfdi/TablaCfdiContenido';
import { controls } from './fiscal-bancos-elementos';
import { render, screenState } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { company, fiscalClient } from './fiscal-bancos-escenarios';
import { makeCfdi } from './cfdi-escenarios';

const rep = makeCfdi({ id: 'rep-187', tipoComprobante: 'P', direction: 'EMITIDO', serie: 'P', folio: '187',
  fechaPago: '2025-08-14', fecha: '2025-12-28', uuid: 'FAB00000-0000-4000-8000-000000000187' });

test('El folio compacto del REP conserva la búsqueda de texto, los filtros y el ejercicio del pago', () => {
  const docs = [rep, { ...rep, id: 'otra', fechaPago: '2024-08-14' }];
  for (const q of ['P-187', 'p187', ' P187 ', rep.uuid.toLowerCase()]) {
    expect(filterCfdis(docs, 'EMITIDO', 'P', q, 'ALL', '2025-12')).toEqual([rep]);
    expect(filterCfdis(docs, 'ALL', 'P', q, 'CURRENT', '2025-12')).toEqual([]);
    expect(filterCfdis(docs, 'ALL', 'P', q, 'CURRENT', '2025-08')).toEqual([rep]);
    expect(filterCfdis(docs, 'RECIBIDO', 'P', q, 'ALL', '2025-12')).toEqual([]);
    expect(filterCfdis(docs, 'EMITIDO', 'P', q, 'ALL', '2025-12', 'ALL', 'CANCELADO')).toEqual([]);
  }
  const text = makeCfdi({ conceptoPrincipal: 'Cargo P187' });
  const full = { ...rep, serie: '', folio: 'P187' };
  expect(filterCfdis([text, rep], 'ALL', 'ALL', 'P187', 'ALL', '2025-12')).toEqual([text, rep]);
  expect(filterCfdis([full], 'ALL', 'P', 'P-187', 'ALL', '2025-12')).toEqual([full]);
});

test('Desde la búsqueda anual se abre el mes del depósito en consulta, sin mutar el periodo de la empresa', () => {
  const client = fiscalClient();
  client.setQueryData(['cfdis', company.id], [rep]);
  const states = exercise(useVistaBoveda, [
    s => { s.setTab('EMITIDO'); s.setTipoFilter('P'); s.setSearchQuery('P187'); },
    s => { expect(s.filteredCfdis).toEqual([]); s.setPeriodScope('ALL'); },
    s => { expect(s.filteredCfdis).toEqual([rep]); s.toggleSelectOne(rep.id); },
    s => {
      expect(s.selectedCfdiIds.size).toBe(1);
      s.consultaPago.verMesPago(rep)!.abrir();
    },
    s => {
      expect(s).toMatchObject({ currentPeriod: 8, currentYear: 2025, periodScope: 'CURRENT',
        tab: 'EMITIDO', tipoFilter: 'P', searchQuery: 'P187', isReadOnlyClient: true });
      expect(s.selectedCfdiIds.size).toBe(0);
      expect(s.activeCompany?.currentPeriod).toBe(10);
      expect(s.filteredCfdis).toEqual([rep]);
      expect(s.consultaPago.verMesPago(rep)).toBeUndefined();
      void s.openContabilizarModal(rep);
    },
    s => {
      expect(s.contabilizarCfdi).toBeNull();
      s.setPeriodScope('CURRENT');
    }
  ], client);
  const html = render(<VistaBoveda {...states[1]!} />);
  expect(html).toContain('Buscar en todo 2025');
  const table = controls(VistaBoveda(states[2]!), CfdiTable)[0]!;
  const state = screenState(() => useTablaCfdi(table));
  const row = { index: 0, start: 0, end: 72, size: 72, key: 0, lane: 0 };
  expect(render(<TablaCfdiContenido {...state} virtualRows={[row]} />)).toContain('Ver agosto, mes de pago de P-187');
  const preview = render(<VistaBoveda {...states[4]!} />);
  expect(preview).toContain('Agosto 2025 · Solo consulta');
  expect(preview).toContain('Volver al periodo activo P10');
  expect(states[6]).toMatchObject({ currentPeriod: 10, periodScope: 'CURRENT', searchQuery: 'P187', filteredCfdis: [] });
});

test('No se ofrece un salto a otra empresa, a otro ejercicio ni a fechas de pago incompletas', () => {
  const states = exercise(useVistaBoveda, [s => s.setPeriodScope('ALL')]);
  const { verMesPago } = states[1]!.consultaPago;
  for (const fechaPago of ['2026-08-14', '2025-02-30', '2025-03', null]) {
    expect(verMesPago({ ...rep, fechaPago })).toBeUndefined();
  }
  expect(verMesPago({ ...rep, companyId: 'otra' })).toBeUndefined();
  expect(verMesPago({ ...rep, tipoComprobante: 'N' })).toBeUndefined();
  expect(verMesPago({ ...rep, fechaPago: '2025-08-01T00:00:00' })?.mes).toBe('agosto');
});
