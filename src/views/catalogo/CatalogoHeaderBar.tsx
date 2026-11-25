import React from 'react';
import { ArrowRightLeft, Download, FolderTree, Lock, Plus, Upload } from 'lucide-react';
import {
  Button,
  DropdownMenu,
  Kbd,
  PageHeader,
  getButtonClasses,
  type DropdownMenuItem
} from '../../components/ui';

export interface CatalogoHeaderBarProps {
  csvImportRef: React.RefObject<HTMLInputElement | null>;
  isPeriodLocked?: boolean;
  isReadOnlyClient?: boolean;
  onImportCsv: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onExportCsv: () => void;
  onOpenReclassify?: () => void;
  onOpenCreateModal: () => void;
}

export function CatalogoHeaderBar({
  csvImportRef,
  isPeriodLocked = false,
  isReadOnlyClient = false,
  onImportCsv,
  onExportCsv,
  onOpenReclassify,
  onOpenCreateModal
}: CatalogoHeaderBarProps) {
  const isWriteBlocked = isPeriodLocked || isReadOnlyClient;
  const blockedReason = isReadOnlyClient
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
            label: 'Reclasificar',
            icon: <ArrowRightLeft className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />,
            disabled: isWriteBlocked,
            onSelect: onOpenReclassify
          } satisfies DropdownMenuItem
        ]
      : []),
    {
      id: 'export-csv',
      label: 'Exportar Excel (.CSV)',
      icon: <Download className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />,
      onSelect: onExportCsv
    }
  ];

  return (
    <PageHeader
      title="Catálogo de Cuentas SAT (Anexo 24) y Libro Mayor"
      subtitle={
        <>
          Árbol jerárquico plegable: haz clic en <strong>▶/▼</strong> para contraer nodos o en cualquier cuenta para abrir su{' '}
          <strong>Libro Mayor</strong>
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
            accept=".csv,.txt,.xml,text/csv,text/xml,application/xml"
            disabled={isWriteBlocked}
            onChange={onImportCsv}
            className="visually-hidden"
          />

          <div className="hidden lg:contents">
            <span
              title={
                isWriteBlocked
                  ? blockedReason
                  : 'Importar catálogo de cuentas desde archivo CSV, TXT CONTPAQi o XML Anexo 24'
              }
              className={isWriteBlocked ? 'inline-flex cursor-not-allowed' : 'inline-flex'}
            >
              <label
                htmlFor="catalogo-import-csv"
                className={getButtonClasses(
                  'secondary',
                  'md',
                  `focus-within:ring-2 focus-within:ring-blue-600 focus-within:ring-offset-1 ${
                    isWriteBlocked ? 'opacity-50 pointer-events-none' : ''
                  }`
                )}
              >
                <Upload className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                <span>Importar CSV / CONTPAQi / XML</span>
              </label>
            </span>

            {onOpenReclassify && (
              <Button
                variant="secondary"
                size="md"
                disabled={isWriteBlocked}
                onClick={onOpenReclassify}
                title={
                  isWriteBlocked
                    ? blockedReason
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
              <Kbd
                tone="dark"
                className="hidden sm:inline-flex bg-blue-800! border-blue-400/50! text-blue-100!"
              >
                Alt+N
              </Kbd>
            )}
          </Button>
        </div>
      }
    />
  );
}
