import React, { useEffect, useId, useRef, useState } from 'react';
import { Bell, CheckCircle2, ExternalLink, MessageCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { trackAnalyticsEvent } from '../../lib/analytics';
import { dismissWhatsAppOnboardingPrompt, saveMyWhatsAppContact } from '../../lib/user-contact';
import {
  buildInboundSupportWhatsAppUrl,
  normalizeWhatsAppPhone,
  splitWhatsAppPhoneForInput,
  WHATSAPP_COUNTRY_CODES
} from '../../shared/phone-utils';
import { Button, Input, ModalShell, Select } from '../ui';

export interface WhatsAppOnboardingModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  initialPhone?: string | null;
  onSaved?: (normalizedPhone: string) => void;
  onDismissed?: () => void;
  onClose: () => void;
}

export function WhatsAppOnboardingModal({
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

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={() => void handleDismiss()}
      title="Activa tu línea directa por WhatsApp"
      subtitle="Asistencia exprés para tu primera empresa y avisos SAT"
      icon={<MessageCircle className="w-5 h-5" aria-hidden="true" />}
      iconTone="emerald"
      titleId={titleId}
      descriptionId={descId}
      maxWidth="lg"
      busy={isSaving}
    >
      <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
        <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
          ¿Migras catálogos o pólizas de <strong>CONTPAQi®</strong> o quieres saber cuándo terminen tus
          descargas masivas del SAT? Déjanos tu WhatsApp para ayudarte en 5 minutos (sin llamadas en frío).
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="sm:col-span-1">
            <label htmlFor={countryId} className="block text-xs font-semibold text-slate-800 mb-1">
              Lada / País
            </label>
            <Select
              id={countryId}
              name="countryCode"
              value={countryCode}
              onChange={(e) => {
                setCountryCode(e.target.value);
                if (phoneError) setPhoneError(null);
              }}
              className="w-full min-h-[44px]"
            >
              {WHATSAPP_COUNTRY_CODES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor={phoneId} className="block text-xs font-semibold text-slate-800 mb-1">
              Celular WhatsApp <span className="text-red-700" aria-hidden="true">*</span>
            </label>
            <Input
              ref={phoneInputRef}
              id={phoneId}
              name="whatsappPhone"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              enterKeyHint="done"
              required
              value={rawPhone}
              onChange={(e) => {
                setRawPhone(e.target.value);
                if (phoneError) setPhoneError(null);
              }}
              onBlur={() => {
                if (rawPhone.trim()) {
                  setPhoneError(validatePhoneInput(rawPhone, countryCode));
                }
              }}
              placeholder={activeCountry.placeholder}
              aria-invalid={phoneError ? true : undefined}
              aria-describedby={phoneError ? `${phoneHelpId} ${phoneErrorId}` : phoneHelpId}
              className={`w-full min-h-[44px] font-mono text-base sm:text-sm ${
                phoneError ? 'border-red-500 focus:border-red-600' : ''
              }`}
            />
            <p id={phoneHelpId} className="mt-1 text-[11px] text-slate-600">
              Ingresa {activeCountry.expectedLocalDigits} (ejemplo: {activeCountry.placeholder}).
            </p>
            {phoneError && (
              <p id={phoneErrorId} role="status" aria-live="polite" className="mt-1 text-xs font-semibold text-red-700">
                {phoneError}
              </p>
            )}
          </div>
        </div>

        <fieldset className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <legend className="px-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600">
            ¿Cómo quieres que te ayudemos?
          </legend>

          <div className="flex items-start gap-2.5">
            <input
              id={helpCheckId}
              name="helpRequested"
              type="checkbox"
              checked={helpRequested}
              onChange={(e) => setHelpRequested(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700 accent-emerald-700 shrink-0"
            />
            <label htmlFor={helpCheckId} className="text-xs text-slate-700 leading-snug cursor-pointer">
              <strong className="text-slate-900">Sí, escríbeme por WhatsApp</strong> para ayudarme a configurar mi primer RFC o migrar de CONTPAQi®.
            </label>
          </div>

          <div className="flex items-start gap-2.5">
            <input
              id={satCheckId}
              name="optInSatAlerts"
              type="checkbox"
              checked={optInSatAlerts}
              onChange={(e) => setOptInSatAlerts(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-700 accent-emerald-700 shrink-0"
            />
            <label htmlFor={satCheckId} className="text-xs text-slate-700 leading-snug cursor-pointer flex items-start gap-1.5">
              <Bell className="w-3.5 h-3.5 text-blue-700 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Recibir alertas operativas SAT (descargas XML completadas y vencimiento de e.firma).</span>
            </label>
          </div>
        </fieldset>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-200">
          <Button
            type="button"
            variant="ghost"
            size="md"
            disabled={isSaving}
            onClick={() => void handleDismiss()}
            className="text-slate-600"
          >
            Omitir por ahora
          </Button>

          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={isSaving}
            leftIcon={<CheckCircle2 className="w-4 h-4" aria-hidden="true" />}
            className="bg-emerald-700 hover:bg-emerald-800 border-emerald-700"
          >
            {isSaving ? 'Guardando...' : 'Guardar y continuar'}
          </Button>
        </div>

        <div className="text-center pt-1">
          <a
            href={inboundUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 hover:text-emerald-900 underline underline-offset-2"
          >
            <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
            ¿Prefieres escribirnos tú? Abre nuestro WhatsApp aquí
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
        </div>
      </form>
    </ModalShell>
  );
}
