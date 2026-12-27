import { Download, FileSpreadsheet, Printer, Users } from 'lucide-react';
import { Button, ClearFiltersButton, SearchInput } from '../../components/ui';
import type { usePanelCartera } from './CxcCxpTab';
import { c4 } from '../../components/ui/cls';

type Estado = ReturnType<typeof usePanelCartera>;

type Props = {
  estado: Estado;
  hasFilters: boolean;
  handleExportCsv: () => void;
  handleExportXlsx: () => Promise<void>;
  handlePrintPdf: () => void;
  partyCount: number;
};

export function CarteraFiltros({
  estado, hasFilters, handleExportCsv, handleExportXlsx, handlePrintPdf, partyCount
}: Props) {
  const {
    mode, viewMode, setViewMode, setBucketFilter, searchQuery, setSearchQuery,
    isExportingXlsx, items, filteredItems
  } = estado;
  return (
    <div className="p-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
      <div className="flex-1 min-w-[220px] max-w-md">
        <label htmlFor="cxc-cxp-search" className="visually-hidden">
          Buscar por RFC, nombre, serie-folio o UUID
        </label>
        <SearchInput
          id="cxc-cxp-search"
          size="sm"
          value={searchQuery}
          onChange={setSearchQuery}
          clearLabel="Limpiar búsqueda de cartera"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && searchQuery) {
              e.preventDefault();
              setSearchQuery('');
            }
          }}
          placeholder="Buscar por RFC, razón social, serie-folio o UUID..."
        />
      </div>
      <div className={c4}>
        <Button
          size="sm"
          variant={viewMode === 'STATEMENT' ? 'primary' : 'secondary'}
          aria-pressed={viewMode === 'STATEMENT'}
          onClick={() => setViewMode((v) => (v === 'DOCUMENTS' ? 'STATEMENT' : 'DOCUMENTS'))}
          leftIcon={<Users className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          {viewMode === 'STATEMENT'
            ? 'Ver por Documento'
            : `Estado de Cuenta por ${mode === 'CXC' ? 'Cliente' : 'Proveedor'} (${partyCount})`}
        </Button>
        {hasFilters && (
          <ClearFiltersButton
            onClick={() => { setBucketFilter(null); setSearchQuery(''); }}
            label={`Limpiar filtros (${filteredItems.length}/${items.length})`}
          />
        )}
        <Button size="sm" variant="export-outline" loading={isExportingXlsx} onClick={() => void handleExportXlsx()} disabled={filteredItems.length === 0 || isExportingXlsx} leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}>
          {isExportingXlsx ? 'Exportando...' : 'Excel (.XLSX)'}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => handlePrintPdf()} disabled={filteredItems.length === 0} leftIcon={<Printer className="w-3.5 h-3.5" aria-hidden="true" />}>
          PDF
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={handleExportCsv}
          disabled={filteredItems.length === 0}
          title={filteredItems.length === 0 ? 'Sin registros filtrados para exportar' : 'Exportar cartera filtrada a CSV'}
          leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          CSV
        </Button>
      </div>
    </div>
  );
}
