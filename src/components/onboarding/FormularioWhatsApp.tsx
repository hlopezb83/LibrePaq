import { Bell, CheckCircle2, ExternalLink, MessageCircle } from 'lucide-react';
import { WHATSAPP_COUNTRY_CODES } from '../../shared/phone-utils';
import { Button, Input, ModalShell, Select } from '../ui';
import type { useContactoWhatsApp } from './WhatsAppOnboardingModal';

export function FormularioWhatsApp(estado: ReturnType<typeof useContactoWhatsApp>) {
  const {
    dialogRef, isOpen, titleId, descId, countryId, phoneId, phoneHelpId, phoneErrorId,
    helpCheckId, satCheckId, phoneInputRef, countryCode, setCountryCode, rawPhone,
    setRawPhone, helpRequested, setHelpRequested, optInSatAlerts, setOptInSatAlerts,
    phoneError, setPhoneError, isSaving, activeCountry, validatePhoneInput, handleSubmit,
    handleDismiss, inboundUrl
  } = estado;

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
