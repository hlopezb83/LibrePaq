import { useEffect, useRef, useState } from 'react';
import { getMyWhatsAppContactStatus } from '../../lib/user-contact';
import type { UIModalId } from '../../context/UIModalContext';

interface UseWhatsAppOnboardingPromptParams {
  userId?: string | null;
  isGuest: boolean;
  authLoading: boolean;
  companiesLoading: boolean;
  isOwner: boolean;
  isReadOnlySupportMode: boolean;
  isModalOpen: (id: UIModalId) => boolean;
  openWhatsAppOnboarding: () => void;
}

/**
 * Abre una única vez el modal opcional de captura WhatsApp tras el primer ingreso real
 * cuando el perfil aún no tiene teléfono registrado ni fue omitido por el usuario.
 */
export function useWhatsAppOnboardingPrompt({
  userId,
  isGuest,
  authLoading,
  companiesLoading,
  isOwner,
  isReadOnlySupportMode,
  isModalOpen,
  openWhatsAppOnboarding
}: UseWhatsAppOnboardingPromptParams) {
  const [savedPhone, setSavedPhone] = useState<string | null>(null);
  const promptedUserRef = useRef<string | null>(null);

  const anyBlockingModalOpen =
    isModalOpen('AUTH') ||
    isModalOpen('COMPANY_WIZARD') ||
    isModalOpen('COMPANY_SWITCHER') ||
    isModalOpen('SHORTCUTS') ||
    isModalOpen('COMMAND_PALETTE') ||
    isModalOpen('DELIVERABLES');

  useEffect(() => {
    if (!userId || isGuest || authLoading || companiesLoading || isOwner || isReadOnlySupportMode) {
      return;
    }
    if (promptedUserRef.current === userId) return;

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    void getMyWhatsAppContactStatus(userId).then((status) => {
      if (cancelled || !status) return;
      if (status.whatsappPhone) {
        setSavedPhone(status.whatsappPhone);
        promptedUserRef.current = userId;
        return;
      }
      if (status.whatsappPromptDismissedAt || anyBlockingModalOpen) {
        if (status.whatsappPromptDismissedAt) {
          promptedUserRef.current = userId;
        }
        return;
      }

      promptedUserRef.current = userId;
      timerId = setTimeout(() => {
        if (!cancelled) {
          openWhatsAppOnboarding();
        }
      }, 900);
    });

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [
    anyBlockingModalOpen,
    authLoading,
    companiesLoading,
    isGuest,
    isOwner,
    isReadOnlySupportMode,
    openWhatsAppOnboarding,
    userId
  ]);

  return {
    initialWhatsAppPhone: savedPhone,
    markWhatsAppPhoneSaved: (phone: string) => setSavedPhone(phone)
  };
}
