import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button, LoadingState, SectionCard, StatusBadge, TableShell } from '../../components/ui';
import { dossierLookup, reconciliationDossier, type Dossier } from '../../lib/librecarga/dossier';
import { c3, c50, c85 } from '../../components/ui/cls';

const kinds = {
  sale: 'Venta', purchase: 'Compra', sale_credit: 'Nota de crédito de venta',
  purchase_credit: 'Nota de crédito de compra', rep: 'REP', receipt: 'Cobro', payment: 'Pago',
};
const statuses = {
  blocked: 'Bloqueado', pending: 'Pendiente', approved: 'Aprobado',
  linked: 'Vinculado', rejected: 'Rechazado', superseded: 'Sustituido',
};
const bankStatus = {
  missing: 'Original no recibido para esta cuenta', outdated: 'Cambió la versión del extracto',
  unverified: 'Original sin verificar', unconfirmed: 'La línea no coincide con la evidencia',
  not_incorporated: 'Pendiente de incorporar', incorporated: 'Incorporado',
};

function amount(value: string | null | undefined, currency: string) {
  if (value == null) return '—';
  return currency === 'XXX' ? value : Number(value).toLocaleString('es-MX', { style: 'currency', currency });
}

export function DossierConciliacion({ company, initial }: { company: string; initial?: string }) {
  const [input, setInput] = useState(initial ?? '');
  const [lookup, setLookup] = useState(initial ?? '');
  const [invalid, setInvalid] = useState(false);
  const q = useQuery({
    queryKey: ['lc', company, 'shipment-dossier', lookup],
    queryFn: () => reconciliationDossier(company, lookup),
    enabled: dossierLookup.test(lookup),
    retry: false,
  });
  function search(event: FormEvent) {
    event.preventDefault();
    const next = input.trim();
    const valid = dossierLookup.test(next);
    setInvalid(!valid);
    if (!valid) return;
    if (lookup === next) void q.refetch();
    else setLookup(next);
  }
  const item = q.data?.found === true ? q.data : null;
  return <SectionCard title='Expediente de conciliación'>
    <form className='flex flex-wrap items-end gap-2' onSubmit={search}>
      <label className='flex min-w-48 flex-col gap-1 text-sm'>
        Folio o UUID del embarque
        <input type='text' className='rounded-md border border-slate-300 p-2' maxLength={60}
          value={input} onChange={event => setInput(event.target.value)}
          aria-invalid={invalid || undefined} />
      </label>
      <Button type='submit' disabled={q.isFetching}>Consultar expediente</Button>
    </form>
    {invalid && <p role='alert' className={c3}>Escribe el folio o UUID exacto del embarque.</p>}
    {q.isFetching && <LoadingState title='Consultando el expediente…' />}
    {q.error && <p role='alert' className={c3}>{q.error.message}</p>}
    {q.data?.found === false && <p role='status'>No hay evidencia compartida para este embarque. Abre el expediente en LibreCarga y compártelo con LibrePaq.</p>}
    {item && <DossierDetail item={item} />}
  </SectionCard>;
}

function DossierDetail({ item }: { item: Dossier }) {
  return <div className='mt-4 space-y-4'>
    <div className='flex flex-wrap items-center gap-2'>
      <h3 className='font-semibold'>{item.reference}</h3>
      <span className='text-sm'>Evidencia de LibreCarga al {new Date(item.capturedAt).toLocaleString('es-MX')}.</span>
      {item.sourcePaused && <StatusBadge tone='amber'>Integración en pausa</StatusBadge>}
    </div>
    {item.originStale && <p role='status' className={c3}>La evidencia de origen tiene más de un día. Comparte una captura actual antes de tomarla como referencia.</p>}
    {item.documents.length === 0 ? <p>LibreCarga no compartió documentos para este embarque.</p> :
      <TableShell caption='Documentos, acuses y pólizas' tableClassName='text-sm'>
        <thead><tr className={c85}><th scope='col' className={c50}>Documento</th><th scope='col' className={c50}>Importe</th>
          <th scope='col' className={c50}>Acuse en LibrePaq</th><th scope='col' className={c50}>Póliza en LibrePaq</th></tr></thead>
        <tbody>{item.documents.map(row => <tr key={row.kind + ':' + row.sourceId + ':' + (row.relatedUuid ?? '')}>
          <td className={c50}>
            <strong>{kinds[row.kind]}</strong> · {row.reference || row.date}
            {row.vaultUnique && row.uuid && <div><Link to='/add' search={{ companyId: item.company, uuid: row.uuid }}
              className='text-blue-800 underline'>Ver CFDI{row.vaultStatus ? ' · ' + row.vaultStatus : ''}</Link></div>}
          </td>
          <td className={c50}>{amount(row.amount, row.currency)}</td>
          <td className={c50}>{row.ack ? statuses[row.ack.status] + ' · versión ' + row.ack.version
            : row.version ? 'Sin acuse confirmado para la versión ' + row.version : 'Sin versión compartida'}</td>
          <td className={c50}>{row.journalConflict ? 'Los identificadores de póliza discrepan' : row.journal ? <>
            <Link to='/polizas' search={{ companyId: item.company, polizaId: row.journal.journalId,
              ejercicio: String(row.journal.year), periodo: String(row.journal.month) }}
              className='text-blue-800 underline'>{row.journal.type} {row.journal.folio}</Link>
            {!row.journal.approved && <div>Revisar vigencia de la póliza</div>}
            {row.journal.temporary && <div>Partidas en cuenta temporal</div>}
          </> : 'Sin póliza acreditada'}</td>
        </tr>)}</tbody>
      </TableShell>}
    {item.applications.length === 0 ? <p>LibreCarga no compartió aplicaciones verificadas al extracto.</p> :
      <TableShell caption='Aplicaciones de LibreCarga y recepción en LibrePaq' tableClassName='text-sm'>
        <thead><tr className={c85}><th scope='col' className={c50}>Aplicación de origen</th><th scope='col' className={c50}>Documento</th>
          <th scope='col' className={c50}>Importe aplicado en origen</th><th scope='col' className={c50}>Original en LibrePaq</th></tr></thead>
        <tbody>{item.applications.map(row => {
          const doc = item.documents.find(d => d.uuid?.toUpperCase() === row.documentUuid.toUpperCase());
          const originalAvailable = row.bank.status === 'incorporated' || row.bank.status === 'not_incorporated';
          return <tr key={row.id + ':' + row.paymentId + ':' + row.documentUuid}>
            <td className={c50}>{row.direction === 'deposit' ? 'Depósito' : 'Cargo'} · {row.date}</td>
            <td className={c50}>{doc?.reference || row.documentUuid}</td>
            <td className={c50}>{amount(row.amount,row.currency)}{row.rate && <div>TC documentado {row.rate}</div>}</td>
            <td className={c50}>{bankStatus[row.bank.status]}{originalAvailable && <div>
              <Link to='/integraciones/librecarga' search={{ empresaBanco: item.company, mesBanco: row.date.slice(0, 7),
                cuentaOrigen: row.bankId, acuse: row.statementId, versionAcuse: row.statementVersion }}
                className='text-blue-800 underline'>Ver extracto · versión {row.statementVersion}</Link></div>}
              {row.bank.hasLedgerMatch && <div>La línea tiene cruces en libros. Verifica la parte de este documento.</div>}
            </td>
          </tr>;
        })}</tbody>
      </TableShell>}
  </div>;
}
