import { Upload } from 'lucide-react';
import { Checkbox, Select, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { useDialogoMigracion } from './ContpaqMigrationWizardModal';
import { c1, c39 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useDialogoMigracion>;

type Props = {
  estado: Estado;
};

export function ArchivosCatalogo({
  estado
}: Props) {
  const {
    w
  } = estado;
  return (
    <>
      {w.step === 1 && (
        <div className="space-y-3">
          <p className={c1}>
            Carga tu catálogo exportado de CONTPAQi (<strong>.txt</strong>, <strong>.csv</strong>) o XML SAT Anexo 24 (<strong>CT.xml</strong> / <strong>BN.xml</strong>).
          </p>
          <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-xs font-bold text-blue-900 cursor-pointer hover:bg-blue-100 transition-colors duration-150 touch-manipulation">
            <Upload className="w-4 h-4" aria-hidden="true" />
            <span>{w.catalogSource ? w.catalogSource.fileName : 'Seleccionar Catálogo (.csv, .txt, .xml)'}</span>
            <input type="file" accept=".csv,.txt,.xml" onChange={(e) => void w.handleCatalogFile(e)} className="visually-hidden" />
          </label>
          {w.catalogPreview?.fileFormat === 'ANEXO24_BN_XML' && (
            <div className="max-w-xs">
              <Select size="sm" aria-label="Campo de saldo de Balanza BN.xml" value={w.bnBalanceField} onChange={(e) => w.setBnBalanceField(e.target.value as 'SaldoIni' | 'SaldoFin')}>
                <option value="SaldoIni">Importar SaldoIni de BN.xml</option>
                <option value="SaldoFin">Importar SaldoFin de BN.xml</option>
              </Select>
            </div>
          )}
          {w.canReplaceBaseCatalog && (
            <Checkbox
              checked={w.replaceBaseCatalog}
              onChange={w.setReplaceBaseCatalog}
              label="Reemplazar catálogo base actual (solo disponible sin pólizas previas)"
            />
          )}
          {w.catalogPreview && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
              <div className={c39}>
                <StatusBadge tone="emerald">Crear: {w.catalogPreview.toCreate.length}</StatusBadge>
                <StatusBadge tone="blue">Actualizar: {w.catalogPreview.toUpdate.length}</StatusBadge>
                <StatusBadge tone="amber">Omitidas: {w.catalogPreview.skipped.length}</StatusBadge>
              </div>
              {w.catalogPreview.balanzaValidation && (
                <p className="text-slate-700 font-mono">
                  Balanza XML: {w.catalogPreview.balanzaValidation.isBalanced ? 'Cuadrada' : `Diferencia ${formatCurrency(w.catalogPreview.balanzaValidation.difference)}`}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
