import { FileCheck2, Landmark, Plus, UploadCloud } from 'lucide-react';
import { Button, ClearFiltersButton, EmptyState } from '../../components/ui';
import type { BankStatementTableProps } from './BankStatementTable';
import { c25 } from '../../components/ui/cls';

type BankStatementEmptyRowProps = Pick<BankStatementTableProps,
  'reconData' | 'showOnlyPending' | 'onClearSearch' | 'onTriggerCsvImport' |
  'onOpenPdfImport' | 'onOpenAddLine' | 'onClearPendingFilter'
> & {
  viewOnly?: boolean;
  toggleLine: ((lineId: string) => void) | undefined;
  hasSearch: boolean;
  isLocked: boolean;
  searchQuery: string;
};

export function BankStatementEmptyRow({
  reconData, showOnlyPending, onClearSearch, onTriggerCsvImport, onOpenPdfImport,
  onOpenAddLine, onClearPendingFilter, viewOnly, toggleLine, hasSearch, isLocked, searchQuery
}: BankStatementEmptyRowProps) {
  return (
    <tr>
      <td colSpan={(toggleLine ? 7 : 6) - (viewOnly ? 1 : 0)}>
        <EmptyState
          icon={<Landmark className="w-6 h-6" aria-hidden="true" />}
          tone="blue"
          title={
            hasSearch && reconData.statementLines.length > 0
              ? `Sin movimientos bancarios que coincidan con "${searchQuery.trim()}"`
              : showOnlyPending && reconData.statementLines.length > 0
                ? 'Sin partidas bancarias pendientes por conciliar'
                : 'No hay extractos bancarios registrados para esta cuenta'
          }
          description={
            hasSearch && reconData.statementLines.length > 0
              ? 'Prueba con la referencia o el importe. Revisa el PDF si el concepto bancario omite al beneficiario.'
              : showOnlyPending && reconData.statementLines.length > 0
                ? 'Todos los movimientos del estado de cuenta ya están cruzados.'
                : isLocked ? 'Comprueba la cuenta y el mes en la recepción bancaria.' : 'Importa un CSV o registra un movimiento manual para iniciar la conciliación.'
          }
          actions={
            <>
              {hasSearch && reconData.statementLines.length > 0 && onClearSearch && (
                <ClearFiltersButton onClick={onClearSearch} label="Limpiar búsqueda" />
              )}
              {!hasSearch && showOnlyPending && reconData.statementLines.length > 0 && onClearPendingFilter && (
                <ClearFiltersButton onClick={onClearPendingFilter} label="Ver todos los movimientos" />
              )}
              {!isLocked && !showOnlyPending && !hasSearch && onTriggerCsvImport && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onTriggerCsvImport}
                  leftIcon={<UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Importar CSV Banco
                </Button>
              )}
              {!isLocked && !showOnlyPending && onOpenPdfImport && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={onOpenPdfImport}
                  leftIcon={<FileCheck2 className={c25} aria-hidden="true" />}
                >
                  Importar PDF Bancario
                </Button>
              )}
              {!isLocked && !showOnlyPending && onOpenAddLine && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={onOpenAddLine}
                  leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Agregar Línea Manual
                </Button>
              )}
            </>
          }
        />
      </td>
    </tr>
  );
}
