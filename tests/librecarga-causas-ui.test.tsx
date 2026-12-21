import { expect, spyOn, test } from 'bun:test';
import * as tq from '@tanstack/react-query';
import { Children, isValidElement, type ReactNode } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { Button } from '../src/components/ui';
import { groupByCause } from '../src/lib/librecarga/causas';
import { revisionKey } from '../src/lib/librecarga/pendientes';
import { Workspace } from '../src/views/LibreCargaView';
import { PorCausa } from '../src/views/librecarga/PorCausa';
import { Equivalencias } from '../src/views/librecarga/Configuracion';
import { Soporte, originLink } from '../src/views/librecarga/Soporte';
import { Pager } from '../src/views/librecarga/comun';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';
import { company, context, day, event } from './librecarga-fixtures';

const firm = { id: company, name: 'Empresa', rfc: 'AAA010101AAA', regimenFiscal: '601', codigoPostal: '01000',
  maskFormat: '', currentYear: 2026, currentPeriod: 12, createdAt: day };
const client = () => new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });

function button(text: string) {
  return (tree: ReactNode) => {
    const action = controls(tree, Button).find(b => Children.toArray(b.children).join('') === text);
    expect(action?.onClick).toBeDefined();
    expect(action?.disabled).not.toBe(true);
    action!.onClick!({} as React.MouseEvent<HTMLButtonElement>);
  };
}
function filter(tree: ReactNode, value: string) {
  Children.forEach(tree, child => {
    if (!isValidElement<{ children?: ReactNode; onChange?: (e: { target: { value: string } }) => void }>(child)) return;
    if (child.type === 'input') child.props.onChange!({ target: { value } });
    else filter(child.props.children, value);
  });
}

test('sólo la empresa conectada accede al diagnóstico desde el panel', () => {
  const q = client();
  const view = <Workspace company={firm} manage={false} />;
  expect(render(view, false, q)).not.toContain('Por causa');
  q.setQueryData(['lc', company, 'link'], { active: true });
  const steps = exercise(() => Workspace({ company: firm, manage: false }), [button('Por causa')], q);
  expect(controls(steps.at(-1), PorCausa)).toHaveLength(1);
  expect(render(steps.at(-1), false, client())).toContain('Cotejando todas las páginas');
});

test('ver ejemplo y afectados, paginar, filtrar y excluir nunca aprueba en lote', () => {
  const q = client(), c = context();
  const docs = Array.from({ length: 27 }, (_, i) => ({
    ...event('accrual_cost', { reference: 'F-' + (i+1) }), id: 'evt-' + (i+1),
  }));
  c.mappings = c.mappings.filter(m => m.key !== 'role:accrual_cost');
  q.setQueryData(['lc',company,'causes'], groupByCause(company, docs.map(d => ({ ...d, ...d.data })), c));
  const steps = exercise(() => PorCausa({ company: firm }), [
    button('Revisar ejemplo'), button('Volver a las causas'), button('Ver afectados'),
    tree => controls(tree, Pager)[0]!.change(1), button('Revisar caso'), button('Excluir de revisión'),
    button('Excepciones (1)'), button('Reincorporar'), button('Volver a las causas'), button('Ver afectados'),
    tree => filter(tree, 'f-27'), button('Corregir equivalencias'), button('Cerrar equivalencias'),
  ], q);
  const html = (i: number) => render(steps[i], false, client());
  expect(html(0)).toContain('27 por revisar');
  expect(html(1)).toContain('Detalle de F-1');
  const selected = client();
  selected.setQueryData(['lc',company,'case',revisionKey(docs[0]!)],docs[0]);
  const detail = render(steps[1], false, selected);
  expect(detail).toContain('Previsualizar contabilización');
  expect(detail).not.toContain('Aprobar propuesta');
  expect(html(3)).toContain('Página 1 de 2');
  expect(html(3)).not.toContain('F-26');
  expect(html(4)).toContain('Página 2 de 2');
  expect(html(5)).toContain('Detalle de F-26');
  expect(html(6)).toContain('26 de 26 casos');
  expect(html(7)).toContain('Reincorporar');
  expect(html(7)).not.toContain('Revisar caso');
  expect(html(8)).toContain('0 de 0 casos');
  expect(html(9)).toContain('27 por revisar');
  expect(html(11)).toContain('1 de 27 casos');
  expect(html(12)).toContain('value="role:accrual_cost"');
  expect(html(13)).not.toContain('Guardar equivalencia');
  for (const i of [0,3,4,6,7,8,10,11,12,13]) {
    expect(html(i)).not.toMatch(/Rechazar propuesta|Aprobar propuesta|Previsualizar contabilización/);
  }
});

test('guardar cierra el editor y mantiene el acuse, la clave y el recuento al recalcular el grupo', () => {
  const q = client(), c = context(), key = 'role:accrual_cost';
  const doc = event('accrual_cost'), rows = [{...doc,...doc.data}];
  const query = ['lc',company,'causes'];
  q.setQueryData(query, groupByCause(company, rows, { ...c, mappings: c.mappings.filter(m => m.key !== key) }));
  const steps = exercise(() => PorCausa({ company: firm }), [
    button('Ver afectados'), button('Corregir equivalencias'),
    tree => {
      const editor = controls(tree, Equivalencias)[0]!;
      expect(editor.initialKey).toBe(key);
      editor.onSaved!(key);
      q.setQueryData(query, groupByCause(company, rows, c));
    },
    button('Volver a las causas'),
  ], q);
  const done = render(steps[3], false, client());
  for (const text of ['Equivalencia actualizada.',key,'Recalcular causas','0 conservan esta causa','1 pasaron a otra revisión']) {
    expect(done).toContain(text);
  }
  expect(done).not.toContain('Guardar equivalencia');
  expect(render(steps[4], false, client())).not.toContain('Equivalencia actualizada.');
});

test('la confirmación se envía al padre sólo tras un guardado correcto y sigue disponible en configuración', () => {
  const original = tq.useMutation, callbacks: (() => void)[] = [];
  const spy = spyOn(tq, 'useMutation').mockImplementation(((options: tq.UseMutationOptions<unknown, Error, unknown>) => {
    if (options.onSuccess) callbacks.push(() => options.onSuccess?.(null, false, undefined, {} as tq.MutationFunctionContext));
    return original(options);
  }) as typeof tq.useMutation);
  const saved: string[] = [];
  try {
    for (const nested of [true,false]) {
      callbacks.length = 0;
      const steps = exercise(() => Equivalencias({ company, initialKey: 'role:accrual_cost',
        onSaved: nested ? key => saved.push(key) : undefined }), [() => callbacks.at(-1)!()], client());
      const markup = render(steps[1], false, client());
      expect(markup.includes('Equivalencia actualizada.')).toBe(!nested);
    }
  } finally { spy.mockRestore(); }
  expect(saved).toEqual(['role:accrual_cost']);
});

test('los enlaces usan el identificador de evento y los ensayos sólo enlazan al origen local', () => {
  expect(originLink('x y','lp.localhost','http://lc.localhost:58531/path'))
    .toBe('http://lc.localhost:58531/contabilidad/librepaq?evento=x%20y');
  expect(originLink('x','localhost','https://librecarga.com')).toBeUndefined();
  expect(originLink('x','localhost','no-url')).toBeUndefined();
  expect(originLink('x','librepaq.com','http://lc.localhost:58531'))
    .toBe('https://librecarga.com/contabilidad/librepaq?evento=x');
});

test('soporte, expediente y póliza original se leen en el contexto de la empresa', () => {
  const p = { ...event('accrual_income', { xml: '<CFDI/>', commissions: [{ source:'origen',amount:116 }] }),
    previous_poliza_id: 'pol' };
  const views = exercise(() => Soporte({ p }), [button('Ver soporte'),button('Ver póliza'),button('Ver póliza')]);
  const evidence = render(views[1], false, client());
  expect(evidence).toContain('Expediente E1');
  expect(evidence).toContain('Comisión origen');
  expect(evidence).toContain('&lt;CFDI/&gt;');
  expect(evidence).not.toContain('<CFDI/>');
  const q = client();
  q.setQueryData(['lc','otra','original','pol'], { pol:{ folio:999 }, rows:[] });
  expect(render(views[2], false, q)).toContain('Cargando póliza');
  q.setQueryData(['lc',company,'original','pol'], {
    pol:{ tipo:'DIARIO', folio:481, fecha:day },
    rows:[{ account_code:'101', account_name:'Cuenta', referencia:'folio', cargo:116, abono:0 }],
  });
  const journal = render(views[2], false, q);
  expect(journal).toContain('folio 481');
  expect(journal).toContain('Cuenta');
  expect(journal).not.toContain('999');
  expect(render(views[3], false, client())).not.toContain('Desglose de póliza');
});
