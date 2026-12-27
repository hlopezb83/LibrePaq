import { FileArchive, FilePlus2, FileSearch, FileSpreadsheet } from 'lucide-react';
import { Button, DropdownMenu, Kbd, type DropdownMenuItem } from '../../components/ui';

interface CfdiDropzoneSecondaryActionsProps {
  isReadOnlyClient: boolean;
  isExportingZip: boolean;
  hasVisibleCfdis: boolean;
  onOpenSimulator: () => void;
  onOpenSatMetadata?: () => void;
  onExportCsv: () => void;
  onExportZip?: () => void;
}

export function CfdiDropzoneSecondaryActions({
  isReadOnlyClient,
  isExportingZip,
  hasVisibleCfdis,
  onOpenSimulator,
  onOpenSatMetadata,
  onExportCsv,
  onExportZip
}: CfdiDropzoneSecondaryActionsProps) {
  const menuItems: DropdownMenuItem[] = [
    ...(!isReadOnlyClient
      ? [
          {
            id: 'simulator',
            label: 'Extranjero / Sin CFDI (Alt+S)',
            icon: <FilePlus2 className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />,
            onSelect: onOpenSimulator
          } satisfies DropdownMenuItem
        ]
      : []),
    ...(onOpenSatMetadata
      ? [
          {
            id: 'sat-metadata',
            label: 'Conciliar Metadata SAT',
            icon: <FileSearch className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />,
            onSelect: onOpenSatMetadata
          } satisfies DropdownMenuItem
        ]
      : []),
    {
      id: 'export-csv',
      label: 'Exportar Excel',
      icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />,
      disabled: !hasVisibleCfdis,
      onSelect: onExportCsv
    },
    ...(onExportZip
      ? [
          {
            id: 'export-zip',
            label: isExportingZip ? 'Empaquetando...' : 'Descargar XML (.zip)',
            icon: <FileArchive className="w-3.5 h-3.5 text-slate-700" aria-hidden="true" />,
            disabled: isExportingZip || !hasVisibleCfdis,
            onSelect: onExportZip
          } satisfies DropdownMenuItem
        ]
      : [])
  ];

  return (
    <>
      <div className="hidden 2xl:contents">
        {!isReadOnlyClient && (
          <Button
            variant="secondary"
            size="md"
            onClick={onOpenSimulator}
            title="Registrar comprobante extranjero (Invoice) o gasto sin CFDI (Alt+S)"
            leftIcon={<FilePlus2 className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
          >
            <span>Extranjero / Sin CFDI</span>
            <Kbd>Alt+S</Kbd>
          </Button>
        )}
        {onOpenSatMetadata && (
          <Button
            variant="secondary"
            size="md"
            onClick={onOpenSatMetadata}
            title="Auditar Metadata SAT (.txt) contra la Bóveda ADD (solo lectura)"
            leftIcon={<FileSearch className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />}
          >
            <span>Conciliar Metadata SAT</span>
          </Button>
        )}
        <Button
          variant="export"
          size="md"
          disabled={!hasVisibleCfdis}
          onClick={onExportCsv}
          title={
            hasVisibleCfdis
              ? 'Exportar comprobantes visibles a formato Excel / CSV'
              : 'No hay comprobantes visibles para exportar'
          }
          leftIcon={<FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          <span>Exportar Excel</span>
        </Button>
        {onExportZip && (
          <Button
            variant="export-outline"
            size="md"
            loading={isExportingZip}
            disabled={isExportingZip || !hasVisibleCfdis}
            onClick={onExportZip}
            title={
              hasVisibleCfdis
                ? 'Descargar los XML visibles en un archivo .ZIP'
                : 'No hay comprobantes visibles para empaquetar'
            }
            leftIcon={<FileArchive className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            <span>{isExportingZip ? 'Empaquetando...' : 'Descargar XML (.zip)'}</span>
          </Button>
        )}
      </div>

      <div className="2xl:hidden">
        <DropdownMenu
          triggerLabel="Más acciones"
          triggerVariant="secondary"
          triggerSize="md"
          popoverAriaLabel="Acciones adicionales de Bóveda ADD"
          items={menuItems}
        />
      </div>
    </>
  );
}
