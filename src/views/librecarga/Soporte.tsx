import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '../../components/ui';
import { previousJournal } from '../../lib/librecarga/consultas';
import type { Proposal } from '../../lib/librecarga/types';
import { accrualIssue } from '../../lib/librecarga/devengos';
import { reviewError } from '../../lib/librecarga/erroresRevision';
import { message, money } from './comun';

export function originLink(eventId: string, hostname = globalThis.location?.hostname,
  configured = import.meta.env?.VITE_LIBRECARGA_URL) {
  const local = (host: string) => host === 'localhost' || host === '127.0.0.1' || host.endsWith('.localhost');
  const path = '/contabilidad/librepaq?evento=' + encodeURIComponent(eventId);
  if (!hostname || local(hostname)) {
    if (!configured || !URL.canParse(configured)) return;
    const url = new URL(configured);
    if (!local(url.hostname) || !['http:', 'https:'].includes(url.protocol)) return;
    return url.origin + path;
  }
  if (hostname === 'librepaq.com' || hostname === 'www.librepaq.com') return 'https://librecarga.com' + path;
  return undefined;
}

export function shipmentLink(base: string | undefined, shipmentId: string) {
  if (!base || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(shipmentId)) return;
  return new URL('/embarques/' + shipmentId + '?tab=conciliacion', base).href;
}

function AccrualDetails({ p }: { p: Proposal }) {
  if (!p.kind.startsWith('accrual_') && !p.kind.startsWith('commission')) return null;
  const d = p.data;
  if (d.state === 'excluded') return <p>Excluido en origen · Sin propuesta contable</p>;
  if (d.state === 'cancelled') {
    const state = p.status === 'approved' && p.poliza_id ? 'Reversión registrada'
      : p.previous_poliza_id ? 'Revisar reversión' : 'Baja sin póliza anterior vinculada';
    return <p>{state}{d.cancelledOn && ' · ' + d.cancelledOn}</p>;
  }
  const issue = accrualIssue(p.kind, p.source, d);
  if (issue) return <p role='alert'>{d.issue || reviewError(issue,false)}</p>;
  if (p.kind === 'commission') return <p>Comisión devengada{d.paymentId && ' · Cobro ' + d.paymentId}</p>;
  if (p.kind === 'commission_payment') return <p>Comisiones en esta liquidación · {d.commissions?.length}</p>;
  return <p>Original {money(d.originalAmount!, d.currency)} · Facturado {money(d.coveredAmount!, d.currency)}
    {d.coveredOn && ' al ' + d.coveredOn} · Pendiente {money(d.amount, d.currency)}</p>;
}

export function Journal({ company, id }: { company: string; id: string }) {
  const journal = useQuery({
    queryKey: ['lc', company, 'original', id], queryFn: () => previousJournal(company, id),
  });
  if (journal.isError) return <p role='alert'>{message(journal.error)}</p>;
  if (!journal.data) return <p role='status'>Cargando póliza…</p>;
  const { pol, rows } = journal.data;
  return (
    <section className='rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700' aria-label='Desglose de póliza'>
      <h4 className='font-semibold'>{pol.tipo} · folio {pol.folio} · {pol.fecha}</h4>
      <ul className='divide-y'>
        {rows.map((r,i) => <li className='py-1' key={i}>
          {r.account_code} · {r.account_name} · {r.referencia} · Cargo {money(r.cargo)} · Abono {money(r.abono)}
        </li>)}
      </ul>
    </section>
  );
}

export function Soporte({ p }: { p: Proposal }) {
  const d = p.data, link = originLink(p.id);
  const [open, toggle] = useState(false), [journal, select] = useState<string>();
  const ids = [...new Set([p.poliza_id, p.previous_poliza_id].filter((s): s is string => !!s))];
  return (
    <div className='space-y-2 text-xs text-slate-700'>
      <div className='flex flex-wrap gap-2 items-center'>
        <Button variant='secondary' size='sm' aria-expanded={open} onClick={() => toggle(!open)}>
          {open ? 'Ocultar soporte' : 'Ver soporte'}
        </Button>
        {ids.map((id,i) => <Button key={id} variant='secondary' size='sm' aria-expanded={journal === id}
          onClick={() => select(journal === id ? undefined : id)}>
          {i ? 'Ver póliza original' : 'Ver póliza'}
        </Button>)}
        {!ids.length && <span>Sin póliza vinculada</span>}
        {link && <a className='text-blue-700 underline' href={link} rel='noopener noreferrer' target='_blank'>
          Abrir en LibreCarga
        </a>}
      </div>
      {open && <section className='min-w-0 space-y-1 wrap-anywhere rounded-lg border p-3' aria-label='Soporte del movimiento'>
        <h4 className='font-semibold'>{d.reference} · {d.date} · versión {p.version}</h4>
        <p>Origen · {p.source}</p>
        {d.support && <p>Respaldo · {d.support}</p>}
        <AccrualDetails p={p} />
        {d.allocations?.map((part,i) => {
          const shipment = shipmentLink(link, part.shipmentId);
          return <p key={i}>Expediente {part.reference} · {part.mode} · {money(part.amount,d.currency)}
            {shipment && <a className='ml-2 text-blue-700 underline' target='_blank' rel='noopener noreferrer'
              href={shipment}>Abrir expediente contable</a>}
          </p>;
        })}
        {d.commissions?.map((c,i) => <p key={i}>Comisión {c.source} · {money(c.amount,d.currency)}</p>)}
        {d.xml && <details><summary>XML de origen</summary><pre className='max-h-64 overflow-auto'>{d.xml}</pre></details>}
        {!d.support && !d.xml && <p>Coteja el documento y sus relaciones en LibreCarga antes de decidir.</p>}
      </section>}
      {journal && <Journal company={p.company_id} id={journal} />}
    </div>
  );
}
