import { useRef, useState } from 'react';
import { dossierRequest, downloadEvidence } from '../../lib/fiscal-dossier';
import type { RebuildDocument, RebuildWorkspace } from '../../lib/rebuild-workspace';
import { currentDocuments, type Dossier } from '../../shared/fiscal-dossier';
import { Button } from '../../components/ui/Button';
import { c217 } from '../../components/ui/cls';

const descriptions: Record<string,string> = {
  prepareUnapply:'Respaldo de reversión bancaria',
  start:'Inicio de corte', bank:'Alta de cuenta', opening:'Apertura', record:'Línea bancaria',
  allocate:'Distribución', clearTransit:'Partida en tránsito', reviewOpening:'Revisión de apertura',
  reviewGroup:'Revisión de distribución', reviewTransit:'Revisión de partida en tránsito',
  import:'Estado de LibreCarga', importBridge:'Estado de LibreCarga', propose:'Propuesta de póliza'
};

export function vigente(dossier: Dossier, document: RebuildDocument) {
  return currentDocuments(dossier.documents).find(row =>
    row.id === document.id && row.kind === document.kind && 'sha256:' + row.hash === document.digest);
}

export function SoportesEjercicio({ workspace }: { workspace: RebuildWorkspace }) {
  const [selected,setSelected] = useState('');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const panel = useRef<HTMLElement>(null);
  const { documents, links, company } = workspace;
  const byId = new Map(documents.map(d => [d.id,d]));
  const chosen = byId.get(selected);

  async function download(document: RebuildDocument) {
    const origin = panel.current;
    if (busy || !origin) return;
    // Una respuesta tardía no debe iniciar una descarga en la empresa o sesión siguiente.
    const active = () => origin.isConnected && panel.current === origin;
    setBusy(true);
    setError('');
    try {
      const dossier = await dossierRequest<Dossier>(company,document.month,{ action:'list' });
      if (!active()) return;
      const row = vigente(dossier,document);
      if (!row) {
        setError('Este original cambió. Actualiza el ejercicio y revisa la nueva versión.');
        return;
      }
      await downloadEvidence(company,document.month,dossier,row,active);
    } catch {
      setError('No se pudo verificar la descarga. Actualiza el ejercicio y comprueba tu acceso al expediente.');
    } finally {
      if (active()) setBusy(false);
    }
  }

  return <section ref={panel} className="space-y-2 rounded-xl border bg-slate-50 p-3" aria-label="Soportes y acuses">
    <h3 className="font-semibold">Expediente fiscal · {documents.length === 1 ? '1 soporte vigente' : documents.length + ' soportes vigentes'}</h3>
    <p>Para agregar un soporte, selecciona el mes del documento en Reportes → Dossier de Cierre → Expediente fiscal privado.
      Después actualiza el ejercicio. Los estados verificados de LibreCarga se consultan por separado.</p>
    {documents.some(d => d.month === (workspace.year - 1) * 100 + 12) &&
      <p>Los soportes de diciembre de {workspace.year - 1} solo sirven para acreditar cuentas, aperturas y sus partidas
        en tránsito. Para registrar líneas o distribuir movimientos usa documentos de {workspace.year}.</p>}
    {documents.length > 0 && <div className={c217}>
      <label className="min-w-0 basis-full sm:flex-1">Consultar original
        <select className="erp-select-standalone mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900" value={chosen?.id ?? ''} disabled={busy}
          onChange={event => { setSelected(event.target.value); setError(''); }}>
          <option value="">Selecciona un documento</option>
          {documents.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
      </label>
      {chosen && <p className="basis-full break-words sm:hidden">{chosen.label}</p>}
      <Button type="button" variant="secondary" disabled={!chosen || busy}
        onClick={() => chosen && void download(chosen)}>Descargar original</Button>
    </div>}
    {busy && <p role="status">Verificando el archivo…</p>}
    {error && <p role="alert">{error}</p>}
    {links.length > 0 && <details>
      <summary className="cursor-pointer font-medium">Acuses y referencias · {links.length}</summary>
      <ol className="divide-y">
        {links.map(link => {
          const file = link.documentId && byId.get(link.documentId);
          return <li key={link.request + '/' + link.documentId} className="break-words py-2">
            <strong>Revisión {link.revision} · {descriptions[link.operation] ?? link.operation}</strong>
            <p>Solicitud · {link.request}</p>
            {!link.valid ? <p className="font-semibold text-amber-900">Referencia sin vigencia. Requiere revisión.</p> :
              file ? <Button type="button" variant="secondary" className="max-w-full wrap-anywhere" disabled={busy}
                onClick={() => void download(file)}>Descargar · {file.label}</Button> :
              link.documentId ? 'Soporte fuera de la selección vigente.' : 'Referencia de origen verificada.'}
          </li>;
        })}
      </ol>
    </details>}
  </section>;
}
