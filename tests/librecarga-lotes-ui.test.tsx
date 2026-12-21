import { expect, spyOn, test } from 'bun:test';
import { Children, isValidElement, type ReactNode } from 'react';
import * as tq from '@tanstack/react-query';
import { Button, ModalShell } from '../src/components/ui';
import { groupByCause } from '../src/lib/librecarga/causas';
import type { BatchPreview } from '../src/lib/librecarga/lotes';
import type { Pending } from '../src/lib/librecarga/pendientes';
import { buildLibreCargaProposal } from '../src/lib/librecarga/propuesta';
import { PorCausa } from '../src/views/librecarga/PorCausa';
import { ConfirmarLote, inspectBatch } from '../src/views/librecarga/ConfirmarLote';
import { Pager } from '../src/views/librecarga/comun';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { company, context, day, event } from './librecarga-fixtures';

const firm = { id: company, name: 'Empresa', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '01000',
  maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day };
function row(n: number, props: Partial<Pending> = {}): Pending {
  const doc = event('accrual_cost', { reference: 'F-' + n });
  const source = 'a0000000-0000-4000-8000-' + String(n).padStart(12,'0');
  return { ...doc, ...doc.data, id: 'evt-' + n, source, support: source, ...props };
}
function client(rows: Pending[] = []) {
  const qc = new tq.QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  qc.setQueryData(['lc',company,'causes'], groupByCause(company, rows, context()));
  return qc;
}
function action(tree: ReactNode, title: string) {
  return controls(tree, Button).find(b => Children.toArray(b.children).join('') === title);
}
function click(title: string) {
  return (tree: ReactNode) => {
    const button = action(tree, title);
    expect(button?.disabled).not.toBe(true);
    expect(button?.onClick).toBeDefined();
    button!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  };
}
function checkboxes(tree: ReactNode) {
  const fields: React.InputHTMLAttributes<HTMLInputElement>[] = [];
  Children.forEach(tree, child => {
    if (!isValidElement<React.InputHTMLAttributes<HTMLInputElement>>(child)) return;
    if (child.type === 'input' && child.props.type === 'checkbox') fields.push(child.props);
    else fields.push(...checkboxes(child.props.children));
  });
  return fields;
}
function pick(i: number) {
  return (tree: ReactNode) => {
    const field = checkboxes(tree)[i]!;
    expect(field.disabled).not.toBe(true);
    field.onChange!({ target: { checked: !field.checked } } as React.ChangeEvent<HTMLInputElement>);
  };
}
const start = [click('Ver afectados'), click('Seleccionar lote')];
const selection = (tree: ReactNode) => controls(tree, ConfirmarLote)[0]!;
test('la selección es manual, conserva páginas y excluye las excepciones y otras empresas', () => {
  const docs = Array.from({ length: 27 }, (_, i) => row(i));
  const q = client([...docs, row(28, { company_id: 'otra' })]);
  const steps = exercise(() => PorCausa({ company: firm }), [
    start[0]!, click('Excluir de revisión'), start[1]!, pick(0),
    tree => controls(tree, Pager)[0]!.change(1), pick(0),
    tree => selection(tree).approved(2),
  ], q);
  expect(selection(steps[3]).rows).toEqual([]);
  expect(selection(steps[6]).rows.map(r => r.id)).toEqual(['evt-1','evt-26']);
  expect(render(steps[6], false, client())).not.toContain('Revisar caso');
  expect(render(steps[7], false, client())).toContain('Se registraron 2 pólizas');
  expect(selection(steps[7])).toBeUndefined();
});
test('separa mes, divisa y correcciones, respeta el tope y quita selección al cambiar la versión', () => {
  const rows = [row(0), row(1,{ currency: 'USD',rate: 18 }), row(2,{ date: '2026-11-03' }),
    row(3,{ previous_poliza_id:'prev' }), ...Array.from({ length: 20 }, (_,i) => row(i+4))];
  const q = client(rows);
  const steps = exercise(() => PorCausa({ company: firm }), [...start, pick(0),
    ...Array.from({ length: 19 }, (_,i) => pick(i+4)),
    () => q.setQueryData(['lc',company,'causes'], groupByCause(company,[row(0,{ version: 2 }), row(4)],context()),
      { updatedAt: Date.now()+100 }),
  ], q);
  const before = steps.at(-2);
  expect(selection(before).rows).toHaveLength(20);
  const fields = checkboxes(before);
  for (const i of [1,2,3,23]) expect(fields[i]!.disabled).toBe(true);
  expect(selection(steps.at(-1))).toBeUndefined();
});
test('sin un par compatible o al revisar excepciones sólo se ofrece la revisión individual', () => {
  const q = client([row(1),row(2,{ date: '2026-11-03' })]);
  const steps = exercise(() => PorCausa({ company: firm }), [
    click('Ver afectados'), click('Excluir de revisión'), click('Excepciones (1)'),
  ], q);
  for (const step of steps) expect(action(step, 'Seleccionar lote')).toBeUndefined();
});
test('las compras requieren el cotejo del proveedor y las PUE quedan en revisión individual', () => {
  const docs = [1,2,3].map(n => row(n, { kind:'purchase', method:n === 3 ? 'PUE' : 'PPD' }));
  const steps = exercise(() => PorCausa({ company: firm }), start, client(docs));
  const selectionView = steps.at(-1);
  expect(checkboxes(selectionView).map(f => f.disabled)).toEqual([false,false,true]);
  const html = render(selectionView,false,client());
  expect(html).toContain('mismo proveedor');
  expect(html).toContain('misma regla');
});
function batch(): BatchPreview {
  const items = [1,2].map(n => {
    const doc = event('accrual_cost', { amount: 11.01 * n, reference: 'F-' + n });
    const r = row(n, { ...doc.data });
    return { row: r, plan: buildLibreCargaProposal({ ...doc, id: r.id, source:r.source,
      data:{ ...doc.data, support:r.source } }, context()) };
  });
  return { companyId: firm.id, token: 'firma', requestId: 'peticion', items };
}
test('la vista previa rechaza otras empresas, versiones obsoletas, filas repetidas y partidas descuadradas', () => {
  const shown = batch(), rows = shown.items.map(i => i.row);
  expect(inspectBatch(firm,rows,shown)).toMatchObject({ cargo: 33.03, abono: 33.03 });
  expect(() => inspectBatch({ ...firm, id:'otra' },rows,shown)).toThrow('selección');
  expect(() => inspectBatch(firm,[{...rows[0]!, version:3}, rows[1]!],shown)).toThrow('selección');
  expect(() => inspectBatch(firm,rows,{ ...shown, items:[shown.items[0]!,shown.items[0]!] })).toThrow('selección');
  shown.items[0]!.plan.movements[0]!.cargo += 0.01;
  expect(() => inspectBatch(firm,rows,shown)).toThrow();
});
test('exige confirmación, conserva la solicitud ante acuse perdido e invalida sólo la empresa aprobada', () => {
  const shown = batch(), rows = shown.items.map(i => i.row), q = client();
  const review = inspectBatch(firm,rows,shown);
  q.setQueryData(['lc','otra','causes'], []);
  const requests: unknown[] = [], registered: number[] = [];
  let calls = 0, finish: (() => void) | undefined;
  const original = tq.useMutation;
  const spy = spyOn(tq,'useMutation').mockImplementation(((opts: tq.UseMutationOptions<unknown,Error,unknown>) => {
    const state = original(opts);
    if (calls++ % 2 === 0) return { ...state, data:review };
    finish = () => opts.onSuccess?.([{},{}],shown,undefined,{} as tq.MutationFunctionContext);
    return { ...state, isError: requests.length > 0, error: Error('Recupera el acuse'),
      mutate: (value: unknown) => { requests.push(value); opts.onError?.(Error(),value,undefined,{} as tq.MutationFunctionContext); } };
  }) as typeof tq.useMutation);
  try {
    const modal = (tree: ReactNode) => controls(tree, ModalShell)[0]!;
    const steps = exercise(() => ConfirmarLote({ company:firm, rows, approved:n => registered.push(n),
      recalculate: () => {} }), [
      tree => {
        expect(action(modal(tree).footer,'Aprobar lote')?.disabled).toBe(true);
        expect(requests).toHaveLength(0);
        pick(0)(tree);
      },
      tree => click('Aprobar lote')(modal(tree).footer),
      tree => click('Reintentar confirmación')(modal(tree).footer),
      () => {
        finish!();
        expect(q.getQueryState(['lc',company,'causes'])?.isInvalidated).toBe(true);
        expect(q.getQueryState(['lc','otra','causes'])?.isInvalidated).toBe(false);
      },
    ],q);
    const html = render(steps[0], false, client());
    for (const text of ['Confirmar lote','F-1','F-2','Cargo MXN','Abono MXN','Total del lote','33.03','autorizo']) {
      expect(html).toContain(text);
    }
    expect(render(steps[2],false,client())).toContain('Recupera el acuse');
    expect(requests).toHaveLength(2);
    expect(requests.every(value => value === shown)).toBe(true);
    expect(registered).toEqual([2]);
  } finally { spy.mockRestore(); }
});
