import { AlertTriangle, Download, FileSpreadsheet, ShieldAlert, ShieldCheck, Upload } from 'lucide-react';
import { Button, StatusBadge } from '../../components/ui';
import type { useDeclaracionDiot } from './DiotDeclaracionTab';

type Estado = ReturnType<typeof useDeclaracionDiot>;

type Props = {
  estado: Estado;
  diotData: NonNullable<Estado['diotData']>;
  mesName: string;
  isSampleOnly69B: boolean;
  isCloud69BVerified: boolean;
  db69BCount: number;
  hasRows: boolean;
  noRowsTitle: string;
  efosCount: number;
};

export function DiotExportacion({
  estado, diotData, mesName, isSampleOnly69B, isCloud69BVerified, db69BCount, hasRows,
  noRowsTitle, efosCount
}: Props) {
  const {
    onExportDiotCsv, onDownloadDiotTxt, isReadOnly, setIs69BModalOpen
  } = estado;
  return (
    <div className="p-5 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-700" aria-hidden="true" />
            Declaración Informativa de Operaciones con Terceros — DIOT 2025/2026 (54 campos)
          </h2>
          {efosCount > 0 ? (
            <span
              role="status"
              title="Atención: Se detectaron proveedores con publicación presunta o definitiva en la lista negra del SAT"
            >
              <StatusBadge tone="red" icon={<ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />}>
                {efosCount} Proveedor(es) en Lista 69-B
              </StatusBadge>
            </span>
          ) : isSampleOnly69B ? (
            <div className="inline-flex flex-wrap items-center gap-2">
              <span
                role="status"
                title="La lista oficial del SAT Art. 69-B aún no ha sido importada; solo están cargados 4 RFCs de muestra"
              >
                <StatusBadge tone="amber" icon={<AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}>
                  Lista 69-B sin cargar (solo 4 muestra)
                </StatusBadge>
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={isReadOnly}
                onClick={() => { if (!isReadOnly) setIs69BModalOpen(true); }}
                title={isReadOnly ? 'Modo solo lectura' : 'Importar CSV oficial del SAT Art. 69-B'}
                leftIcon={<Upload className="w-3 h-3" aria-hidden="true" />}
              >
                Importar CSV 69-B
              </Button>
            </div>
          ) : (
            <span
              title={
                isCloud69BVerified
                  ? 'Todos los RFCs fueron verificados contra el padrón oficial Art. 69-B en la nube de LibrePaq'
                  : `Todos los RFCs fueron verificados contra ${db69BCount.toLocaleString()} registros del Art. 69-B del CFF`
              }
            >
              <StatusBadge tone="emerald" icon={<ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />}>
                0 EFOS 69-B
              </StatusBadge>
            </span>
          )}
        </div>
        <p className="text-xs text-slate-600">
          Proveedores con CFDIs pagados y contabilizados en {mesName} {diotData.ejercicio} ({diotData.rows.length} terceros reportables)
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <Button
          variant="secondary"
          disabled={!hasRows}
          title={!hasRows ? noRowsTitle : 'Exportar cédula DIOT a Excel (.CSV)'}
          onClick={onExportDiotCsv}
          leftIcon={<Download className="w-4 h-4 text-slate-600" aria-hidden="true" />}
        >
          Exportar Excel (.CSV)
        </Button>
        <Button
          variant="primary"
          disabled={!hasRows}
          title={!hasRows ? noRowsTitle : `Descargar archivo batch ${diotData.filename}`}
          onClick={onDownloadDiotTxt}
          leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
          className="max-w-full min-w-0"
        >
          <span className="truncate max-w-full">Descargar Carga Batch ({diotData.filename})</span>
        </Button>
      </div>
    </div>
  );
}
