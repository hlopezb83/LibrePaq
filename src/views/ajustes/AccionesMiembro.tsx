import { Ban, Check, Copy } from 'lucide-react';
import { Button, InlineConfirm } from '../../components/ui';
import type { AjustesEquipoMemberRowProps } from './AjustesEquipoMemberRow';
import { c98 } from '../../components/ui/cls';

export function AccionesMiembro({
  member: m, canManageTeam, confirmRevokeId, setConfirmRevokeId, onConfirmRevoke,
  isRevoking, copiedMemberId, onCopyInstructions
}: AjustesEquipoMemberRowProps) {
  const isRevoked = m.status === 'REVOCADO';
  const isCopied = copiedMemberId === m.id;
  return (
    <div className="flex flex-wrap items-center justify-end gap-1.5">
      {!isRevoked && (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => onCopyInstructions(m)}
          title="Copiar enlace de acceso e instrucciones para este colaborador o cliente"
          aria-label={`Copiar enlace e instrucciones de acceso para ${m.email}`}
          leftIcon={
            isCopied
              ? <Check className={c98} aria-hidden="true" />
              : <Copy className="w-3 h-3 text-slate-600" aria-hidden="true" />
          }
          className={isCopied ? 'text-emerald-700 text-[11px]' : 'text-[11px]'}
        >
          {isCopied ? 'Copiado' : 'Copiar acceso'}
        </Button>
      )}

      {confirmRevokeId === m.id ? (
        <InlineConfirm
          tone="danger"
          busy={!canManageTeam || isRevoking}
          cancelLabel="Cancelar"
          confirmLabel={isRevoking ? 'Revocando...' : 'Confirmar'}
          ariaLabel={`Confirmar revocación de acceso de ${m.email}`}
          onCancel={() => setConfirmRevokeId(null)}
          onConfirm={() => onConfirmRevoke(m.id)}
        />
      ) : (
        <Button
          variant="danger-outline"
          size="sm"
          disabled={!canManageTeam || isRevoked || isRevoking}
          aria-label={`Revocar acceso de ${m.email}`}
          title={
            isRevoked
              ? 'Este acceso ya fue revocado'
              : !canManageTeam
              ? 'Solo el Titular o un Socio puede revocar accesos'
              : `Revocar acceso de ${m.email}`
          }
          leftIcon={<Ban className="w-3.5 h-3.5" aria-hidden="true" />}
          onClick={() => setConfirmRevokeId(m.id)}
          className="text-[11px] border-red-200 hover:bg-red-50"
        >
          Revocar
        </Button>
      )}
    </div>
  );
}
