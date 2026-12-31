import { act } from 'react';
import { expect, spyOn, test } from 'bun:test';
import { useQueryClient } from '@tanstack/react-query';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import { useNominaPayrollSettings } from '../src/views/fiscal-bancos/useNominaPayrollSettings';
import { usePanelNomina } from '../src/views/fiscal-bancos/NominaImssTab';
import { exercise } from './fiscal-bancos-transiciones';
import { SAMPLE_ACCOUNT } from './fiscal-bancos-datos';
import { usePapelDia17 } from '../src/views/fiscal-bancos/usePapelDia17';
import { base } from './fiscal-bancos-escenarios';
import { screenState } from './fiscal-bancos-render';
import { conPantalla } from './piloto-dom';
import { reportData } from './reportes-escenarios';

const { companyId, year, period } = base;
const { polizas, workpaper } = reportData();
const apis = [localApiClient, supabaseCloudApi];

test('Nómina conserva la captura ante una recarga y restablece base y cuotas al cambiar de mes', () => conPantalla(async p => {
  const payroll = { companyId, ejercicio: year, periodo: period, stateCode: 'HID', isnRate: 3,
    imssPatronal: 15, rcv: 2, infonavit: 6 };
  const key = ['payroll-settings', companyId, year];
  p.client.setQueryDefaults(key, { staleTime: Infinity, gcTime: Infinity });
  p.client.setQueryData([...key, period], payroll);
  p.client.setQueryData([...key, 11], { ...payroll, periodo: 11, stateCode: 'CMX', isnRate: 4, rcv: 93 });
  let form: ReturnType<typeof useNominaPayrollSettings>;
  function Editor(props: { mes: number, locked?: boolean }) {
    form = useNominaPayrollSettings({ companyId, year, period: props.mes, defaultBase: 125,
      isLocked: Boolean(props.locked), onNotify() {} });
    return null;
  }
  const writes = apis.map(api => spyOn(api, 'savePayrollPeriodSettings').mockImplementation(async data => data));
  try {
    await p.render(<Editor mes={period} />);
    expect(form!).toMatchObject({ stateCode: 'HID', isnRateInput: '3', isDirty: false });
    await act(async () => { form.setBaseInput('125.00'); form.setRcvInput('2.0'); });
    expect(form!.isDirty).toBe(false);
    await act(async () => {
      form.setBaseInput('5'); form.setIsnRateInput('10.01'); form.setImssInput('-9');
      form.setRcvInput('12.345'); form.setInfonavitInput('');
    });
    await expect(form!.saveSettingsSilently()).rejects.toThrow('entre 0% y 10%');
    await act(async () => { p.client.setQueryData([...key, period], { ...payroll, rcv: 87 }); });
    await p.esperar(() => form.isDirty);
    expect(form!.rcvInput).toBe('12.345');
    await act(async () => { form.handleStateChange('JAL'); });
    expect(form!.isnRateInput).toBe('3');
    const expected = { ...payroll, stateCode: 'JAL', imssPatronal: 0, rcv: 12.345, infonavit: 0 };
    await act(async () => { expect(await form.saveSettingsSilently()).toEqual(expected); });
    expect(p.client.getQueryData([...key, period])).toEqual(expected);
    await p.render(<Editor mes={11} locked />);
    expect(form!).toMatchObject({ stateCode: 'CMX', isnRateInput: '4', rcvInput: '93', baseInput: null, isDirty: false });
    await expect(form!.saveSettingsSilently()).rejects.toThrow('solo lectura');
    expect(writes.flatMap(w => w.mock.calls)).toEqual([[expected]]);
  } finally { for (const w of writes) w.mockRestore(); }
}));

test('Día 17 refresca impuestos del año al guardar y libros de la empresa solo al generar pólizas', async () => {
  const save = apis.map(api => spyOn(api, 'saveTaxParameters').mockResolvedValue(workpaper.parameters));
  const exchange = apis.map(api => spyOn(api, 'generateExchangePoliza').mockResolvedValue(polizas[0]!));
  const provision = apis.map(api => spyOn(api, 'generateTaxProvisionPoliza').mockResolvedValue(polizas[0]!));
  const spies = [...save, ...exchange, ...provision];
  const taxes = [['fiscal-workpaper', companyId, year], ['annual-tax', companyId, year]].map(queryKey => ({ queryKey }));
  const books = ['polizas','accounts','account-ledger','reports','dashboard','auxiliares-diario','sat-xml']
    .map(scope => ({ queryKey: [scope, companyId], refetchType: 'active' }));
  try {
    for (const isPeriodLocked of [true, false]) {
      const { client, panel } = screenState(() => ({ client: useQueryClient(), panel: usePapelDia17({ ...base, isPeriodLocked }) }));
      const refresh = spyOn(client, 'invalidateQueries').mockResolvedValue();
      for (const action of [panel.saveTaxParamsMutation, panel.genExchangePolizaMutation, panel.genTaxProvisionMutation]) {
        refresh.mockClear();
        if (isPeriodLocked) {
          await expect(action.mutateAsync()).rejects.toThrow('bloqueado');
          expect(refresh).not.toHaveBeenCalled();
          for (const s of spies) expect(s).not.toHaveBeenCalled();
        } else {
          await action.mutateAsync();
          expect(refresh.mock.calls.map(([q]) => q)).toEqual(action === panel.saveTaxParamsMutation ? taxes : [...books, ...taxes]);
        }
      }
      refresh.mockRestore();
    }
    expect(save.flatMap(s => s.mock.calls)).toEqual([[expect.objectContaining({ companyId, ejercicio: year, periodo: period })]]);
    for (const group of [provision, exchange]) {
      expect(group.flatMap(s => s.mock.calls)).toEqual([[companyId, year, period]]);
    }
  } finally { for (const s of spies) s.mockRestore(); }
});

test('La provisión SUA e ISN guarda las cuotas antes de las seis partidas y admite reintentar un error', async () => {
  const accounts = ['601-01-007', '601-01-011', '211-01-002', '213-01-004']
    .map(code => ({ ...SAMPLE_ACCOUNT, id: code, code }));
  const [empty, panel] = exercise(() => usePanelNomina({ activeCompanyId: companyId, currentYear: year,
    currentPeriod: period, accounts }), [s => {
    s.setBaseInput('1001.25'); s.setImssInput('70.21'); s.setRcvInput('20'); s.setInfonavitInput('9.99');
  }]);
  expect(empty!.provisionError).toContain('Captura');
  expect(panel!.provision).toMatchObject({ isnEstatal: 40.05, totalSuaPatronal: 100.2, totalCargos: 140.25, totalAbonos: 140.25 });
  const calls: string[] = [];
  let fail = true;
  const settings = apis.map(api => spyOn(api, 'savePayrollPeriodSettings').mockImplementation(async data => {
    calls.push('cuotas');
    return data;
  }));
  const entries = apis.map(api => spyOn(api, 'createPoliza').mockImplementation(async () => {
    calls.push('póliza');
    if (fail) throw Error('rechazada');
    return polizas[0]!;
  }));
  try {
    const submit = () => panel!.createPolizaMutation.mutateAsync({ prov: panel!.provision!, targetCompanyId: companyId });
    await expect(submit()).rejects.toThrow('rechazada');
    fail = false;
    await submit();
    expect(calls).toEqual(['cuotas', 'póliza', 'cuotas', 'póliza']);
    const [request] = entries.flatMap(s => s.mock.calls)[1]!;
    expect(request).toMatchObject({ companyId, fecha: '2025-10-31', tipo: 'DIARIO', ejercicio: year, periodo: period });
    expect(request.movements.map(m => [m.accountId, m.cargo, m.abono])).toEqual([
      ['601-01-007', 70.21, 0], ['601-01-007', 20, 0], ['601-01-007', 9.99, 0],
      ['601-01-011', 40.05, 0], ['211-01-002', 0, 100.2], ['213-01-004', 0, 40.05]
    ]);
  } finally { for (const s of [...entries, ...settings]) s.mockRestore(); }
});
