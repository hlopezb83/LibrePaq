import { expect, spyOn, test } from 'bun:test';
import { Children, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { createClient } from '@supabase/supabase-js';
import { QueryClient } from '@tanstack/react-query';
import { Button, ModalShell } from '../src/components/ui';
import type { Database } from '../src/lib/database.types';
import type { ClassificationRule } from '../src/lib/librecarga/clasificacion';
import * as rpc from '../src/lib/librecarga/reclasificacion';
import * as catalog from '../src/lib/librecarga/catalogos';
import {
  classificationRules, postDecision, reclassReport, saveRule, type ChangeRule, type Decision, type ReclassRow,
} from '../src/lib/librecarga/reclasificacion';
import { Workspace } from '../src/views/LibreCargaView';
import { Reclasificacion } from '../src/views/librecarga/Reclasificacion';
import { ReglasClasificacion } from '../src/views/librecarga/ReglasClasificacion';
import { FormularioRegla, RecordarClasificacion } from '../src/views/librecarga/RecordarClasificacion';
import { SeleccionAjustes } from '../src/views/librecarga/SeleccionAjustes';
import { ConfirmarAjustes } from '../src/views/librecarga/ConfirmarAjustes';
import { Partidas } from '../src/views/librecarga/Partidas';
import { Pager } from '../src/views/librecarga/comun';
import { SAMPLE_ACCOUNT } from './fiscal-bancos-datos';
import { company } from './fiscal-bancos-escenarios';
import { controls } from './fiscal-bancos-elementos';
import { exercise } from './fiscal-bancos-transiciones';

const co = company.id;
const target = { ...SAMPLE_ACCOUNT, id: 'a1', type: 'COSTOS' as const, code: '501-01-011', name: 'Fletes' };
const expense = { ...target, type: 'GASTOS' as const, code: '601-01-099', id: 'a2', name: 'Otros gastos' };
const rule: ClassificationRule = {
  id: 'r1', version: 3, kind: 'purchase', concept: 'Flete', companyId: co, targetId: target.id,
  category: 'flete_maritimo', rfc: null, segmentId: null, validFrom: '2026-01-01', validTo: null, active: true,
};
const row: ReclassRow = {
  movementId: 'm1', journalId: 'j1', journalType: 'DIARIO', folio: 14, journalDate: '2026-02-01',
  kind: 'purchase', date: '2026-01-30', uuid: 'cfdi-1', concept: 'Flete marítimo', supplier: 'Proveedor A',
  rfc: 'ABC010101ABC', satCode: '78141701', amount: 140.21, mixed: false, segmentId: 's1', currency: 'MXN', rate: 1,
  accountId: 'original', accountCode: '601-01-003', accountName: 'Honorarios', issue: null, fingerprint: 'fp-1',
  lines: [{ description: 'Flete marítimo', amount: 150.21, discount: 10, satCode: '78141701' }],
  adjustmentId: null, targetId: null, adjustmentJournalId: null, reversalJournalId: null, reason: null,
  adjustmentFolio: null, reversalFolio: null, reversalReason: null, cancellationPending: false,
  ruleId: null, ruleVersion: null,
};
const segment = { id: 's1', code: 'MAR', name: 'Marítimo', companyId: co, isActive: true };
const targets = [target, expense];
const base = { company: co, rules: [rule], targets, segments: [segment], accounts: targets };
const reason = 'Factura revisada';
const item = { movementId: 'm1', fingerprint: 'fp-1', reason, targetId: target.id, ruleId: rule.id, ruleVersion: rule.version };
const adjusted: ReclassRow = {
  ...row, issue: 'adjusted', adjustmentId: 'adj-1', adjustmentJournalId: 'j2', reason, targetId: target.id,
  adjustmentFolio: 97, cancellationPending: true,
  ruleId: rule.id, ruleVersion: 3,
};

test('la propuesta nueva muestra concepto, embarque y regla antes de aprobar en tarjetas y tabla', () => {
  const markup = html(<Partidas currency='MXN' reversal={false} shown={{
    poliza: { tipo: 'DIARIO', ejercicio: 2026, periodo: 1, fecha: row.date, concepto: 'Compra', reviewStatus: 'APROBADA' },
    movements: [{
      accountId: target.id, accountCode: target.code, accountName: target.name, cargo: 100, abono: 0,
      concepto: 'Flete marítimo', referencia: 'EMB-44', reclassRule: { id: rule.id, version: 3, targetId: target.id },
    }],
    cfdi: null,
  }} />);
  expect(markup.match(/Flete marítimo · Regla r1 · v3/g)).toHaveLength(2);
  expect(markup.match(/EMB-44/g)).toHaveLength(2);
});

type Field = {
  onChange: (e: { target: { value: string; checked: boolean } }) => void;
  onSubmit: (e: { preventDefault: () => void }) => void;
  disabled?: boolean;
  checked?: boolean;
};
function fields(tree: ReactNode, tag: string): Field[] {
  const result: Field[] = [];
  Children.forEach(tree, child => {
    if (!isValidElement<Field & { children?: ReactNode }>(child)) return;
    if (child.type === tag) result.push(child.props);
    result.push(...fields(child.props.children, tag));
  });
  return result;
}
const change = (tag: string, index: number, value: string, checked = true) => (tree: ReactNode) =>
  fields(tree, tag)[index]!.onChange({ target: { value, checked } });
const submit = (tree: ReactNode) => fields(tree, 'form')[0]!.onSubmit({ preventDefault() {} });
const click = (name: string) => (tree: ReactNode) =>
  controls(tree, Button).find(b => b.children === name)!.onClick!({} as React.MouseEvent<HTMLButtonElement>);

test('recordar una clasificación exige categoría, vigencia y confirmación. Una regla guardada solo se desactiva', async () => {
  const proof: rpc.RuleOrigin = {
    sourceEvent: 'evento', companyId: co, kind: 'purchase', date: '2026-12-04', rfc: 'AAA010101AAA',
    supplier: 'Fletes demo', concept: 'Flete nacional', satCode: '78101800', segmentId: null,
    targetId: target.id, targetName: target.name, targetCode: target.code,
  };
  const savedRule: ClassificationRule = {
    ...rule, kind: 'purchase', rfc: proof.rfc, segmentId: null, targetId: target.id, concept: proof.concept,
    category: 'flete', sourceEvent: proof.sourceEvent, satCode: proof.satCode, active: true, validFrom: proof.date, validTo: null,
  };
  const q = client();
  q.setQueryData(['lc', co, 'rule-origin', proof.sourceEvent], [proof, []]);
  const opened = exercise(() => RecordarClasificacion({ company: co, source: proof.sourceEvent }),
    [click('Recordar clasificación')], q);
  expect(controls(opened[0], FormularioRegla)).toHaveLength(0);
  expect(html(opened[1])).toContain('Verificando el CFDI');
  const save = spyOn(rpc, 'saveRule').mockResolvedValue(savedRule);
  try {
    const again = exercise(() => FormularioRegla({ origin: proof, rules: [savedRule] }),
      [change('select', 0, 'flete'), submit], q);
    expect(html(again[0])).toContain('ya tiene una regla activa');
    expect(controls(again[1], Button)[0]?.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    const done = new Promise<void>(resolve => {
      spyOn(q, 'invalidateQueries').mockImplementation(async opt => {
        if (opt?.queryKey?.[2] === 'reclassification') resolve();
      });
    });
    const views = exercise(() => FormularioRegla({ origin: proof }), [
      submit, change('select', 0, 'seguro'), submit, change('select', 0, 'flete'),
      change('input', 0, '2026-11-01'), submit, change('input', 0, proof.date),
      change('input', 1, '2026-12-31'), submit,
    ], q);
    expect(html(views[2])).toContain('requieren cotejo');
    expect(html(views[5])).toContain('Revisa la vigencia');
    await done;
    expect(save).toHaveBeenCalledTimes(1);
    const payload = save.mock.calls[0]![1];
    expect(payload).toMatchObject({ sourceEvent: proof.sourceEvent, validTo: '2026-12-31', category: 'flete',
      targetId: proof.targetId, concept: proof.concept, satCode: proof.satCode, rfc: proof.rfc });
    expect(payload.id).toBeUndefined();
  } finally { save.mockRestore(); }
  const versions: ChangeRule[] = [];
  exercise(() => ReglasClasificacion({ ...base, rules: [savedRule], year: 2026, save: r => versions.push(r) }),
    [change('select', 0, savedRule.id), submit, click('Desactivar regla de compra')]);
  expect(versions).toEqual([{ ...savedRule, active: false }]);
});

test('la consulta, reglas, aprobación y reversión usan RPC acotadas, con empresa y versión explícitas', async () => {
  const report = { total: 1, journals: 1, rows: [row], rules: [rule] };
  const params = { p_company: co, p_year: 2026, p_month: 0, p_filter: 'all' as const, p_page: 1, p_search: 'CFDI' };
  const responses = {
    lc_reclass_report: report, lc_reclass_rules: [rule], lc_reclass_rule: rule,
    lc_reclass_apply: [{ adjustmentId: 'adj-1', journalId: 'j2', movementId: 'm1' }],
    lc_reclass_reverse: { journalId: 'j3' },
  };
  const seen: unknown[] = [];
  const db = createClient<Database>('http://127.0.0.1:9', 'sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: Object.assign(async (url: RequestInfo | URL, init?: RequestInit) => {
      const rpc = new URL(String(url)).pathname.split('/').at(-1)!;
      const args = JSON.parse(String(init?.body));
      if (args.p_company !== co) return Response.json({ message: args.p_company }, { status: 403 });
      seen.push([rpc, args]);
      return Response.json(responses[rpc as keyof typeof responses]);
    }, { preconnect() {} }) },
  });
  expect(await reclassReport(params, db)).toEqual(report);
  expect(await classificationRules(co, db)).toEqual([rule]);
  expect(await saveRule(co, rule, db)).toEqual(rule);
  expect(await postDecision(co, { items: [item] }, db)).toEqual(responses.lc_reclass_apply);
  expect(await postDecision(co, { adjustment: 'adj-1', reason }, db)).toEqual(responses.lc_reclass_reverse);
  expect(seen).toEqual([
    ['lc_reclass_report', params], ['lc_reclass_rules', { p_company: co }],
    ['lc_reclass_rule', { p_company: co, p_rule: rule }], ['lc_reclass_apply', { p_company: co, p_items: [item] }],
    ['lc_reclass_reverse', { p_company: co, p_adjustment: 'adj-1', p_reason: reason }],
  ]);
  await expect(classificationRules('LC_FORBIDDEN', db)).rejects.toThrow('permisos');
  await expect(postDecision('LC_RECLASS_STALE', { items: [item] }, db)).rejects.toThrow('versión actual');
  await expect(saveRule('detalle interno', rule, db)).rejects.toThrow('No se pudo confirmar');
});

function client() {
  const q = new QueryClient({ defaultOptions: { queries: { enabled: false, retry: false } } });
  q.setQueryData(['lc', co, 'catalog'], { accounts: [...targets, SAMPLE_ACCOUNT], segments: [segment] });
  q.setQueryData(['lc', co, 'link'], { active: true });
  q.setQueryData(['lc', co, 'reclassification', 2026, 0, 'all', 0, ''], { rows: [row], total: 555, journals: 550, rules: [rule] });
  return q;
}
test('pestaña para empresas conectadas, catálogo por empresa y filtros por ejercicio, mes, estado y búsqueda', () => {
  const workspace = () => Workspace({ company, manage: false });
  expect(controls(exercise(workspace, [])[0], Button).map(b => b.children)).not.toContain('Reclasificación');
  const tab = exercise(workspace, [click('Reclasificación')], client())[1];
  expect(controls(tab, Reclasificacion)[0]).toEqual({ company: co, year: company.currentYear });
  const open = (id = co) => Reclasificacion({ company: id, year: 2026 });
  expect(html(exercise(() => open('otra'), [], client())[0])).not.toContain(row.supplier!);
  const q = client();
  q.setQueryData(['lc', co, 'reclassification', 2026, 2, 'adjusted', 0, 'CFDI'], { rows: [adjusted], total: 1, journals: 1, rules: [] });
  const views = exercise(() => open(), [
    tree => controls(tree, Pager)[0]!.change(1),
    change('select', 0, '2'), change('select', 1, 'adjusted'), change('input', 0, ' CFDI '), submit,
  ], q);
  expect(controls(views[0], ReglasClasificacion)[0]!.targets).toEqual(targets);
  expect(html(views[0])).toContain('555 partidas · 550 pólizas');
  expect(html(views.at(-1))).toContain('1 partida · 1 póliza');
  expect(html(views[1])).toContain('Consultando partidas');
  expect(html(views.at(-1))).toContain('Búsqueda «CFDI»');
  expect(html(views.at(-1))).toContain('Revertir ajuste');
  expect(html(views.at(-1))).toContain('CFDI cancelado o con baja pendiente');
  expect(html(views.at(-1))).toContain('Póliza de ajuste · DIARIO 97');
});

test('consultar de nuevo vuelve a obtener las reglas y cuentas de la misma empresa', () => {
  const report = spyOn(rpc, 'reclassReport').mockResolvedValue({ rows: [], rules: [], total: 0, journals: 0 });
  const accounts = spyOn(catalog, 'catalog').mockResolvedValue({ accounts: [], mappings: [], parties: [], segments: [] });
  try {
    exercise(() => Reclasificacion({ company: co, year: 2026 }), [submit], client());
    expect(report).toHaveBeenCalledWith({ p_company: co, p_year: 2026, p_page: 0, p_filter: 'all', p_month: 0, p_search: '' });
    expect(accounts).toHaveBeenCalledWith(co);
  } finally { report.mockRestore(); accounts.mockRestore(); }
});

test('crear regla exige criterio y cuenta, editar conserva versión e identifica periodos y RFC inválidos', () => {
  const saves: ChangeRule[] = [];
  const views = exercise(() => ReglasClasificacion({ ...base, year: 2026, save: r => saves.push(r) }), [
    submit, change('select', 1, 'purchase_credit'), change('input', 0, '2026-03-01'), change('input', 1, '2026-01-01'),
    change('input', 1, ''), change('input', 2, '  Flete  '), change('input', 3, 'AA'),
    change('input', 3, 'abc010101abc'), change('select', 2, segment.id), change('select', 3, 'flete'),
    change('select', 4, expense.id), submit,
    change('select', 0, rule.id), change('input', 4, '', false), submit,
  ]);
  expect(html(views[0])).not.toContain('gastos_terceros');
  expect(html(views[4])).toContain('Verifica la vigencia');
  expect(html(views[7])).toContain('Verifica el RFC');
  expect(saves).toEqual([{
    companyId: co, concept: 'Flete', kind: 'purchase_credit', active: true, rfc: 'ABC010101ABC',
    category: 'flete', segmentId: segment.id, validFrom: '2026-03-01', validTo: null, targetId: expense.id,
  }, { ...rule, active: false }]);
});

test('excluye partidas ambiguas, mixtas, cerradas y honorarios genuinos sin ocultar su soporte', () => {
  const rows: ReclassRow[] = [
    { ...row, movementId: 'mix', issue: 'mixed', mixed: true },
    { ...row, movementId: 'period', issue: 'period' },
    { ...row, movementId: 'divisas', issue: 'fx_trade' },
    { ...row, movementId: 'unknown', lines: [], concept: 'Servicios varios' },
    { ...row, movementId: 'keep', lines: [], concept: 'Honorarios profesionales', satCode: '84111500' },
    { ...adjusted, movementId: 'done', issue: 'period', reversalJournalId: 'reversa', reversalFolio: 98, reversalReason: 'Baja confirmada' },
  ];
  const markup = html(<SeleccionAjustes {...base} rows={rows} approve={() => {}} />);
  for (const phrase of ['desglose contable', 'Periodo cerrado', 'Revisión manual', 'Conservar cuenta', 'Compra o venta de divisas',
    'Póliza de reversión · DIARIO 98', 'Baja confirmada', 'SAT 78141701', 'Descuento 10', 'MAR · Marítimo']) expect(markup).toContain(phrase);
  expect(markup).not.toContain('Seleccionar partida');
  expect(markup).not.toContain('Revertir ajuste');
  expect(html(<SeleccionAjustes {...base} rows={[row]} approve={() => {}} rules={[rule, { ...rule, id: 'r2' }]} />))
    .not.toContain('Seleccionar partida');
});

test('una regla con cuenta o segmento inactivo exige corregir la configuración antes de guardar', () => {
  const save = () => { throw Error('No debe guardar una regla obsoleta.'); };
  const views = exercise(() => ReglasClasificacion({
    ...base, year: 2026, targets: [], rules: [{ ...rule, segmentId: segment.id }],
    segments: [{ ...segment, isActive: false }], save,
  }), [change('select', 0, rule.id), submit]);
  expect(html(views[1])).toContain('Elige un segmento activo');
  expect(html(views[1])).toContain('La cuenta de la regla ya no está disponible');
  expect(controls(views[1], Button)[0]!.disabled).toBe(true);
});

test('elección manual y sugerencia versionada requieren selección explícita y cambio de destino la elimina', () => {
  const manual = { ...row, movementId: 'm2', lines: [], concept: 'Maniobras', amount: 19.79, fingerprint: 'fp-2' };
  const views = exercise(() => SeleccionAjustes({ ...base, rows: [row, manual], approve() {} }), [
    change('select', 0, target.id), change('input', 1, ''), change('input', 0, ''), change('select', 0, expense.id),
    click('Revisar selección'), tree => controls(tree, ConfirmarAjustes)[0]!.close(),
  ]);
  expect(controls(views[0], Button)[0]!.disabled).toBe(true);
  expect(fields(views[0], 'input')[1]!.disabled).toBe(true);
  expect(fields(views[2], 'input')[1]!.checked).toBe(true);
  expect(fields(views[4], 'input')[1]!.checked).toBe(false);
  expect(controls(views[5], ConfirmarAjustes)[0]!.review.lines).toEqual([{ row, target, ruleId: 'r1', ruleVersion: 3 }]);
  expect(controls(views[6], ConfirmarAjustes)).toEqual([]);
});

test('confirmación agrupa por periodo del diario, cuadra centavos y requiere motivo para alta o reversión', () => {
  const posted: Decision[] = [];
  const common = { close() {}, approve: (action: Decision) => posted.push(action) };
  const extra = { ...row, movementId: 'manual', amount: -40.20, fingerprint: 'fp-manual' };
  const lines = [
    { row, target, ruleId: rule.id, ruleVersion: 3 },
    { row: extra, target, ruleId: null, ruleVersion: null },
    { row: { ...extra, movementId: 'marzo', journalDate: '2026-03-02' }, target: expense, ruleId: null, ruleVersion: null },
  ];
  const confirm = (name: string) => (tree: ReactNode) => click(name)(controls(tree, ModalShell)[0]!.footer);
  const approve = confirm('Aprobar ajustes');
  const views = exercise(() => ConfirmarAjustes({ ...common, review: { lines } }), [
    change('textarea', 0, '    mal   '), approve, change('textarea', 0, ' ' + reason + ' '), approve,
  ]);
  const markup = html(views[0]);
  expect(markup).toMatch(/2026-02 · Costos MXN\s100.01 · Gastos -MXN\s100.01/);
  expect(markup).toMatch(/2026-03 · Costos MXN\s0.00 · Gastos MXN\s0.00/);
  expect(markup).toContain('Cargo · 501-01-011');
  expect(markup).toContain('Abono · 501-01-011');
  expect(posted).toEqual([{ items: [
    item, { movementId: 'manual', fingerprint: 'fp-manual', targetId: target.id, reason },
    { movementId: 'marzo', fingerprint: 'fp-manual', targetId: expense.id, reason },
  ] }]);
  const selected = exercise(() => SeleccionAjustes({ ...base, rows: [adjusted], approve() {} }), [click('Revertir ajuste')]);
  const review = controls(selected[1], ConfirmarAjustes)[0]!.review;
  const back = exercise(() => ConfirmarAjustes({ ...common, review }), [
    change('textarea', 0, reason), confirm('Confirmar reversión'),
  ]);
  expect(html(back[0])).toContain('Cargo · 601-01-003');
  expect(html(back[0])).toMatch(/2026-02 · Costos -MXN\s140.21/);
  expect(posted[1]).toEqual({ adjustment: 'adj-1', reason });
});

test('una decisión invalida los datos contables y vuelve a consultar el puente aun si se perdió el acuse', async () => {
  const save = spyOn(rpc, 'saveRule').mockResolvedValue(rule);
  const decision = spyOn(rpc, 'postDecision')
    .mockResolvedValueOnce([{ journalId: 'j2', movementId: row.movementId, adjustmentId: 'adj-1' }])
    .mockResolvedValueOnce({ journalId: 'j3' })
    .mockRejectedValueOnce(Error('sin respuesta'));
  try {
    const actions = [
      (tree: ReactNode) => controls(tree, ReglasClasificacion)[0]!.save(rule),
      (tree: ReactNode) => controls(tree, SeleccionAjustes)[0]!.approve({ items: [item] }),
      (tree: ReactNode) => controls(tree, SeleccionAjustes)[0]!.approve({ adjustment: 'adj-1', reason }),
      (tree: ReactNode) => controls(tree, SeleccionAjustes)[0]!.approve({ items: [item] }),
    ];
    for (const [index, action] of actions.entries()) {
      const q = client();
      const scopes: unknown[] = [];
      const invalidated = new Promise<void>(resolve => {
        spyOn(q, 'invalidateQueries').mockImplementation(async options => {
          scopes.push(options?.queryKey);
          if (options?.queryKey?.[0] === 'lc') resolve();
        });
      });
      exercise(() => Reclasificacion({ company: co, year: 2026 }), [action], q);
      await invalidated;
      expect(scopes).toContainEqual(['lc', co]);
      if (index > 0) expect(scopes.length).toBeGreaterThan(1);
    }
    expect(save).toHaveBeenCalledWith(co, rule);
    expect(decision).toHaveBeenCalledTimes(3);
  } finally { save.mockRestore(); decision.mockRestore(); }
});
