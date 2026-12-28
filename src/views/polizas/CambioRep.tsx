import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOptionalCompany } from '../../context/CompanyContext';
import { useToast } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { formatCurrency } from '../../lib/formatters';
import { invalidatePolizaRelatedQueries } from '../../lib/poliza-invalidation-scopes';
import { chunkArray } from '../../shared/array-utils';
import { vaultBlockSize } from '../../shared/vault-query';
import { isPolizaSnapshotDirty } from './polizaDirtyCheck';
import { changeSupport, folio, journalSnapshot, locatePairs, pendingReason, uuid, verifySupport, type PairRep } from './soporteRep';
import type { usePolizasManager } from './usePolizasManager';

type Editor = Pick<ReturnType<typeof usePolizasManager>, 'activeCompanyId' | 'currentYear' | 'currentPeriod' |
  'isEditorOpen' | 'editingPolizaId' | 'isEditorPeriodLocked' | 'editorSessionId' | 'initialSnapshot' |
  'tipo' | 'concepto' | 'fecha' | 'cfdiUuids' | 'movements' | 'polizas' | 'cfdis' | 'setFormError' |
  'setMovements' | 'setCfdiUuids' | 'setIsEditorOpen' | 'dialogRef'>;

export function useCambioRep(m: Editor, busy: boolean) {
  const session = useOptionalCompany();
  const queryClient = useQueryClient();
  const toast = useToast();
  const company = m.activeCompanyId;
  const id = m.isEditorOpen ? m.editingPolizaId : null;
  const journal = m.polizas.find(p => p.companyId === company && p.id === id);
  const blocked = !session?.actorId || session.activeCompanyId !== company || session.isReadOnlyClient ||
    session.isRoleResolving || session.isReadOnlySupportMode || m.isEditorPeriodLocked;
  const key = JSON.stringify([company, id, m.editorSessionId, session?.actorId, session?.effectiveCompanyRole,
    m.currentYear, m.currentPeriod, blocked]);
  const initial = m.initialSnapshot;
  const keys = new Set(initial?.cfdiUuids.map(uuid));
  const ids = id ? m.cfdis.filter(d => d.companyId === company && d.tipoComprobante === 'P' &&
    keys.has(uuid(d.uuid))).map(d => d.id) : [];
  const query = useQuery({
    queryKey: ['rep-en-poliza', key, ids], gcTime: 0, retry: false, refetchOnWindowFocus: false,
    enabled: !!journal && !!ids.length && !!session?.actorId && session.activeCompanyId === company,
    queryFn: async () => {
      const rows = [];
      for (const group of chunkArray(ids, vaultBlockSize)) rows.push(...await apiClient.getVaultRows(company, group));
      return rows;
    }
  });
  const pairs = locatePairs(query.data ?? [], m.cfdis);
  const [staged, stage] = useState<{ editor: string; key: string; pair: PairRep }>();
  const editor = JSON.stringify([company, id, m.editorSessionId]);
  const prepared = staged?.editor === editor ? staged : undefined;
  const [checking, setChecking] = useState(false);
  const version = useRef(0);
  useLayoutEffect(() => {
    version.current++;
    return () => { version.current++; };
  }, [key, prepared, m.fecha, m.tipo, m.concepto, m.cfdiUuids, m.movements, m.initialSnapshot]);
  useLayoutEffect(() => { setChecking(false); stage(undefined); }, [editor]);

  function swap(pair: PairRep, undo = false) {
    if (!journal || !pair.next || blocked || busy || checking || (!undo && pendingReason(pair, journal, m.currentYear))) return;
    const from = pair.original.uuid, to = pair.next.uuid;
    const change = undo ? changeSupport(m, to, from) : changeSupport(m, from, to);
    if (!change) return m.setFormError('Revisa los comprobantes del borrador antes de cambiar el soporte.');
    m.setCfdiUuids(change.cfdiUuids);
    m.setMovements(change.movements);
    m.setFormError(null);
    stage(undo ? undefined : { editor, key, pair });
  }

  async function save(commit: () => Promise<unknown>) {
    if (!prepared) return commit();
    if (checking || busy) return;
    const { original, next } = prepared.pair;
    const expected = initial && next && changeSupport(initial, original.uuid, next.uuid);
    const reason = 'Revisa las partidas y los comprobantes del borrador. Si cambiaron, vuelve a abrir la póliza.';
    if (!journal || !initial || !next || blocked || key !== prepared.key || !expected ||
        isPolizaSnapshotDirty(initial, journalSnapshot(journal)) ||
        expected.cfdiUuids.join() !== m.cfdiUuids.map(uuid).join() || expected.movements.length !== m.movements.length ||
        expected.movements.some((row, i) => uuid(row.cfdiUuid) !== uuid(m.movements[i]?.cfdiUuid))) {
      return m.setFormError(reason);
    }
    const ticket = version.current;
    setChecking(true);
    try {
      const [rows, docs] = await Promise.all([
        apiClient.getJournalRows(company, [journal.id]), apiClient.getVaultRows(company, [original.id, next.id])
      ]);
      if (version.current !== ticket) return;
      if (!rows[0]) throw Error(reason);
      if (verifySupport(journal, rows[0], [prepared.pair], docs, m, m.currentYear) === 'applied') {
        invalidatePolizaRelatedQueries(queryClient, company);
        m.setIsEditorOpen(false);
        m.dialogRef.current?.close();
        toast.info('El cambio ya estaba guardado', journal.tipo + ' ' + journal.folio + ' · Se conserva la misma póliza.');
        return;
      }
    } catch {
      if (ticket === version.current) m.setFormError('No fue posible confirmar la póliza, la baja y el XML vigente. Actualiza la Bóveda y revisa los vínculos.');
      return;
    } finally { setChecking(false); }
    return commit();
  }

  const panel = journal && (prepared || ids.length > 0) ? <>
    {!prepared && query.isError && <p role="alert" className="text-sm text-amber-900">
      No se pudieron consultar los REP. <button type="button" className="underline"
        onClick={() => void query.refetch()}>Reintentar</button></p>}
    {(prepared ? [prepared.pair] : pairs).map(pair => {
      const { original: o, next: n } = pair;
      const lines = m.movements.flatMap((line, i) =>
        uuid(line.cfdiUuid) === uuid(prepared ? n?.uuid : o.uuid) ? [i + 1] : []);
      const reason = pendingReason(pair, journal, m.currentYear);
      const editable = !blocked && !checking && !busy && !query.isFetching && !query.isError;
      return <section key={o.id} className="space-y-1 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-950">
        <strong>{journal.tipo} {journal.folio} · {folio(o)} → {n ? folio(n) : 'Revisar sustitución'}</strong>
        <p>El cambio afecta el comprobante de la póliza{lines.length === 1 ? ' y de la partida ' + lines[0] :
          lines.length ? ' y de las partidas ' + lines.join(', ') : ''}.
          {' '}Se conservan los importes, las cuentas y los demás comprobantes.</p>
        {n && <p>Pago {n.fechaPago?.slice(0, 10) || 'sin fecha'} · REP original {formatCurrency(o.total)} {o.moneda}
          {' · '}Sustituto {formatCurrency(n.total)} {n.moneda}. Revisa el IVA y la diferencia cambiaria antes de guardar.</p>}
        {prepared ? <p role="status">Cambio preparado en el borrador. Falta guardar.
          {' '}<button type="button" className="font-semibold underline" disabled={!editable}
            onClick={() => swap(pair, true)}>Deshacer cambio de REP</button></p> :
          reason || blocked ? <p>{reason || 'Solo consulta. Revisa el periodo y tus permisos.'}</p> :
          <button type="button" className="min-h-8 font-semibold underline disabled:opacity-60"
            disabled={!editable} onClick={() => swap(pair)}>Preparar cambio de REP</button>}
      </section>;
    })}
  </> : null;
  return { panel, save, checking };
}
