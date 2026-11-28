import { AlertTriangle, Layers, Loader2 } from 'lucide-react';
import { Select, StatusBadge } from '../../components/ui';
import type { BusinessSegment } from '../../shared/types';

export interface ReportSegmentFilterBarProps {
  segments: ReadonlyArray<BusinessSegment>;
  selectedSegmentId: string;
  onSelectSegment: (segmentId: string) => void;
  isLoading?: boolean;
  isError?: boolean;
  errorMessage?: string | null;
  id?: string;
  label?: string;
  className?: string;
}

export function ReportSegmentFilterBar({
  segments,
  selectedSegmentId,
  onSelectSegment,
  isLoading = false,
  isError = false,
  errorMessage,
  id = 'report-segment-filter',
  label = 'Segmento de Negocio',
  className = ''
}: ReportSegmentFilterBarProps) {
  if (segments.length === 0) return null;

  const activeSegment = segments.find((s) => s.id === selectedSegmentId) ?? null;

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2.5 text-xs no-print ${className}`.trim()}
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <label
          htmlFor={id}
          className="inline-flex items-center gap-1.5 font-semibold text-slate-700 whitespace-nowrap"
        >
          <Layers className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
          <span>{label}</span>
        </label>
        <Select
          id={id}
          size="sm"
          aria-label={label}
          value={selectedSegmentId}
          onChange={(e) => onSelectSegment(e.target.value)}
          containerClassName="w-full sm:w-64"
        >
          <option value="">Consolidado (Toda la empresa)</option>
          {segments.map((seg) => (
            <option key={seg.id} value={seg.id}>
              {seg.code} — {seg.name}
              {!seg.isActive ? ' (Inactivo)' : ''}
            </option>
          ))}
        </Select>
        <StatusBadge tone={activeSegment ? 'blue' : 'slate'}>
          {activeSegment
            ? `${activeSegment.code} — ${activeSegment.name}`
            : 'Consolidado (Toda la empresa)'}
        </StatusBadge>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isLoading && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-800"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            <span>Cargando segmento...</span>
          </span>
        )}
        {isError && (
          <span
            role="alert"
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-700"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{errorMessage?.trim() || 'No se pudo cargar el segmento.'}</span>
          </span>
        )}
      </div>
    </div>
  );
}
