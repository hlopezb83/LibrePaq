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
  const code = (id?: string, showName = false) => {
    const account = accounts.find(a => a.id === id);
    if (!account) return 'Sin cuenta';
    return showName ? `${account.code} · ${account.name}` : account.code;
  };
  if (pending) return <span role="status" className="text-sm font-semibold">Actualizando partidas…</span>;
  if (!changed.length && !amounts && !date) return null;
  const label = differentCount ? 'Cambió el número de partidas' :
    changed.length === 1 ? '1 cuenta modificada' : changed.length + ' cuentas modificadas';
  return <details className="basis-full min-w-0 max-h-[min(40dvh,20rem)] overflow-auto rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-950">
    <summary className="cursor-pointer font-semibold">{label} · {amounts ? 'Revisar importes' : 'Importes sin cambios'}
      {date ? ' · Fecha modificada' : ''} · {fecha ? formatShortDate(fecha) : 'Fecha pendiente'}</summary>
    {date && <p>Fecha anterior {formatShortDate(original.fecha)}</p>}
    <ol className="mt-1 divide-y divide-blue-100 tabular-nums">
      {Array.from({ length: Math.max(before.length, movements.length) }, (_, i) => {
        const row = movements[i], old = before[i];
        if (row && old && row.accountId === old.accountId && row.cargo === old.cargo && row.abono === old.abono &&
          old.cargoMe === (row.cargoMe ?? null) && old.abonoMe === (row.abonoMe ?? null) &&
          old.tipoCambio === (row.tipoCambio ?? null)) return null;
        return <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1">
          <span className="min-w-0 [overflow-wrap:anywhere]">Partida {i + 1} · {old ? code(old.accountId) : 'Nueva'} → <strong>{row ? code(row.accountId, true) : 'Eliminada'}</strong></span>
          <span className="flex flex-wrap gap-x-2">
            {old && amounts && <span>Antes {formatCurrency(old.cargo || old.abono)}</span>}
            {row && <span className="font-medium">{row.cargo ? 'Cargo ' : 'Abono '}{formatCurrency(row.cargo || row.abono)}</span>}
          </span>
        </li>;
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
