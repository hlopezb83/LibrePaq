import { expect, mock, spyOn, test } from 'bun:test';
import { reportData } from './reportes-escenarios';
import { exercise } from './fiscal-bancos-transiciones';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { localApiClient } from '../src/lib/api-client';
import { usePolizasMutations } from '../src/views/polizas/usePolizasMutations';

const { common:{company}, current, client, polizas, bank } = reportData();
const accounts = current.trialBalance;
const expense = accounts.find(a=>a.isAffectable && a.code.startsWith('601'))!;
const pol = polizas.find(p=>p.periodo===10)!;
const base = { accountId:expense.id,referencia:'01',concepto:'Flete',cargo:100.04,abono:0 };
const other = { ...base, accountId:bank.id,cargo:0,abono:100.04 };

function context() {
  const events:string[] = [];
  const actions = (edit:boolean) => exercise(()=>usePolizasMutations({
    activeCompanyId:company.id,currentYear:2026,currentPeriod:10,isPeriodLocked:false,
    editingPolizaId:edit?pol.id:null,editingPolizaPeriodo:edit?10:null,
    tipo:'DIARIO',fecha:'2026-10-07',concepto:'Flete',cfdiUuid:'',polizas,
    movements:[base,other],accounts,setFormError:()=>{},setConfirmDeleteId:()=>events.push('baja'),
    onSaveSuccess:()=>events.push('guardada'),onPedimentoSuccess:()=>events.push('pedimento'),
  }),[],client())[0]!;
  const create = mock<typeof localApiClient.createPoliza>().mockResolvedValue(pol);
  const update = mock<typeof localApiClient.updatePoliza>().mockResolvedValue({updated:true});
  const remove = mock<typeof localApiClient.deletePoliza>().mockResolvedValue({deleted:true});
  const close = mock<typeof localApiClient.closeYearPoliza>().mockResolvedValue({closed:true,polizaId:'c',utilidadTraspasada:10});
  const mocks = [supabaseCloudApi,localApiClient].flatMap(api=>[
    spyOn(api,'createPoliza').mockImplementation(create),
    spyOn(api,'updatePoliza').mockImplementation(update),
    spyOn(api,'deletePoliza').mockImplementation(remove),
    spyOn(api,'closeYearPoliza').mockImplementation(close),
  ]);
  return { create, update, remove, close, events, actions, restore:()=>mocks.forEach(m=>m.mockRestore()) };
}

test('Alta, actualización, baja, pedimento y cierre conservan el alcance de la empresa', async () => {
  const api = context();
  try {
    const s = api.actions(false);
    await s.savePolizaMutation.mutateAsync();
    await api.actions(true).savePolizaMutation.mutateAsync();
    await s.deletePolizaMutation.mutateAsync(pol.id);
    await s.createPedimentoMutation.mutateAsync({
      tipo:'DIARIO',fecha:'2026-10-07',concepto:'Aduana',movements:[
        {accountCode:expense.code,concepto:'Impuesto',cargo:10,abono:0},
        {accountCode:bank.code,concepto:'Banco',cargo:0,abono:10},
      ],
    });
    await s.closeYearMutation.mutateAsync();
    expect(api.create.mock.calls.map(([p])=>p.companyId)).toEqual([company.id,company.id]);
    expect(api.create.mock.calls[0]?.[0]).toMatchObject({
      companyId:company.id,fecha:'2026-10-07',concepto:'Flete',movements:[base,other]
    });
    expect(api.update.mock.calls[0]?.[0]).toBe(pol.id);
    expect(api.close.mock.calls[0]).toEqual([company.id,2026]);
    expect(api.events).toEqual(['guardada','guardada','baja','pedimento']);
  } finally { api.restore(); }
});

for (const action of ['edición','baja','cierre']) {
  test('El formulario no debe confirmar un resultado negativo de ' + action,async ()=>{
    const api = context();
    try {
      const s = api.actions(true);
      api.update.mockResolvedValueOnce({updated:false});
      api.remove.mockResolvedValueOnce({deleted:false});
      api.close.mockResolvedValueOnce({closed:false,polizaId:'',utilidadTraspasada:0});
      const result = action==='edición' ? s.savePolizaMutation.mutateAsync()
        : action==='baja' ? s.deletePolizaMutation.mutateAsync(pol.id)
        : s.closeYearMutation.mutateAsync();
      await expect(result).rejects.toThrow(/confirm/i);
      expect(api.events).toEqual([]);
    } finally { api.restore(); }
  });
}
