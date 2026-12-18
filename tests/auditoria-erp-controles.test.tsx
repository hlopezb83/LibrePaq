import { expect, test, mock } from 'bun:test';
import { isValidElement, type ReactNode } from 'react';
import { withLocalQueries } from './supabase-lecturas-locales';
import { supabaseInventory } from '../src/lib/supabase/supabase-inventory';
import { parseBankStatementCsv } from '../src/shared/csv-bank-parser';
import { base } from './fiscal-bancos-escenarios';
import { screenState, render } from './fiscal-bancos-render';
import { usePanelInventario } from '../src/views/fiscal-bancos/InventarioCostoTab';
import { InventarioCostoContenido } from '../src/views/fiscal-bancos/InventarioCostoContenido';
import { BankCsvMapperModal } from '../src/views/fiscal-bancos/BankCsvMapperModal';

const period = { ejercicio: 2026, periodo: 10, initialInventory: 1000, finalInventory: 100, method: 'ANALITICO' as const };

test('INV-01 el adaptador comprueba el vínculo antes de enviar una modificación', async () => {
  const calls: string[] = [];
  await withLocalQueries((url, init) => {
    calls.push((init?.method ?? 'GET') + ' ' + url.pathname);
    if (url.pathname.endsWith('/period_locks')) return Response.json([]);
    expect(url.searchParams.get('company_id')).toBe('eq.empresa');
    expect(url.searchParams.get('ejercicio')).toBe('eq.2026');
    expect(url.searchParams.get('periodo')).toBe('eq.10');
    return Response.json([{ poliza_id: 'p' }]);
  }, async () => {
    await expect(supabaseInventory.saveInventoryPeriod('empresa', period)).rejects.toThrow(/vinculada/);
    expect(calls).toEqual(['GET /rest/v1/period_locks', 'GET /rest/v1/inventory_periods']);
  });
});

interface Action { children?: ReactNode; disabled?: boolean; onClick?: () => void }
function saveAction(node: ReactNode): Action | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const action = saveAction(child);
      if (action) return action;
    }
  }
  if (!isValidElement<Action>(node)) return;
  if (node.props.children === 'Guardar Inventario') return node.props;
  return saveAction(node.props.children);
}

test('INV-01 el botón y la acción de guardado respetan la póliza vinculada', () => {
  const inventory = screenState(() => usePanelInventario(base));
  const mutate = mock(() => {});
  const data = { ...period, companyId: 'empresa', id: 'inv', purchasesOverride: 0, purchasesFromBalance: 0,
    effectivePurchases: 0, costOfSales: 900, polizaId: 'p' };
  const props = { ...inventory, data, isLocked: false, isError: false, isLoading: false, exceedsAvailable: false,
    saveMutation: { ...inventory.saveMutation, mutate } };
  const button = saveAction(InventarioCostoContenido(props));
  expect(button?.disabled).toBe(true);
  button!.onClick!();
  expect(mutate).not.toHaveBeenCalled();
  const open = saveAction(InventarioCostoContenido({ ...props, data: { ...data, polizaId: null } }));
  expect(open?.disabled).toBe(false);
  open!.onClick!();
  expect(mutate).toHaveBeenCalledTimes(1);
});

test('BAN-05 la vista señala el importe incorrecto antes de importar', () => {
  const html = render(<BankCsvMapperModal isOpen fileName="prueba.csv" fallbackDate="2026-10-01"
    headers={['Fecha','Concepto','Monto']} rows={[['2026-10-01','Pago','12,xx']]}
    initialMapping={{ preset:'AUTO',fechaCol:0,descripcionCol:1,referenciaCol:-1,amountMode:'SIGNED',
      montoCol:2,cargoCol:-1,abonoCol:-1 }} onClose={() => {}} onConfirmImport={() => {}} />);
  expect(html).toContain('Importe bancario inválido en el registro 2');
});

test('BAN-04 y BAN-05 los formatos sin encabezado conservan la comisión y su signo', () => {
  for (const row of ['REF;Servicio;20,50;C', 'REF;Servicio;20,50;0', 'Servicio;20,50;C',
    'REF;Servicio;20,50-', 'Servicio;20,50-']) {
    const result = parseBankStatementCsv('2026-10-01;' + row, '');
    expect(result[0]).toMatchObject({ cargoBanco: 20.5, abonoBanco: 0 });
  }
});
