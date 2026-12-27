import { useState } from 'react';
import type { RebuildWorkspace, WorkspaceCommand } from '../../lib/rebuild-workspace';
import { admiteSoporte, TrabajoBancario } from './TrabajoBancario';
import { ComparativoEjercicio } from './ComparativoEjercicio';
import { OperacionesEjercicio } from './OperacionesEjercicio';
import { SoportesEjercicio } from './SoportesEjercicio';
const profiles = { prepare: 'Preparación', review: 'Revisión del despacho', read: 'Solo consulta' };

type ContentProps = {
  workspace: RebuildWorkspace; period: number; busy: boolean;
  send: (cmd: WorkspaceCommand) => Promise<NonNullable<RebuildWorkspace['model']>>;
};

export function ContenidoEjercicio({ workspace, period, busy, send }: ContentProps) {
  const [cashReceipt,setCashReceipt] = useState<string | null>(null);
  const { model, permission, documents, blocked } = workspace;
  const supports = documents.filter(d => (d.kind === 'support' || d.kind === 'receipt') &&
    admiteSoporte(workspace.year,'bank',d.month));
  const canWrite = !blocked && !workspace.frozen && !model?.sourceChanged && permission !== 'read';
  const version = [workspace.company,workspace.year,permission,model?.run,model?.revision,canWrite,
    ...documents.map(d => [d.id,d.month,d.digest].join(':')),
    ...workspace.banks.map(b => [b.bankId,b.bank,b.last4,b.currency].join(':')),
    ...workspace.statements.map(s => [s.statement,s.version,s.support,s.status,s.bankId,s.accountId,s.canImport,s.needsReview].join(':'))].join('/');
  return <div className="space-y-4">
    <p><strong>{profiles[permission]}</strong> · Libro A conserva el corte original. {workspace.frozen ?
      'El comparativo muestra los cortes originales de A y B. Consulta los cambios posteriores en el diario vigente.' :
      'Los cambios se guardan en el borrador B.'}
      {period === 13 && ' Incluye los ajustes de cierre del periodo 13.'}</p>
    {blocked && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
      Preparación detenida. Revisa con el despacho los soportes y las versiones de LibreCarga antes de continuar.
    </p>}
    <SoportesEjercicio key={'soportes/' + version} workspace={workspace} />
    {model?.request && <p role="status" className="break-words rounded-lg bg-emerald-50 p-3 text-emerald-950">
      {cashReceipt === model.request ? 'Operación bancaria registrada en B' : 'Acuse de tu solicitud'} · Revisión {model.receiptRevision} · {model.request}
    </p>}
    {!model && permission !== 'prepare' && <p>El auxiliar aún debe preparar el corte del ejercicio.</p>}
    {canWrite && model && permission === 'prepare' && !model.books.draft.accounts.some(a => a.bankId) &&
      <p>Solicita al contador que agregue las cuentas reales al catálogo de B. Luego actualiza el ejercicio y propone la apertura de cada cuenta.</p>}
    {canWrite && model?.cash?.openings.some(o => o.status === 'pending') &&
      <p>{permission === 'review' ? 'Revisa las aperturas pendientes contra sus soportes antes de confirmar.' :
        'Hay aperturas en espera de revisión. El contador debe confirmarlas antes de incorporar esas líneas bancarias.'}</p>}
    {(model || (canWrite && permission === 'prepare')) && <fieldset key={version} disabled={busy} className="min-w-0 space-y-3
      [&_label]:block [&_label]:font-medium [&_input]:block [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:p-2
      [&_select]:block [&_select]:w-full [&_select]:rounded-md [&_select]:border [&_select]:p-2
      [&_button]:my-1 [&_button]:mr-2 [&_button]:rounded-md [&_button]:border [&_button]:px-3 [&_button]:py-2
      [&_button]:font-medium [&_button:hover]:bg-blue-50 [&_button:disabled]:opacity-50">
      <OperacionesEjercicio workspace={workspace} supports={supports} send={send} />
      {model && canWrite && supports.length > 0 && <TrabajoBancario model={model} evidence={supports}
        execute={request => send({ action:'cash',request })} onReceipt={result => setCashReceipt(result.request)} />}
    </fieldset>}
    {model && <ComparativoEjercicio comparison={model} />}
  </div>;
}
