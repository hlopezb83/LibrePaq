import { LibreCargaPdfButton } from '../../components/LibreCargaPdfButton';
import { sourceDigest } from '../../lib/librecarga/huellaPdf';
import { PolizaAnterior } from './PolizaAnterior';
import { Partidas } from './Partidas';
import { SelectorRep } from './SelectorRep';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { useToast } from '../../context/ToastContext';
import type { Company } from '../../shared/types';
import { catalog, decide, preview, previousJournal, repCandidates } from '../../lib/librecarga/servicio';
import { kindLabel, type Plan, type Proposal, type ReviewOptions } from '../../lib/librecarga/types';
import { initialReviewDate, minimumReviewDate } from '../../lib/librecarga/propuesta';
import { input, message, money, statuses } from './comun';

export type ReviewDraft = { key: string; options: ReviewOptions; reason: string };

export function Revision(
  { p, company, connected, close, draft, onDraft }: {
    p: Proposal; company: Company; connected: boolean; close: () => void;
    draft?: ReviewDraft; onDraft?: (value: ReviewDraft) => void;
  },
) {
  // Conservar las entradas sólo para esta versión. El plan siempre se vuelve a calcular.
  const key = [company.id, p.id, p.version, p.updated_at].join(':');
  const saved = draft?.key === key ? draft : undefined;
  const [options, setOptions] = useState<ReviewOptions>(saved?.options ?? {
    date: initialReviewDate(p),
    openingVerified: false,
  });
  const [shown, setShown] = useState<Plan>(),
    [reason, setReason] = useState(saved?.reason ?? ''),
    [error, setError] = useState('');
  const qc = useQueryClient(), toast = useToast(), data = p.data;
  const supplier = p.kind === 'rep' && p.source.startsWith('supplier:'),
    editable = connected && ['pending', 'blocked'].includes(p.status);
  const reviewSupplierChange = supplier && p.status === 'blocked' &&
    (data.state === 'cancelled' || data.state === 'excluded' || p.reason?.startsWith('REP ya vinculado ('));
  const selectSupplier = !!data.foreign && p.kind.startsWith('purchase') && !data.opening &&
    data.state === 'active';
  const missingSupport = !!data.foreign && p.kind.startsWith('purchase') && data.state === 'active' &&
    !sourceDigest(data.support);
  const reps = useQuery({
    queryKey: ['lc', company.id, 'rep', data.relatedUuid],
    queryFn: () => repCandidates(company.id, data.relatedUuid!),
    enabled: supplier && !reviewSupplierChange && !!data.relatedUuid && editable,
  });
  const prior = useQuery({
    queryKey: ['lc', company.id, 'original', p.previous_poliza_id],
    queryFn: () => previousJournal(company.id, p.previous_poliza_id!),
    enabled: !!p.previous_poliza_id,
  });
  const parties = useQuery({
    queryKey: ['lc', company.id, 'catalog'],
    queryFn: () => catalog(company.id),
    enabled: editable && (selectSupplier || !!(data.opening && data.openingAccount)),
  });
  const openingAccount = parties.data?.accounts.find((account) => account.id === data.openingAccount);
  const accountLabel = openingAccount ? `${openingAccount.code} · ${openingAccount.name}`
    : parties.isLoading ? 'Consultando…' : 'Pendiente de verificar';
  function change(part: Partial<ReviewOptions>) {
    const next = { ...options, ...part };
    setOptions(next);
    onDraft?.({ key, options: next, reason });
    setShown(undefined);
    setError('');
  }
  const calculate = useMutation({
    mutationFn: () => preview(company, p.id, options),
    onSuccess: (plan) => {
      setShown(plan);
      setError('');
    },
    onError: (e) => {
      setShown(undefined);
      setError(message(e));
    },
  });
  const review = useMutation({
    mutationFn: (action: 'approve' | 'reject') =>
      decide(company, p, options, action, reason, action === 'approve' ? shown : undefined),
    onSuccess: () => {
      invalidateAccountingQueries(qc, company.id);
      void qc.invalidateQueries({ queryKey: ['lc', company.id] });
      toast.success('Revisión registrada');
      close();
    },
    onError: (e) => {
      setShown(undefined);
      setError(message(e));
    },
  });
  const busy = review.isPending || calculate.isPending;
  const minimum = minimumReviewDate(p, prior.data?.pol.fecha);
  const early = !!minimum && !!options.date && options.date < minimum;
  return (
    <SectionCard
      title={kindLabel[p.kind] + ' · ' + data.reference}
      actions={<Button size='sm' variant='ghost' onClick={close}>Cerrar detalle</Button>}
    >
      <div className='space-y-4'>
        <dl className='grid gap-x-6 gap-y-2 sm:grid-cols-2'>
          <div>
            <dt>Estado</dt>
            <dd>{statuses[p.status]} · versión {p.version}</dd>
          </div>
          <div>
            <dt>Importe de origen</dt>
            <dd>{money(data.amount, data.currency)} · TC {data.rate ?? 'sin informar'}</dd>
          </div>
          <div>
            <dt>Referencia de LibreCarga</dt>
            <dd className='break-all'>{p.source}</dd>
          </div>
          <div>
            <dt>Fecha de origen</dt>
            <dd>{data.date}</dd>
          </div>
          {data.reclassifiedOn && <div><dt>Fecha de desvinculación</dt><dd>{data.reclassifiedOn}</dd></div>}
          {data.state === 'cancelled' && <div><dt>Baja</dt><dd>{data.cancelledOn || 'Fecha por confirmar'}</dd></div>}
          {data.paymentOn && <div><dt>Fecha del pago</dt><dd>{data.paymentOn}</dd></div>}
          {data.uuid && (
            <div>
              <dt>UUID fiscal</dt>
              <dd className='break-all'>{data.uuid}</dd>
            </div>
          )}
          {data.relatedUuid && (
            <div>
              <dt>Factura relacionada</dt>
              <dd className='break-all'>{data.relatedUuid}</dd>
            </div>
          )}
          {data.rfc && (
            <div>
              <dt>RFC de la contraparte</dt>
              <dd>{data.rfc}</dd>
            </div>
          )}
          {data.bankId && (
            <div>
              <dt>Cuenta de origen</dt>
              <dd>{data.bankId}</dd>
            </div>
          )}
          {data.foreign && (p.kind === 'purchase' || p.kind === 'purchase_credit') && (
            <div>
              <dt>PDF de origen</dt>
              <dd>
                {sourceDigest(data.support)
                  ? (
                    <LibreCargaPdfButton
                      company={company.id}
                      source={{ event: p.id, support: data.support! }}
                      reference={data.reference}
                    />
                  )
                  : 'Pendiente de respaldo PDF verificado en LibreCarga.'}
              </dd>
            </div>
          )}
          {data.support && !data.foreign && (
            <div>
              <dt>Soporte de origen</dt>
              <dd className='break-all'>{data.support}</dd>
            </div>
          )}
          {p.poliza_id && (
            <div>
              <dt>{data.state === 'cancelled' && p.status === 'approved' ? 'Reversión registrada' : 'Póliza registrada'}</dt>
              <dd>{p.poliza_id}</dd>
            </div>
          )}
          {p.previous_poliza_id && (
            <div>
              <dt>{p.status === 'approved' ? 'Póliza revertida' : 'Póliza por revertir'}</dt>
              <dd>{p.previous_poliza_id}</dd>
            </div>
          )}
        </dl>
        {p.previous_poliza_id && <PolizaAnterior prior={prior} registered={p.status === 'approved'} />}
        {data.category === 'banco_sin_aplicacion' && (
          <p>
            Cartola por identificar. El movimiento se registra en bancos y en la cuenta de{' '}
            {p.kind === 'receipt' ? 'cobros' : 'pagos'}{' '}
            sin aplicación. La cartera y el IVA se revisan cuando se identifique la operación. Para una
            reclasificación, elige la fecha en que se desvinculó la aplicación.
          </p>
        )}
        {p.kind === 'commission_payment' && data.support?.startsWith('bank:') && data.state === 'active' && (
          <p>Aprueba primero el cargo bancario {data.reference}. Esta póliza aplica el pago a la comisión sin volver a descontarlo del banco.</p>
        )}
        {(p.reason || data.issue) && <p role='status'>{p.reason || data.issue}</p>}
        {!!data.allocations?.length && (
          <details>
            <summary>Distribución por embarque ({data.allocations.length})</summary>
            <ul>
              {data.allocations.map((a, i) => (
                <li key={i}>
                  {a.reference} · {a.mode} · {money(a.amount, data.currency)}
                  {a.thirdParty ? ' · por cuenta de terceros' : ''}
                </li>
              ))}
            </ul>
          </details>
        )}
        {!!data.applications?.length && (
          <details>
            <summary>Aplicaciones ({data.applications.length})</summary>
            <ul>
              {data.applications.map((a, i) => (
                <li key={i} className='break-all'>
                  {a.uuid || a.id} · {money(a.applied, a.currency)} · TC {a.rate ?? 'pendiente'}
                </li>
              ))}
            </ul>
          </details>
        )}
        {editable && (
          <fieldset disabled={busy} className='space-y-3'>
            <label className='block'>
              Fecha de contabilización<input
                type='date'
                min={minimum}
                required
                className={input}
                value={options.date}
                onChange={(e) => change({ date: e.target.value })}
              />
            </label>
            {data.state === 'cancelled' && !data.cancelledOn && (
              <p>La baja no tiene fecha confirmada. Verifícala antes de elegir la fecha contable.</p>
            )}
            {early && <p role='alert'>Elige el {minimum} o una fecha posterior en un período abierto.</p>}
            {supplier && !reviewSupplierChange && (
              <SelectorRep reps={reps} batch={data.supplierBatch} value={options.repUuid}
                select={(repUuid) => change({ repUuid })} />
            )}
            {selectSupplier && (
              <label className='block'>
                Proveedor extranjero del catálogo<select
                  className={input}
                  value={options.thirdPartyId || ''}
                  onChange={(e) => change({ thirdPartyId: e.target.value })}
                >
                  <option value=''>Seleccionar tercero</option>
                  {parties.data?.parties.filter((t) => t.rol !== 'CLIENTE' && t.pais && t.idFiscal).map(
                    (t) => <option key={t.id} value={t.id}>{t.nombre} · {t.pais} · {t.idFiscal}</option>,
                  )}
                </select>
                {parties.isError && message(parties.error)}
              </label>
            )}
            {data.opening && (
              <div className='rounded-md border p-3 space-y-2'>
                <p>Auxiliar de cotejo <strong>{accountLabel}</strong></p>
                {parties.isError && <p role='alert'>{message(parties.error)}</p>}
                <p>
                  Saldo al corte {data.cutoff} ·{' '}
                  {money(data.openAmount ?? 0, data.currency)}. Saldo contable de la cuenta{' '}
                  {data.existingBalance == null ? 'pendiente de cotejo' : money(data.existingBalance)}.
                </p>
                {!p.source.startsWith('opening:') && (
                  <label className='block'>
                    Saldo documental faltante ({data.currency})<input
                      className={input}
                      type='number'
                      min='0'
                      step='0.01'
                      value={options.openingAmount ?? ''}
                      onChange={(e) =>
                        change({ openingAmount: e.target.value === '' ? undefined : Number(e.target.value) })}
                    />
                  </label>
                )}
                <label>
                  <input
                    type='checkbox'
                    checked={options.openingVerified}
                    onChange={(e) => change({ openingVerified: e.target.checked })}
                  />{' '}
                  Verifiqué en bóveda, pólizas y saldos el importe faltante al corte.
                </label>
              </div>
            )}
            <Button
              variant='secondary'
              disabled={!options.date || early || reviewSupplierChange || missingSupport || (selectSupplier && !options.thirdPartyId)}
              onClick={() => {
                setShown(undefined);
                calculate.mutate();
              }}
            >
              Previsualizar contabilización
            </Button>
            {shown && (
              <div className='space-y-2'>
                {shown.poliza.supplierBatchId && data.supplierBatch && (
                  <div role='status' className='rounded-md border p-3'>
                    <p>Este REP cubre el lote completo. Al aprobar se vinculan todos estos pagos.</p>
                    <ul>
                      {data.supplierBatch.applications.map((a) => (
                        <li key={a.id} className='break-all'>
                          {a.uuid} · {money(a.amount, data.currency)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Partidas shown={shown} currency={data.currency} reversal={data.state === 'cancelled'} />
                <Button
                  disabled={early || (!!p.previous_poliza_id && !prior.isSuccess)}
                  onClick={() => review.mutate('approve')}
                >
                  Aprobar {data.state === 'cancelled' ? 'reversión' : 'propuesta'}
                </Button>
              </div>
            )}
            <div className='space-y-2 border-t pt-3'>
              <label className='block'>
                Motivo del rechazo<input
                  className={input}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    onDraft?.({ key, options, reason: e.target.value });
                  }}
                />
              </label>
              <Button
                variant='danger-outline'
                disabled={!reason.trim()}
                onClick={() => review.mutate('reject')}
              >
                Rechazar propuesta
              </Button>
            </div>
          </fieldset>
        )}
        {error && <p role='alert' className='text-red-700'>{error}</p>}
      </div>
    </SectionCard>
  );
}
