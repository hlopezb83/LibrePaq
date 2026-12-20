import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { exportBankReconciliationXlsx, printBankReconciliationPdf } from './BankReconciliationExport';
import type { useSeleccionConciliacion } from './useSeleccionConciliacion';

export function useExportarConciliacion(datos: ReturnType<typeof useSeleccionConciliacion>) {
  const {
    companyName, companyRfc, reconData, reconFormula, toast, isExportingExcel,
    setIsExportingExcel, bankStatementBalance, hasCapturedBankBalance
  } = datos;

  const handleExportExcel = async () => {
    if (!reconData || !reconFormula || isExportingExcel) return;
    if (!hasCapturedBankBalance) {
      toast.warning(
        'Exportando con saldo bancario $0.00',
        'Aún no capturas el saldo final del estado de cuenta.'
      );
    }
    setIsExportingExcel(true);
    try {
      await exportBankReconciliationXlsx({
        companyName, companyRfc, reconData, reconFormula, bankStatementFinalBalance: bankStatementBalance
      });
      toast.success('Cédula de Conciliación Bancaria exportada en Excel (.xlsx).');
    } catch (err: unknown) {
      toast.error(toFriendlyErrorMessage(err, 'Error al exportar la conciliación bancaria a Excel (.xlsx).'));
    } finally {
      setIsExportingExcel(false);
    }
  };

  const handlePrintPdf = () => {
    if (!reconData || !reconFormula) return;
    if (!hasCapturedBankBalance) {
      toast.warning(
        'Imprimiendo con saldo bancario $0.00',
        'Aún no capturas el saldo final del estado de cuenta.'
      );
    }
    const ok = printBankReconciliationPdf({
      companyName, companyRfc, reconData, reconFormula, bankStatementFinalBalance: bankStatementBalance
    });
    if (!ok) {
      toast.warning(
        'Ventana de impresión bloqueada',
        'Habilita las ventanas emergentes en tu navegador para imprimir o guardar el PDF.'
      );
    }
  };

  return {
    handleExportExcel, handlePrintPdf
  };
}
