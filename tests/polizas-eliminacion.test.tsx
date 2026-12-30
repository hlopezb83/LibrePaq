import { expect, mock, spyOn, test } from 'bun:test';
import { toast } from 'sonner';
import * as notifications from '../src/context/ToastContext';
import { useNotificaciones } from '../src/context/useNotificaciones';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { usePolizasMutations, type UsePolizasMutationsParams } from '../src/views/polizas/usePolizasMutations';
import { conPantalla } from './piloto-dom';

function Eliminar(props: Partial<UsePolizasMutationsParams>) {
  const { deletePolizaMutation } = usePolizasMutations({
    activeCompanyId: 'demo', currentYear: 2026, currentPeriod: 10,
    isPeriodLocked: false, editingPolizaId: null,
    tipo: 'EGRESO', fecha: '2026-09-25', concepto: 'Compra', cfdiUuid: '',
    movements: [], accounts: [], setFormError: () => {}, setConfirmDeleteId: () => {},
    polizas: [{
      id: 'compra', companyId: 'demo', tipo: 'EGRESO', folio: 31, concepto: 'Compra',
      ejercicio: 2026, periodo: 9, fecha: '2026-09-25', origin: 'ADD_AUTO', cfdiUuid: null,
      totalCargos: 1160, totalAbonos: 1160, isBalanced: true, movements: [],
      createdAt: '2026-09-25T12:00:00Z'
    }],
    ...props
  });
  return <button onClick={() => deletePolizaMutation.mutate('compra')}>Eliminar</button>;
}

test('Baja de póliza evita envíos simultáneos, permite reintentar y exige confirmación antes de cerrar', async () => {
  const pending = Promise.withResolvers<{ deleted: boolean }>();
  const remove = mock(async (_id: string) => ({ deleted: true }))
    .mockImplementationOnce(() => pending.promise)
    .mockResolvedValueOnce({ deleted: false });
  const close = mock((_id: string | null) => {});
  const notice = spyOn(notifications, 'useToast').mockImplementation(useNotificaciones);
  const failure = spyOn(toast, 'error').mockReturnValue(1);
  const success = spyOn(toast, 'success').mockReturnValue(2);
  const api = [localApiClient, supabaseCloudApi].map(client => spyOn(client, 'deletePoliza').mockImplementation(remove));
  try {
    await conPantalla(async p => {
      await p.render(<Eliminar setConfirmDeleteId={close} />);
      const button = p.root.querySelector('button')!;
      p.client.setQueryDefaults(['polizas'], { gcTime: Infinity });
      p.client.setQueryData(['polizas', 'demo'], ['compra']);
      p.client.setQueryData(['polizas', 'otra'], ['otra']);
      const stale = (company: string) => p.client.getQueryState(['polizas', company])?.isInvalidated;
      await p.click(button);
      await p.click(button);
      expect(remove.mock.calls).toEqual([['compra']]);
      expect(success).not.toHaveBeenCalled();
      pending.reject(Error('Error de prueba'));
      await p.esperar(() => failure.mock.calls.length === 1);
      await p.click(button);
      await p.esperar(() => failure.mock.calls.length === 2);
      expect(remove).toHaveBeenCalledTimes(2);
      expect(success).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();
      expect(stale('demo')).toBe(false);
      await p.click(button);
      await p.esperar(() => success.mock.calls.length === 1);
      expect(success.mock.calls[0]?.[0]).toBe('Póliza Eliminada');
      expect(remove.mock.calls).toEqual([['compra'], ['compra'], ['compra']]);
      expect(close.mock.calls).toEqual([[null]]);
      expect(stale('demo')).toBe(true);
      expect(stale('otra')).toBe(false);
    });
  } finally {
    for (const spy of [...api, notice, failure, success]) spy.mockRestore();
  }
});

test('Solo lectura y periodos cerrados impiden la baja incluso al consultar todo el ejercicio', async () => {
  const notice = spyOn(notifications, 'useToast').mockImplementation(useNotificaciones);
  const failure = spyOn(toast, 'error').mockReturnValue(1);
  const api = [localApiClient, supabaseCloudApi].map(client => spyOn(client, 'deletePoliza').mockResolvedValue({ deleted: true }));
  try {
    await conPantalla(async p => {
      const cases: Partial<UsePolizasMutationsParams>[] = [
        { isReadOnlyClient: true }, { isPeriodLocked: true }, { periodScope: 'YTD', periodLocksMap: { 9: true } }
      ];
      for (const [index, props] of cases.entries()) {
        await p.render(<Eliminar {...props} />);
        await p.click(p.root.querySelector('button')!);
        await p.esperar(() => failure.mock.calls.length === index + 1);
        expect(failure.mock.calls[index]?.[0]).toBe('Error al eliminar póliza');
        for (const spy of api) expect(spy).not.toHaveBeenCalled();
      }
    });
  } finally {
    for (const spy of [...api, notice, failure]) spy.mockRestore();
  }
});
