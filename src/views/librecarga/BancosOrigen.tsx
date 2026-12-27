import { useState } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { Button, SectionCard } from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';
import { availableAccounts, bankCatalog, mappingError, reassignBank, sourceName, type SourceBank, type SourceStatus } from '../../lib/librecarga/bancos';
import { saveMapping, type catalog } from '../../lib/librecarga/catalogos';
import { input } from './comun';

type Catalog = Awaited<ReturnType<typeof catalog>>;
const when = (value: string) => new Date(value).toLocaleString('es-MX', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
});

export function useBankCatalog(company: string, enabled = true) {
  const session = useOptionalCompany();
  return useQuery({
    queryKey: ['lc', company, 'bank-catalog', session?.actorId, session?.effectiveCompanyRole],
    queryFn: ({ signal }) => bankCatalog(company, signal),
    enabled, gcTime: 0, retry: false,
  });
}

export function useBankSettings(company: string, initialKey: string, local: UseQueryResult<Catalog>, onSaved?: (key: string) => void) {
  const banks = useBankCatalog(company);
  const banking = banks.data?.pilot;
  const bankOnly = initialKey.startsWith('bank:') && banking !== false;
  const refresh = () => { void banks.refetch(); void local.refetch(); };
  const panel = <>
    {banking && banks.data && (!initialKey || bankOnly) && <BancosOrigen
      company={company} status={banks.data} initialKey={initialKey} local={local.data} onSaved={onSaved} refresh={refresh} />}
    {banks.isError || (bankOnly && local.isError)
      ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">No se pudo consultar el catálogo bancario. <button type="button" className="font-semibold underline"
          onClick={refresh}>Reintentar</button></p>
      : bankOnly && !banks.data && <p role="status" className="text-xs text-slate-600">Consultando equivalencias bancarias…</p>}
  </>;
  return { banking, bankOnly, panel, showKey: (key: string) => banking === false || !key.startsWith('bank:') };
}

export function UltimoContacto({ status }: { status: SourceStatus }) {
  if (!status.connected) return null;
  if (!status.lastContactAt) return <p role="status" className="text-xs text-slate-600">Aún no hay contacto de LibreCarga para comprobar la cola de envíos. Pide a Tesorería verificar la conexión en LibreCarga y actualiza esta vista.</p>;
  return <p className="text-xs text-slate-600">
    Última comunicación de LibreCarga <time dateTime={status.lastContactAt}>{when(status.lastContactAt)}</time>.
    {' '}En ese momento había {status.queued} en cola y {status.failed} con error.{' '}
    {status.suspended ? 'Suspensión técnica. El administrador de la integración debe restablecer la comunicación.' :
      status.paused ? 'Envíos contables en pausa. Los PDF bancarios pueden recibirse por separado.' : 'Envíos contables activos.'}
    {!!status.failed && ' Pide al responsable de LibreCarga revisar las entregas fallidas y sus reintentos.'}
  </p>;
}

type RowProps = {
  company: string; source?: SourceBank; mapping: string; current?: string;
  local: Catalog; ambiguous?: boolean; onSaved?: (key: string) => void;
};

export function BankMapping({ company, source, mapping, current, local, ambiguous, onSaved }: RowProps) {
  const [reason, setReason] = useState('');
  const [verified, setVerified] = useState(false);
  const [choice, setChoice] = useState(current ?? '');
  const [confirm, setConfirm] = useState(false);
  const qc = useQueryClient();
  const account = local.accounts.find(a => a.id === current);
  const options = source && !ambiguous ? availableAccounts(company, source, local.accounts, local.mappings) : [];
  const chosen = options.find(option => option.id === choice);
  const valid = !!chosen;
  const changing = valid && !!current && choice !== current;
  const title = source ? sourceName(source) : 'Banco ausente del catálogo vigente';
  const save = useMutation({
    mutationFn: async ({ accountId, reason }: { accountId: string | null; reason: string }) => {
      if (accountId && current && source) {
        return reassignBank(company, source.bankId, current, accountId, reason);
      }
      await saveMapping({ company_id: company, key: mapping, account_id: accountId, segment_id: null });
      return null;
    },
    onSuccess: async (_, value) => {
      setConfirm(false);
      setVerified(false);
      setReason('');
      await qc.invalidateQueries({ queryKey: ['lc', company] });
      if (value.accountId) onSaved?.(mapping);
    },
  });
  return <div className="space-y-2 border-t border-slate-200 py-3 text-xs text-slate-700">
    <h4 className="text-sm font-semibold text-slate-900">{title}</h4>
    {current && <p className="text-xs text-slate-600">Auxiliar actual <span className="font-mono">{account ? account.code + ' · ' + account.name : 'no disponible'}</span></p>}
    {ambiguous ? <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950">Hay varias cuentas con esta terminación y moneda. Aclara el origen en LibreCarga.</p> :
      !source ? <p role="status" className="text-slate-600">Revisa si la cuenta sigue activa en LibreCarga. Se conservó la equivalencia.</p> :
      !options.length ? <p role="status" className="text-slate-600">Sin auxiliares disponibles. Revisa las equivalencias ocupadas. En el{' '}
        <a className="font-medium text-blue-800 underline" href="/cuentas" target="_blank" rel="noopener noreferrer">
          catálogo de cuentas (otra pestaña)
        </a>{' '}configura un auxiliar afectable del grupo 102 en {source.currency} para esta empresa.
        Vuelve aquí y pulsa «Actualizar catálogo».</p> :
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 basis-full text-xs font-medium text-slate-700 sm:flex-1">Auxiliar de LibrePaq
          <select className={input + ' erp-select-standalone'} aria-label={'Auxiliar para ' + title} disabled={save.isPending}
            value={valid ? choice : ''} onChange={e => { setChoice(e.target.value); setConfirm(false); setVerified(false); setReason(''); save.reset(); }}>
            <option value="">Seleccionar auxiliar</option>
            {options.map(a => <option key={a.id} value={a.id}>{a.code} · {a.name} · {a.currency}</option>)}
          </select>
          {chosen && <span className="mt-1 block wrap-anywhere font-mono text-slate-700 sm:hidden">
            {chosen.code} · {chosen.name} · {chosen.currency}
          </span>}
        </label>
        {chosen && choice !== current && <div className="basis-full space-y-2 text-xs">
          {changing && <label className="block font-medium text-slate-700">Motivo del cambio de auxiliar (8 a 300 caracteres)
            <input className={input} maxLength={300} value={reason} disabled={save.isPending}
              onChange={e => { setReason(e.target.value); setVerified(false); }} />
            <span className="mt-1 block font-normal text-slate-600">El cambio reasigna los estados y sus líneas sin modificar las pólizas. Los cruces confirmados y periodos cerrados lo impiden.</span>
          </label>}
          <label className="flex items-start gap-2 text-slate-700">
            <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-blue-700 accent-blue-700" checked={verified} disabled={save.isPending} onChange={e => setVerified(e.target.checked)} />
            Verifiqué que {title} corresponde a {chosen.code} · {chosen.name} · {chosen.currency}.
          </label>
        </div>}
        <Button size="sm" disabled={save.isPending || !valid || choice === current || !verified ||
          (changing && reason.trim().length < 8)} onClick={() => save.mutate({ accountId: choice, reason })}>
          {changing ? 'Confirmar cambio de auxiliar' : 'Guardar equivalencia bancaria'}
        </Button>
      </div>}
    {current && source && !options.some(a => a.id === current) &&
      <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950">El auxiliar actual no coincide con la moneda, está ocupado o dejó de ser afectable.</p>}
    {current && (confirm ? <div className="flex flex-wrap items-center gap-2 text-xs">
      <span>Sin equivalencia puedes recibir originales. Para incorporar movimientos a conciliación se requiere un auxiliar válido.</span>
      <Button variant="danger" size="sm" disabled={save.isPending} onClick={() => save.mutate({ accountId: null, reason: '' })}>Confirmar retiro</Button>
      <Button variant="secondary" size="sm" disabled={save.isPending} onClick={() => setConfirm(false)}>Cancelar</Button>
    </div> : <Button variant="danger-outline" size="sm" disabled={save.isPending}
      onClick={() => setConfirm(true)}>Quitar equivalencia bancaria</Button>)}
    {save.error && <p role="alert" className="text-red-800">{mappingError(save.error)}</p>}
    {save.isSuccess && <p role="status" className="text-emerald-800">Equivalencia bancaria actualizada.</p>}
  </div>;
}

export function BancosOrigen({ company, status, local, initialKey, onSaved, refresh }: {
  company: string; status: SourceStatus; local?: Catalog; initialKey: string;
  onSaved?: (key: string) => void; refresh: () => void;
}) {
  const sources = new Map(status.accounts.map(row => ['bank:' + row.bankId, row]));
  const mapped = new Map(local?.mappings.filter(m => m.key.startsWith('bank:')).map(m => [m.key, m.account_id]));
  const keys = initialKey ? [initialKey] : [...new Set([...sources.keys(), ...mapped.keys()])];
  return <SectionCard title="Equivalencias bancarias" actions={<Button variant="secondary" size="sm"
    onClick={refresh}>Actualizar catálogo</Button>}>
    <div className="space-y-3 text-xs text-slate-700">
      <UltimoContacto status={status} />
      {!status.connected ? <p className="text-slate-600">Se necesita un vínculo activo para consultar el catálogo de bancos.</p> :
       !status.authorized ? <p className="text-slate-600">El titular del despacho debe autorizarte para configurar los auxiliares bancarios.</p> :
       <>
        <p className="text-slate-600">Elige un auxiliar exclusivo por cuenta. El PDF se carga una vez en LibreCarga y se comparte aun durante la pausa contable.</p>
        {status.suspended && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950">La suspensión técnica detiene las actualizaciones del catálogo y las entregas de estados.</p>}
        {status.receivedAt ? <p className="text-xs text-slate-600">Último catálogo recibido el {when(status.receivedAt)}.</p> :
          <p role="status" className="text-slate-600">Catálogo pendiente. Verifica el vínculo y la última comunicación en LibreCarga.</p>}
        {status.receivedAt && !sources.size && <p role="status" className="text-slate-600">LibreCarga no envió cuentas compatibles. Revisa las cuentas activas de BBVA o Banco Base en MXN y USD y sus terminaciones.</p>}
        {local && keys.map(key => {
          const source = sources.get(key);
          const current = mapped.get(key) ?? undefined;
          const ambiguous = !!source && status.accounts.filter(a => sourceName(a) === sourceName(source)).length > 1;
          return <BankMapping key={company + ':' + key + ':' + current + ':' + (source ? sourceName(source) : 'ausente')} mapping={key}
            {...{ company, source, current, ambiguous, local, onSaved }} />;
        })}
      </>}
    </div>
  </SectionCard>;
}
