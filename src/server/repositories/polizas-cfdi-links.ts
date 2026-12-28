import { db } from '../connection';
import { assertRepLinks } from './rep-sustitutos';

export function reconcileRemovedPolizaCfdisTx(
  dbConn: typeof db,
  companyId: string,
  polizaId: string,
  removedUuids: ReadonlyArray<string>
): void {
  if (removedUuids.length === 0) return;
  const findRemainingFromLinks = dbConn.prepare(
    'SELECT poliza_id FROM poliza_cfdis WHERE company_id = ? AND UPPER(cfdi_uuid) = ? AND poliza_id != ? LIMIT 1'
  );
  const findRemainingFromPolizas = dbConn.prepare(
    'SELECT id FROM polizas WHERE company_id = ? AND UPPER(cfdi_uuid) = ? AND id != ? LIMIT 1'
  );
  const updateCfdiDoc = dbConn.prepare(
    'UPDATE cfdi_documents SET poliza_id = ? WHERE company_id = ? AND poliza_id = ? AND UPPER(uuid) = ?'
  );
  for (const rawUuid of removedUuids) {
    const clean = rawUuid.trim().toUpperCase();
    if (!clean) continue;
    const linkRow = findRemainingFromLinks.get(companyId, clean, polizaId) as
      | { poliza_id: string }
      | undefined;
    const headerRow = !linkRow
      ? (findRemainingFromPolizas.get(companyId, clean, polizaId) as { id: string } | undefined)
      : undefined;
    const remainingPolizaId = linkRow?.poliza_id ?? headerRow?.id ?? null;
    updateCfdiDoc.run(remainingPolizaId, companyId, polizaId, clean);
  }
}

export function syncPolizaCfdisTx(
  dbConn: typeof db,
  companyId: string,
  polizaId: string,
  prevUuids: ReadonlyArray<string>,
  nextUuids: ReadonlyArray<string>
): void {
  assertRepLinks(companyId, polizaId, nextUuids, dbConn);
  const nextSet = new Set(nextUuids);
  const removed = prevUuids.filter((u) => !nextSet.has(u));
  dbConn.prepare('DELETE FROM poliza_cfdis WHERE poliza_id = ?').run(polizaId);
  if (removed.length > 0) {
    reconcileRemovedPolizaCfdisTx(dbConn, companyId, polizaId, removed);
  }
  const ins = dbConn.prepare(
    'INSERT OR IGNORE INTO poliza_cfdis (id, company_id, poliza_id, cfdi_uuid) VALUES (?, ?, ?, ?)'
  );
  const upd = dbConn.prepare(
    'UPDATE cfdi_documents SET poliza_id = ? WHERE company_id = ? AND UPPER(uuid) = ?'
  );
  for (const uuid of nextUuids) {
    ins.run(`pc_${crypto.randomUUID().slice(0, 12)}`, companyId, polizaId, uuid);
    upd.run(polizaId, companyId, uuid);
  }
}

export function collectPolizaCfdiUuidsRepo(
  headerCfdiUuid?: string | null,
  headerCfdiUuids?: ReadonlyArray<string> | null,
  movements?: ReadonlyArray<{ cfdiUuid?: string | null }>
): string[] {
  const seen = new Set<string>();
  const add = (val?: string | null) => {
    const clean = val?.trim().toUpperCase();
    if (clean) seen.add(clean);
  };
  if (headerCfdiUuids) {
    for (const u of headerCfdiUuids) add(u);
  }
  add(headerCfdiUuid);
  if (movements) {
    for (const m of movements) add(m.cfdiUuid);
  }
  return Array.from(seen);
}
