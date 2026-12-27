import { sourceDigest } from '../../lib/librecarga/huellaPdf';
import { foreignSuppliers } from '../../lib/librecarga/extranjero';
import { PolizaAnterior } from './PolizaAnterior';
import { SelectorRep } from './SelectorRep';
import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { useToast } from '../../context/ToastContext';
import type { Company } from '../../shared/types';
import { catalog, decide, preview, previousJournal, repCandidates } from '../../lib/librecarga/servicio';
import { kindLabel, type Plan, type Proposal, type ReviewOptions } from '../../lib/librecarga/types';
import { initialReviewDate, minimumReviewDate } from '../../lib/librecarga/propuesta';
import { input, message } from './comun';
import { DetallePropuesta, Relaciones, ProveedorExtranjero } from './DetallePropuesta';
import { SaldoApertura } from './SaldoApertura';
import { ConfirmarPropuesta } from './ConfirmarPropuesta';
import { Soporte } from './Soporte';
import { RecordarClasificacion } from './RecordarClasificacion';

export type ReviewDraft = { key: string; options: ReviewOptions; reason: string };

export function Revision(
  { p, company, connected, connectionHint, close, draft, onDraft }: {
    p: Proposal; company: Company; connected: boolean; connectionHint?: string; close: () => void;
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
    [error, setError] = useState<{ action: 'preview' | 'approve' | 'reject'; text: string }>();
  const reasonId = useId();
  const qc = useQueryClient(), toast = useToast(), data = p.data;
  const supplier = p.kind === 'rep' && p.source.startsWith('supplier:'),
    editable = connected && ['pending', 'blocked'].includes(p.status);
  const reviewSupplierChange = supplier && p.status === 'blocked' &&
    (data.state === 'cancelled' || data.state === 'excluded' || p.reason?.startsWith('REP ya vinculado ('));
  const canSelectRep = supplier && !reviewSupplierChange;
  const blocked = p.status === 'blocked' && !(canSelectRep && options.repUuid);
  const blockHint = !editable || !blocked || reviewSupplierChange ? undefined
    : canSelectRep ? 'Selecciona el REP de la bóveda para previsualizar la contabilización.'
    : 'Revisa el bloqueo en LibreCarga y actualiza la bandeja cuando se haya resuelto.';
  const selectSupplier = !!data.foreign && p.kind.startsWith('purchase') && data.state === 'active';
  const reps = useQuery({
    queryKey: ['lc', company.id, 'rep', data.relatedUuid],
    queryFn: () => repCandidates(company.id, data.relatedUuid!),
    enabled: canSelectRep && !!data.relatedUuid && editable,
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
  const suppliers = selectSupplier && parties.isSuccess
    ? foreignSuppliers(company.id, parties.data.parties, parties.data.accounts) : [];
  const missingSupport = selectSupplier && (!sourceDigest(data.support) || !suppliers.some(t => t.id === options.thirdPartyId));
  const accountLabel = openingAccount ? `${openingAccount.code} · ${openingAccount.name}`
    : parties.isLoading ? 'Consultando…' : 'Pendiente de verificar';
  function change(part: Partial<ReviewOptions>) {
    const next = { ...options, ...part };
    setOptions(next);
    onDraft?.({ key, options: next, reason });
    setShown(undefined);
    setError(undefined);
  }
  const calculate = useMutation({
    mutationFn: () => preview(company, p.id, options),
    onSuccess: (plan) => {
      setShown(plan);
      setError(undefined);
    },
    onError: (e) => {
      setShown(undefined);
      setError({ action: 'preview', text: message(e) });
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
    onError: (e, action) => {
      setShown(undefined);
      setError({ action, text: message(e) });
    },
  });
  const busy = review.isPending || calculate.isPending;
  const minimum = minimumReviewDate(p, prior.data?.pol.fecha);
  const early = !!minimum && !!options.date && options.date < minimum;
  return (
    <SectionCard
      title={kindLabel[p.kind] + ' · ' + data.reference}
      headerClassName='wrap-anywhere'
      subtitle={connectionHint && 'Solo consulta. ' + connectionHint}
      actions={<Button size='sm' variant='ghost' onClick={close}>Cerrar detalle</Button>}
    >
      <div className='space-y-4 wrap-anywhere text-xs text-slate-700'>
        <DetallePropuesta company={company} p={p} />
        <Soporte p={p} />
        {connected && p.company_id === company.id && p.kind === 'purchase' && p.status === 'approved' &&
          p.poliza_id && data.state === 'active' && !data.opening && !data.foreign &&
          <RecordarClasificacion key={key} company={company.id} source={p.id} />}
        {p.previous_poliza_id && <PolizaAnterior prior={prior} registered={p.status === 'approved'} />}
        <Relaciones p={p} reasonId={reasonId} blockHint={blockHint} />
        {editable && (
          <fieldset disabled={busy} className='min-w-0 space-y-3'>
            <label className='block font-medium text-slate-700'>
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
            {canSelectRep && (
              <SelectorRep reps={reps} batch={data.supplierBatch} value={options.repUuid}
                select={(repUuid) => change({ repUuid })} />
            )}
            {selectSupplier && (
              <ProveedorExtranjero suppliers={suppliers} loading={parties.isPending} error={parties.error}
                value={options.thirdPartyId} select={thirdPartyId => change({ thirdPartyId })} />
            )}
            {data.opening && (
              <SaldoApertura p={p} accountLabel={accountLabel} error={parties.error} options={options} change={change} />
            )}
            <Button
              variant='secondary'
              aria-describedby={blocked ? reasonId : undefined}
              disabled={!options.date || early || blocked || missingSupport}
              onClick={() => {
                setError(undefined);
                setShown(undefined);
                calculate.mutate();
              }}
            >
              Previsualizar contabilización
            </Button>
            {error && error.action !== 'reject' && <p role='alert' className='text-red-700'>{error.text}</p>}
            {shown && !blocked && (
              <ConfirmarPropuesta
                shown={shown} data={data}
                disabled={early || missingSupport || (!!p.previous_poliza_id && !prior.isSuccess)}
                approve={() => review.mutate('approve')}
              />
            )}
            <div className='space-y-2 border-t pt-3'>
              <label className='block font-medium text-slate-700'>
                Motivo del rechazo<input
                  className={input}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => {
                    if (error?.action === 'reject') setError(undefined);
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
              {error?.action === 'reject' && <p role='alert' className='text-red-700'>{error.text}</p>}
            </div>
          </fieldset>
        )}
      </div>
    </SectionCard>
  );
}
