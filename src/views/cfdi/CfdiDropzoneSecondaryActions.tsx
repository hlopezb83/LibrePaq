import { FileArchive, FilePlus2, FileSpreadsheet } from 'lucide-react';
import { Button, DropdownMenu, type DropdownMenuItem } from '../../components/ui';

interface CfdiDropzoneSecondaryActionsProps {
  isReadOnlyClient: boolean;
  isExportingZip: boolean;
  hasVisibleCfdis: boolean;
  onOpenSimulator: () => void;
  onExportCsv: () => void;
  onExportZip?: () => void;
}

export function CfdiDropzoneSecondaryActions({
  isReadOnlyClient,
  isExportingZip,
  hasVisibleCfdis,
  onOpenSimulator,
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
    {
      id: 'export-csv',
      label: 'Exportar Excel',
      icon: <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />,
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
      <div className="hidden lg:contents">
        {!isReadOnlyClient && (
          <Button
            variant="secondary"
            size="md"
            onClick={onOpenSimulator}
            title="Registrar comprobante extranjero (Invoice) o gasto sin CFDI (Alt+S)"
            leftIcon={<FilePlus2 className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
          >
            <span>Extranjero / Sin CFDI</span>
            <kbd className="font-mono text-[9px] bg-slate-100 px-1 py-0.5 rounded border border-slate-300 text-slate-600">
              Alt+S
            </kbd>
          </Button>
        )}
        <Button
          variant="export"
          size="md"
          onClick={onExportCsv}
          title="Exportar comprobantes visibles a formato Excel / CSV"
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

      <div className="lg:hidden">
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
