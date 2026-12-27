import { Building2, Cloud } from 'lucide-react';
import { AlertBanner, Button, Checkbox, FormField, InlineConfirm, Input, SectionCard } from '../../../components/ui';
import type { useConfiguracionDictamen } from './DeliverableConfigTab';
import { FirmasDictamen } from './FirmasDictamen';
import { c59 } from '../../../components/ui/cls';

export function ConfiguracionDictamen(estado: ReturnType<typeof useConfiguracionDictamen>) {
  const {
    firmName, setFirmName, preparerName, setPreparerName, issuanceCity, setIssuanceCity,
    issuanceDate, setIssuanceDate, auditorName, setAuditorName, auditorCedula,
    setAuditorCedula, legalRepName, setLegalRepName, legalRepTitle, setLegalRepTitle,
    hideZeroAccounts, setHideZeroAccounts, isReadOnly, isSavingBranding, onSaveBranding,
    canSaveAtOrgLevel, isSavingOrgBranding, onSaveOrgBranding, onPreviewDossier,
    confirmApplyAll, setConfirmApplyAll, docsList
  } = estado;

  return (
    <SectionCard as="div" className="max-w-3xl mx-auto p-6! no-print" bodyClassName="space-y-5">
      <div className="border-b border-slate-200 pb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Configuración del Membrete, Logotipo, Notas y Firmas del Dictamen
          </h2>
          <p className={c59}>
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

      <FirmasDictamen estado={estado} />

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
