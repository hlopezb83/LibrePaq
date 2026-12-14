import { Check, Copy } from 'lucide-react';
import { Button } from '../../components/ui';

export function UuidCopyCell({
  uuid,
  copiedUuid,
  onCopy
}: {
  uuid?: string | null;
  copiedUuid: string | null;
  onCopy: (uuid: string) => void;
}) {
  if (!uuid) return <span>—</span>;
  const isCopied = copiedUuid === uuid;
  return (
    <Button
      variant="secondary"
      size="sm"
      onClick={() => onCopy(uuid)}
      title={`Copiar UUID fiscal completo: ${uuid}`}
      aria-label={`Copiar UUID fiscal ${uuid}`}
      className="py-0.5! px-1.5! gap-1! rounded-md! text-[11px]! font-mono font-normal! bg-slate-100! hover:bg-blue-50! text-slate-700! hover:text-blue-800! border-slate-200! hover:border-blue-300! shadow-none!"
    >
      {isCopied ? (
        <>
          <Check className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
          <span className="text-emerald-800 font-semibold">Copiado</span>
        </>
      ) : (
        <>
          <span>{uuid.slice(0, 8)}…</span>
          <Copy className="w-2.5 h-2.5 text-slate-600 shrink-0" aria-hidden="true" />
        </>
      )}
    </Button>
  );
}
