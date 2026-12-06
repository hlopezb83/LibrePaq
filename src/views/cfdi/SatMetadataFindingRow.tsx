import { CopyableChip, StatusBadge, type BadgeTone } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import type { SatReconciliationFinding, SatReconciliationStatus } from '../../shared/sat-metadata-parser';

const STATUS_BADGE_MAP: Record<SatReconciliationStatus, { label: string; tone: BadgeTone }> = {
  MISSING_IN_VAULT: { label: 'Faltante en Bóveda', tone: 'amber' },
  CANCELLED_IN_SAT_LIVE_IN_VAULT: { label: 'Cancelado SAT / Vigente Bóveda', tone: 'red' },
  CANCELLED_ABSENT_IN_VAULT: { label: 'Cancelado SAT (Ausente Bóveda)', tone: 'slate' },
  AMOUNT_MISMATCH: { label: 'Diferencia de Monto', tone: 'orange' },
  MATCHED: { label: 'Cuadrado', tone: 'emerald' }
};

export interface SatMetadataFindingRowProps {
  finding: SatReconciliationFinding;
}

export function SatMetadataFindingRow({ finding: f }: SatMetadataFindingRowProps) {
  const badge = STATUS_BADGE_MAP[f.status];
  return (
    <tr className="hover:bg-slate-50/80">
      <td className="py-2 px-3 align-top">
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
      </td>
      <td className="py-2 px-3 align-top">
        <CopyableChip
          value={f.uuid}
          label={`${f.uuid.slice(0, 8)}…${f.uuid.slice(-4)}`}
          title={f.uuid}
          ariaLabel={`Copiar UUID ${f.uuid}`}
        />
      </td>
      <td className="py-2 px-3 align-top max-w-[240px]">
        <div className="font-mono text-[11px] font-semibold text-slate-800">{f.rfcEmisor || '—'}</div>
        <div className="truncate text-slate-600">{f.nombreEmisor || '—'}</div>
        <div className="font-mono text-[11px] text-slate-600">Rec: {f.rfcReceptor || '—'}</div>
      </td>
      <td className="py-2 px-3 align-top whitespace-nowrap font-mono text-slate-700">
        <div>{f.fechaEmision.slice(0, 10) || '—'}</div>
        <div className="text-[11px] text-slate-600">
          Efecto {f.efectoComprobante} · SAT: {f.estatusSat}
        </div>
      </td>
      <td className="py-2 px-3 align-top text-right font-mono tabular-nums font-semibold text-slate-900">
        {formatCurrency(f.montoSat)}
      </td>
      <td className="py-2 px-3 align-top text-right font-mono tabular-nums">
        {f.totalVault !== null ? (
          <div>
            <span className="text-slate-900">{formatCurrency(f.totalVault)}</span>
            {f.status === 'AMOUNT_MISMATCH' && (
              <div className="text-[11px] text-orange-700 font-semibold">
                Dif: {formatCurrency(f.amountDiff)}
              </div>
            )}
          </div>
        ) : (
          <span className="text-slate-600">Ausente</span>
        )}
      </td>
      <td className="py-2 px-3 align-top">
        {f.hasPoliza ? (
          <StatusBadge tone={f.status === 'CANCELLED_IN_SAT_LIVE_IN_VAULT' ? 'red' : 'blue'}>
            Con Póliza{f.polizaFolio ? ` (${f.polizaFolio})` : ''}
          </StatusBadge>
        ) : (
          <span className="text-slate-600">Sin póliza</span>
        )}
      </td>
    </tr>
  );
}
