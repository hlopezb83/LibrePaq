import type { BankReconciliationResponse } from '../../shared/types';

export function formulaBanco(reconData: BankReconciliationResponse) {
  const cargosBancoNoRegistrados = reconData.statementLines.filter((l) => !l.matchedMovementId).reduce((s: number, l) => s + l.cargoBanco, 0);
  const depositosBancoNoRegistrados = reconData.statementLines.filter((l) => !l.matchedMovementId).reduce((s: number, l) => s + l.abonoBanco, 0);
  const cargosContablesEnTransito = reconData.bookMovements.filter((b) => !b.isMatched).reduce((s: number, b) => s + b.cargoContable, 0);
  const abonosContablesEnTransito = reconData.bookMovements.filter((b) => !b.isMatched).reduce((s: number, b) => s + b.abonoContable, 0);
  const saldoConciliadoEstimado = reconData.summary.saldoFinalLibros + depositosBancoNoRegistrados - cargosBancoNoRegistrados;
  return {
    cargosBancoNoRegistrados,
    depositosBancoNoRegistrados,
    cargosContablesEnTransito,
    abonosContablesEnTransito,
    saldoConciliadoEstimado
  };
}
