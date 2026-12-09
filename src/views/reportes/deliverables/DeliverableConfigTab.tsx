import { useState, type ChangeEvent } from 'react';
import { Building2, Cloud, ImagePlus, Trash2 } from 'lucide-react';
import { useOptionalCompany } from '../../../context/CompanyContext';
import { MESES_SAT } from '../../../shared/sat-constants';
import { AlertBanner, Button, Checkbox, FormField, getButtonClasses, InlineConfirm, Input, SectionCard, Textarea } from '../../../components/ui';

interface DeliverableConfigTabProps {
  firmName: string;
  setFirmName: (val: string) => void;
  preparerName: string;
  setPreparerName: (val: string) => void;
  issuanceCity: string;
  setIssuanceCity: (val: string) => void;
  issuanceDate: string;
  setIssuanceDate: (val: string) => void;
  auditorName: string;
  setAuditorName: (val: string) => void;
  auditorCedula: string;
  setAuditorCedula: (val: string) => void;
  legalRepName: string;
  setLegalRepName: (val: string) => void;
  legalRepTitle: string;
  setLegalRepTitle: (val: string) => void;
  logoDataUrl: string;
  setLogoDataUrl: (val: string) => void;
  accountantNotes: string;
  setAccountantNotes: (val: string) => void;
  includeCoverRatios: boolean;
  setIncludeCoverRatios: (val: boolean) => void;
  includeBalanza: boolean;
  setIncludeBalanza: (val: boolean) => void;
  includeResultados: boolean;
  setIncludeResultados: (val: boolean) => void;
  includeBalance: boolean;
  setIncludeBalance: (val: boolean) => void;
  includeNifAging: boolean;
  setIncludeNifAging: (val: boolean) => void;
  includeDia17: boolean;
  setIncludeDia17: (val: boolean) => void;
  hideZeroAccounts?: boolean;
  setHideZeroAccounts?: (val: boolean) => void;
  isReadOnly?: boolean;
  isSavingBranding?: boolean;
  onSaveBranding?: () => void;
  canSaveAtOrgLevel?: boolean;
  isSavingOrgBranding?: boolean;
  onSaveOrgBranding?: () => void;
  year?: number;
  period?: number;
  mesNombre?: string;
  onPreviewDossier: () => void;
}

export function DeliverableConfigTab({
  firmName, setFirmName,
  preparerName, setPreparerName,
  issuanceCity, setIssuanceCity,
  issuanceDate, setIssuanceDate,
  auditorName, setAuditorName,
  auditorCedula, setAuditorCedula,
  legalRepName, setLegalRepName,
  legalRepTitle, setLegalRepTitle,
  logoDataUrl, setLogoDataUrl,
  accountantNotes, setAccountantNotes,
  includeCoverRatios, setIncludeCoverRatios,
  includeBalanza, setIncludeBalanza,
  includeResultados, setIncludeResultados,
  includeBalance, setIncludeBalance,
  includeNifAging, setIncludeNifAging,
  includeDia17, setIncludeDia17,
  hideZeroAccounts = false, setHideZeroAccounts,
  isReadOnly = false, isSavingBranding = false, onSaveBranding,
  canSaveAtOrgLevel = false, isSavingOrgBranding = false, onSaveOrgBranding,
  year, period, mesNombre,
  onPreviewDossier
}: DeliverableConfigTabProps) {
  const companyCtx = useOptionalCompany();
  const resolvedYear = year ?? companyCtx?.activeCompany?.currentYear;
  const resolvedPeriod = period ?? companyCtx?.activeCompany?.currentPeriod;
  const resolvedMesNombre = mesNombre ?? (resolvedPeriod ? MESES_SAT.find((m) => m.periodo === resolvedPeriod)?.nombre : undefined);
  const notesPeriodSuffix = resolvedYear && resolvedPeriod ? (resolvedPeriod === 13 ? ` (Cierre Anual ${resolvedYear})` : ` (${resolvedMesNombre ?? `Periodo ${resolvedPeriod}`} ${resolvedYear})`) : '';
  const [logoError, setLogoError] = useState<string | null>(null);
  const [confirmRemoveLogo, setConfirmRemoveLogo] = useState(false);
  const [confirmApplyAll, setConfirmApplyAll] = useState(false);

  const handleLogoFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > 500 * 1024) {
      setLogoError('El logotipo debe pesar máximo 500 KB (PNG, JPG, WEBP o SVG).');
      return;
    }
    setLogoError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setLogoDataUrl(reader.result);
    };
    reader.onerror = () => {
      setLogoError('No se pudo leer el archivo de logotipo. Intenta con otra imagen.');
    };
    reader.readAsDataURL(file);
  };

  const docsList = [
    { id: 'deliv-include-cover', label: '0. Portada Ejecutiva, Razones Financieras y Notas', checked: includeCoverRatios, set: setIncludeCoverRatios },
    { id: 'deliv-include-balanza', label: '1. Balanza de Comprobación Anexo 24 (SAT)', checked: includeBalanza, set: setIncludeBalanza },
    { id: 'deliv-include-resultados', label: '2. Estado de Resultados Integral (NIF B-3 Mes + Acum. Ejercicio)', checked: includeResultados, set: setIncludeResultados },
    { id: 'deliv-include-balance', label: '3. Balance General Clasificado (NIF B-6)', checked: includeBalance, set: setIncludeBalance },
    { id: 'deliv-include-nif-aging', label: '4. Flujos (NIF B-2), Capital (NIF B-4), Conciliación Bancaria y CxC/CxP', checked: includeNifAging, set: setIncludeNifAging },
    { id: 'deliv-include-dia17', label: '5. Cédula Impuestos Federales Día 17', checked: includeDia17, set: setIncludeDia17 }
  ];

  return (
    <SectionCard as="div" className="max-w-3xl mx-auto p-6! no-print" bodyClassName="space-y-5">
      <div className="border-b border-slate-200 pb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Configuración del Membrete, Logotipo, Notas y Firmas del Dictamen
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            Personaliza los datos del despacho contable, auditores titulados, notas ejecutivas y secciones del Dossier.
          </p>
        </div>
        {!isReadOnly && (onSaveBranding || (canSaveAtOrgLevel && onSaveOrgBranding)) && (
          <div className="flex flex-col items-end gap-1.5">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {canSaveAtOrgLevel && onSaveOrgBranding && (
                confirmApplyAll ? (
                  <InlineConfirm
                    tone="warning"
                    message="¿Aplicar membrete a todo el Despacho?"
                    confirmLabel="Sí, aplicar a todo"
                    cancelLabel="Cancelar"
                    busy={isSavingOrgBranding}
                    ariaLabel="Confirmar aplicación de membrete a todo el despacho"
                    onConfirm={() => { setConfirmApplyAll(false); onSaveOrgBranding(); }}
                    onCancel={() => setConfirmApplyAll(false)}
                  />
                ) : (
                  <Button variant="secondary" size="md" loading={isSavingOrgBranding} disabled={isSavingBranding || isSavingOrgBranding} onClick={() => setConfirmApplyAll(true)} leftIcon={<Building2 className="w-3.5 h-3.5" aria-hidden="true" />}>
                    {isSavingOrgBranding ? 'Aplicando al Despacho...' : 'Aplicar a todo el Despacho'}
                  </Button>
                )
              )}
              {onSaveBranding && (
                <Button variant="primary" size="md" loading={isSavingBranding} disabled={isSavingBranding || isSavingOrgBranding} onClick={onSaveBranding} leftIcon={<Cloud className="w-3.5 h-3.5" aria-hidden="true" />}>
                  {isSavingBranding ? 'Guardando...' : 'Guardar en la Nube'}
                </Button>
              )}
            </div>
            {canSaveAtOrgLevel && onSaveOrgBranding && (
              <p className="text-[11px] text-slate-600 text-right max-w-md">
                Las empresas del despacho sin membrete propio heredarán automáticamente esta configuración.
              </p>
            )}
          </div>
        )}
      </div>

      {isReadOnly && (
        <AlertBanner tone="blue">
          Modo solo lectura: visualizas el membrete oficial configurado por tu despacho contable.
        </AlertBanner>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <FormField htmlFor="deliv-firm-name" label="Firma Contable / Despacho Auditor">
          <Input id="deliv-firm-name" type="text" disabled={isReadOnly} value={firmName} onChange={(e) => setFirmName(e.target.value)} />
        </FormField>
        <FormField htmlFor="deliv-issuance-city" label="Lugar de Emisión">
          <Input id="deliv-issuance-city" type="text" disabled={isReadOnly} value={issuanceCity} onChange={(e) => setIssuanceCity(e.target.value)} />
        </FormField>
        <FormField htmlFor="deliv-issuance-date" label="Fecha Formal de Emisión">
          <Input id="deliv-issuance-date" type="text" disabled={isReadOnly} value={issuanceDate} onChange={(e) => setIssuanceDate(e.target.value)} />
        </FormField>
        <FormField htmlFor="deliv-preparer-name" label="Preparó / Elaboró (Contador o Auxiliar)">
          <Input id="deliv-preparer-name" type="text" disabled={isReadOnly} value={preparerName} onChange={(e) => setPreparerName(e.target.value)} />
        </FormField>
        <FormField htmlFor="deliv-auditor-name" label="Contador Público / Auditor (Revisó)">
          <Input id="deliv-auditor-name" type="text" disabled={isReadOnly} value={auditorName} onChange={(e) => setAuditorName(e.target.value)} />
        </FormField>
        <FormField htmlFor="deliv-auditor-cedula" label="Cédula Profesional del Auditor">
          <Input id="deliv-auditor-cedula" type="text" disabled={isReadOnly} value={auditorCedula} onChange={(e) => setAuditorCedula(e.target.value)} />
        </FormField>
        <FormField htmlFor="deliv-legal-rep-name" label="Representante Legal (Autorizó)">
          <Input id="deliv-legal-rep-name" type="text" disabled={isReadOnly} value={legalRepName} onChange={(e) => setLegalRepName(e.target.value)} />
        </FormField>
        <FormField htmlFor="deliv-legal-rep-title" label="Cargo o Título Legal">
          <Input id="deliv-legal-rep-title" type="text" disabled={isReadOnly} value={legalRepTitle} onChange={(e) => setLegalRepTitle(e.target.value)} />
        </FormField>
      </div>

      <div className="border-t border-slate-200 pt-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-bold text-slate-900">Logotipo del Despacho (Opcional)</div>
            <p className="text-[11px] text-slate-600">Se muestra en los encabezados impresos y PDF (máx. 500 KB).</p>
          </div>
          {!isReadOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="deliv-logo-upload"
                className={getButtonClasses(
                  'secondary',
                  'sm',
                  'bg-slate-50! hover:bg-slate-100! focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-600'
                )}
              >
                <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Subir Imagen</span>
                <input id="deliv-logo-upload" type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={handleLogoFileChange} className="sr-only" />
              </label>
              {logoDataUrl && (
                confirmRemoveLogo ? (
                  <InlineConfirm
                    tone="danger"
                    message="¿Quitar logotipo?"
                    confirmLabel="Sí, quitar"
                    cancelLabel="Cancelar"
                    ariaLabel="Confirmar eliminación de logotipo"
                    onConfirm={() => {
                      setLogoDataUrl('');
                      setConfirmRemoveLogo(false);
                    }}
                    onCancel={() => setConfirmRemoveLogo(false)}
                  />
                ) : (
                  <Button
                    variant="danger-outline"
                    size="sm"
                    onClick={() => setConfirmRemoveLogo(true)}
                    leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    Quitar
                  </Button>
                )
              )}
            </div>
          )}
        </div>
        {logoError && (
          <AlertBanner tone="danger" liveMode="alert">
            {logoError}
          </AlertBanner>
        )}
        {logoDataUrl && (
          <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 inline-flex items-center gap-3">
            <img src={logoDataUrl} alt="Logotipo del despacho" width={160} height={48} className="max-h-12 w-auto object-contain rounded" />
            <span className="text-[11px] text-slate-600">Vista previa del membrete</span>
          </div>
        )}

        <FormField htmlFor="deliv-accountant-notes" label={`Notas Ejecutivas del Contador / Observaciones a Socios${notesPeriodSuffix}`}>
          <Textarea
            id="deliv-accountant-notes"
            rows={3}
            disabled={isReadOnly}
            value={accountantNotes}
            onChange={(e) => setAccountantNotes(e.target.value)}
            placeholder="Ej. Comentarios sobre flujo de efectivo, variaciones de márgenes, cumplimiento SAT Día 17 o recomendaciones fiscales..."
          />
        </FormField>
      </div>

      <fieldset className="border-t border-slate-200 pt-4">
        <legend className="text-xs font-bold text-slate-900 mb-2">
          Secciones incluidas en Impresión / PDF y Exportación Excel / ZIP:
        </legend>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          {docsList.map((doc) => (
            <div key={doc.id} className="p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50">
              <Checkbox
                id={doc.id}
                checked={doc.checked}
                onChange={doc.set}
                containerClassName="items-center!"
                label={<span className="font-normal">{doc.label}</span>}
              />
            </div>
          ))}
        </div>
        {setHideZeroAccounts && (
          <div className="mt-3 p-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100">
            <Checkbox
              id="deliv-hide-zero-accounts"
              checked={hideZeroAccounts}
              onChange={setHideZeroAccounts}
              containerClassName="items-center!"
              label={<span className="font-normal">Ocultar cuentas sin movimiento ni saldo ($0.00) en PDF, Excel y ZIP</span>}
            />
          </div>
        )}
      </fieldset>

      <div className="flex justify-end pt-2">
        <Button variant="primary" size="md" onClick={onPreviewDossier}>
          Ver Vista Previa del Dossier →
        </Button>
      </div>
    </SectionCard>
  );
}
