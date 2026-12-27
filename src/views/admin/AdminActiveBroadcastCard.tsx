import { useEffect, useRef, useState } from 'react';
import { Clock, Trash2 } from 'lucide-react';
import {
  AlertBanner,
  IconButton,
  InlineConfirm,
  StatusBadge,
  type AlertBannerTone
} from '../../components/ui';
import type { AdminBroadcastMessage } from '../../shared/admin-types';
import { formatAdminDateTime } from './adminFormatters';
import { c148 } from '../../components/ui/cls';

export type BroadcastType = AdminBroadcastMessage['type'];

export const BROADCAST_ALERT_TONES: Record<BroadcastType, AlertBannerTone> = {
  warning: 'warning',
  success: 'success',
  info: 'info'
};

export interface AdminActiveBroadcastCardProps {
  broadcast: AdminBroadcastMessage;
  canManage: boolean;
  isPending: boolean;
  isClearing: boolean;
  onClear: () => void;
}

export function AdminActiveBroadcastCard({
  broadcast,
  canManage,
  isPending,
  isClearing,
  onClear
}: AdminActiveBroadcastCardProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const clearTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setConfirmClear(false);
  }, [broadcast.id]);

  const cancelConfirmClear = () => {
    setConfirmClear(false);
    requestAnimationFrame(() => clearTriggerRef.current?.focus());
  };

  return (
    <AlertBanner
      tone={BROADCAST_ALERT_TONES[broadcast.type]}
      liveMode="none"
      title={
        <span className={c148}>
          <span className="uppercase tracking-wider">Aviso Activo:</span>
          <span className="font-black">{broadcast.title}</span>
          {broadcast.expiresAt && (
            <StatusBadge tone="slate" icon={<Clock className="w-3 h-3" aria-hidden="true" />}>
              Expira: {formatAdminDateTime(broadcast.expiresAt)}
            </StatusBadge>
          )}
        </span>
      }
      action={
        canManage && !confirmClear ? (
          <IconButton
            ref={clearTriggerRef}
            size="sm"
            variant="ghost"
            disabled={isPending}
            onClick={() => setConfirmClear(true)}
            title="Desactivar y retirar comunicado"
            ariaLabel="Desactivar y retirar comunicado"
            icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
            className="hover:text-red-700 hover:bg-white/80"
          />
        ) : undefined
      }
    >
      <p className="text-xs mt-1 text-slate-800">{broadcast.message}</p>
      {confirmClear && (
        <div
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !isPending) {
              e.preventDefault();
              cancelConfirmClear();
            }
          }}
          className="mt-3"
        >
          <InlineConfirm
            tone="danger"
            message="¿Retirar este comunicado para todos los usuarios?"
            confirmLabel={isClearing ? 'Retirando...' : 'Sí, retirar aviso'}
            cancelLabel="Cancelar"
            busy={isPending}
            onConfirm={onClear}
            onCancel={cancelConfirmClear}
            ariaLabel="Confirmar retiro del comunicado global"
          />
        </div>
      )}
    </AlertBanner>
  );
}
