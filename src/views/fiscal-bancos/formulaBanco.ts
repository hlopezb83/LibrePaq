import { pendingReconciliation } from '../../shared/engine/bank-reconciliation.engine';
import type { BankReconciliationResponse } from '../../shared/types';

export function formulaBanco(reconData: BankReconciliationResponse) {
  const { totals } = pendingReconciliation(reconData);
  const saldoConciliadoEstimado = reconData.summary.saldoFinalLibros
    + totals.depositosBancoNoRegistrados - totals.cargosBancoNoRegistrados;
  return { ...totals, saldoConciliadoEstimado };
}
