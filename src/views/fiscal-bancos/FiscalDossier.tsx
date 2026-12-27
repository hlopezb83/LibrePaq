import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useOptionalAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/api-client';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import { dossierRequest, downloadEvidence } from '../../lib/fiscal-dossier';
import { currentDocuments, kinds, summarizeFolio, type Dossier, type DossierCommand, type DocumentRow } from '../../shared/fiscal-dossier';
import { getButtonClasses } from '../../components/ui';
import { ApprovalForm, EvidenceForm, money } from './FiscalDossierForms';

type Scope = { companyId: string; year: number; period: number };

export function FiscalDossier(scope: Scope) {
  const s = useOptionalCompany();
  const auth = useOptionalAuth();
  const [open,setOpen] = useState(false);
  if (!s || !auth || auth.loading || auth.isSuspended || auth.hasAdminAccess || auth.isGuest || s.isRoleResolving || s.isReadOnlyClient || s.isReadOnlySupportMode ||
    !['AUXILIAR','CONTADOR','SOCIO','OWNER'].includes(s.effectiveCompanyRole ?? '') || isGuestDemoMode() ||
    !s.activeCompany || scope.companyId !== s.activeCompany.id || scope.period < 1 || scope.period > 12) return null;
  const key = [scope.companyId,s.actorId,s.effectiveCompanyRole,scope.year,scope.period].join('-');
  return <section className="space-y-3 rounded-2xl border border-slate-300/90 bg-white p-4 sm:p-5 text-xs text-slate-800 shadow-2xs print:hidden">
    <button className="flex w-full items-center justify-between gap-2 text-left text-xs sm:text-sm font-bold text-slate-900 cursor-pointer" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{open ? '−' : '+'} Expediente fiscal privado · <span className="font-mono">{s.activeCompany.rfc}</span> · <span className="font-mono tabular-nums">{scope.period}/{scope.year}</span></span>
    </button>
    {open && <Month key={key} {...scope} rfc={s.activeCompany.rfc} />}
  </section>;
}

function Month({ companyId,year,period,rfc }: Scope & { rfc: string }) {
  const month = year*100+period;
  const client = useQueryClient();
  const [status,setStatus] = useState('');
  const [busy,setBusy] = useState(false);
  const [version,setVersion] = useState(0);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey:['fiscal-workpaper',companyId,year,period],
    queryFn: () => apiClient.getFiscalWorkpaper(companyId,year,period)
  });
  // Los anexos privados nunca se guardan en la caché compartida de reportes.
  const [state,setState] = useState<Dossier>();
  async function perform(fn:()=>Promise<string>) {
    if (busy) return;
    setStatus('');
    setBusy(true);
    try { setStatus(await fn()); }
    catch (err) { setStatus(err instanceof Error ? err.message : 'No fue posible completar la operación.'); }
    finally { setBusy(false); }
  }
  const reload = async () => {
    // Si el acceso cambió, la pantalla no debe conservar los datos de la consulta anterior.
    setState(undefined);
    setState(await dossierRequest<Dossier>(companyId,month,{ action:'list' }));
    setVersion(v => v+1);
  };
  const run = (operation:()=>Promise<DossierCommand>) => perform(async () => {
    const cmd = await operation();
    const result = await dossierRequest<{ duplicate?: boolean }>(companyId,month,cmd);
    if (cmd.action === 'approve') await client.invalidateQueries();
    await reload();
    return result.duplicate ? 'El original ya estaba registrado. Se conservó su clasificación.' :
      cmd.action === 'approve' ? 'Revisión registrada. Consulte Día 17 del periodo de destino.' : 'Original conservado. Revise el cotejo.';
  });
  const download = (row?:DocumentRow) => perform(async () => {
    if (state) await downloadEvidence(companyId,month,state,row);
    return 'Descarga preparada.';
  });
  const active = currentDocuments(state?.documents ?? []);
  const book = data && data.company.id === companyId && data.periodo === period && data.ejercicio === year
    ? Math.round(data.ivaDefinitivo.ivaRetenidoPorPagar*100) : undefined;
  const last = state?.reviews[0];
  return <fieldset disabled={busy} className="min-w-0 space-y-3 text-xs">
    <p className="font-sans text-xs leading-relaxed text-slate-600">En un despacho verificado, el titular tiene acceso automático. Para adjuntar o consultar documentos como colaborador, pide al titular que te autorice para esta empresa en Equipo y Bitácora.</p>
    <div className="flex flex-wrap items-center gap-2.5">
      <button type="button" className={getButtonClasses('secondary', 'sm')} onClick={() => perform(async () => {
        await Promise.all([refetch(), reload()]);
        return 'Consulta actualizada.';
      })}>{state ? 'Actualizar cotejo' : 'Consultar documentos del mes'}</button>
      {state && state.documents.length>0 && <button type="button" className={getButtonClasses('secondary', 'sm')} onClick={() => download()}>Descargar ZIP con índice</button>}
      <span className="text-xs text-slate-700">{isLoading ? 'Consultando Día 17…' : error || book === undefined ? 'Cotejo contable no disponible' : <>IVA retenido por pagar en Día 17 · <strong className="font-mono tabular-nums text-slate-900">{money(book)}</strong></>}</span>
    </div>
    <p role="status" className="text-xs font-medium text-slate-700">{busy ? 'Procesando…' : status}</p>
    {state && <>
      <details className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
        <summary className="cursor-pointer font-semibold text-slate-800">Auxiliar de retenciones por proveedor · <span className="font-mono tabular-nums">{state.journal.length}</span> movimientos</summary>
        <p className="mt-2 font-sans text-xs text-slate-600">Compare los cargos diferidos en 119 con los abonos exigibles en 216. Identifique manualmente los movimientos sin UUID o proveedor.</p>
        {state.journal.map(row => <p key={row.id} className="break-words border-b border-slate-200 py-2 font-sans text-xs text-slate-700 last:border-b-0">
          <span className="font-semibold text-slate-900">{row.supplier ?? 'Proveedor por identificar'}</span> ·{' '}
          <span className="font-mono tabular-nums text-slate-600">{row.uuid ?? 'Sin UUID'} · {row.code} · Cargo {money(row.dr)} · Abono {money(row.cr)} · {row.ref} · Póliza {row.voucher}</span>
        </p>)}
      </details>
      {last && <p className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs leading-relaxed text-blue-950">Última aprobación · <span className="font-mono font-semibold">{last.folio}</span> · <span className="font-mono tabular-nums font-semibold">{money(last.validated)}</span> validados · <span className="font-mono tabular-nums">{money(last.credit)}</span> acreditable y <span className="font-mono tabular-nums">{money(last.expense)}</span> no acreditable en <span className="font-mono tabular-nums">{last.target}</span>.
        {last.validated > last.credit + last.expense && <> Principal validado sin distribuir <span className="font-mono tabular-nums">{money(last.validated-last.credit-last.expense)}</span>.</>}
        {state.documents.some(d => !last.documents.includes(d.id) && Date.parse(d.created) >= Date.parse(last.created)) &&
          ' Hay evidencia posterior. Revise diferencias antes de modificar la aplicación.'}</p>}
      {!state.documents.length && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">Faltan declaración y acuse. Adjunte el recibo cuando exista pago.</p>}
      {[...new Set(active.map(x => x.folio))].map(folio => {
        const f = summarizeFolio(state.documents,folio,book);
        const approved = last?.folio === folio && JSON.stringify(last.documents) === JSON.stringify(f.documents);
        return <article key={folio} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 text-xs">
          <h4 className="text-xs font-bold text-slate-900"><span className="font-mono">Folio {folio}</span> · {approved && f.status === 'Pago por verificar' ? 'Revisado' : f.status}</h4>
          {f.declared !== undefined && <p className="text-xs text-slate-700">IVA retenido declarado <span className="font-mono tabular-nums font-semibold">{money(f.declared)}</span> · Recibos <span className="font-mono tabular-nums font-semibold">{money(f.paid)}</span> ·
            Pendiente <span className="font-mono tabular-nums font-semibold">{money(Math.max(0,f.declared-f.paid))}</span>{book !== undefined && <> · Libros menos declarado <span className="font-mono tabular-nums font-semibold">{money(book-f.declared)}</span></>}</p>}
          {active.filter(d => d.folio === folio).map(d => <div key={d.id} className="break-words space-y-0.5 text-xs text-slate-700">
            <button className="cursor-pointer text-left font-semibold text-blue-800 underline underline-offset-2 hover:text-blue-900" type="button" onClick={() => download(d)}>{kinds[d.kind]} · {d.name}</button>
            {d.concepts.map(c => <p key={c.code} className="text-xs">
              <span className="font-mono font-semibold">{c.code}</span> · {d.kind === 'receipt' ? 'Principal pagado' : 'A cargo'} <span className="font-mono tabular-nums">{money(c.cents)}</span>
              {!!c.favor && <> · A favor <span className="font-mono tabular-nums">{money(c.favor)}</span></>}
              {!!c.update && <> · Actualización <span className="font-mono tabular-nums">{money(c.update)}</span></>}
              {!!c.surcharge && <> · Recargos <span className="font-mono tabular-nums">{money(c.surcharge)}</span></>}
            </p>)}
            {d.filedOn && <p>Presentación SAT · <span className="font-mono tabular-nums">{d.filedOn}</span></p>}
            {d.kind==='receipt' && <p><span className="font-mono tabular-nums">{d.paidOn}</span> · <span className="font-mono">{d.reference}</span> · Actualización <span className="font-mono tabular-nums">{money(d.update)}</span> · Recargos <span className="font-mono tabular-nums">{money(d.surcharge)}</span></p>}
          </div>)}
          {book !== undefined && !error && <ApprovalForm key={version} {...{ dossier:state,month,folio,book,run }} />}
        </article>;
      })}
      <details className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
        <summary className="cursor-pointer font-semibold text-slate-800">Historial y versiones · <span className="font-mono tabular-nums">{state.documents.length}</span> documentos · <span className="font-mono tabular-nums">{state.reviews.length}</span> revisiones</summary>
        {state.documents.map(d => <p key={d.id} className="break-all border-b border-slate-200 py-1.5 text-xs text-slate-700 last:border-b-0"><span className="font-mono tabular-nums text-[11px] text-slate-600">{d.created}</span> · {d.author} · <span className="font-mono">{d.folio}</span> · {d.reason} ·{' '}
          <button className="cursor-pointer font-medium text-blue-800 underline underline-offset-2" type="button" onClick={() => download(d)}>{d.name}</button> · <span className="font-mono text-[11px] text-slate-600">SHA-256 {d.hash}</span></p>)}
        {state.reviews.map(r => <p key={r.id} className="break-words border-b border-slate-200 py-1.5 text-xs text-slate-700 last:border-b-0"><span className="font-mono tabular-nums text-[11px] text-slate-600">{r.created}</span> · {r.author} · <span className="font-mono">{r.folio}</span> · {r.origins} · {r.reason} · <span className="font-mono tabular-nums">{money(r.validated)}</span> validados · <span className="font-mono tabular-nums">{money(r.credit)}</span> aplicado en <span className="font-mono tabular-nums">{r.target}</span></p>)}
      </details>
      <EvidenceForm key={version} {...{ dossier:state,month,rfc,run }} />
    </>}
  </fieldset>;
}
