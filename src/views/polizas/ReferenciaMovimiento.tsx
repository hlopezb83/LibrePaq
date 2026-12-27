import { DatosPartida } from './DatosPartida';
import { Input, Select } from '../../components/ui';
import { formatCurrency } from '../../lib/formatters';
import { shouldTriggerDittoKey } from './polizaDirtyCheck';
import type { useRenglonMovimiento } from './PolizaMovementRow';

type Estado = ReturnType<typeof useRenglonMovimiento>;

type Props = {
  estado: Estado;
};

export function ReferenciaMovimiento({
  estado
}: Props) {
  const {
    isPeriodLocked, idx, mov, businessSegments, cfdiUuids, cfdisByUuid, concepto,
    conceptoRefs, cargoRefs, abonoRefs, setMovements, currentAcc
  } = estado;
  return (
    <td className="p-2 min-w-[170px] xl:min-w-[200px] space-y-1">
      <Input
        ref={(el) => {
          conceptoRefs.current[idx] = el;
        }}
        size="sm"
        type="text"
        disabled={isPeriodLocked}
        aria-label={`Concepto partida ${idx + 1}`}
        value={mov.concepto}
        placeholder={concepto || 'Concepto...'}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (currentAcc?.nature === 'ACREEDORA') {
              abonoRefs.current[idx]?.focus();
              abonoRefs.current[idx]?.select();
            } else {
              cargoRefs.current[idx]?.focus();
              cargoRefs.current[idx]?.select();
            }
          } else if (
            shouldTriggerDittoKey(
              e.key,
              e.currentTarget.value,
              e.currentTarget.selectionStart,
              e.currentTarget.selectionEnd
            )
          ) {
            e.preventDefault();
            setMovements((prev) =>
              prev.map((item, i) =>
                i === idx
                  ? { ...item, concepto: idx > 0 ? prev[idx - 1]?.concepto || concepto : concepto }
                  : item
              )
            );
          }
        }}
        onChange={(e) => {
          const val = e.target.value;
          setMovements((prev) =>
            prev.map((item, i) => (i === idx ? { ...item, concepto: val } : item))
          );
        }}
      />
      {(cfdiUuids.length > 0 || businessSegments.length > 0) && (
        <DatosPartida number={idx + 1} className="flex-col gap-1"
          label={cfdiUuids.length ? (businessSegments.length ? 'CFDI y segmento' : 'CFDI') : 'Segmento'}>
          {cfdiUuids.length > 0 && (
            <Select
              size="sm"
              disabled={isPeriodLocked}
              aria-label={`UUID CFDI partida ${idx + 1}`}
              value={mov.cfdiUuid ?? ''}
              onChange={(e) => {
                const val = e.target.value || null;
                setMovements((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, cfdiUuid: val } : item))
                );
              }}
              className="py-1! bg-slate-50! border-slate-200! text-[11px]! font-mono text-slate-600"
            >
              <option value="">UUID: Predeterminado cabecera</option>
              {cfdiUuids.map((u) => {
                const match = cfdisByUuid?.get(u.toUpperCase());
                const counterparty = match
                  ? match.direction === 'EMITIDO'
                    ? match.receptorNombre
                    : match.emisorNombre
                  : '';
                const label = match
                  ? `${match.serie}-${match.folio} · ${formatCurrency(match.total)} · ${counterparty}`
                  : `CFDI: ${u.slice(0, 14)}...`;
                return (
                  <option key={u} value={u}>
                    {label}
                  </option>
                );
              })}
            </Select>
          )}
          {businessSegments.length > 0 && (
            <Select
              size="sm"
              disabled={isPeriodLocked}
              aria-label={`Segmento de negocio partida ${idx + 1}`}
              value={mov.businessSegmentId ?? ''}
              onChange={(e) => {
                const val = e.target.value || null;
                setMovements((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, businessSegmentId: val } : item))
                );
              }}
              className="py-1! bg-slate-50! border-slate-200! text-[11px]! text-slate-700"
            >
              <option value="">Segmento: Sin asignar</option>
              {businessSegments.filter((s) => s.isActive || s.id === mov.businessSegmentId).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.name}
                </option>
              ))}
            </Select>
          )}
        </DatosPartida>
      )}
    </td>
  );
}
