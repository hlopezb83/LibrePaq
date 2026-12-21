import { expect, test } from 'bun:test';
import { Children } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { Button } from '../src/components/ui';
import { accrualIssue } from '../src/lib/librecarga/devengos';
import { buildLibreCargaProposal } from '../src/lib/librecarga/propuesta';
import type { Proposal } from '../src/lib/librecarga/types';
import { originLink, shipmentLink, Soporte } from '../src/views/librecarga/Soporte';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { context, day, event, uuid } from './librecarga-fixtures';

function support(p: Proposal) {
  const cache = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  const views = exercise(() => Soporte({ p }), [(tree) => {
    const b = controls(tree, Button).find(c => Children.toArray(c.children).join('') === 'Ver soporte');
    b!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  }], cache);
  return render(views[1], false, cache);
}

test('el expediente sólo se abre en un origen verificado y con identificador de embarque válido', () => {
  const base = originLink('ev', 'lp.localhost', 'http://lc.localhost:53801/path');
  expect(shipmentLink(base, uuid)).toBe('http://lc.localhost:53801/embarques/' + uuid + '?tab=conciliacion');
  expect(shipmentLink(base, '../cuentas')).toBeUndefined();
  expect(shipmentLink(originLink('ev', 'lp.test'), uuid)).toBeUndefined();
  expect(shipmentLink(originLink('ev', '127.0.0.1', 'https://librecarga.com'), uuid)).toBeUndefined();
  expect(shipmentLink(originLink('ev', 'www.librepaq.com'), uuid)).toBe('https://librecarga.com/embarques/' + uuid + '?tab=conciliacion');
});

test('el soporte de un saldo parcial o revertido no presenta el original como devengo vigente', () => {
  const p = event('accrual_income', { amount: 25, originalAmount: 100, coveredAmount: 75, coveredOn: day });
  const view = support(p);
  expect(view).toContain('Pendiente');
  expect(view).toContain('Facturado');
  const reversal = { ...p, previous_poliza_id: 'anterior', data: { ...p.data, state: 'cancelled' as const, cancelledOn: day } };
  expect(support(reversal)).toContain('Revisar reversión');
  expect(support(reversal)).not.toContain('Pendiente');
  expect(support({ ...reversal, status: 'approved', poliza_id: 'reversa' })).toContain('Reversión registrada');
  expect(support(event('commission', { amount: 0, state: 'excluded' }))).toContain('Sin propuesta contable');
});

test('bloquea una fecha de cobertura sin cobertura, una paridad no finita y un cobro sin identidad válida', () => {
  for (const p of [event('accrual_cost', { coveredOn: day }), event('accrual_income', { currency: 'USD', rate: Infinity }),
    event('commission', { paymentId: 'inválido' })]) {
    expect(accrualIssue(p.kind, p.source, p.data)).toBeTruthy();
    expect(() => buildLibreCargaProposal(p, context())).toThrow();
    expect(support(p)).toContain('role="alert"');
  }
  expect(support(event('commission', { paymentId: uuid }))).toContain('Cobro ' + uuid);
});
