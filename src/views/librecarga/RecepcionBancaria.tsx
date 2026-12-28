import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { invalidateAccountingQueries } from '../../lib/api-client';
import { checkReviewMode, reviewAccess } from '../../lib/bank-review';
import { incorporateStatement, receivedStatements, type BankDocument, type InboxScope } from '../../lib/librecarga/recepcion-bancaria';
import { DocumentoBancario, totalMovimientos } from './DocumentoBancario';
import { c1, c121 } from '../../components/ui/cls';

type Props = {
  originBank?: string; initialMonth?: string; focusReceipt?: string; focusVersion?: number; remember?: (month: string, id?: string) => void;
  scope: InboxScope; readOnly?: boolean; configure?: () => void };

export function ConsultaDocumental({ scope }: Pick<Props, 'scope'>) {
  const [open, show] = useState(false);
  return <div className="mb-3 space-y-3">
    <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => show(!open)}>
      {open ? 'Ocultar originales de LibreCarga' : 'Consultar originales de LibreCarga sin elegir auxiliar'}
    </Button>
    {open && <RecepcionBancaria scope={scope} readOnly />}
  </div>;
}

export function RecepcionBancaria(props: Props) {
  const { actor, company, month, year } = props.scope;
  if (!actor || !company || !checkReviewMode()) return null;
  return <Bandeja key={JSON.stringify([actor, company, year, month, props.readOnly])} {...props} />;
}

function validPeriod(period: string) {
  return /^(19\d\d|[2-9]\d\d\d)-(0[1-9]|1[0-2])$/.test(period) && Number(period.slice(0, 4)) <= 9998;
}

function Bandeja({ scope: initial, readOnly, configure, initialMonth, focusReceipt, focusVersion, remember, originBank }: Props) {
  const client = useQueryClient();
  const [period, change] = useState(initialMonth ?? initial.year + '-' + String(Math.min(initial.month, 12)).padStart(2, '0'));
  const scope = { actor: initial.actor, company: initial.company, year: Number(period.slice(0, 4)), month: Number(period.slice(5)) };
  const valid = validPeriod(period);
  const key = ['erp27-inbox', scope];
  const query = useQuery({
    queryKey: key, enabled: valid, gcTime: 0, retry: false, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      if (!(await reviewAccess(scope.company)).bank) throw Error('Sin autorización bancaria.');
      signal.throwIfAborted();
      return receivedStatements(scope, signal);
    },
  });
  const pending = useRef(false);
  const submit = useMutation({
    retry: false, networkMode: 'always', gcTime: 0,
    mutationFn: (item: BankDocument) => incorporateStatement(scope, item),
    onSettled: () => {
      // Incluso si se perdió el acuse, el servidor pudo haber confirmado la incorporación.
      invalidateAccountingQueries(client, ['bank-reconciliation', 'deliverables-bank-recon'], scope.company);
      for (const area of ['erp27-statements', 'erp27-bank', 'erp27-inbox']) {
        void client.invalidateQueries({ queryKey: [area, { company: scope.company }] });
      }
      pending.current = false;
    },
  });
  const pinned = focusVersion !== undefined && period === initialMonth;
  const receipts = query.data?.filter(([current]) => (!originBank || current?.bankId === originBank) &&
    (!pinned || current?.id === focusReceipt));
  const outdated = pinned && receipts?.[0]?.[0]?.version !== focusVersion;
  const disabled = submit.isPending || submit.isError || query.isFetching;
  function confirm(item: BankDocument) {
    if (pending.current || disabled || readOnly) return;
    pending.current = true;
    submit.mutate(item);
  }
  return <SectionCard title="Estados bancarios de LibreCarga" bodyClassName="min-w-0 space-y-3">
    {!originBank && <p className={c1}>La recepción del PDF es independiente de los envíos contables. Puedes consultarlo sin auxiliar.
      La incorporación a conciliación requiere la confirmación de un contador acreditado.</p>}
    <div className="flex flex-wrap items-end gap-3 text-xs">
      <label className="grid gap-1 font-medium text-slate-700">Mes de consulta
        <input type="month" min="1900-01" max="9998-12" value={period} disabled={submit.isPending}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" onChange={e => { change(e.target.value); submit.reset(); if (validPeriod(e.target.value)) remember?.(e.target.value); }} />
      </label>
      <Button variant="secondary" size="sm" disabled={!valid || query.isFetching || submit.isPending}
        onClick={() => { submit.reset(); void query.refetch(); }}>Actualizar recepción</Button>
    </div>
    <p className={c1}>Cambiar el mes aquí conserva el periodo contable seleccionado.</p>
    {originBank && <p className={c121}>Cuenta seleccionada en LibreCarga · Solo lectura</p>}
    {readOnly && !originBank && <p className={c1}>Solo consulta. La incorporación se confirma en Integraciones → LibreCarga → Estados bancarios.</p>}
    {submit.isPending && <p role="status">Verificando la incorporación…</p>}
    {submit.isSuccess && <p role="status">Incorporación confirmada · {totalMovimientos(submit.data.count)}.
      Consulta Bancos o, si hubo traslado, el diario de apertura. No se crearon pólizas ni cruces.</p>}
    {submit.isError && <p role="alert">No se pudo confirmar el resultado. Actualiza la recepción antes de reintentar.
      Revisa la versión vigente, el auxiliar, los periodos abiertos y posibles duplicados.</p>}
    {!valid ? <p role="alert">Elige un mes de consulta válido.</p> :
      query.isError ? <p role="alert">No se pudieron consultar los acuses. Comprueba la empresa y el permiso bancario.</p> :
      query.isFetching || !receipts ? <p role="status">Verificando los estados recibidos…</p> :
      outdated ? <p role="alert">El acuse solicitado cambió o ya no está disponible. Consulta la versión vigente en la recepción de la cuenta.</p> :
      !receipts.length ? <p role="status">Sin estados recibidos para este mes. Comprueba la entrega y el acuse en LibreCarga.</p> :
      receipts.map(versions => <DocumentoBancario
        key={JSON.stringify([period, versions[0]?.id, versions[0]?.version, versions[0]?.accountId, query.dataUpdatedAt])}
        scope={scope} versions={versions} originBank={originBank} focusReceipt={submit.isSuccess ? submit.variables.id : period === initialMonth ? focusReceipt : undefined}
        remember={remember ? id => remember(period, id) : undefined} submit={readOnly ? undefined : confirm} configure={configure} disabled={disabled} />)}
  </SectionCard>;
}
