import { expect, spyOn, test } from 'bun:test';
import { Children, isValidElement, type ReactNode } from 'react';
import { Button } from '../src/components/ui';
import { mcpDecide, mcpDetail, mcpIssue, mcpRevoke, mcpStatus, requestError,
  type McpDetail, type McpReceipt, type McpStatus } from '../src/lib/librecarga/mcp';
import { getRequiredSupabase } from '../src/lib/supabase';
import { McpPanel, McpProposalsView, McpReview, McpSettingsView, McpView } from '../src/views/librecarga/McpView';
import { IntegracionesView } from '../src/views/IntegracionesView';
import { McpProposalsLink } from '../src/views/librecarga/McpProposalsLink';
import * as companyContext from '../src/context/CompanyContext';
import * as settings from '../src/lib/librecarga/configuracion';
import * as auth from '../src/context/AuthContext';
import * as router from '@tanstack/react-router';
import { fiscalClient } from './fiscal-bancos-escenarios';
import { controls } from './fiscal-bancos-elementos';
import { render } from './fiscal-bancos-render';
import { exercise } from './fiscal-bancos-transiciones';

const context = { company: 'comp-1', actor: crypto.randomUUID() };
const id = crypto.randomUUID(), version = crypto.randomUUID(), expiresAt = '2099-11-01T11:00:00Z';
const detail = {
  id, version, expiresAt, changed: false, error: null, current: null, receipt: null,
  snapshot: {
    bankId: 'acct', bankCode: '102.01', last4: '0101', amount: 80, currency: 'MXN', date: '2026-10-04',
    month: 10, year: 2026, reference: 'A4', description: '<script>orden()</script>', intent: 'journal', reason: null,
    receipt: { id: crypto.randomUUID(), version: 3, support: 'sha256:' + 'b'.repeat(64) }, page: 2,
    movements: [{ code: '102.01', cargo: 80, abono: 0 }, { code: '105.01', name: 'Clientes', cargo: 0, abono: 80 }],
    balances: [{ code: '102.01', currency: 'MXN', initial_balance: 0, net: 120, movements: 4 }],
    journals: [], documents: [], proposals: [],
  },
} satisfies McpDetail;
const receipt: McpReceipt = { id, version, decision: 'approve', intent: 'journal', actor: context.actor,
  at: '2026-10-31T18:00:00Z', journal: 'pol_1' };
const status: McpStatus = { keys: [{ id, scope: 'read', issuedAt: receipt.at, expiresAt }],
  requests: [{ id, expiresAt, intent: 'journal', bankCode: '102.01', date: detail.snapshot.date, decision: null }] };
const link: Exclude<McpDetail['snapshot'], {intent:'reclass'}> = { ...detail.snapshot, intent: 'link', movements: [], currency: 'USD',
  journals: [{ id: 'p2', type: 'INGRESO', folio: 7, date: '2026-10-04', status: 'APROBADA',
    reference: 'A4', debit: 1600, credit: 0, rate: 20 }] };
const refresh = () => {};
test('El enlace de otra sesión espera la identidad y bloquea soporte sin consultar el expediente', () => {
  const search = spyOn(router, 'useSearch').mockReturnValue({ mcp: id } as never);
  const session = spyOn(auth, 'useAuth').mockReturnValue({ loading: true } as never);
  const rpc = spyOn(getRequiredSupabase(), 'rpc').mockImplementation((() => { throw Error('No consultar'); }) as never);
  try {
    expect(render(<McpView/>)).toContain('Verificando tu autorización');
    session.mockReturnValue({ loading: false, hasAdminAccess: true } as never);
    expect(render(<McpView/>)).toContain('vigencia del enlace');
    expect(rpc).not.toHaveBeenCalled();
  } finally {
    rpc.mockRestore();
    session.mockRestore();
    search.mockRestore();
  }
});
const button = (tree: ReactNode, label: string) => controls(tree, Button).find(b => b.children === label)!;
function check(nodes: ReactNode) {
  Children.forEach(nodes, child => {
    if (!isValidElement<{ children?: ReactNode; onChange?: (e: { target: { checked: boolean } }) => void }>(child)) return;
    if (child.type === 'input') child.props.onChange?.({ target: { checked: true } });
    else check(child.props.children);
  });
}

test('Un enlace recupera su versión sin ejecutar el asiento. La confirmación exige revisión expresa', () => {
  const client = fiscalClient();
  client.setQueryDefaults(['lp-mcp'], { staleTime: Infinity });
  client.setQueryData(['lp-mcp', context, id], detail);
  const panel = { context, name: 'Prueba', rfc: 'AAA010101AAA' };
  const html = render(<McpPanel {...panel} mcp={id}/>, false, client);
  expect(html).toContain('LibrePaq · Revisión de solicitud MCP');
  expect(html).toContain('terminación 0101');
  expect(html).toContain('Versión 3');
  expect(html).toContain('Página 2');
  expect(html).toContain('Movimientos propuestos en MXN');
  expect(html).toContain('Clientes');
  expect(html).toContain('200.00');
  expect(html).not.toContain('<script>');
  expect(html).toContain('Devolver para corrección');
  expect(html).toContain('Rechazar solicitud');
  const steps = exercise(() => McpReview({ context, detail, refresh }), [
    tree => {
      expect(button(tree, 'Aprobar y registrar póliza').disabled).toBe(true);
      check(tree);
    },
    tree => {
      expect(button(tree, 'Aprobar y registrar póliza').disabled).toBe(false);
      button(tree, 'Ver soporte bancario').onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    },
  ]);
  expect(render(steps.at(-1))).toContain('Consultando el original');
  client.setQueryData(['lp-mcp', context], status);
  const keys = render(<McpPanel {...panel}/>, false, client);
  expect(keys).toContain('Propuestas de IA');
  expect(keys).toContain('Administrar conexiones');
  expect(keys).toContain('mcp=' + id);
  expect(keys).not.toContain('lp_mcp_');
});

test('Equivalentes, conflictos, divisas, vencimiento y acuses no habilitan una nueva póliza', () => {
  const screen = (change: Partial<McpDetail>) => render(<McpReview context={context} detail={{ ...detail, ...change }} refresh={refresh}/>);
  const existing = screen({ snapshot: link });
  expect(existing).toContain('Confirmar vínculo');
  expect(existing).toContain('Tipo de cambio 20');
  expect(existing).not.toContain('Aprobar y registrar');
  const changed = screen({ changed: true, current: link });
  expect(changed).toContain('Situación actual');
  expect(changed).not.toContain('Aprobar y registrar');
  expect(screen({ changed: true, error: 'MCP_PERIOD' })).toContain('periodo está cerrado');
  expect(screen({ changed: true, error: 'MCP_CURRENCY' })).toContain('moneda de la partida contable es incompatible');
  const review = screen({ snapshot: { ...link, intent: 'review', reason: 'existing',
    currency: 'MXN', groupLines: [{ lineId: 'a', amount: '-4.00' }, { lineId: 'b', amount: '-0.64' }],
    documents: [{ uuid: 'doc', folio: 'F1', groupWith: ['b'], total: '4.64' }], proposals: [{ status: 'pending' }] } });
  expect(review).toContain('Documento F1');
  expect(review).toContain('Revisa juntos los dos movimientos');
  for (const amount of ['4.00', '0.64', '4.64']) expect(review).toContain(amount);
  expect(review).toContain('propuestas previas');
  expect(review).not.toContain('Confirmar vínculo');
  expect(screen({ snapshot: { ...link, intent: 'review', reason: 'currency' } })).toContain('tipo de cambio documentado');
  expect(screen({ expiresAt: '2020-10-31T11:00:00Z' })).toContain('venció');
  expect(screen({ receipt })).toContain('Abrir póliza');
  expect(screen({ receipt })).not.toContain('Aprobar y registrar');
});

test('Una distribución reconstruida muestra el remanente y pide revisión independiente', () => {
  const rebuild: McpDetail = {
    ...detail,
    snapshot: {
      ...detail.snapshot, intent: 'rebuild', currency: 'USD', amount: 7000,
      movements: [], balances: [],
      rebuild: {
        bookId: crypto.randomUUID(), revision: 3,
        preview: [{
          line: crypto.randomUUID(), date: detail.snapshot.date, movement: 'mov-1', journalId: 'pol-1',
          nominal: '7000', rate: '20', mxn: '140000', bankAmount: '10000',
          bankRemainingBefore: '10000', bankRemainingAfter: '3000', journalRemainingMxn: '60000',
        }],
      },
    },
  };
  const screen = (change: Partial<McpDetail>) => render(<McpReview context={context}
    detail={{ ...rebuild, ...change }} refresh={refresh}/>);
  expect(screen({})).toContain('3,000.00');
  exercise(() => McpReview({ context, detail: rebuild, refresh }), [
    tree => {
      expect(button(tree, 'Confirmar y enviar a revisión').disabled).toBe(true);
      check(tree);
    },
    tree => expect(button(tree, 'Confirmar y enviar a revisión').disabled).toBe(false),
  ]);
  expect(screen({ changed: true })).not.toContain('Confirmar y enviar a revisión');
  const result = screen({ receipt: { ...receipt, intent: 'rebuild', journal: null, group: id } });
  expect(result).toContain('Enviada a revisión en Reconstrucción');
  expect(result).not.toContain('Aprobar y registrar póliza');
});

test('La sesión humana usa sólo la RPC de empresa y la versión leída para cada decisión', async () => {
  const actions: string[] = [];
  let deny = false;
  const rpc = spyOn(getRequiredSupabase(), 'rpc').mockImplementation(((name: string, input: Record<string,string>) => {
    expect(name).toBe('erp27_mcp_user');
    expect(input.p_company).toBe(context.company);
    actions.push(input.p_action!);
    if (deny) return { error: { message: 'privado' } };
    if (input.p_action === 'get') return { data: detail };
    if (input.p_action === 'status') return { data: status };
    if (input.p_action === 'issue') return { data: { id, expiresAt, secret: 'lp_mcp_' + 'a'.repeat(64) } };
    if (input.p_action === 'revoke') return { data: { revoked: true } };
    expect(input.p_id).toBe(id);
    expect(input.p_version).toBe(version);
    return { data: receipt };
  }) as never);
  try {
    expect(await mcpStatus(context.company)).toEqual(status);
    const loaded = await mcpDetail(context.company, id);
    expect(loaded).toEqual(detail);
    expect(actions).toEqual(['status', 'get']);
    expect(await mcpDecide(context.company, loaded, 'approve')).toEqual(receipt);
    await expect(mcpDecide(context.company, loaded, 'reject')).rejects.toThrow('cambió');
    expect((await mcpIssue(context.company, 'read')).id).toBe(id);
    expect((await mcpRevoke(context.company, id)).revoked).toBe(true);
    await expect(mcpDetail(context.company, crypto.randomUUID())).rejects.toThrow('cambió');
    for (const code of ['MCP_LINE', 'MCP_ACCOUNT', 'MCP_EVIDENCE', 'MCP_ACCESS', 'MCP_LIMIT']) {
      expect(requestError(code)).not.toContain(code);
    }
    exercise(() => McpReview({ context, detail, refresh }), [check, tree =>
      button(tree, 'Aprobar y registrar póliza').onClick?.({} as React.MouseEvent<HTMLButtonElement>)]);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(actions.slice(-4)).toEqual(['issue','revoke','get','approve']);
    deny = true;
    await expect(mcpStatus(context.company)).rejects.toThrow('recuperar el acuse');
  } finally {
    rpc.mockRestore();
  }
});


test('Integraciones y la bandeja muestran enlaces autorizados con la empresa activa', () => {
  const search = spyOn(router, 'useSearch').mockReturnValue({} as never);
  const session = spyOn(auth, 'useAuth').mockReturnValue({ loading: false, hasAdminAccess: false } as never);
  const visible = spyOn(settings, 'showBridge').mockReturnValue(true);
  function withActor(view: () => ReactNode) {
    return function Subject() {
      const state = companyContext.useCompany();
      spyOn(companyContext, 'useCompany').mockReturnValue({ ...state, actorId: context.actor });
      return view();
    };
  }
  try {
    const Settings = withActor(McpSettingsView);
    const Integrations = withActor(IntegracionesView);
    const Proposals = withActor(McpProposalsView);
    const Shortcut = withActor(() => McpProposalsLink({ label: 'Propuestas desde Bancos' }));
    expect(render(<Integrations/>)).toContain('/integraciones/asistentes-mcp');
    expect(render(<Settings/>)).toContain('Asistentes de IA y MCP');
    expect(render(<Proposals/>)).toContain('Consultando propuestas');
    expect(render(<Shortcut/>)).toContain('/propuestas-mcp');
    expect(render(<McpSettingsView/>)).toContain('vigencia del enlace');
    expect(render(<IntegracionesView/>)).not.toContain('Administrar conexiones MCP');
    expect(render(<McpProposalsLink label="Propuestas desde Bancos"/>)).not.toContain('/propuestas-mcp');
    session.mockReturnValue({ loading: true } as never);
    expect(render(<IntegracionesView/>)).toContain('Verificando tu autorización');
    expect(render(<McpSettingsView/>)).toContain('Verificando tu autorización');
  } finally {
    search.mockRestore();
    session.mockRestore();
    visible.mockRestore();
  }
});

test('La bandeja vacía y sus fallos presentan una acción de recuperación', async () => {
  const panel = { context, name: 'Empresa de prueba', rfc: 'AAA010101AAA' };
  const empty = fiscalClient();
  empty.setQueryData(['lp-mcp', context], { keys: [], requests: [] });
  expect(render(<McpPanel {...panel} />, false, empty)).toContain('Sin solicitudes vigentes');
  const failed = fiscalClient();
  await expect(failed.fetchQuery({ retry: false, queryKey: ['lp-mcp', context],
    queryFn: async () => { throw Error('Fallo de prueba'); } })).rejects.toThrow();
  expect(render(<McpPanel {...panel} />, false, failed)).toContain('Volver a consultar');
});

test('Reclasificación muestra el antes y después sin permitir crear otro asiento', () => {
  const snapshot: McpDetail['snapshot'] = {
    intent: 'reclass', journalId:'pol_1', year:2026, month:9, date:'2026-09-02', folio:1, kind:'EGRESO',
    total:'4.64', revision:'abc', uuid:crypto.randomUUID(), justification:'Verificar comisión de banco',
    changes:[{movementId:'l1',from:'999-99-999',to:'701-10-001',targetName:'Comisiones',debit:'4',credit:'0'}],
  };
  const screen = (changed: boolean) => render(<McpReview context={context} detail={{...detail,snapshot,changed}} refresh={refresh}/>);
  expect(screen(false)).toContain('999-99-999');
  expect(screen(false)).toContain('701-10-001');
  expect(screen(false)).toContain('Aprobar y reclasificar');
  expect(screen(false)).not.toContain('Ver soporte bancario');
  expect(screen(false)).not.toContain('registrar póliza');
  expect(screen(true)).not.toContain('Aprobar y reclasificar');
});

test('Altas, pólizas manuales e incorporaciones muestran cada efecto y requieren confirmación vigente', async () => {
  const account = {
    intent:'account',code:'205-02-001',parentCode:'205-02',parentName:'Acreedores',name:'Persona de prueba',
    type:'PASIVO',nature:'ACREEDORA',level:3,currency:'MXN',satGroupCode:'205.02',
  } satisfies McpDetail['snapshot'];
  const debit = {accountCode:'102-01-003',accountName:'Banco',cargo:500,abono:0,referencia:'F-01',concepto:'Depósito',bank:true};
  const manual = {
    intent:'manual',kind:'INGRESO',date:'2026-08-20',currency:'MXN',total:'1000',concept:'Préstamo de prueba',
    movements:[debit,{...debit,referencia:'F-02'},{accountCode:account.code,accountName:account.name,cargo:0,abono:1000,
      referencia:'F',concepto:'Pasivo',bank:false}],
  } satisfies McpDetail['snapshot'];
  const bank = {
    intent:'incorporate',bankId:'bank',bankCode:debit.accountCode,bank:'BBVA',last4:'0042',date:'2026-08-01',
    until:'2026-08-31',year:2026,month:8,currency:'MXN',count:3,opening:'100',closing:'1090',deposits:'1000',
    charges:'10',receipt:detail.snapshot.receipt,
  } satisfies McpDetail['snapshot'];
  const cases = [
    [account,'Aprobar y crear auxiliar',['205-02-001','Acreedores','205.02','saldo inicial será cero'],
      { accountCode:account.code, journal:null },'creado con saldo inicial cero'],
    [manual,'Aprobar y registrar póliza',['F-01','F-02','1,000.00','3 partidas','sin vincular CFDI'],
      { folio:22 },'folio 22'],
    [bank,'Confirmar incorporación completa',['3 movimientos del estado completo','Versión 3','1,090.00','Ver soporte bancario'],
      { statementId:bank.receipt.id,count:3,accountCode:debit.accountCode,journal:null },'sin generar pólizas ni cruces'],
  ] as const;
  let data: McpDetail = detail;
  const rpc = spyOn(getRequiredSupabase(),'rpc').mockImplementation((async () => ({data,error:null})) as never);
  try {
    for (const [snapshot,label,checks,extras,message] of cases) {
      data = {...detail,snapshot};
      const ready = await mcpDetail(context.company,id);
      const screen = (d: McpDetail) => render(<McpReview context={context} detail={d} refresh={refresh}/>);
      const html = screen(ready);
      for (const value of checks) expect(html).toContain(value);
      if (snapshot.intent !== 'incorporate') expect(html).not.toContain('Ver soporte bancario');
      expect(screen({...ready,changed:true})).not.toContain(label);
      exercise(() => McpReview({context,detail:ready,refresh}),[
        tree => {expect(button(tree,label).disabled).toBe(true);check(tree);},
        tree => {expect(button(tree,label).disabled).toBe(false);},
      ]);
      data = {...data,receipt:{...receipt,...extras,intent:snapshot.intent}};
      const done = screen(await mcpDetail(context.company,id));
      expect(done).toContain(message);
      expect(done).not.toContain(label);
    }
    const invalid = render(<McpReview context={context} refresh={refresh}
      detail={{...detail,snapshot:{...account,satGroupCode:'205.99'}}}/>);
    expect(invalid).toContain('El código SAT no coincide');
    expect(invalid).not.toContain('Aprobar y crear auxiliar');
    data = {...detail,snapshot:bank,receipt:{...receipt,intent:'incorporate',statementId:bank.receipt.id,
      count:2,accountCode:bank.bankCode,journal:null}};
    await expect(mcpDetail(context.company,id)).rejects.toThrow('cambió');
  } finally {
    rpc.mockRestore();
  }
});

test('Confirmar la incorporación actualiza el auxiliar, los estados y la bandeja después del acuse', async () => {
  const snapshot = {
    intent:'incorporate',bankId:'bank',bankCode:'102-01-003',bank:'BBVA',last4:'0042',date:'2026-08-01',
    until:'2026-08-31',year:2026,month:8,currency:'MXN',count:3,opening:'100',closing:'1090',deposits:'1000',
    charges:'10',receipt:detail.snapshot.receipt,
  } satisfies McpDetail['snapshot'];
  const ack: McpReceipt = {...receipt,intent:snapshot.intent,journal:null,statementId:snapshot.receipt.id,
    accountCode:snapshot.bankCode,count:snapshot.count};
  const client = fiscalClient();
  const invalidate = spyOn(client,'invalidateQueries');
  const rpc = spyOn(getRequiredSupabase(),'rpc').mockImplementation((async () => ({data:ack,error:null})) as never);
  const done = new Promise<string>(resolve => {
    const unsubscribe = client.getMutationCache().subscribe(event => {
      if (event.type !== 'updated' || !['success','error'].includes(event.action.type)) return;
      unsubscribe();
      resolve(event.action.type);
    });
  });
  try {
    exercise(() => McpReview({context,detail:{...detail,snapshot},refresh}),[check,tree => {
      expect(rpc).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      button(tree,'Confirmar incorporación completa').onClick?.({} as React.MouseEvent<HTMLButtonElement>);
    }],client);
    expect(await done).toBe('success');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('erp27_mcp_user',{
      p_company:context.company,p_action:'approve',p_id:id,p_version:version,p_scope:null,
    });
    for (const key of ['erp27-bank','erp27-statements','erp27-inbox'])
      expect(invalidate).toHaveBeenCalledWith({queryKey:[key]});
  } finally {
    invalidate.mockRestore();
    rpc.mockRestore();
  }
});
