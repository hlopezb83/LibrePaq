import { expect, test } from 'bun:test';
import { buildPolizaMovementInsertRows } from '../src/lib/supabase/supabase-polizas-mappers';
import { db } from '../src/server/connection';
import { validatePolizaPayload } from '../src/server/validators';
import { createPolizaTransaction, updatePolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import { buildSavePolizaPayload } from '../src/views/polizas/polizaEditorHelpers';
import { journalSnapshot, changeSupport } from '../src/views/polizas/soporteRep';
import { account, withBooks } from './repositorios-escenarios';

test('Sustituir el REP conserva el CFDI principal y las partidas sin soporte, en nube y SQLite', () => {
  withBooks(company => {
    const invoice = 'AAAAAAAA-1111-4111-8111-111111111111';
    const old = 'BBBBBBBB-2222-4222-8222-222222222222';
    const next = 'CCCCCCCC-3333-4333-8333-333333333333';
    const saved = createPolizaTransaction({
      companyId: company.id, ejercicio: 2026, periodo: 8, tipo: 'INGRESO', fecha: '2026-08-14',
      concepto: 'Pago', cfdiUuid: invoice, cfdiUuids: [old, invoice], origin: 'MANUAL',
      movements: [
        { accountId: account(company, '102').id, referencia: 'Pago', cargo: 120, abono: 0, cfdiUuid: old },
        { accountId: account(company, '105').id, referencia: 'Venta', cargo: 0, abono: 118, cfdiUuid: invoice },
        { accountId: account(company, '105').id, referencia: 'Ajuste', cargo: 0, abono: 2 }
      ]
    });
    db.query('UPDATE poliza_movements SET cfdi_uuid=NULL WHERE poliza_id=? AND line_position=3').run(saved.id);
    const snapshot = journalSnapshot({ ...saved, cfdiUuids: [old, invoice],
      movements: saved.movements.map((m, i) => i === 2 ? { ...m, cfdiUuid: null } : m) });
    const change = changeSupport(snapshot, old, next)!;
    const { payload } = buildSavePolizaPayload({ ...snapshot, ...change, companyId: company.id,
      editingPolizaId: saved.id, editingPolizaPeriodo: 8, cfdiUuid: change.cfdiUuids[0]!, preserveUnlinkedCfdi: true });
    expect(payload.cfdiUuid).toBe(invoice);
    expect(payload.cfdiUuids).toEqual([invoice, next]);
    const map = (edit: boolean) => buildPolizaMovementInsertRows(saved.id, payload.movements,
      new Map(), payload.concepto, payload.cfdiUuid, edit).map(m => m.cfdi_uuid);
    expect(map('preserveUnlinkedCfdi' in payload && payload.preserveUnlinkedCfdi === true)).toEqual([next, invoice, null]);
    expect(map(false)).toEqual([next, invoice, invoice]);
    expect(updatePolizaTransaction(saved.id, validatePolizaPayload(payload))).toBeTrue();
    expect(db.query('SELECT cfdi_uuid FROM polizas WHERE id=?').values(saved.id)).toEqual([[invoice]]);
    expect(db.query('SELECT cfdi_uuid FROM poliza_movements WHERE poliza_id=? ORDER BY line_position').values(saved.id))
      .toEqual([[next], [invoice], [null]]);
  });
});
