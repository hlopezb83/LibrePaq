import { CheckCircle2, Download, FileSpreadsheet } from 'lucide-react';
import { Button, ModalShell, StatusBadge } from '../../components/ui';
import { downloadCatalogoTemplateCsv, type CatalogoCsvImportPreview } from '../../lib/services/catalogo-csv.service';
import type { useVistaImportacion } from './CatalogoCsvImportPreviewModal';
import { CambiosDelCatalogo } from './CambiosDelCatalogo';

const FORMAT_LABELS: Record<NonNullable<CatalogoCsvImportPreview['fileFormat']>, string> = {
  CSV: 'CSV / Excel',
  CONTPAQI_TXT: 'CONTPAQi® TXT (C ...)',
  ANEXO24_CT_XML: 'Anexo 24 CT.xml (Catálogo SAT)',
  ANEXO24_BN_XML: 'Anexo 24 BN.xml (Balanza / Saldos Iniciales)'
};

export function VistaImportacion(estado: ReturnType<typeof useVistaImportacion>) {
  const {
    preview, isImporting, onClose, onConfirm, dialogRef, canConfirm
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={Boolean(preview)}
      onClose={onClose}
      busy={isImporting}
      titleId="csv-preview-title"
      title={
        <span className="inline-flex items-center gap-2 flex-wrap">
          <span>Vista Previa de Importación de Catálogo</span>
          {preview?.fileFormat && (
            <StatusBadge tone="purple">{FORMAT_LABELS[preview.fileFormat]}</StatusBadge>
          )}
        </span>
      }
      subtitle={preview?.fileName}
      icon={<FileSpreadsheet className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      maxWidth="2xl"
      closeLabel="Cerrar vista previa de importación"
      footerJustify="between"
      footer={
        preview ? (
          <>
            <Button
              variant="secondary"
              size="sm"
              onClick={downloadCatalogoTemplateCsv}
              leftIcon={<Download className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />}
            >
              Descargar plantilla CSV
            </Button>

            <div className="flex items-center gap-2">
              <Button variant="secondary" size="md" disabled={isImporting} onClick={onClose}>
                Cancelar
              </Button>
              <Button
                variant="primary"
                size="md"
                loading={isImporting}
                disabled={!canConfirm}
                onClick={onConfirm}
                leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
              >
                {isImporting ? 'Importando...' : `Importar ${preview.allValidRows.length} cuentas`}
              </Button>
            </div>
          </>
        ) : undefined
      }
    >
      <CambiosDelCatalogo {...estado} />
    </ModalShell>
  );
}
