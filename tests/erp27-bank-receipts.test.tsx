import { Children, isValidElement, type ReactNode } from 'react';
import { expect, spyOn, test } from 'bun:test';
import { render, bankProps } from './fiscal-bancos-render';
import { SAMPLE_ACCOUNT, SAMPLE_RECON } from './fiscal-bancos-datos';
import { company as firm, fiscalClient } from './fiscal-bancos-escenarios';
import { Workspace } from '../src/views/LibreCargaView';
import { Equivalencias } from '../src/views/librecarga/Configuracion';
import { useVistaFiscal } from '../src/views/DiotBancosView';
import * as companyContext from '../src/context/CompanyContext';
import { screenState } from './fiscal-bancos-render';
import { ConciliacionBancosTab } from '../src/views/fiscal-bancos/ConciliacionBancosTab';
import { LineasRecibidas } from '../src/views/fiscal-bancos/EstadosLibreCarga';
import { OriginalBancario } from '../src/components/OriginalBancario';
import { BankMapping, BancosOrigen, UltimoContacto } from '../src/views/librecarga/BancosOrigen';
import { Button } from '../src/components/ui';
import { controls } from './fiscal-bancos-elementos';
import * as catalog from '../src/lib/librecarga/catalogos';
import { exercise } from './fiscal-bancos-transiciones';
import { availableAccounts, bankCatalog, mappingError, reassignBank, type SourceStatus } from '../src/lib/librecarga/bancos';
import { statementHistory, statementLines, statementPdf, monthCovered, type StatementReceipt } from '../src/lib/librecarga/estados';
import { pdfSupport } from '../supabase/functions/librecarga/pdf';
import * as review from '../src/lib/bank-review';
import { getRequiredSupabase } from '../src/lib/supabase';

const id = crypto.randomUUID(), org = crypto.randomUUID(), digest = 'a'.repeat(64);
const company = SAMPLE_ACCOUNT.companyId;
const scope = { company, year: 2026, month: 10, account: SAMPLE_ACCOUNT.id, actor: 'owner' };
const receipt: StatementReceipt = {
  id, currency: 'MXN', objectName: org + '/' + id + '/' + digest + '.pdf', support: 'sha256:' + digest,
  version: 1, status: 'received', opening: null, closing: null, count: 0,
  from: '2026-10-01', to: '2026-10-31', receivedAt: '2026-11-02T12:34:56.123456+00:00',
};
const reading: StatementReceipt = { ...receipt, status: 'review', version: 2, count: 1 };
const verified: StatementReceipt = { ...reading, status: 'verified', version: 3, opening: 100, closing: 112 };
const line = { id, date: '2026-10-03', amount: 12, description: 'Pago 32', reference: 'AB1', page: 3 };
const source = { bankId: crypto.randomUUID(), bank: 'BBVA', currency: 'MXN', last4: '0001' } as const;
const status: SourceStatus = { pilot: true, authorized: true, connected: true, suspended: false, paused: true,
  lastContactAt: receipt.receivedAt, receivedAt: receipt.receivedAt, queued: 12, failed: 4, accounts: [source] };
const local = { accounts: [SAMPLE_ACCOUNT], mappings: [], parties: [], segments: [] };
test('USD separa el estado nominal de la cédula en pesos y conserva la revisión y el Libro Mayor', () => {
  const account = { ...SAMPLE_ACCOUNT, currency: 'USD' as const };
  const q = fiscalClient();
  q.setQueryData(['erp27-statements', scope], [{ ...verified, currency: 'USD' }]);
  const html = render(<ConciliacionBancosTab {...bankProps()} requiresReview statementScope={scope}
    bankAccounts={[account]} reconData={{ ...SAMPLE_RECON, account }}/>, false, q);
  expect(html).toContain('Importes originales en USD');
  expect(html).toContain('Revisar coincidencias');
  expect(html).toContain('Libro Mayor');
  expect(html).not.toContain('Crear Póliza');
  expect(html).not.toContain('Conciliar Múltiples Pólizas');
  expect(html).not.toContain('Exportar Cédula');
  expect(html).not.toContain('Eliminar movimiento bancario');
});

test('El acceso a Bancos se consulta para la sesión vigente del despacho', () => {
  const mode = spyOn(review, 'checkReviewMode').mockReturnValue(true);
  const session = spyOn(companyContext, 'useOptionalCompany').mockImplementation(() => ({
    ...companyContext.useCompany(), actorId: 'prueba-catalogo',
  }));
  try {
    const state = screenState(useVistaFiscal);
    expect(state.verifyMode).toBe(true);
    expect(state.reviewActor).toBe('prueba-catalogo');
  } finally { session.mockRestore(); mode.mockRestore(); }
});

test('Configuración muestra el catálogo del piloto sin exponer claves internas y guía la recuperación', async () => {
  const key = ['lc',company,'bank-catalog',undefined,undefined];
  const props = { company, initialKey: 'bank:' + source.bankId };
  expect(render(<Equivalencias {...props}/>)).toContain('Consultando equivalencias bancarias');
  const ready = fiscalClient();
  ready.setQueryData(key,status);
  ready.setQueryData(['lc',company,'catalog'],local);
  const html = render(<Equivalencias {...props}/>,false,ready);
  expect(html).toContain('Equivalencias bancarias');
  expect(html).not.toContain('Clave de LibreCarga');
  expect(html).not.toContain(source.bankId);
  const failed = fiscalClient();
  failed.setQueryDefaults(key,{ retryOnMount: false });
  await failed.prefetchQuery({ queryKey:key,queryFn:async()=>{throw Error('denegada');},retry:false });
  expect(render(<Equivalencias {...props}/>,false,failed)).toContain('No se pudo consultar el catálogo bancario.');
  const workspace = fiscalClient();
  workspace.setQueryDefaults(['lc',company],{ retryOnMount: false });
  workspace.setQueryData(key,status);
  workspace.setQueryData(['lc',company,'link'],{ active:true, cutoff:'2026-01-01' });
  await workspace.prefetchQuery({ queryKey:['lc',company,'inbox',0,'all'],queryFn:async()=>{throw Error('denegada');},retry:false });
  const dashboard = render(<Workspace company={firm} manage={true}/>,false,workspace);
  expect(dashboard).toContain('Accesos y solicitudes MCP');
  expect(dashboard).toContain('No se pudo consultar la bandeja');
});

test('Retirar la equivalencia requiere una segunda acción y mantiene la empresa activa', async () => {
  const mapping = 'bank:' + source.bankId;
  const save = spyOn(catalog, 'saveMapping').mockResolvedValue(undefined);
  try {
    const run = () => BankMapping({ company, source, local, mapping, current: SAMPLE_ACCOUNT.id });
    exercise(run, [tree => {
      controls(tree, Button).find(b => b.children === 'Quitar equivalencia bancaria')?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    }, tree => {
      expect(save).not.toHaveBeenCalled();
      controls(tree, Button).find(b => b.children === 'Confirmar retiro')?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    }]);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(save).toHaveBeenCalledWith({ company_id: company, key: mapping, account_id: null, segment_id: null });
  } finally {
    save.mockRestore();
  }
});

function changeField(tree: ReactNode, tag: string, kind: string | undefined, value: string, checked = false) {
  let found = false;
  function scan(children: ReactNode) {
    Children.forEach(children, item => {
      if (!isValidElement<{children?: ReactNode; type?: string;
        onChange?: (event:{ target:{ value:string; checked:boolean } }) => void}>(item)) return;
      if (item.type === tag && item.props.type === kind && item.props.onChange) {
        item.props.onChange({ target: { value, checked } });
        found = true;
      } else scan(item.props.children);
    });
  }
  scan(tree);
  expect(found).toBe(true);
}

test('El despacho confirma el destino y el motivo antes de reasignar evidencia', async () => {
  const current = SAMPLE_ACCOUNT.id, mapping = 'bank:' + source.bankId;
  const chosen = { ...SAMPLE_ACCOUNT, id: 'another', code: '102.08', name: 'Banco dos' };
  const multiple = { ...local, accounts: [SAMPLE_ACCOUNT, chosen] };
  const button = (tree: ReactNode) => controls(tree, Button).find(b => b.children === 'Confirmar cambio de auxiliar');
  const db = getRequiredSupabase();
  const rpc = spyOn(db, 'rpc').mockImplementation((() =>
    Promise.resolve({ data: { revision: 2, lines: 2, documents: 1 }, error: null })) as never);
  try {
    exercise(() => BankMapping({company, source, local: multiple, mapping, current}), [
      t => changeField(t, 'select', undefined, chosen.id),
      t => {
        expect(button(t)?.disabled).toBe(true);
        changeField(t, 'input', undefined, '  Cotejado contra el estado  ');
      },
      t => {
        expect(button(t)?.disabled).toBe(true);
        changeField(t, 'input', 'checkbox', '', true);
      },
      t => {
        const action = button(t);
        expect(action?.disabled).toBe(false);
        action?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
      },
    ]);
    await new Promise(resolve => setTimeout(resolve, 15));
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('erp27_reassign_bank', { p_company: company, p_bank: source.bankId,
      p_previous: current, p_next: chosen.id, p_reason: 'Cotejado contra el estado' });
    rpc.mockImplementation((() => Promise.resolve({ data: null, error: { message:'LC_BANK_MATCHED' } })) as never);
    await expect(reassignBank(company, source.bankId, current, chosen.id, 'Mi motivo')).rejects.toThrow('LC_BANK_MATCHED');
    for (const code of ['LC_BANK_MATCHED','LC_BANK_LOCKED','LC_BANK_OVERLAP','LC_BANK_CONFLICT']) {
      expect(mappingError(Error(code))).not.toContain('No se guardó');
    }
  } finally { rpc.mockRestore(); }
});

test('Un PDF retirado conserva original e historial, libera el mes y admite su sustitución', () => {
  const retired: StatementReceipt = { ...receipt, version: 5, status: 'withdrawn' };
  const replacement = { ...receipt, id: crypto.randomUUID() };
  expect(monthCovered(scope, [reading, retired, receipt])).toBe(false);
  expect(monthCovered(scope, [reading, retired, replacement, receipt])).toBe(true);
  const q = fiscalClient();
  const key = ['erp27-statements', scope];
  const screen = () => render(<ConciliacionBancosTab {...bankProps()} requiresReview statementScope={scope} />, false, q);
  q.setQueryData(key, [retired, reading, receipt]);
  const html = screen();
  expect(html).toContain('Retirado en LibreCarga');
  expect(html).toContain('Versión vigente 5');
  expect(html).toContain('motivo en LibreCarga');
  expect(html).toContain('Ver PDF original');
  expect(html).toContain('Consultar versión');
  expect(html).toContain('Importar CSV / TXT');
  expect(html).not.toContain('Ver movimientos');
  expect(html).not.toContain('Saldo inicial Pendiente');
  q.setQueryData(key, [retired, reading, receipt, replacement]);
  expect(screen()).not.toContain('Importar CSV / TXT');
});

test('Original, revisión y lectura verificada quedan separadas de la confirmación. Sin carga duplicada', async () => {
  const q = fiscalClient();
  const key = ['erp27-statements', scope];
  const screen = () => render(<ConciliacionBancosTab {...bankProps()} requiresReview statementScope={scope} />, false, q);
  expect(screen()).toContain('Consultando estados de cuenta');
  q.setQueryData(key, []);
  const empty = screen();
  expect(empty).toContain('Sin acuse');
  expect(empty).toContain('Importar PDF Bancario');
  q.setQueryData(key, [receipt]);
  const original = screen();
  expect(original).toContain('Ver PDF original');
  expect(original).toContain('Aún falta la lectura');
  expect(original).not.toContain('Importar PDF Bancario');
  expect(original).not.toContain('Importar CSV / TXT');
  q.setQueryData(key, [reading, receipt]);
  const pending = screen();
  expect(pending).toContain('Revisar en LibreCarga');
  expect(pending).toContain('fuera de conciliación');
  q.setQueryData(key, [verified, reading, receipt]);
  const ready = screen();
  expect(ready).toContain('Versión vigente 3');
  expect(ready).toContain('Consultar versión');
  expect(ready).toContain('Cada cruce requiere confirmación');
  expect(ready).not.toContain(id);
  expect(monthCovered(scope, [{ ...receipt, from: '2026-10-02' }])).toBe(false);
  expect(monthCovered(scope, [{ ...receipt, from: '2026-10-02' }, { ...receipt, to: '2026-10-01' }])).toBe(true);
  const details = <LineasRecibidas scope={scope} item={reading}/>;
  expect(render(details, false, q)).toContain('Consultando las líneas');
  q.setQueryData(['erp27-lines', scope, id, 2], [line]);
  const html = render(details, false, q);
  expect(html).toContain('Pago 32');
  expect(html).toContain('Página PDF');
  expect(render(<OriginalBancario scope={scope} item={receipt}/>, false, q)).toContain('Verificando el PDF');
  const pdf = new Blob(['synthetic'], { type: 'application/pdf' });
  q.setQueryData(['erp27-original', scope, id, receipt.support], pdf);
  const files = exercise(() => OriginalBancario({ scope, item: receipt }), [() => {}], q, deps => deps[0] === pdf);
  const originalHtml = render(files.at(-1));
  expect(originalHtml).toContain('Abrir PDF en otra pestaña');
  expect(originalHtml).toContain('Descargar original');
  const url = /href="(blob:[^"]+)"/.exec(originalHtml)?.[1];
  if (url) URL.revokeObjectURL(url);
  const failed = fiscalClient();
  await failed.prefetchQuery({ queryKey: key, queryFn: async () => { throw Error('privado'); }, retry: false });
  const error = render(<ConciliacionBancosTab {...bankProps()} requiresReview statementScope={scope}/>, false, failed);
  expect(error).toContain('No se pudo comprobar la recepción');
  expect(error).not.toContain('privado');
});

test('Se comunica la fecha del último contacto y sólo se ofrecen auxiliares compatibles, sin mostrar UUID', () => {
  const panel = (change: Partial<SourceStatus>) => render(<BancosOrigen company={company} local={local}
    status={{ ...status, ...change }} initialKey="" refresh={() => {}} />);
  expect(panel({})).toContain('terminación 0001');
  expect(panel({})).not.toContain(source.bankId);
  expect(panel({})).toContain('12 en cola y 4 con error');
  expect(panel({})).toContain('Envíos contables en pausa');
  expect(panel({})).toContain(SAMPLE_ACCOUNT.name);
  expect(panel({ authorized: false })).toContain('titular del despacho');
  expect(panel({ authorized: false })).not.toContain('terminación 0001');
  expect(panel({ accounts: [source, { ...source, bankId: id }] })).toContain('varias cuentas');
  expect(panel({ accounts: [] })).toContain('cuentas compatibles');
  expect(panel({ receivedAt: null })).toContain('Catálogo pendiente');
  expect(panel({ connected: false })).toContain('vínculo activo');
  expect(panel({ suspended: true })).toContain('suspensión técnica');
  expect(panel({ accounts: [{ ...source, currency: 'USD' }] })).toContain('Sin auxiliares disponibles');
  const props = { company, source, local, mapping: 'bank:' + source.bankId, current: SAMPLE_ACCOUNT.id };
  const snapshots = exercise(() => BankMapping(props), [tree => {
    const remove = controls(tree, Button).find(b => b.children === 'Quitar equivalencia bancaria');
    remove?.onClick?.({} as React.MouseEvent<HTMLButtonElement>);
  }]);
  expect(render(snapshots.at(-1))).toContain('Confirmar retiro');
  expect(render(<BankMapping {...props} source={undefined}/>)).toContain('ausente del catálogo');
  expect(render(<UltimoContacto status={{ ...status, lastContactAt: null }} />)).toContain('Aún no hay contacto');
  expect(availableAccounts(company, source, [
    SAMPLE_ACCOUNT, { ...SAMPLE_ACCOUNT, currency: 'USD' }, { ...SAMPLE_ACCOUNT, companyId: 'otro' },
    { ...SAMPLE_ACCOUNT, isAffectable: false }, { ...SAMPLE_ACCOUNT, code: '1029-01' },
  ], [])).toEqual([SAMPLE_ACCOUNT]);
  expect(availableAccounts(company, source, [SAMPLE_ACCOUNT],
    [{ company_id: company, key: 'bank:otro', account_id: SAMPLE_ACCOUNT.id, segment_id: null }])).toHaveLength(0);
  expect(mappingError(Error('LC_BANK_IN_USE'))).toContain('estados recibidos');
  expect(mappingError(Error('LC_BANK_STAFF'))).toContain('autorización');
  expect(mappingError(Error('LC_BANK_OCCUPIED'))).toContain('otra equivalencia');
  expect(mappingError(Error('privado'))).not.toContain('privado');
});

test('La lectura comprueba la versión, verifica el PDF y descarta respuestas de otro origen', async () => {
  const signal = new AbortController().signal;
  const enabled = spyOn(review, 'checkReviewMode').mockReturnValue(true);
  const db = getRequiredSupabase();
  let response: unknown = [receipt];
  const rpc = spyOn(db, 'rpc').mockImplementation((() => ({ abortSignal: () => ({ data: response }) })) as never);
  const pdf = new Blob(['%PDF-1.7\nxref\n0 1\n0000000000 65535 f \ntrailer\n<< /Size 1 >>\nstartxref\n9\n%%EOF\n'],
    { type: 'application/pdf' });
  const storage = spyOn(db.storage, 'from').mockImplementation((() => ({ download: () => ({ data: pdf }) })) as never);
  try {
    expect(await statementHistory(scope, signal)).toEqual([receipt]);
    response = [{ ...reading, lines: [line] }];
    expect(await statementLines(scope, reading, signal)).toEqual([line]);
    await expect(statementLines(scope, verified, signal)).rejects.toThrow('versión');
    response = status;
    expect(await bankCatalog(company, signal)).toEqual(status);
    await expect(statementPdf(receipt, signal)).rejects.toThrow('verificar');
    const support = (await pdfSupport(pdf))!;
    const item = { ...receipt, support, objectName: org + '/' + id + '/' + support.slice(7) + '.pdf' };
    expect(await statementPdf(item, signal)).toBe(pdf);
    expect(storage).toHaveBeenCalledWith('librecarga-bank');
    enabled.mockReturnValue(false);
    await expect(statementHistory(scope, signal)).rejects.toThrow('permiso');
    await expect(statementPdf(item, signal)).rejects.toThrow('permiso');
  } finally {
    rpc.mockRestore();
    storage.mockRestore();
    enabled.mockRestore();
  }
});
