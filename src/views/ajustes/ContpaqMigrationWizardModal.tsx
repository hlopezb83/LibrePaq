import { useRef } from 'react';
import { CheckCircle2, FileCode2, FolderTree, Scale, Upload } from 'lucide-react';
import { AlertBanner, Button, Checkbox, ModalShell, Select, StatusBadge } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { useContpaqMigrationWizard, type ContpaqWizardStep } from './useContpaqMigrationWizard';

interface ContpaqMigrationWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  companyName: string;
  currentYear: number;
  currentPeriod: number;
}

const STEPS: ReadonlyArray<{ id: ContpaqWizardStep; label: string }> = [
  { id: 1, label: '1. Catálogo y Saldos' },
  { id: 2, label: '2. Histórico de Pólizas + UUIDs' },
  { id: 3, label: '3. Validación y Cuadre' }
];

export function ContpaqMigrationWizardModal({
  isOpen,
  onClose,
  companyId,
  companyName,
  currentYear,
  currentPeriod
}: ContpaqMigrationWizardModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const w = useContpaqMigrationWizard({ isOpen, companyId, currentYear, currentPeriod });

  const handleClose = () => {
    if (w.isImportingCatalog || w.isImportingPolizas) return;
    w.resetWizard();
    onClose();
  };

  const pendingPolizas = w.polizaPreview
    ? w.polizaPreview.polizas.filter((p) => p.canImport && !w.importedPolizaKeys.has(p.key))
    : [];

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleClose}
      busy={w.isImportingCatalog || w.isImportingPolizas}
      maxWidth="4xl"
      titleId="contpaq-wizard-title"
      icon={<FolderTree className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Asistente de Migración Integral desde CONTPAQi"
      subtitle={`${companyName} • Ejercicio ${currentYear} (Periodo ${String(currentPeriod).padStart(2, '0')})`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2">
            {w.step > 1 && (
              <Button variant="secondary" size="md" onClick={() => w.setStep((w.step - 1) as ContpaqWizardStep)}>
                Anterior
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="md" onClick={handleClose}>
              Cerrar
            </Button>
            {w.step === 1 && (
              <>
                <Button variant="ghost" size="md" onClick={() => w.setStep(2)}>
                  Omitir al Paso 2
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  loading={w.isImportingCatalog}
                  disabled={!w.catalogPreview || w.catalogPreview.allValidRows.length === 0}
                  onClick={() => void w.handleImportCatalog()}
                >
                  Importar Catálogo y Continuar
                </Button>
              </>
            )}
            {w.step === 2 && (
              <>
                <Button variant="ghost" size="md" onClick={() => w.setStep(3)}>
                  Ir a Validación
                </Button>
                <Button
                  variant="primary"
                  size="md"
                  loading={w.isImportingPolizas}
                  disabled={pendingPolizas.length === 0 || w.isCheckingLocks}
                  onClick={() => void w.handleImportPolizas()}
                >
                  Importar {pendingPolizas.length} Póliza(s) y Validar
                </Button>
              </>
            )}
            {w.step === 3 && (
              <Button variant="primary" size="md" onClick={handleClose}>
                Finalizar Migración
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-2">
          {STEPS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-current={w.step === s.id ? 'step' : undefined}
              onClick={() => w.setStep(s.id)}
              className={`px-3 py-2 rounded-xl border text-xs font-bold text-left transition-colors duration-150 active:scale-[0.97] touch-manipulation ${
                w.step === s.id
                  ? 'bg-blue-50 border-blue-400 text-blue-900'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        {w.step === 1 && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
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
                <div className="flex flex-wrap gap-2">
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

        {w.step === 2 && (
          <div className="space-y-3">
            <p className="text-xs text-slate-600">
              Carga tu histórico de pólizas desde CONTPAQi (<strong>.txt</strong> con P/M/AD, <strong>.csv</strong>, <strong>.xlsx</strong>) o SAT Anexo 24 (<strong>PL.xml</strong> con UUIDs).
            </p>
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-blue-200 bg-blue-50 text-xs font-bold text-blue-900 cursor-pointer hover:bg-blue-100">
              <FileCode2 className="w-4 h-4" aria-hidden="true" />
              <span>{w.polizaSource ? w.polizaSource.fileName : 'Seleccionar Pólizas (.txt, .csv, .xlsx, PL.xml)'}</span>
              <input type="file" accept=".csv,.txt,.xlsx,.xml" onChange={(e) => void w.handlePolizaFile(e)} className="visually-hidden" />
            </label>
            {w.polizaPreview && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-2">
                <div className="flex flex-wrap gap-2">
                  <StatusBadge tone="emerald">Listas: {w.polizaPreview.validCount}</StatusBadge>
                  <StatusBadge tone="amber">Descuadradas: {w.polizaPreview.unbalancedCount}</StatusBadge>
                  <StatusBadge tone="red">Error cuenta: {w.polizaPreview.accountErrorCount}</StatusBadge>
                  <StatusBadge tone="slate">Bloqueadas: {w.polizaPreview.lockedCount}</StatusBadge>
                </div>
                {w.polizaPreview.globalErrors.map((err, i) => (
                  <AlertBanner key={i} tone="danger">{err}</AlertBanner>
                ))}
              </div>
            )}
            {w.polizaImportErrors.length > 0 && (
              <AlertBanner tone="danger" title="Errores durante la importación">
                {w.polizaImportErrors[0]}
              </AlertBanner>
            )}
          </div>
        )}

        {w.step === 3 && (
          <div className="space-y-3">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <Scale className="w-4 h-4 text-blue-700" aria-hidden="true" />
                <span>Resumen de Migración y Partida Doble</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono tabular-nums">
                <div>Cuentas en catálogo: <strong>{w.accounts.length}</strong></div>
                <div>Cuentas importadas: <strong>{w.catalogImportedCount}</strong></div>
                <div>Pólizas importadas: <strong>{w.importedPolizaKeys.size}</strong></div>
                <div>Cargos: <strong>{formatCurrency(w.trialBalanceSummary.totalCargos)}</strong></div>
              </div>
            </div>
            <AlertBanner
              tone={w.trialBalanceSummary.isBalanced ? 'success' : 'warning'}
              icon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
              title={
                w.trialBalanceSummary.isBalanced
                  ? 'Balanza cuadrada (Sumas Iguales OK)'
                  : `Diferencia detectada: ${formatCurrency(w.trialBalanceSummary.difference)}`
              }
            >
              {w.trialBalanceSummary.isBalanced
                ? 'Las cuentas migradas y pólizas importadas mantienen partida doble sin diferencias.'
                : 'Revisa los saldos iniciales importados o las pólizas pendientes para cuadrar la balanza.'}
            </AlertBanner>
          </div>
        )}
      </div>
    </ModalShell>
  );
}
