import { expect, mock, spyOn, test } from 'bun:test';
import * as React from 'react';
import { exercise } from './fiscal-bancos-transiciones';
import { render } from './fiscal-bancos-render';
import { controls } from './fiscal-bancos-elementos';
import { reportData } from './reportes-escenarios';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { localApiClient } from '../src/lib/api-client';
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

for (const mode of ['guardar al salir','automático','lectura','error']) {
  test('Membrete de octubre con guardado ' + mode, async () => {
    const load = mock<typeof localApiClient.loadDeliverableBranding>().mockResolvedValue(DEFAULT_DELIVERABLE_CONFIG);
    const save = mock<typeof localApiClient.saveDeliverableBranding>().mockResolvedValue({savedToCloud:true});
    const mocks = [supabaseCloudApi, localApiClient].flatMap(api => [
      spyOn(api,'loadDeliverableBranding').mockImplementation(load),
      spyOn(api,'saveDeliverableBranding').mockImplementation(save),
    ]);
    const pending: React.EffectCallback[] = [];
    if (mode === 'error') load.mockRejectedValueOnce(Error('Sin conexión'));
    try {
      const hook = () => {
        const toast = useToast();
        const watch = spyOn(React,'useEffect').mockImplementation(fn=>{ pending.push(fn); });
        try { return useMembreteLocal(company,2026,10,mode === 'lectura',toast); }
        finally { watch.mockRestore(); }
      };
      const [,result] = exercise(hook,[s=>s.updateField('firmName', 'Firma octubre')], client());
      if (!result) throw Error('No se aplicó el cambio');
      expect(result.cfg.firmName).toBe('Firma octubre');
      const close = pending[0]!();
      await tick();
      expect(load.mock.calls[0]?.[0]).toBe(company.id);
      // El último efecto corresponde al cambio efectuado tras cargar el membrete.
      result.isUserDirtyRef.current = true;
      const cancel = pending.at(-1)!();
      if (mode === 'automático') await new Promise(r=>setTimeout(r,660));
      result.flushPendingSave();
      await tick();
      if (typeof cancel === 'function') cancel();
      if (typeof close === 'function') close();
      if (mode === 'lectura') expect(save).not.toHaveBeenCalled();
      else {
        expect(save).toHaveBeenCalledTimes(1);
        const [id, config, period] = save.mock.calls[0]!;
        expect(id).toBe(company.id);
        expect(config.firmName).toBe('Firma octubre');
        expect(period).toMatchObject({year:2026,period:10});
        expect(result.isUserDirtyRef.current).toBe(false);
      }
    } finally { for (const method of mocks) method.mockRestore(); }
  });
}
