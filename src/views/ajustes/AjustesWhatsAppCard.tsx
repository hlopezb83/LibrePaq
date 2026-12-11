import React, { useEffect, useId, useState } from 'react';
import { CheckCircle2, MessageCircle } from 'lucide-react';
import { Button, Input, SectionCard, Select, StatusBadge } from '../../components/ui';
import { useOptionalAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useSubmitLock } from '../../hooks/useSubmitLock';
import { getMyWhatsAppContactStatus, saveMyWhatsAppContact } from '../../lib/user-contact';
import {
  formatWhatsAppPhoneDisplay,
  normalizeWhatsAppPhone,
  splitWhatsAppPhoneForInput,
  WHATSAPP_COUNTRY_CODES
} from '../../shared/phone-utils';

/**
 * Tarjeta ligera en Ajustes → Directorio para que el usuario capture o actualice
 * su WhatsApp si omitió el modal inicial tras el registro.
 */
export function AjustesWhatsAppCard() {
  const authCtx = useOptionalAuth();
  const user = authCtx?.user ?? null;
  const isGuest = Boolean(authCtx?.isGuest);
  const toast = useToast();
  const submitLock = useSubmitLock();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const countryId = `ajustes-wa-cc-${uid}`;
  const phoneId = `ajustes-wa-tel-${uid}`;
  const helpId = `ajustes-wa-help-${uid}`;
  const alertsId = `ajustes-wa-alerts-${uid}`;

  const [countryCode, setCountryCode] = useState('52');
  const [rawPhone, setRawPhone] = useState('');
  const [savedPhone, setSavedPhone] = useState<string | null>(null);
  const [helpRequested, setHelpRequested] = useState(true);
  const [optInSatAlerts, setOptInSatAlerts] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!user?.id || isGuest) return;
    let cancelled = false;
    void getMyWhatsAppContactStatus(user.id).then((status) => {
      if (cancelled || !status) return;
      if (status.whatsappPhone) {
        const split = splitWhatsAppPhoneForInput(status.whatsappPhone);
        setCountryCode(split.countryCode);
        setRawPhone(split.localDigits);
        setSavedPhone(status.whatsappPhone);
      }
      setHelpRequested(status.whatsappHelpRequested);
      setOptInSatAlerts(status.whatsappOptInSatAlerts);
    });
    return () => {
      cancelled = true;
    };
  }, [isGuest, user?.id]);

  if (!user?.id || isGuest) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLock.isLocked()) return;
    if (!normalizeWhatsAppPhone(rawPhone, countryCode)) {
      setErrorMsg('Ingresa un número válido (10 dígitos para México).');
      return;
    }

    await submitLock.runLocked(async () => {
      setSaving(true);
      setErrorMsg(null);
      try {
        const res = await saveMyWhatsAppContact(user.id, {
          rawPhone,
          countryCode,
          helpRequested,
          optInSatAlerts
        });
        setSavedPhone(res.whatsappPhone);
        toast.success('WhatsApp de contacto actualizado');
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : 'No se pudo actualizar tu WhatsApp.');
      } finally {
        setSaving(false);
      }
    });
  };

  return (
    <SectionCard
      as="section"
      headingLevel="h3"
      icon={<MessageCircle className="w-4 h-4" aria-hidden="true" />}
      iconTone="emerald"
      title="Contacto Directo por WhatsApp y Avisos SAT"
      badge={
        savedPhone ? (
          <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
            {formatWhatsAppPhoneDisplay(savedPhone)}
          </StatusBadge>
        ) : (
          <StatusBadge tone="slate">Sin registrar</StatusBadge>
        )
      }
    >
      <form onSubmit={(e) => void handleSave(e)} className="space-y-3">
        <p className="text-xs text-slate-600">
          Registra tu celular para recibir asistencia personalizada de migración CONTPAQi® y alertas SAT de descargas listas.
        </p>

        <div className="flex flex-col sm:flex-row sm:items-end gap-2.5">
          <div className="sm:w-36">
            <label htmlFor={countryId} className="block text-xs font-semibold text-slate-700 mb-1">
              Lada
            </label>
            <Select
              id={countryId}
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="w-full"
            >
              {WHATSAPP_COUNTRY_CODES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex-1 min-w-0">
            <label htmlFor={phoneId} className="block text-xs font-semibold text-slate-700 mb-1">
              Número WhatsApp
            </label>
            <Input
              id={phoneId}
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              value={rawPhone}
              onChange={(e) => {
                setRawPhone(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              placeholder="81 1234 5678"
              aria-invalid={errorMsg ? true : undefined}
              className="w-full font-mono"
            />
          </div>

          <Button
            type="submit"
            variant="primary"
            size="md"
            loading={saving}
            className="bg-emerald-700 hover:bg-emerald-800 border-emerald-700 shrink-0"
          >
            {savedPhone ? 'Actualizar WhatsApp' : 'Guardar WhatsApp'}
          </Button>
        </div>

        {errorMsg && (
          <p role="status" aria-live="polite" className="text-xs font-semibold text-red-700">
            {errorMsg}
          </p>
        )}

        <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-slate-700">
          <label htmlFor={helpId} className="inline-flex items-center gap-2 cursor-pointer">
            <input
              id={helpId}
              type="checkbox"
              checked={helpRequested}
              onChange={(e) => setHelpRequested(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-emerald-700"
            />
            <span>Quiero apoyo 1-a-1 para configuración inicial</span>
          </label>
          <label htmlFor={alertsId} className="inline-flex items-center gap-2 cursor-pointer">
            <input
              id={alertsId}
              type="checkbox"
              checked={optInSatAlerts}
              onChange={(e) => setOptInSatAlerts(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 accent-emerald-700"
            />
            <span>Avisarme también por WhatsApp al terminar descargas SAT</span>
          </label>
        </div>
      </form>
    </SectionCard>
  );
}
