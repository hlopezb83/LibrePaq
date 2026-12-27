import { Anchor, ArrowRightLeft, BookmarkCheck, Download, FileSpreadsheet, Loader2, Lock, Printer } from 'lucide-react';
import type { DropdownMenuItem } from '../../components/ui';
import { c104, c113, c190, c34 } from '../../components/ui/cls';

export interface BuildPolizasToolsMenuItemsParams {
  currentYear: number;
  currentPeriod?: number;
  isReadOnlyClient: boolean;
  isWriteBlocked: boolean;
  isCloseYearBlocked: boolean;
  isCloseYearPending: boolean;
  hasPolizasToExport: boolean;
  includeMobileActions?: boolean;
  onExportCsv: () => void;
  onPrintPdf?: () => void;
  onOpenTemplatesModal?: () => void;
  onOpenImportModal?: () => void;
  onOpenAsambleaModal?: () => void;
  onOpenPedimentoModal?: () => void;
  onRequestCloseYear: () => void;
}

export function buildPolizasToolsMenuItems({
  currentYear,
  currentPeriod,
  isReadOnlyClient,
  isWriteBlocked,
  isCloseYearBlocked,
  isCloseYearPending,
  hasPolizasToExport,
  includeMobileActions = false,
  onExportCsv,
  onPrintPdf,
  onOpenTemplatesModal,
  onOpenImportModal,
  onOpenAsambleaModal,
  onOpenPedimentoModal,
  onRequestCloseYear
}: BuildPolizasToolsMenuItemsParams): DropdownMenuItem[] {
  const items: DropdownMenuItem[] = [];

  if (includeMobileActions) {
    items.push(
      {
        id: 'export-csv',
        label: 'Exportar Excel (.CSV)',
        icon: <Download className="w-4 h-4 text-emerald-700" aria-hidden="true" />,
        disabled: !hasPolizasToExport,
        onSelect: onExportCsv
      },
      {
        id: 'print-pdf',
        label: 'Imprimir / PDF Formal',
        icon: <Printer className={c113} aria-hidden="true" />,
        disabled: !hasPolizasToExport,
        onSelect: () => (onPrintPdf ? onPrintPdf() : window.print())
      }
    );
  }

  if (onOpenTemplatesModal) {
    items.push({
      id: 'templates',
      label: (
        <span className="block">
          <span className={c190}>Pre-pólizas / Plantillas</span>
          <span className={c104}>
            Asientos recurrentes en 1 clic
          </span>
        </span>
      ),
      icon: <BookmarkCheck className="w-4 h-4 text-indigo-700" aria-hidden="true" />,
      onSelect: onOpenTemplatesModal
    });
  }

  if (onOpenImportModal) {
    items.push({
      id: 'import-polizas',
      label: (
        <span className="block">
          <span className={c190}>Importar Pólizas (CSV/XLSX/TXT)</span>
          <span className={c104}>
            Carga masiva con validación de partida doble
          </span>
        </span>
      ),
      icon: <FileSpreadsheet className="w-4 h-4 text-emerald-700" aria-hidden="true" />,
      disabled: isReadOnlyClient,
      onSelect: onOpenImportModal
    });
  }

  if (onOpenAsambleaModal) {
    items.push({
      id: 'traspaso-asamblea',
      label: (
        <span className="block">
          <span className={c190}>
            Traspaso Asamblea {currentPeriod === 1 ? '(Enero)' : '(P01)'}
          </span>
          <span className={c104}>
            305-01-001 a Resultados Anteriores (sin doble conteo)
          </span>
        </span>
      ),
      icon: <ArrowRightLeft className="w-4 h-4 text-purple-700" aria-hidden="true" />,
      disabled: isWriteBlocked,
      onSelect: onOpenAsambleaModal
    });
  }

  if (onOpenPedimentoModal) {
    items.push({
      id: 'pedimento-aduanal',
      label: (
        <span className="block">
          <span className={c190}>Pedimento Aduanal</span>
          <span className={c104}>
            Importación con IVA y DTA (A1 / IN)
          </span>
        </span>
      ),
      icon: <Anchor className={c34} aria-hidden="true" />,
      disabled: isWriteBlocked,
      onSelect: onOpenPedimentoModal
    });
  }

  items.push({
    id: 'close-year',
    label: (
      <span className="block">
        <span className={c190}>
          {isCloseYearPending ? 'Generando Cierre...' : `Cierre Anual ${currentYear} (Mes 13)`}
        </span>
        <span className={c104}>
          Pérdidas y ganancias del ejercicio {currentYear}
        </span>
      </span>
    ),
    icon: isCloseYearPending ? (
      <Loader2 className="w-4 h-4 text-amber-600 animate-spin" aria-hidden="true" />
    ) : (
      <Lock className="w-4 h-4 text-amber-600" aria-hidden="true" />
    ),
    disabled: isCloseYearPending || isCloseYearBlocked,
    onSelect: onRequestCloseYear
  });

  return items;
}
