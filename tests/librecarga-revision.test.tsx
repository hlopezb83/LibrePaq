import { expect, test } from 'bun:test';
import { createClient } from '@supabase/supabase-js';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/context/ToastContext';
import { Partidas } from '../src/views/librecarga/Partidas';
import { Revision } from '../src/views/librecarga/Revision';
import { Conexion } from '../src/views/librecarga/Configuracion';
import { decide, parseFiscalSource } from '../src/lib/librecarga/servicio';
import type { Company } from '../src/shared/types';
import type { Database } from '../src/lib/database.types';
import type { Plan, Proposal } from '../src/lib/librecarga/types';

const day = '2026-12-13', uuid = 'A0000000-0000-4000-8000-000000000001';
const company: Company = {
  id: 'comp',
  name: 'Empresa de prueba',
  rfc: 'AAA010101AAA',
  regimenFiscal: '601',
  codigoPostal: '01000',
  maskFormat: '',
  currentYear: 2026,
  currentPeriod: 12,
  createdAt: day,
};
const p: Proposal = {
  id: 'evt',
  source: 'r1',
  version: 1,
  company_id: company.id,
  kind: 'receipt',
  data: { amount: 15, currency: 'MXN', rate: 1, date: day, reference: 'R1', state: 'active' },
  status: 'pending',
  created_at: day,
  updated_at: day,
  reason: null,
  poliza_id: null,
  previous_poliza_id: null,
};
const options = { date: day, openingVerified: false };
const displayed: Plan = {
  poliza: {
    tipo: 'INGRESO',
    concepto: 'R1',
    fecha: day,
    ejercicio: 2026,
    periodo: 12,
    reviewStatus: 'APROBADA',
  },
  movements: [],
  cfdi: null,
};
function client(status: string, ack = { status: 'approved' }, body: unknown[] = []) {
  const db = createClient<Database, 'public'>('http://127.0.0.1:9', 'clave-sintetica', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: Object.assign((url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).includes('/rpc/lc_review')) {
          body.push(JSON.parse(String(init?.body)));
          return Promise.resolve(Response.json(ack));
        }
        if (!String(url).includes('company_id=eq.comp') || !String(url).includes('id=eq.evt')) {
          throw Error('Falta alcance de empresa y propuesta.');
        }
        return Promise.resolve(Response.json({ status, poliza_id: null }));
      }, { preconnect: () => {} }),
    },
  });
  return { db, body };
}
test('sin revisión previa no crea póliza, detecta cambio de equivalencias y envía una sola aprobación confirmada', async () => {
  const { db, body } = client('pending');
  const compute = () => Promise.resolve(displayed);
  await expect(decide(company, p, options, 'approve', '', undefined, db, compute)).rejects.toThrow(
    'Revisa los movimientos',
  );
  await expect(
    decide(
      company,
      p,
      options,
      'approve',
      '',
      { ...displayed, poliza: { ...displayed.poliza, fecha: '2026-12-14' } },
      db,
      compute,
    ),
  ).rejects.toThrow('Cambió');
  expect(body).toEqual([]);
  await decide(company, p, options, 'approve', '', displayed, db, compute);
  expect(body).toEqual([{
    p_company: 'comp',
    p_event: 'evt',
    p_action: 'approve',
    p_reason: '',
    p_poliza: displayed.poliza,
    p_movements: [],
    p_cfdi: null,
  }]);
});
test('respuestas perdidas recuperan la decisión anterior, rechazo concurrente se informa con su estado', async () => {
  const done = client('approved');
  await decide(company, p, options, 'approve', '', displayed, done.db, () => {
    throw Error('no debe recalcular');
  });
  expect(done.body).toEqual([]);
  const race = client('pending', { status: 'rejected' });
  await expect(decide(company, p, options, 'approve', '', displayed, race.db, () => Promise.resolve(displayed))).rejects
    .toThrow('otro estado');
  const reject = client('pending', { status: 'rejected' });
  await expect(decide(company, p, options, 'reject', '', undefined, reject.db)).rejects.toThrow('motivo');
  await decide(company, p, options, 'reject', 'Duplicado', undefined, reject.db);
  expect(reject.body).toEqual([{
    p_company: 'comp',
    p_event: 'evt',
    p_action: 'reject',
    p_reason: 'Duplicado',
    p_poliza: null,
    p_movements: [],
    p_cfdi: null,
  }]);
});
test('importación prepara las columnas de bóveda y conserva exactamente el XML antes de la aprobación', () => {
  const xml =
    '<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="' +
    day +
    'T14:00:00" Folio="F100" SubTotal="100" Total="116" Moneda="MXN" MetodoPago="PPD" FormaPago="99" TipoDeComprobante="I"><cfdi:Emisor Rfc="AAA010101AAA" Nombre="Emisor"/><cfdi:Receptor Rfc="BBB010101BBB" Nombre="Cliente"/><cfdi:Conceptos><cfdi:Concepto ClaveProdServ="01010101" Descripcion="Servicio" Importe="100"/></cfdi:Conceptos><cfdi:Impuestos TotalImpuestosTrasladados="16"><cfdi:Traslados><cfdi:Traslado Impuesto="002" TasaOCuota="0.160000" Importe="16" TipoFactor="Tasa"/></cfdi:Traslados></cfdi:Impuestos><cfdi:Complemento><tfd:TimbreFiscalDigital UUID="' +
    uuid + '"/></cfdi:Complemento></cfdi:Comprobante>';
  const e: Proposal = { ...p, kind: 'sale', data: { ...p.data, amount: 116, uuid, xml } };
  const { row, document } = parseFiscalSource(company, e);
  expect(row.xml_raw).toBe(xml);
  expect(document.uuid).toBe(uuid);
  expect(document.total).toBe(116);
  expect(row.direction).toBe('EMITIDO');
  expect(() =>
    parseFiscalSource(company, { ...e, data: { ...e.data, xml: xml.replace('UUID="', 'SINUUID="') } })
  ).toThrow();
});
function view(element: React.ReactNode) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>{element}</ToastProvider>
    </QueryClientProvider>,
  );
}
test('solo se ofrece recordar al reabrir una compra aprobada propia con vínculo activo', () => {
  const approved: Proposal = { ...p, kind: 'purchase', status: 'approved', poliza_id: 'diario',
    data: { ...p.data, uuid, rfc: 'CCC010101CCC' } };
  const show = (item: Proposal, connected = true) =>
    view(<Revision company={company} p={item} connected={connected} close={() => {}} />);
  const markup = show(approved);
  expect(markup).toContain('Recordar clasificación');
  expect(markup).not.toContain('Aprobar propuesta');
  expect(markup).not.toContain('Guardar regla para próximas compras');
  expect(show(approved, false)).not.toContain('Recordar clasificación');
  const changes: Partial<Proposal>[] = [
    { company_id: 'otra' }, { kind: 'purchase_credit' }, { status: 'pending' }, { status: 'linked' },
    { poliza_id: null }, { data: { ...approved.data, foreign: true } }, { data: { ...approved.data, opening: true } },
    { data: { ...approved.data, state: 'cancelled' } },
  ];
  for (const change of changes) expect(show({ ...approved, ...change })).not.toContain('Recordar clasificación');
});

test('el detalle presenta contexto, apertura con cotejo explícito y REP de proveedor de bóveda sólo al revisar', () => {
  const base = { p, company, connected: true, close: () => {} };
  const open = view(
    <Revision
      {...base}
      p={{ ...p, kind: 'sale', data: { ...p.data, opening: true, cutoff: day, openAmount: 9 } }}
    />,
  );
  expect(open).toContain('Saldo documental faltante');
  expect(open).toContain('Verifiqué en bóveda');
  expect(open).toContain('Previsualizar contabilización');
  expect(open).not.toContain('Aprobar propuesta');
  const rep = view(
    <Revision
      {...base}
      p={{
        ...p,
        kind: 'rep',
        source: 'supplier:p1',
        data: { ...p.data, relatedUuid: uuid },
        status: 'blocked',
      }}
    />,
  );
  expect(rep).toContain('REP recibido de la bóveda');
  const changedRep = view(
    <Revision
      {...base}
      p={{
        ...p,
        kind: 'rep',
        source: 'supplier:p1',
        data: { ...p.data, relatedUuid: uuid, state: 'cancelled' },
        status: 'blocked',
        reason: 'REP ya vinculado (' + uuid + '). Revisa en la Bóveda todas las aplicaciones.',
      }}
    />,
  );
  expect(changedRep).toContain('Revisa en la Bóveda todas las aplicaciones');
  expect(changedRep).not.toContain('REP recibido de la bóveda');
  expect(changedRep).toContain('Rechazar propuesta');
  const closed = view(<Revision {...base} p={{ ...p, status: 'approved', poliza_id: 'pol-registrada' }} />);
  expect(closed).toContain('pol-registrada');
  expect(closed).not.toContain('Rechazar propuesta');
  const bank = view(
    <Revision
      {...base}
      p={{
        ...p,
        source: 'bank:mov',
        data: { ...p.data, category: 'banco_sin_aplicacion', bankId: 'cuenta', support: 'mov' },
      }}
    />,
  );
  expect(bank).toContain('Cartola por identificar');
  const normalized = view(
    <Partidas
      shown={{ ...displayed, document: { uuid, amount: 1800, currency: 'MXN' } }}
      currency='USD'
      reversal={false}
    />,
  );
  expect(normalized).toContain('Comprobante de bóveda');
  expect(normalized).toContain('MXN');
  expect(normalized).toContain('1,800.00');
});
test('la nota bloqueada indica una sola causa, mantiene el rechazo y no ofrece una vista previa inválida', () => {
  const reason = 'Falta el XML de la nota de crédito.';
  const note: Proposal = { ...p, kind: 'purchase_credit', status: 'blocked', reason, data: { ...p.data, issue: reason } };
  const html = view(<Revision company={company} p={note} connected close={() => {}} />);
  expect(html.split(reason)).toHaveLength(2);
  expect(html).toContain('actualiza la bandeja');
  expect(html).toMatch(/<button[^>]*\sdisabled=""[^>]*aria-describedby=[^>]*>Previsualizar contabilización/);
  expect(html).toContain('Motivo del rechazo');
  expect(html).not.toContain('Aprobar propuesta');
  const readOnly = view(<Revision company={company} p={note} connected={false}
    connectionHint='Conexión revocada.' close={() => {}} />);
  expect(readOnly).toContain('Solo consulta. Conexión revocada.');
  expect(readOnly).not.toContain('Rechazar propuesta');
  expect(readOnly).not.toContain('Previsualizar contabilización');
});

test('un REP de proveedor bloqueado se puede previsualizar al seleccionar su documento vigente', () => {
  const rep: Proposal = { ...p, kind: 'rep', status: 'blocked', source: 'supplier:1', data: { ...p.data, relatedUuid: uuid } };
  const props = { p: rep, connected: true, close: () => {}, company };
  const draft = { key: [company.id, rep.id, rep.version, rep.updated_at].join(':'), options: { ...options, repUuid: uuid }, reason: '' };
  const before = view(<Revision {...props} />);
  expect(before).toContain('Selecciona el REP de la bóveda');
  expect(before).toMatch(/<button[^>]*\sdisabled=""[^>]*>Previsualizar contabilización/);
  const after = view(<Revision {...props} draft={draft} />);
  expect(after).not.toContain('Selecciona el REP de la bóveda');
  expect(after).toContain('Previsualizar contabilización');
  expect(after).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>Previsualizar contabilización/);
  const stale = view(<Revision {...props} draft={draft} p={{ ...rep, version: 2 }} />);
  expect(stale).toMatch(/<button[^>]*\sdisabled=""[^>]*>Previsualizar contabilización/);
});

test('conexión expone código temporal únicamente por acción y permite revocar una vinculación activa', () => {
  const waiting = view(<Conexion company={company.id} link={null} />);
  expect(waiting).toContain('Generar código');
  expect(waiting).not.toContain('<code');
  const active = view(
    <Conexion
      company={company.id}
      link={{
        company_id: company.id,
        org_id: 'org',
        rfc: company.rfc,
        cutoff: day,
        linked_at: day,
        revoked_at: null,
        active: true,
      }}
    />,
  );
  expect(active).toContain('Inicio de la integración ' + day + ' (inclusive)');
  expect(active).toContain('los envíos se activan en LibreCarga');
  expect(active).toContain('Revocar conexión');
  expect(active).toContain(company.rfc);
  expect(active).not.toContain('Generar código');
});
