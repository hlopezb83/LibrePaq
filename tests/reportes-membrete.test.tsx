import { expect, mock, spyOn, test } from 'bun:test';
import * as React from 'react';
import { exercise } from './fiscal-bancos-transiciones';
import { render } from './fiscal-bancos-render';
import { controls } from './fiscal-bancos-elementos';
import { reportData } from './reportes-escenarios';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { localApiClient } from '../src/lib/api-client';
import { operador } from './operador-reportes-datos';
import { conPantalla } from './piloto-dom';
import { useDeliverableBranding } from '../src/views/reportes/deliverables/useDeliverableBranding';
import { useToast } from '../src/context/ToastContext';
import { useMembreteLocal } from '../src/views/reportes/deliverables/useMembreteLocal';
import { DEFAULT_DELIVERABLE_CONFIG, useExecutiveDeliverables } from '../src/views/reportes/deliverables/useExecutiveDeliverables';
import { ControlesEntregables } from '../src/views/reportes/deliverables/ControlesEntregables';
import { DeliverableConfigTab, useConfiguracionDictamen } from '../src/views/reportes/deliverables/DeliverableConfigTab';
import { FirmasDictamen } from '../src/views/reportes/deliverables/FirmasDictamen';
import { InlineConfirm } from '../src/components/ui';

const { common: { company }, client } = reportData();
const opts = { company, year:2026, period:10, isOpen:true, onClose() {} };
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('El dossier anuncia datos pendientes, errores y la selección vacía', () => {
  const [d] = exercise(() => useExecutiveDeliverables(opts), [], client());
  if (!d) throw Error('Sin dossier');
  const view = (changes: Partial<typeof d>) => render(<ControlesEntregables {...opts} d={{ ...d, ...changes }}/>);
  expect(view({ selectedDocsCount:0 })).toContain('Sin documentos seleccionados');
  expect(view({ isErrorData:true })).toContain('No se pudieron calcular');
  expect(view({ activeTab:'DIA17', isErrorFiscal:true })).toContain('No se pudo calcular la Cédula');
  expect(view({ isLoadingData:true })).toContain('impresión');
  expect(view({ activeTab:'CONFIG' })).toContain('Logotipo del Despacho');
});

test('Quitar el logotipo requiere confirmación y no permite la acción en solo lectura', () => {
  const [d] = exercise(() => useExecutiveDeliverables({ ...opts, initialTab:'CONFIG' }), [], client());
  if (!d) throw Error('Sin configuración');
  const tree = ControlesEntregables({ ...opts, d });
  const props = controls(tree, DeliverableConfigTab)[0]!;
  const changes:string[] = [];
  const [editing,confirm] = exercise(() => useConfiguracionDictamen({
    ...props, logoDataUrl: 'data:image/png;base64,YQ==', setLogoDataUrl:val=>changes.push(val),
  }), [s => s.setConfirmRemoveLogo(true)]);
  expect(render(<FirmasDictamen estado={editing!}/>)).toContain('Vista previa del membrete');
  const readonly = render(<FirmasDictamen estado={{...confirm!,isReadOnly:true}}/>);
  expect(readonly).not.toContain('Sí, quitar');
  expect(render(<FirmasDictamen estado={confirm!}/>)).toContain('Sí, quitar');
  expect(changes).toHaveLength(0);
  controls(FirmasDictamen({estado:confirm!}), InlineConfirm)[0]!.onConfirm();
  expect(changes).toEqual(['']);
});

function simulateBranding() {
  const load = mock<typeof localApiClient.loadDeliverableBranding>().mockResolvedValue(DEFAULT_DELIVERABLE_CONFIG);
  const save = mock<typeof localApiClient.saveDeliverableBranding>().mockResolvedValue({savedToCloud:true});
  const spies = [supabaseCloudApi, localApiClient].flatMap(api => [
    spyOn(api, 'loadDeliverableBranding').mockImplementation(load),
    spyOn(api, 'saveDeliverableBranding').mockImplementation(save)
  ]);
  return { load, save, restore: () => { for (const s of spies) s.mockRestore(); } };
}

for (const mode of ['guardar al salir','automático','lectura','error','reintento']) {
  test('Membrete de octubre con guardado ' + mode, () => operador(({ messages }) => conPantalla(async p => {
    const { load, save, restore } = simulateBranding();
    if (mode === 'error') load.mockRejectedValueOnce(Error('Sin conexión'));
    if (mode === 'reintento') save.mockRejectedValueOnce({}).mockRejectedValueOnce({});
    let result: ReturnType<typeof useMembreteLocal>;
    function Editor() {
      result = useMembreteLocal(company, 2026, 10, mode === 'lectura', useToast());
      return null;
    }
    try {
      await p.render(<Editor />);
      expect(load.mock.calls[0]).toEqual([company.id, { organizationId: company.organizationId ?? null, year: 2026, period: 10 }]);
      expect(messages.error).toHaveBeenCalledTimes(mode === 'error' ? 1 : 0);
      const close = result!.flushPendingSave;
      await React.act(async () => { result.updateField('firmName', 'Firma octubre'); });
      expect(result!.cfg.firmName).toBe('Firma octubre');
      if (mode === 'automático' || mode === 'reintento') {
        await new Promise(r => setTimeout(r, 660));
        expect(save).toHaveBeenCalledTimes(1);
      }
      close();
      await tick();
      if (mode === 'reintento') {
        expect(messages.error.mock.calls.map(([msg]) => msg)).toEqual([
          'No se pudo autoguardar el membrete.', 'No se pudo guardar el membrete pendiente.'
        ]);
        expect(result!.isUserDirtyRef.current).toBe(true);
        close();
        await tick();
        expect(save).toHaveBeenCalledTimes(3);
        expect(result!.isUserDirtyRef.current).toBe(false);
        expect(save.mock.calls.every(([, cfg]) => cfg.firmName === 'Firma octubre')).toBe(true);
      } else if (mode === 'lectura') expect(save).not.toHaveBeenCalled();
      else {
        expect(save.mock.calls).toEqual([[company.id, result!.cfg, {
          isReadOnly: false, organizationId: company.organizationId ?? null, year: 2026, period: 10
        }]]);
        expect(result!.isUserDirtyRef.current).toBe(false);
      }
    } finally { restore(); }
  })));
}

test('Aplicar el membrete al despacho cancela el autoguardado y respeta la consulta', () => operador(({ messages }) => conPantalla(async p => {
  const { save, restore } = simulateBranding();
  const pending = Promise.withResolvers<{savedToCloud:boolean}>();
  save.mockReturnValueOnce(pending.promise);
  let form: ReturnType<typeof useDeliverableBranding>;
  function Editor({ locked, org }: { locked: boolean, org?: string }) {
    form = useDeliverableBranding({ ...company, organizationId: org }, locked, 2026, 10);
    return null;
  }
  const show = (locked: boolean, org?: string) => p.render(<Editor locked={locked} org={org}/>);
  try {
    await show(false);
    expect(form!.canSaveAtOrgLevel).toBe(false);
    await form!.handleSaveOrgBranding();
    await show(true, 'despacho');
    expect(form!.canSaveAtOrgLevel).toBe(false);
    await form!.handleSaveOrgBranding();
    await form!.handleSaveBranding();
    expect(save).not.toHaveBeenCalled();
    await show(false, 'despacho');
    expect(form!.canSaveAtOrgLevel).toBe(true);
    await React.act(async () => { form.setFirmName('Firma'); form.setAccountantNotes('Sólo octubre'); });
    let done: Promise<void>;
    await React.act(async () => { done = form.handleSaveOrgBranding(); });
    expect(form!.isSavingOrgBranding).toBe(true);
    expect(form!.isSavingBranding).toBe(false);
    await React.act(async () => { pending.resolve({ savedToCloud:true }); await done; });
    expect(form!.isSavingOrgBranding).toBe(false);
    expect(messages.success.mock.calls[0]![0]).toBe('Membrete aplicado a nivel Despacho y empresa actual');
    await new Promise(r => setTimeout(r, 660));
    expect(save.mock.calls).toEqual([[company.id, { ...DEFAULT_DELIVERABLE_CONFIG, firmName:'Firma', accountantNotes:'Sólo octubre' },
      { isReadOnly:false, organizationId:'despacho', saveAtOrgLevel:true, year:2026, period:10 }]]);
  } finally { restore(); }
})));
