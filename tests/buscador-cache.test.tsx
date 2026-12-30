import { expect, mock, spyOn, test } from 'bun:test';
import { createRef } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { CommandPaletteModal } from '../src/components/command-palette/CommandPaletteModal';
import { invalidateAccountingQueries } from '../src/lib/api-client';
import { palette } from './navegacion-escenarios';
import { conPantalla } from './piloto-dom';

test('El buscador recupera el foco al cancelar y solo cambia al RFC confirmado', () => conPantalla(async p => {
  const change = mock((_id: string) => {});
  const dismiss = mock(() => {});
  const input = createRef<HTMLInputElement>();
  const dialog = createRef<HTMLDialogElement>();
  await p.render(<CommandPaletteModal {...palette} inputRef={input} dialogRef={dialog} query="AAA020202AAA"
    onSelectCompany={change} onClose={dismiss} />);
  const action = (label: string) => {
    const el = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes(label));
    if (!el) throw Error('Falta ' + label);
    return el;
  };
  const focused = () => document.activeElement === input.current;
  await p.esperar(focused);
  for (const confirm of [false, true]) {
    await p.click(action('Segunda organización'));
    await p.esperar(() => document.activeElement?.id === 'cmd-switch-rfc-confirm');
    const button = action('Confirmar y Cambiar Empresa');
    expect(button.disabled).toBe(true);
    expect(change).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    if (confirm) {
      await p.click(document.activeElement!);
      expect(button.disabled).toBe(false);
      await p.click(button);
    } else {
      await p.click(action('Volver'));
      await p.esperar(focused);
    }
  }
  expect(change.mock.calls).toEqual([['comp-2']]);
  expect(dismiss).toHaveBeenCalledTimes(1);
}));

test('Invalidación contable conserva los 30 prefijos activos y solo refresca empresas a petición', () => {
  const client = new QueryClient();
  const refresh = spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
  const scopes = [
    'dashboard', 'accounts', 'account-ledger', 'polizas', 'poliza-preview', 'cfdis', 'reports', 'diot',
    'bank-reconciliation', 'fiel-status', 'sat-requests', 'period-lock', 'third-parties', 'fixed-assets',
    'fiscal-workpaper', 'cxc-cxp', 'sat-xml', 'inventory-cost', 'payroll-settings', 'annual-tax',
    'auxiliares-diario', 'accounting-rules', 'custom-inpc', 'annual-tax-losses', 'business-segments',
    'reports-by-segment', 'poliza-templates', 'cxc-cxp-bank-lines', 'deliverables-bank-recon', 'catalog-replace-eligibility'
  ];
  for (const company of ['demo', undefined]) {
    invalidateAccountingQueries(client, company);
    expect(refresh.mock.calls).toEqual(scopes.map(key => [{
      queryKey: company ? [key, company] : [key], refetchType: 'active'
    }]));
    refresh.mockClear();
  }
  invalidateAccountingQueries(client, ['companies']);
  invalidateAccountingQueries(client, ['polizas'], 'otra');
  invalidateAccountingQueries(client, [], 'demo');
  expect(refresh.mock.calls).toEqual([
    [{ queryKey: ['companies'], refetchType: 'active' }],
    [{ queryKey: ['polizas', 'otra'], refetchType: 'active' }]
  ]);
});
