import type { Account } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import type { PolizaEditorSnapshot } from './polizaDirtyCheck';
import { formatCurrency, formatShortDate } from '../../lib/formatters';

export function RevisionCambios({ original, movements, accounts, fecha, pending }: {
  original: PolizaEditorSnapshot; movements: DraftMovement[]; accounts: Account[]; fecha: string; pending: boolean;
}) {
  const before = original.movements;
  const changed = movements.flatMap((row, i) => before[i]?.accountId === row.accountId ? [] : [i]);
  const differentCount = before.length !== movements.length;
  const amounts = differentCount || movements.some((m, i) => {
    const old = before[i];
    return !old || old.cargo !== m.cargo || old.abono !== m.abono ||
      old.cargoMe !== (m.cargoMe ?? null) || old.abonoMe !== (m.abonoMe ?? null) || old.tipoCambio !== (m.tipoCambio ?? null);
  });
  const date = original.fecha !== fecha;
  const code = (id?: string) => accounts.find(a => a.id === id)?.code ?? 'Sin cuenta';
  if (pending) return <span role="status" className="text-sm font-semibold">Actualizando partidas…</span>;
  if (!changed.length && !amounts && !date) return null;
  const label = differentCount ? 'Cambió el número de partidas' :
    changed.length === 1 ? '1 cuenta modificada' : changed.length + ' cuentas modificadas';
  return <details className="basis-full min-w-0 max-h-[22dvh] overflow-auto rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-950">
    <summary className="cursor-pointer font-semibold">{label} · {amounts ? 'Revisar importes' : 'Importes sin cambios'}
      {date ? ' · Fecha modificada' : ''} · {fecha ? formatShortDate(fecha) : 'Fecha pendiente'}</summary>
    {date && <p>Fecha anterior {formatShortDate(original.fecha)}</p>}
    <ol className="mt-1 space-y-1 font-mono tabular-nums">
      {Array.from({ length: Math.max(before.length, movements.length) }, (_, i) => {
        const row = movements[i], old = before[i];
        if (row && old && row.accountId === old.accountId && row.cargo === old.cargo && row.abono === old.abono &&
          old.cargoMe === (row.cargoMe ?? null) && old.abonoMe === (row.abonoMe ?? null) &&
          old.tipoCambio === (row.tipoCambio ?? null)) return null;
        return <li key={i}>Partida {i + 1} · {old ? code(old.accountId) : 'Nueva'} → {row ? code(row.accountId) : 'Eliminada'}
          {old && amounts && ' · Antes ' + formatCurrency(old.cargo || old.abono)}
          {row && ' · ' + (row.cargo ? 'Cargo ' : 'Abono ') + formatCurrency(row.cargo || row.abono)}</li>;
      })}
    </ol>
  </details>;
}

export function ClasificacionEditor({ estado }: { estado: ReturnType<typeof import('./PolizaEditorModal').useEditorPoliza> }) {
  const { pendingClassification, movements, accountRefs, missingApproval } = estado;
  const remaining = pendingClassification.length;
  if (!remaining && !missingApproval) return null;
  return <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950" role="status">
    {remaining > 0 && <p><strong>{remaining} de {movements.length} partidas por clasificar · 999-99-999</strong>{' '}
      <button type="button" className="underline" onClick={() => {
        const index = pendingClassification[0];
        if (index !== undefined) accountRefs.current[index]?.focus();
      }}>Ir a la primera pendiente</button></p>}
    {missingApproval && <p>Aprobación sin constancia. Revisa el responsable y la fecha con Contabilidad.</p>}
  </div>;
}
