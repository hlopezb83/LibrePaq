import { Check, Copy, FileCode2 } from 'lucide-react';
import { Button, StatusBadge } from '../../components/ui';
import type { useFichaPoliza } from './PolizaCardItem';
import { c52 } from '../../components/ui/cls';

type Estado = ReturnType<typeof useFichaPoliza>;

type Props = {
  estado: Estado;
};

export function ComprobantesDeAsiento({
  estado
}: Props) {
  const {
    copiedUuid, copy, allUuids
  } = estado;
  return (
    <>
      {allUuids.length > 0 && (
        <div className="inline-flex flex-wrap items-center gap-1">
          {allUuids.length > 1 && (
            <StatusBadge tone="purple" shape="tag">
              {allUuids.length} CFDIs
            </StatusBadge>
          )}
          {allUuids.slice(0, 3).map((uuid) => (
            <Button
              key={uuid}
              variant="secondary"
              size="sm"
              onClick={() => void copy(uuid, uuid)}
              title={`Copiar UUID fiscal completo: ${uuid}`}
              aria-label={`Copiar UUID fiscal ${uuid}`}
              className="py-0.5! px-2! gap-1! rounded-md! text-[11px]! font-mono font-normal! bg-slate-100! hover:bg-blue-50! text-slate-700! hover:text-blue-800! border-slate-200! hover:border-blue-300! shadow-none! group"
            >
              {copiedUuid === uuid ? (
                <>
                  <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700 font-semibold">Copiado</span>
                </>
              ) : (
                <>
                  <FileCode2 className="w-3 h-3 text-slate-600 group-hover:text-blue-600" aria-hidden="true" />
                  <span>UUID: {uuid.slice(0, 10)}...</span>
                  <Copy className="w-2.5 h-2.5 text-slate-600 group-hover:text-blue-600 opacity-75 group-hover:opacity-100" aria-hidden="true" />
                </>
              )}
            </Button>
          ))}
          {allUuids.length > 3 && (
            <span
              title={`CFDIs adicionales: ${allUuids.slice(3).join(', ')}`}
              className={c52}
            >
              +{allUuids.length - 3}
            </span>
          )}
          <span className="visually-hidden" aria-live="polite">
            {copiedUuid ? `UUID ${copiedUuid} copiado al portapapeles` : ''}
          </span>
        </div>
      )}
    </>
  );
}
