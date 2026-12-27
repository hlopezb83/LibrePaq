import { Check, Copy, ExternalLink, MessageCircle } from 'lucide-react';
import { IconButton, StatusBadge, getButtonClasses } from '../../components/ui';
import type { AdminUserSummary } from '../../shared/admin-types';
import {
  buildAdminUserWhatsAppUrl,
  formatWhatsAppPhoneDisplay
} from '../../shared/phone-utils';
import { c98 } from '../../components/ui/cls';

interface AdminUserWhatsAppActionProps {
  user: AdminUserSummary;
  copiedKey: string | null;
  onCopyPhone: (phone: string, copyId: string) => void;
}

/**
 * Muestra el WhatsApp capturado de un usuario con botón 1-clic `wa.me` personalizado
 * y badge cuando solicitó apoyo en el onboarding.
 */
export function AdminUserWhatsAppAction({
  user,
  copiedKey,
  onCopyPhone
}: AdminUserWhatsAppActionProps) {
  const phone = (user.whatsappPhone || '').trim();
  if (!phone) {
    return (
      <span className="text-[11px] text-slate-400 italic">
        Sin WhatsApp registrado
      </span>
    );
  }

  const displayPhone = formatWhatsAppPhoneDisplay(phone);
  const copyId = `wa-${user.id}`;
  const isCopied = copiedKey === copyId;
  const waUrl = buildAdminUserWhatsAppUrl({
    phone,
    fullName: user.fullName,
    email: user.email,
    companiesCount: user.companiesCount,
    helpRequested: user.whatsappHelpRequested
  });

  return (
    <div className="flex flex-wrap items-center gap-1.5 mt-1">
      <a
        href={waUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={`Enviar WhatsApp a ${displayPhone}`}
        aria-label={`Abrir chat de WhatsApp con ${user.fullName} al ${displayPhone}`}
        className={getButtonClasses(
          'secondary',
          'sm',
          'px-2 py-0.5 text-[11px] font-mono bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
        )}
      >
        <MessageCircle className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
        <span>{displayPhone}</span>
        <ExternalLink className="w-2.5 h-2.5 opacity-70 shrink-0" aria-hidden="true" />
      </a>
      <IconButton
        size="sm"
        variant="ghost"
        onClick={() => onCopyPhone(displayPhone, copyId)}
        ariaLabel={`Copiar WhatsApp ${displayPhone}`}
        title={isCopied ? 'WhatsApp copiado' : `Copiar WhatsApp ${displayPhone}`}
        className="hover:text-emerald-700 hover:bg-emerald-50 shrink-0"
        icon={
          isCopied ? (
            <Check className={c98} aria-hidden="true" />
          ) : (
            <Copy className="w-3 h-3" aria-hidden="true" />
          )
        }
      />
      {user.whatsappHelpRequested && (
        <StatusBadge tone="amber" shape="tag">
          Pidió ayuda
        </StatusBadge>
      )}
    </div>
  );
}
