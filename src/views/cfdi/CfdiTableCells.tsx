import { Check, Copy, ShieldAlert } from 'lucide-react';
import { IconButton, StatusBadge } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { checkRfc69BStatus } from '../../shared/sat-69b';
import type { CfdiDocument } from '../../shared/types';
import { c26 } from '../../components/ui/cls';

export function CfdiTipoCell({ row }: { row: CfdiDocument }) {
  const tipoLabel =
    row.tipoComprobante === 'P'
      ? 'REP 2.0'
      : row.tipoComprobante === 'N'
      ? 'Nómina 1.2'
      : row.tipoComprobante === 'E'
      ? 'Nota Créd. (E)'
      : row.tipoComprobante === 'T'
      ? 'Traslado (T)'
      : 'Ingreso (I)';

  const directionTone =
    row.tipoComprobante === 'P'
      ? 'slate'
      : row.direction === 'EMITIDO'
      ? 'emerald'
      : 'blue';

  return (
    <div className="space-y-1 whitespace-nowrap">
      <div className="flex items-center gap-1">
        <StatusBadge tone={directionTone} shape="tag">
          {row.direction}
        </StatusBadge>
        {(row.metodoPago === 'PUE' || row.metodoPago === 'PPD') && (
          <span
            title={
              row.metodoPago === 'PPD'
                ? 'Pago en Parcialidades o Diferido'
                : 'Pago en Una Sola Exhibición'
            }
          >
            <StatusBadge
              tone={row.metodoPago === 'PPD' ? 'amber' : 'slate'}
              shape="tag"
            >
              {row.metodoPago}
            </StatusBadge>
          </span>
        )}
      </div>
      <div className="text-[11px] font-mono text-slate-700 font-semibold">{tipoLabel}</div>
    </div>
  );
}

export function CfdiTerceroCell({
  row,
  copiedUuid,
  handleCopyUuid
}: {
  row: CfdiDocument;
  copiedUuid: string | null;
  handleCopyUuid: (uuid: string) => void;
}) {
  const terceroNombre = row.direction === 'EMITIDO' ? row.receptorNombre : row.emisorNombre;
  const terceroRfc = row.direction === 'EMITIDO' ? row.receptorRfc : row.emisorRfc;
  const efosCheck = checkRfc69BStatus(terceroRfc);
  const isCancelled = row.statusSat === 'CANCELADO';

  return (
    <div className="max-w-[180px] 2xl:max-w-[240px] min-w-0">
      <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap min-w-0 max-w-full">
        <span
          title={terceroNombre}
          className={`truncate min-w-0 max-w-full ${isCancelled ? 'line-through decoration-slate-500 text-slate-600' : ''}`}
        >
          {terceroNombre}
        </span>
        <CopyableChip
          value={terceroRfc}
          ariaLabel={`Copiar RFC ${terceroRfc}`}
        />
        {efosCheck.isEfos && (
          <span title="Contribuyente listado en Artículo 69-B del CFF (EFOS SAT). Comprobante presuntamente no deducible.">
            <StatusBadge
              tone="red"
              shape="tag"
              icon={<ShieldAlert className="w-3 h-3" aria-hidden="true" />}
            >
              69-B: {efosCheck.record?.situacion || 'EFOS'}
            </StatusBadge>
          </span>
        )}
      </div>
      <div
        className={`text-xs truncate mt-0.5 ${isCancelled ? 'line-through decoration-slate-500 text-slate-600' : 'text-slate-600'}`}
        title={row.conceptoPrincipal}
      >
        {row.conceptoPrincipal}
      </div>
      <div className="flex items-center gap-1 mt-0.5">
        <span
          className={`text-[11px] font-mono text-slate-600 whitespace-nowrap ${
            isCancelled ? 'line-through decoration-slate-500' : ''
          }`}
          title={row.uuid}
        >
          UUID: {row.uuid.slice(0, 8)}…{row.uuid.slice(-4)}
        </span>
        <IconButton
          size="sm"
          variant="ghost"
          onClick={() => handleCopyUuid(row.uuid)}
          ariaLabel={`Copiar UUID completo ${row.uuid}`}
          title={copiedUuid === row.uuid ? 'UUID copiado al portapapeles' : 'Copiar UUID completo al portapapeles'}
          className="text-blue-700 hover:text-blue-900 hover:bg-blue-50"
          icon={
            copiedUuid === row.uuid ? (
              <Check className={c26} aria-hidden="true" />
            ) : (
              <Copy className="w-3.5 h-3.5" aria-hidden="true" />
            )
          }
        />
      </div>
    </div>
  );
}
