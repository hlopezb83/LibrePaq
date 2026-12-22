import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useOptionalAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/api-client';
import { isGuestDemoMode } from '../../lib/sandbox/guest-demo-mode';
import { dossierRequest, downloadEvidence } from '../../lib/fiscal-dossier';
import { currentDocuments, kinds, summarizeFolio, type Dossier, type DossierCommand, type DocumentRow } from '../../shared/fiscal-dossier';
import { ApprovalForm, EvidenceForm, money, button } from './FiscalDossierForms';

type Scope = { companyId: string; year: number; period: number };

export function FiscalDossier(scope: Scope) {
  const s = useOptionalCompany();
  const auth = useOptionalAuth();
  const [open,setOpen] = useState(false);
  if (!s || !auth || auth.loading || auth.isSuspended || auth.hasAdminAccess || auth.isGuest || s.isRoleResolving || s.isReadOnlyClient || s.isReadOnlySupportMode ||
    !['AUXILIAR','CONTADOR','SOCIO','OWNER'].includes(s.effectiveCompanyRole ?? '') || isGuestDemoMode() ||
    !s.activeCompany || scope.companyId !== s.activeCompany.id || scope.period < 1 || scope.period > 12) return null;
  const key = [scope.companyId,s.actorId,s.effectiveCompanyRole,scope.year,scope.period].join('-');
  return <section className="space-y-3 rounded-xl border bg-white p-4 text-sm text-slate-800 print:hidden">
    <button className="w-full text-left font-semibold" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? '−' : '+'} Expediente fiscal privado · {s.activeCompany.rfc} · {scope.period}/{scope.year}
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
  return <fieldset disabled={busy} className="min-w-0 space-y-3">
    <p>En un despacho verificado, el titular tiene acceso automático. Para adjuntar o consultar documentos como colaborador, pide al titular que te autorice para esta empresa en Equipo y Bitácora.</p>
    <div className="flex flex-wrap items-center gap-3">
      <button type="button" className={button} onClick={() => perform(async () => {
        await Promise.all([refetch(), reload()]);
        return 'Consulta actualizada.';
      })}>{state ? 'Actualizar cotejo' : 'Consultar documentos del mes'}</button>
      {state && state.documents.length>0 && <button type="button" className={button} onClick={() => download()}>Descargar ZIP con índice</button>}
      <span>{isLoading ? 'Consultando Día 17…' : error || book === undefined ? 'Cotejo contable no disponible' : 'IVA retenido por pagar en Día 17 · '+money(book)}</span>
    </div>
    <p role="status">{busy ? 'Procesando…' : status}</p>
    {state && <>
      <details>
        <summary className="cursor-pointer">Auxiliar de retenciones por proveedor · {state.journal.length} movimientos</summary>
        <p>Compare los cargos diferidos en 119 con los abonos exigibles en 216. Identifique manualmente los movimientos sin UUID o proveedor.</p>
        {state.journal.map(row => <p key={row.id} className="break-words border-b py-2 font-mono text-xs">
          {row.supplier ?? 'Proveedor por identificar'} · {row.uuid ?? 'Sin UUID'} · {row.code} ·
          Cargo {money(row.dr)} · Abono {money(row.cr)} · {row.ref} · Póliza {row.voucher}
        </p>)}
      </details>
      {last && <p className="rounded bg-blue-50 p-3">Última aprobación · {last.folio} · {money(last.validated)} validados · {money(last.credit)} acreditable y {money(last.expense)} no acreditable en {last.target}.
        {last.validated > last.credit + last.expense && ' Principal validado sin distribuir '+money(last.validated-last.credit-last.expense)+'.'}
        {state.documents.some(d => !last.documents.includes(d.id) && Date.parse(d.created) >= Date.parse(last.created)) &&
          ' Hay evidencia posterior. Revise diferencias antes de modificar la aplicación.'}</p>}
      {!state.documents.length && <p>Faltan declaración y acuse. Adjunte el recibo cuando exista pago.</p>}
      {[...new Set(active.map(x => x.folio))].map(folio => {
        const f = summarizeFolio(state.documents,folio,book);
        const approved = last?.folio === folio && JSON.stringify(last.documents) === JSON.stringify(f.documents);
        return <article key={folio} className="space-y-2 rounded-lg border p-3">
          <h4 className="font-semibold">Folio {folio} · {approved && f.status === 'Pago por verificar' ? 'Revisado' : f.status}</h4>
          {f.declared !== undefined && <p>IVA retenido declarado {money(f.declared)} · Recibos {money(f.paid)} ·
            Pendiente {money(Math.max(0,f.declared-f.paid))} {book !== undefined && ' · Libros menos declarado '+money(book-f.declared)}</p>}
          {active.filter(d => d.folio === folio).map(d => <div key={d.id} className="break-words">
            <button className="text-left text-blue-800 underline" type="button" onClick={() => download(d)}>{kinds[d.kind]} · {d.name}</button>
            {d.concepts.map(c => <p key={c.code}>
              {c.code} · {d.kind === 'receipt' ? 'Principal pagado' : 'A cargo'} {money(c.cents)}
              {!!c.favor && <> · A favor {money(c.favor)}</>}
              {!!c.update && <> · Actualización {money(c.update)}</>}
              {!!c.surcharge && <> · Recargos {money(c.surcharge)}</>}
            </p>)}
            {d.filedOn && <p>Presentación SAT · {d.filedOn}</p>}
            {d.kind==='receipt' && <p>{d.paidOn} · {d.reference} · Actualización {money(d.update)} · Recargos {money(d.surcharge)}</p>}
          </div>)}
          {book !== undefined && !error && <ApprovalForm key={version} {...{ dossier:state,month,folio,book,run }} />}
        </article>;
      })}
      <details>
        <summary className="cursor-pointer">Historial y versiones · {state.documents.length} documentos · {state.reviews.length} revisiones</summary>
        {state.documents.map(d => <p key={d.id} className="break-all py-1">{d.created} · {d.author} · {d.folio} · {d.reason} ·
          <button className="underline" type="button" onClick={() => download(d)}>{d.name}</button> · SHA-256 {d.hash}</p>)}
        {state.reviews.map(r => <p key={r.id} className="break-words py-1">{r.created} · {r.author} · {r.folio} · {r.origins} · {r.reason} · {money(r.validated)} validados · {money(r.credit)} aplicado en {r.target}</p>)}
      </details>
      <EvidenceForm key={version} {...{ dossier:state,month,rfc,run }} />
    </>}
  </fieldset>;
}
