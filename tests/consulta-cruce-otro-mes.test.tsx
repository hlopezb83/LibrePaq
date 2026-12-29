import { expect, spyOn, test } from 'bun:test';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as verification from '../src/lib/supabase/supabase-bank-validation';
import * as inbox from '../src/lib/librecarga/recepcion-bancaria';
import * as files from '../src/lib/librecarga/estados';
import { cruceDeEstado, cruceDeAuxiliar } from '../src/lib/cruce-entre-meses';
import { MovimientoSoporte } from '../src/views/fiscal-bancos/MovimientoSoporte';
import { conPantalla } from './piloto-dom';
import { visible } from './recepcion-bancaria-datos';
import { data, receipt, scope } from './conciliacion-contexto-datos';
import { SAMPLE_RECON } from './fiscal-bancos-datos';

for (const amount of [4, 0.64]) test('Agosto mantiene el cargo de ' + amount + ' al consultar Egreso 51 en septiembre', async () => {
  const line = { ...data.statementLines[4]!, id: 'cargo-' + amount, fecha: '2026-08-31', periodo: 8,
    cargoBanco: amount, matchedMovementId: 'partida-' + amount };
  const target = { ...scope, id: receipt.id, originBank: receipt.bankId, version: 3, month: 8,
    cruce: { line: line.id, movement: line.matchedMovementId } };
  const original = { ...data, periodo: 8, statementLines: [line], summary: { ...data.summary, saldoFinalLibros: 93995.36 } };
  const book = { ...SAMPLE_RECON.bookMovements[0]!, movementId: line.matchedMovementId,
    fecha: '2026-09-02', polizaFolio: 'EGRESO-51', polizaEjercicio: 2026, polizaPeriodo: 9, isMatched: true, abonoContable: amount };
  const later = { ...original, periodo: 9, bookMovements: [book] };
  const item = { id: book.movementId, polizaId: book.polizaId, accountId: scope.account,
    cargo: 0, abono: amount, ejercicio: 2026, periodo: 9 };
  const queries = [localApiClient, supabaseCloudApi].map(api => spyOn(api, 'getBankReconciliation')
    .mockImplementation(async (_co, _ac, _year, month) => month === 8 ? original : later));
  const check = spyOn(verification, 'fetchVerifiedMovementsForCompany').mockResolvedValue(new Map([[item.id, item]]));
  const receipts = spyOn(inbox, 'receivedStatements');
  const download = spyOn(files, 'statementPdf');
  const signal = new AbortController().signal;
  try {
    const view = await cruceDeEstado(target, { ...receipt, from: '2026-08-01', to: '2026-08-31' }, original, signal);
    expect(view?.periodo).toBe(8);
    expect(view?.summary.saldoFinalLibros).toBe(93995.36);
    expect(view?.bookMovements).toEqual([book]);
    await conPantalla(async p => {
      await p.render(<MovimientoSoporte target={target} actor={scope.actor} />);
      await visible(p, 'Conciliado (EGRESO-51)');
      expect(p.root.textContent).toContain('No se verificó el origen');
      expect(p.root.querySelectorAll('tbody tr')).toHaveLength(1);
      expect(p.root.querySelector('a, button, input')).toBeNull();
    });
    expect(receipts).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledWith(scope.company, [item.id]);
    for (const changed of [
      { bookMovements: [book, book] }, { bookMovements: [{ ...book, fecha: '2026-08-31' }] },
      { bookMovements: [{ ...book, abonoContable: amount + 1 }] },
      { account: { ...later.account, companyId: 'otra' } }, { account: { ...later.account, id: 'otra' } },
      { statementLines: [{ ...line, matchedMovementId: 'otra' }] }, { statementLines: [{ ...line, cargoBanco: amount + 1 }] },
      { statementLines: [{ ...line, fecha: '2026-08-30' }] }, { periodo: 10 },
    ]) {
      for (const query of queries) query.mockResolvedValue({ ...later, ...changed });
      expect(await cruceDeAuxiliar(target, original, signal)).toBeNull();
    }
  } finally {
    for (const spy of [...queries, check, receipts, download]) spy.mockRestore();
  }
});
