import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { RebuildWorkspace, WorkspaceCommand } from '../../lib/rebuild-workspace';
import { Button } from '../../components/ui/Button';
import { RectificarEjercicio } from './RectificarEjercicio';
import { PolizasNoBancarias } from './PolizasNoBancarias';
import { VersionEjercicio } from './VersionEjercicio';
import { DiarioVigente } from './DiarioVigente';
import { ContenidoEjercicio } from './ContenidoEjercicio';

type Scope = { companyId: string; year: number; period: number };
const loadWorkspace = async (company: string, year: number) =>
  (await import('../../lib/rebuild-workspace')).loadWorkspace(company,year);
const submitWorkspace = async (workspace: RebuildWorkspace, command: WorkspaceCommand) =>
  (await import('../../lib/rebuild-workspace')).submitWorkspace(workspace,command);
type Props = Scope & { rfc: string; load?: typeof loadWorkspace; submit?: typeof submitWorkspace };

function sameExercise(workspace: RebuildWorkspace, company: string, year: number) {
  const { model } = workspace;
  return workspace.company === company && workspace.year === year && (!model ||
    (model.company === company && model.year === year && model.simulation && model.permission === workspace.permission));
}

// El periodo 13 pertenece al ejercicio. El expediente de cada soporte se consulta con su propio mes.
export function PanelEjercicio(props: Props) {
  return <Acceso key={[props.companyId,props.year,props.period].join('/')} {...props} />;
}

function Acceso({ companyId, year, period, rfc, load = loadWorkspace, submit = submitWorkspace }: Props) {
  const [allowed,setAllowed] = useState(false);
  const [open,setOpen] = useState(false);
  const [workspace,setWorkspace] = useState<RebuildWorkspace>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const mounted = useRef(false);
  const lock = useRef(false);
  const sequence = useRef(0);

  // Los datos privados no pasan por la caché de reportes. Con el panel cerrado solo retenemos
  // la indicación de acceso. Al abrir se confirma de nuevo el permiso específico del ejercicio.
  const refresh = useCallback(async (show: boolean) => {
    if (lock.current) return;
    const id = ++sequence.current;
    setBusy(true);
    setError('');
    try {
      if (!show && load === loadWorkspace) {
        const { hasWorkspaceAccess } = await import('../../lib/rebuild-workspace');
        const granted = await hasWorkspaceAccess(companyId,year);
        if (id === sequence.current) setAllowed(granted);
        return;
      }
      const result = await load(companyId,year);
      if (id !== sequence.current) return;
      if (result && !sameExercise(result,companyId,year)) throw Error();
      setAllowed(!!result);
      setWorkspace(show && result ? result : undefined);
      if (show && !result) {
        setOpen(false);
        setError('El acceso a la reconstrucción ya no está disponible. Verifica tu autorización con el despacho.');
      }
    } catch {
      if (id !== sequence.current) return;
      setWorkspace(undefined);
      setError('No se pudo verificar el acceso a la reconstrucción del ejercicio.');
    } finally {
      if (id === sequence.current) setBusy(false);
    }
  },[load,companyId,year]);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; sequence.current++; };
  },[refresh]);
  useEffect(() => { void refresh(false); },[refresh]);
  useEffect(() => {
    if (!open) return;
    const verify = () => void refresh(true);
    window.addEventListener('focus',verify);
    return () => window.removeEventListener('focus',verify);
  },[open,refresh]);

  async function send(command: WorkspaceCommand) {
    if (!mounted.current || busy || lock.current || !workspace || workspace.blocked || workspace.frozen || workspace.model?.sourceChanged ||
      workspace.permission === 'read') throw Error('Actualiza el ejercicio y verifica tu autorización.');
    lock.current = true;
    setBusy(true);
    try {
      const next = await submit(workspace,command);
      if (!mounted.current || !sameExercise(next,companyId,year) || !next.model ||
        next.permission !== workspace.permission) throw Error('Actualiza el ejercicio para comprobar el acuse.');
      setWorkspace(next);
      return next.model;
    } catch (cause) {
      // Al perderse la respuesta verificamos la revisión y la autorización. Si no hubo cambios,
      // el formulario mantiene el identificador de la solicitud para un reintento seguro.
      lock.current = false;
      if (mounted.current) await refresh(true);
      throw Error(toFriendlyErrorMessage(cause,'Comprueba el acuse antes de volver a confirmar.'), { cause });
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (!allowed && !error) return null;
  return <section className="min-w-0 space-y-3 rounded-2xl border border-slate-300/90 bg-white p-4 text-xs text-slate-800 shadow-2xs print:hidden"
    aria-label="Reconstrucción contable" aria-busy={busy}>
    {allowed && <button type="button" className="flex w-full items-center gap-2 text-left text-sm font-bold text-slate-900 cursor-pointer" aria-expanded={open}
      disabled={busy} onClick={() => {
        setOpen(!open);
        setWorkspace(undefined);
        setError('');
        if (!open) void refresh(true);
      }}>
      {open ? '−' : '+'} Reconstrucción del ejercicio {year} · {rfc} · Simulación
    </button>}
    {busy && <p role="status">Verificando el ejercicio…</p>}
    {error && <p role="alert">{error}</p>}
    {(open || error) && <Button type="button" variant="secondary" disabled={busy}
      onClick={() => void refresh(open)}>{error ? 'Reintentar' : 'Actualizar ejercicio'}</Button>}
    {open && workspace?.model && workspace.yearEnabled && !workspace.recovery && <VersionEjercicio workspace={workspace} busy={busy}
      key={['annual',workspace.model.run,workspace.generation,workspace.model.revision,workspace.blocked,
        ...workspace.documents.map(d=>d.digest)].join('/')} refresh={()=>refresh(true)} />}
    {open && workspace?.model && workspace.frozen && workspace.activeBook!==workspace.model.books.snapshot.id &&
      <DiarioVigente workspace={workspace} busy={busy} refresh={()=>refresh(true)}
        key={[workspace.model.run,workspace.generation,workspace.permission,...workspace.documents.map(d=>d.digest)].join('/')} />}
    {open && workspace && <ContenidoEjercicio workspace={workspace} period={period} busy={busy} send={send} />}
    {open && workspace?.model && !workspace.frozen && <RectificarEjercicio workspace={workspace} busy={busy}
      key={[workspace.model.run,workspace.model.revision,workspace.blocked].join('/')} refresh={()=>refresh(true)} />}
    {open && workspace?.model && !workspace.frozen && <PolizasNoBancarias workspace={workspace} busy={busy}
      key={['journals',workspace.model.run,workspace.model.revision,workspace.blocked].join('/')} refresh={()=>refresh(true)} />}
  </section>;
}
