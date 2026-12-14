import React, { useEffect, useId, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { trackAnalyticsEvent } from '../../lib/analytics';
import { dismissWhatsAppOnboardingPrompt, saveMyWhatsAppContact } from '../../lib/user-contact';
import { buildInboundSupportWhatsAppUrl, normalizeWhatsAppPhone, splitWhatsAppPhoneForInput, WHATSAPP_COUNTRY_CODES } from '../../shared/phone-utils';
import { FormularioWhatsApp } from './FormularioWhatsApp';

export interface WhatsAppOnboardingModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  initialPhone?: string | null;
  onSaved?: (normalizedPhone: string) => void;
  onDismissed?: () => void;
  onClose: () => void;
}

export function useContactoWhatsApp({
  dialogRef,
  isOpen,
  initialPhone,
  onSaved,
  onDismissed,
  onClose
}: WhatsAppOnboardingModalProps) {
  const { user } = useAuth();
  const toast = useToast();
  const submitLock = useSubmitLock();
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `wa-onboarding-title-${baseId}`;
  const descId = `wa-onboarding-desc-${baseId}`;
  const countryId = `wa-country-${baseId}`;
  const phoneId = `wa-phone-${baseId}`;
  const phoneHelpId = `wa-phone-help-${baseId}`;
  const phoneErrorId = `wa-phone-err-${baseId}`;
  const helpCheckId = `wa-help-${baseId}`;
  const satCheckId = `wa-sat-${baseId}`;

  const phoneInputRef = useRef<HTMLInputElement>(null);
  const initialSplit = splitWhatsAppPhoneForInput(initialPhone);
  const [countryCode, setCountryCode] = useState(initialSplit.countryCode);
  const [rawPhone, setRawPhone] = useState(initialSplit.localDigits);
  const [helpRequested, setHelpRequested] = useState(true);
  const [optInSatAlerts, setOptInSatAlerts] = useState(true);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const nextSplit = splitWhatsAppPhoneForInput(initialPhone);
    setCountryCode(nextSplit.countryCode);
    setRawPhone(nextSplit.localDigits);
    setPhoneError(null);
  }, [initialPhone, isOpen]);

  const activeCountry =
    WHATSAPP_COUNTRY_CODES.find((c) => c.code === countryCode) ?? WHATSAPP_COUNTRY_CODES[0]!;

  const validatePhoneInput = (value: string, cc: string): string | null => {
    if (!value.trim()) {
      return 'Ingresa tu número celular a 10 dígitos para contactarte por WhatsApp.';
    }
    if (!normalizeWhatsAppPhone(value, cc)) {
      return `Número inválido. Ingresa ${activeCountry.expectedLocalDigits} sin espacios extra ni guiones.`;
    }
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id || submitLock.isLocked()) return;

    const validationError = validatePhoneInput(rawPhone, countryCode);
    if (validationError) {
      setPhoneError(validationError);
      requestAnimationFrame(() => phoneInputRef.current?.focus());
      return;
    }

    await submitLock.runLocked(async () => {
      setIsSaving(true);
      setPhoneError(null);
      try {
        const saved = await saveMyWhatsAppContact(user.id, {
          rawPhone,
          countryCode,
          helpRequested,
          optInSatAlerts
        });
        trackAnalyticsEvent('whatsapp_onboarding_saved', {
          help_requested: helpRequested,
          sat_alerts: optInSatAlerts
        });
        toast.success(
          'WhatsApp guardado',
          helpRequested
            ? 'Un especialista de LibrePaq te contactará pronto por WhatsApp.'
            : 'Usaremos este número para avisos importantes de tu cuenta SAT.'
        );
        if (saved.whatsappPhone) onSaved?.(saved.whatsappPhone);
        onClose();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'No se pudo guardar tu número de WhatsApp.';
        setPhoneError(msg);
      } finally {
        setIsSaving(false);
      }
    });
  };

  const handleDismiss = async () => {
    if (submitLock.isLocked()) return;
    if (user?.id) {
      await dismissWhatsAppOnboardingPrompt(user.id);
      trackAnalyticsEvent('whatsapp_onboarding_dismissed', {});
    }
    onDismissed?.();
    onClose();
  };

  const inboundUrl = buildInboundSupportWhatsAppUrl({
    email: user?.email,
    fullName: String(user?.user_metadata?.full_name || ''),
    contextLabel: 'Onboarding post-registro'
  });

  return {
    dialogRef, isOpen, titleId, descId, countryId, phoneId, phoneHelpId, phoneErrorId,
    helpCheckId, satCheckId, phoneInputRef, countryCode, setCountryCode, rawPhone,
    setRawPhone, helpRequested, setHelpRequested, optInSatAlerts, setOptInSatAlerts,
    phoneError, setPhoneError, isSaving, activeCountry, validatePhoneInput, handleSubmit,
    handleDismiss, inboundUrl
  };
}

export function WhatsAppOnboardingModal(props: WhatsAppOnboardingModalProps) {
  const estado = useContactoWhatsApp(props);
  return <FormularioWhatsApp {...estado} />;
}
