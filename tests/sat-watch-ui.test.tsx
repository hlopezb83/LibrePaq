import { expect, spyOn, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { CfdiAlertsBanners } from '../src/views/cfdi/CfdiAlertsBanners';
import { supabase } from '../src/lib/supabase';
import { upsertPeriodLockRecord } from '../src/lib/supabase/supabase-fiscal-assets-helpers';

test('la Bóveda advierte al contador antes de revertir cobros', () => {
  let reversed = false;
  const props = {
    currentPeriod: 11, currentYear: 2026, isReadOnlyClient: false, isPeriodLocked: false,
    cancelledWithPolizaCount: 8, onReverseCancelledPoliza: () => { reversed = true; },
    onLocateCancelled: () => {}, onDismissSatBatchAlert: () => {}, onDismissBatchPartialAlert: () => {},
    batchPartialAlert: null
  };
  const banner = renderToStaticMarkup(<CfdiAlertsBanners {...props} satBatchAlert={null}/>);
  expect(banner).toContain('8 CFDI');
  expect(banner).toContain('comprueba el cobro');
  const checked = renderToStaticMarkup(<CfdiAlertsBanners {...props}
    satBatchAlert={{ checkedCount: 8, cancelledWithPolizaCount: 8, alerts: [] }} />);
  expect(checked).toContain('Concilia los movimientos bancarios');
  expect(reversed).toBe(false);
});

test('el cierre solicita la verificación, informa trabajos pendientes y conserva el periodo abierto ante fallos', async () => {
  if (!supabase) return;
  const input = { companyId:'qa', ejercicio:2026, periodo:11, isLocked:true };
  const rpc = spyOn(supabase,'rpc');
  const from = spyOn(supabase,'from').mockImplementation(() => { throw Error('escritura no esperada'); });
  try {
    rpc.mockResolvedValue({ data:7, error:null } as never);
    await expect(upsertPeriodLockRecord(input)).rejects.toThrow('7 CFDI en revisión');
    expect(rpc).toHaveBeenCalledWith('sat_prepare_close',{p_company:'qa',p_year:2026,p_month:11});
    rpc.mockResolvedValue({ data:null, error:{ message:'Sin conexión' } } as never);
    await expect(upsertPeriodLockRecord(input)).rejects.toThrow('Sin conexión');
    expect(from).not.toHaveBeenCalled();
  } finally { rpc.mockRestore(); from.mockRestore(); }
});
