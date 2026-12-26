import { useState } from 'react';
import { pendingBreakdown } from './evidenciaBancaria';
import type { StatementReceipt } from '../../lib/librecarga/estados';
import { formatCurrency } from '../../lib/formatters';
import type { BankReconciliationResponse } from '../../shared/types';

// La comparación sólo vive en esta vista. No llama al manejador de guardado del saldo de cierre.
export function useComparacionSaldo(reconData: BankReconciliationResponse, verified: StatementReceipt | undefined,
  captured: number, draft: string, hasDraft: boolean) {
  const [comparison, setComparison] = useState('');
  const key = verified && JSON.stringify([reconData.account.companyId, reconData.account.id,
    reconData.ejercicio, reconData.periodo, verified.id, verified.version, verified.support, verified.closing]);
  const pdfBalance = key && key === comparison ? verified?.closing : null;
  const usingPdf = pdfBalance != null;
  const bankStatementFinalBalance = pdfBalance ?? captured;
  const bankBalanceDraft = usingPdf ? bankStatementFinalBalance.toFixed(2) : draft;
  const hasCapturedBankBalance = hasDraft || usingPdf;
  const { current, previous } = pendingBreakdown(reconData);
  const notice = <>
    <p className="text-sm text-slate-700">Pendientes en banco · <strong>{current} del mes</strong> y {previous} de meses anteriores.
      La cédula incluye ambos grupos.</p>
    {verified && verified.closing != null && key && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-blue-50 p-3 text-sm">
      <strong>Saldo final del PDF verificado · {formatCurrency(verified.closing)} MXN · Versión {verified.version}</strong>
      <button type="button" className="rounded-lg border border-blue-300 bg-white px-3 py-2 font-semibold text-blue-800"
        onClick={() => setComparison(usingPdf ? '' : key)}>
        {usingPdf ? 'Terminar comparación' : 'Usar saldo del PDF para comparar'}
      </button>
      <span role="status">{usingPdf ? 'Comparación temporal activa. ' : ''}No se guarda el saldo ni se confirman cruces.</span>
    </div>}
  </>;
  return { notice, bankStatementFinalBalance, bankBalanceDraft, hasCapturedBankBalance, usingPdf };
}
