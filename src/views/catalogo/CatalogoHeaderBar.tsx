import React from 'react';
import { ArrowRightLeft, Download, FolderTree, Lock, Plus, Upload } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  Kbd,
  PageHeader,
  type DropdownMenuItem
} from '../../components/ui';
import { useOptionalCompany } from '../../context/CompanyContext';

export interface CatalogoHeaderBarProps {
  csvImportRef: React.RefObject<HTMLInputElement | null>;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  isReadOnlySupportMode?: boolean;
  canManageFiscalConfig?: boolean;
  filteredCount?: number;
  onImportCsv: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onExportCsv: () => void;
  onOpenReclassify?: () => void;
  onOpenCreateModal: () => void;
}

export function CatalogoHeaderBar({
  csvImportRef,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  isReadOnlySupportMode: isReadOnlySupportModeProp,
  canManageFiscalConfig: canManageFiscalConfigProp,
  filteredCount,
  onImportCsv,
  onExportCsv,
  onOpenReclassify,
  onOpenCreateModal
}: CatalogoHeaderBarProps) {
  const companyCtx = useOptionalCompany();
  const canManageFiscal = canManageFiscalConfigProp ?? (companyCtx ? companyCtx.canManageFiscalConfig : !isReadOnlyClient);
  const isSupportOnly = isReadOnlySupportModeProp ?? Boolean(companyCtx?.isReadOnlySupportMode && !companyCtx?.isReadOnlyClient);
  const isExportDisabled = filteredCount === 0;
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient || isSupportOnly;
  const isReclassifyBlocked = isWriteBlocked || !canManageFiscal;
  const blockedReason = isSupportOnly
    ? 'Modo Soporte (solo lectura): no permite modificar el catálogo'
    : isReadOnlyClient
      ? 'Tu rol Cliente (Solo lectura) no permite modificar el catálogo'
      : 'Periodo fiscal bloqueado ante el SAT';

  const secondaryMenuItems: DropdownMenuItem[] = [
    {
      id: 'import-csv',
      label: 'Importar CSV / CONTPAQi / XML',
      icon: <Upload className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />,
      disabled: isWriteBlocked,
      onSelect: () => csvImportRef.current?.click()
    },
    ...(onOpenReclassify
      ? [
          {
            id: 'reclassify',
            label: 'Reclasificar movimientos',
            icon: <ArrowRightLeft className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />,
            disabled: isReclassifyBlocked,
            onSelect: onOpenReclassify
          } satisfies DropdownMenuItem
        ]
      : []),
    {
      id: 'export-csv',
      label: 'Exportar Excel (.CSV)',
      icon: <Download className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />,
      disabled: isExportDisabled,
      onSelect: onExportCsv
    }
  ];

  return (
    <PageHeader
      title="Catálogo de Cuentas SAT (Anexo 24) y Libro Mayor"
      subtitle={
        <>
          Árbol jerárquico plegable: haz clic en una fila para seleccionarla, en <strong>▶/▼</strong> para plegar nodos, o en el{' '}
          <strong>código, nombre o botón Mayor</strong> para abrir su <strong>Libro Mayor</strong>
        </>
      }
      icon={<FolderTree className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      actions={
        <div className="flex flex-wrap items-center gap-2 no-print">
          <input
            id="catalogo-import-csv"
            ref={csvImportRef}
            type="file"
            aria-label="Seleccionar archivo CSV, TXT CONTPAQi o XML Anexo 24"
            tabIndex={-1}
            accept=".csv,.txt,.xml,text/csv,text/xml,application/xml"
            disabled={isWriteBlocked}
            onChange={onImportCsv}
            hidden
          />

          <div className="hidden lg:contents">
            <Button
              variant="secondary"
              size="md"
              disabled={isWriteBlocked}
              onClick={() => csvImportRef.current?.click()}
              title={
                isWriteBlocked
                  ? blockedReason
                  : 'Importar catálogo de cuentas desde archivo CSV, TXT CONTPAQi o XML Anexo 24'
              }
              leftIcon={<Upload className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
            >
              Importar CSV / CONTPAQi / XML
            </Button>

            {onOpenReclassify && (
              <Button
                variant="secondary"
                size="md"
                disabled={isReclassifyBlocked}
                onClick={onOpenReclassify}
                title={
                  isWriteBlocked
                    ? blockedReason
                    : !canManageFiscal
                    ? 'Solo un Contador o Socio puede reclasificar movimientos contables'
                    : 'Reclasificar masivamente movimientos entre cuentas afectables'
                }
                leftIcon={<ArrowRightLeft className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />}
              >
                Reclasificar
              </Button>
            )}

            <Button
              variant="export"
              size="md"
              disabled={isExportDisabled}
              title={isExportDisabled ? 'No hay cuentas visibles para exportar' : 'Exportar cuentas visibles a CSV'}
              onClick={onExportCsv}
              leftIcon={<Download className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Exportar Excel (.CSV)
            </Button>
          </div>

          <div className="lg:hidden">
            <DropdownMenu
              triggerLabel="Más acciones"
              triggerVariant="secondary"
              triggerSize="md"
              popoverAriaLabel="Acciones adicionales del catálogo de cuentas"
              items={secondaryMenuItems}
            />
          </div>

          <Button
            variant="primary"
            size="md"
            disabled={isWriteBlocked}
            aria-keyshortcuts={!isWriteBlocked ? 'Alt+N' : undefined}
            onClick={onOpenCreateModal}
            title={
              isWriteBlocked
                ? blockedReason
                : 'Dar de alta nueva cuenta contable (Alt+N o Insert)'
            }
            leftIcon={
              isWriteBlocked ? (
                <Lock className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Plus className="w-4 h-4 text-blue-100" aria-hidden="true" />
              )
            }
          >
            <span>Nueva Cuenta</span>
            {!isWriteBlocked && (
              <Kbd tone="primary" className="hidden sm:inline-flex">
                Alt+N
              </Kbd>
            )}
          </Button>
        </div>
      }
    />
  );
}
