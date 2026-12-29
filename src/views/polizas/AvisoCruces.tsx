import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useOptionalCompany } from '../../context/CompanyContext';
import { Button } from '../../components/ui';
import { apiClient } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import type { Poliza } from '../../shared/types';
import { CuadrePoliza, RevisionPoliza } from './EstadoDePoliza';
import { CruceDePoliza } from './CruceDePoliza';
import { conRiesgo, consultarCruces, mismoAlcance, resumenCruces, type Impact } from '../../lib/aviso-cruces';
import type { usePolizasManager } from './usePolizasManager';

type Editor = Pick<ReturnType<typeof usePolizasManager>, 'activeCompanyId' | 'currentYear' | 'currentPeriod' |
  'isEditorOpen' | 'editingPolizaId' | 'editingFolio' | 'isEditorPeriodLocked' | 'editorSessionId' |
  'tipo' | 'concepto' | 'fecha' | 'cfdiUuids' | 'movements' | 'initialSnapshot'>;
type Result = { key: string; label: string; before?: Impact; after?: Impact; pol?: Poliza };

function Resultado({ result, dismiss }: { result: Result; dismiss: () => void }) {
  const { before, after, label, pol } = result;
  const summary = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!before || conRiesgo(before)) summary.current?.scrollIntoView?.({ block: 'nearest' });
  }, [before]);
  return <div ref={summary} className="flex flex-wrap items-center gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">
    <div role="status" className="min-w-0 flex-auto space-y-1">
      <strong>{label} · {before ? 'Cambios guardados' : 'Póliza registrada'}</strong>
      {pol && <div className="flex flex-wrap items-center gap-2">
        <RevisionPoliza pol={pol} />
        <CuadrePoliza pol={pol} />
        <span className="font-mono text-xs">Cargos {formatCurrency(pol.totalCargos)} · Abonos {formatCurrency(pol.totalAbonos)}</span>
      </div>}
      {before && <>
        <p>{!after ? 'Comprobando los cruces después de guardar…' : after.status === 'stale'
          ? 'No se pudo volver a verificar la póliza. Actualiza la consulta.' : resumenCruces(after)}</p>
        {before.status === 'verified' && conRiesgo(before) && after?.status === 'verified' &&
          <p>Antes de guardar · {resumenCruces(before)}</p>}
        {after && (conRiesgo(before) || conRiesgo(after)) &&
          <p>Revisa la conciliación en Bancos antes de registrar otro movimiento.</p>}
      </>}
    </div>
    {before && after?.status === 'verified' && (conRiesgo(before) || conRiesgo(after)) &&
      <Link to="/fiscal-bancos" search={{ tab: 'CONCILIACION' }} className="font-semibold underline">Comprobar en Bancos</Link>}
    {pol && <Link to="/polizas" search={{ companyId: pol.companyId, polizaId: pol.id,
      ejercicio: String(pol.ejercicio), periodo: String(pol.periodo) }}
      className="inline-flex min-h-10 items-center font-semibold text-blue-800 underline focus-visible:outline-2"
      onClick={dismiss}>Ver póliza</Link>}
    <Button variant="secondary" size="sm" onClick={dismiss}>Cerrar aviso</Button>
    {!before && pol && <div className="min-w-0 basis-full empty:hidden">
      <CruceDePoliza pol={pol} manual />
    </div>}
  </div>;
}

export function useAvisoCruces(m: Editor) {
  const session = useOptionalCompany();
  const company = m.activeCompanyId;
  const actor = session?.actorId ?? '';
  const journal = m.isEditorOpen ? m.editingPolizaId : null;
  const blocked = !!session && (session.activeCompanyId !== company || session.isReadOnlyClient ||
    session.isRoleResolving || session.isReadOnlySupportMode);
  // Una respuesta tardía nunca debe confirmar la edición de otra póliza o de otro usuario.
  const key = JSON.stringify([company, actor, session?.effectiveCompanyRole, blocked, m.currentYear,
    m.currentPeriod, m.editorSessionId]);
  const editorKey = JSON.stringify([key, journal, m.isEditorPeriodLocked]);
  const [preview, setPreview] = useState<{ key: string; check: Impact }>();
  const check = preview?.key === editorKey ? preview.check : undefined;
  const [accepted, setAccepted] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [retry, setRetry] = useState(0);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<Result>();
  const panel = useRef<HTMLDivElement>(null);
  const context = useRef<{ key: string } | null>(null);
  const version = useRef(0);

  useLayoutEffect(() => {
    context.current = { key };
    setResult(undefined);
    return () => { context.current = null; };
  }, [key]);
  useLayoutEffect(() => {
    version.current++;
  }, [editorKey, m.tipo, m.fecha, m.concepto, m.cfdiUuids, m.movements, accepted, retry]);
  useLayoutEffect(() => {
    setAccepted(false);
    setChecking(false);
    setPrompt('');
    setPreview(undefined);
    if (!journal || m.isEditorPeriodLocked || blocked) return;
    let active = true;
    void consultarCruces({ actor, company, journal }).then(value => {
      if (active) setPreview({ key: editorKey, check: value });
    });
    return () => { active = false; };
  }, [editorKey, journal, m.isEditorPeriodLocked, blocked, company, actor, retry]);

  function ask(message: string) {
    setPrompt(message);
    const root = panel.current;
    if (root) (root.querySelector('input') ?? root).focus();
  }

  async function save(commit: () => Promise<Poliza | { updated: boolean } | void>) {
    const origin = context.current;
    if (!m.editingPolizaId) {
      const saved = await commit();
      if (saved && 'tipo' in saved && saved.companyId === company && !blocked && context.current === origin) {
        setResult({key, label: saved.tipo + ' #' + saved.folio, pol: saved});
      }
      return;
    }
    if (!journal || blocked || m.isEditorPeriodLocked || checking || origin?.key !== key) return;
    if (!check || check.status === 'stale') return ask('Verifica el estado bancario antes de guardar.');
    if (conRiesgo(check) && !accepted) return ask('Confirma que revisaste el riesgo antes de guardar.');
    const ticket = version.current;
    const scope = { company, actor, journal };
    setChecking(true);
    const before = await consultarCruces(scope);
    if (context.current !== origin) return;
    setChecking(false);
    if (ticket !== version.current) return ask('La edición cambió durante la consulta. Revísala y vuelve a guardar.');
    if (!mismoAlcance(check, before)) {
      setAccepted(false);
      setPreview({ key: editorKey, check: before });
      return ask('Cambió la verificación bancaria. Revisa el aviso y vuelve a guardar.');
    }
    setAccepted(false);
    setPrompt('');
    const saved = await commit();
    if (context.current !== origin) return;
    const moved = m.initialSnapshot && (m.initialSnapshot.tipo !== m.tipo || m.initialSnapshot.fecha !== m.fecha);
    const label = moved || m.editingFolio == null ? 'Póliza' : m.tipo + ' #' + m.editingFolio;
    setResult({ key, label, before });
    // Actualizar devuelve solo un acuse. La lectura posterior puede tener un folio o periodo nuevo.
    const [after, rows] = await Promise.all([
      consultarCruces(scope),
      saved && 'updated' in saved && saved.updated ? apiClient.getJournalRows(company, [journal]).catch(() => []) : [],
    ]);
    if (context.current !== origin) return;
    const pol = rows.find(p => p.id === journal && p.companyId === company);
    setResult(prev => prev?.key === key ? { ...prev, after, pol, label: pol ? pol.tipo + ' #' + pol.folio : label } : prev);
  }

  const warning = journal && !m.isEditorPeriodLocked && <div ref={panel} tabIndex={-1}
    className={'rounded-lg border px-3 py-2 text-sm ' + (check && conRiesgo(check)
      ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-slate-200 bg-slate-50 text-slate-800')}>
    <div role="status">
      <strong>Conciliación bancaria · </strong>
      {blocked ? 'Revisa tu acceso a la empresa.' : checking ? 'Volviendo a verificar…' :
        check ? resumenCruces(check) : 'Consultando cruces individuales y agrupados…'}
    </div>
    {check && check.status !== 'stale' && conRiesgo(check) && <>
      <p>Guardar reemplaza las partidas y puede quitar cruces individuales o grupos completos, incluso de otras pólizas.</p>
      <label className="mt-1 flex min-h-8 cursor-pointer items-center gap-2 font-semibold">
        <input type="checkbox" disabled={checking} checked={accepted} onChange={e => {
          setAccepted(e.target.checked);
          setPrompt('');
        }} />
        Acepto que al guardar se pueden quitar los cruces bancarios.
      </label>
    </>}
    {check?.status === 'unavailable' && <Button size="sm" variant="secondary" disabled={checking}
      onClick={() => setRetry(n => n + 1)}>Reintentar consulta</Button>}
    {prompt && <p role="alert" className="font-semibold">{prompt}</p>}
  </div>;
  return {
    warning, save, checking,
    result: result?.key === key && !journal && <Resultado result={result} dismiss={() => setResult(undefined)} />
  };
}
