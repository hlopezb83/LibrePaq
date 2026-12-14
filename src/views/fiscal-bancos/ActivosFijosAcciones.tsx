import { BookOpen, Building, Calculator, FileSpreadsheet } from 'lucide-react';
import { AlertBanner, Button } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { exportFixedAssetsXlsx } from './ActivosFijosExport';
import type { usePanelActivosFijos } from './ActivosFijosTab';

type Estado = ReturnType<typeof usePanelActivosFijos>;

type Props = {
  estado: Estado;
  fixedAssetsData: NonNullable<Estado['fa']['fixedAssetsData']>;
};

export function ActivosFijosAcciones({
  estado, fixedAssetsData
}: Props) {
  const {
    year, onFeedback, activeCompany, toast, isWriteLocked, lockTitle, confirmDepPoliza,
    setConfirmDepPoliza, isExportingXlsx, setIsExportingXlsx, depLock, fa, depMensual,
    noDepAmount
  } = estado;
  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Building className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900">
              Cédula de Activos Fijos y Depreciación Mensual (Contable vs Fiscal INPC)
            </h2>
            <p className="text-xs text-slate-600">
              Registra activos nuevos o migrados, edita meses depreciados, da de baja o genera la póliza mensual
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Button
            variant="export-outline"
            loading={isExportingXlsx}
            disabled={fixedAssetsData.assets.length === 0 || isExportingXlsx}
            onClick={() => {
              if (isExportingXlsx) return;
              setIsExportingXlsx(true);
              void exportFixedAssetsXlsx({
                companyName: activeCompany?.name ?? 'Empresa',
                companyRfc: activeCompany?.rfc ?? 'XAXX010101000',
                year,
                period: fa.activePeriod,
                data: fixedAssetsData
              })
                .then(() => onFeedback('Cédula de Activos Fijos exportada en Excel (.xlsx).'))
                .catch((err: unknown) => toast.error(toFriendlyErrorMessage(err, 'Error al exportar Activos Fijos a Excel (.xlsx).')))
                .finally(() => setIsExportingXlsx(false));
            }}
            leftIcon={<FileSpreadsheet className="w-4 h-4" aria-hidden="true" />}
          >
            {isExportingXlsx ? 'Exportando...' : 'Excel (.XLSX)'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => fa.setIsInpcModalOpen(true)}
            leftIcon={<BookOpen className="w-4 h-4 text-blue-700" aria-hidden="true" />}
          >
            Catálogo INPC / DOF
          </Button>
          <Button
            variant="primary"
            loading={fa.genDepPolizaMutation.isPending}
            disabled={isWriteLocked || fa.hasDepPolizaThisPeriod || noDepAmount}
            title={
              fa.hasDepPolizaThisPeriod
                ? 'Ya existe una póliza de depreciación registrada para este periodo'
                : isWriteLocked
                  ? lockTitle
                  : noDepAmount
                    ? 'No hay depreciación contable mensual mayor a $0.00 para contabilizar'
                    : 'Generar póliza mensual de depreciación contable'
            }
            onClick={() => setConfirmDepPoliza(true)}
            leftIcon={<Calculator className="w-4 h-4 shrink-0" aria-hidden="true" />}
            className="max-w-full min-w-0"
          >
            {fa.genDepPolizaMutation.isPending
              ? 'Generando Póliza...'
              : fa.hasDepPolizaThisPeriod
                ? 'Depreciación del Mes ya Generada'
                : 'Generar Póliza de Depreciación del Mes'}
          </Button>
        </div>
      </div>

      {confirmDepPoliza && !fa.hasDepPolizaThisPeriod && !noDepAmount && (
        <div
          role="alertdialog"
          aria-label="Confirmación de póliza de depreciación"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              setConfirmDepPoliza(false);
            }
          }}
        >
          <AlertBanner
            tone="warning"
            title={`¿Confirmas registrar la póliza de Diario de Depreciación del periodo P${String(fa.activePeriod).padStart(2, '0')}/${year}?`}
            action={
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" autoFocus onClick={() => setConfirmDepPoliza(false)}>
                  Cancelar
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  loading={fa.genDepPolizaMutation.isPending}
                  disabled={isWriteLocked}
                  onClick={() => {
                    if (isWriteLocked || fa.genDepPolizaMutation.isPending || !depLock.tryAcquire()) return;
                    fa.genDepPolizaMutation.mutate(undefined, {
                      onSuccess: () => setConfirmDepPoliza(false)
                    });
                  }}
                >
                  {fa.genDepPolizaMutation.isPending ? 'Generando...' : 'Confirmar Póliza'}
                </Button>
              </div>
            }
          >
            <span className="font-mono text-[11px] block mt-0.5">
              Debe: 601-01-006 Depreciación ({formatCurrency(depMensual)}) · Haber: 171-01-001 Dep. Acumulada ({formatCurrency(depMensual)})
            </span>
          </AlertBanner>
        </div>
      )}
    </>
  );
}
