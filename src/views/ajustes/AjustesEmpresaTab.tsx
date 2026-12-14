import { Eye, RotateCcw, Save } from 'lucide-react';
import { AlertBanner, Button, FormField, Input, SectionCard, Select, StatusBadge } from '../../components/ui';
import { REGIMENES_FISCALES_SAT } from '../../shared/sat-constants';
import { AccountingRulesCard } from './AccountingRulesCard';
import { AjustesEmpresaComplianceCards } from './AjustesEmpresaComplianceCards';
import { BusinessSegmentsCard } from './BusinessSegmentsCard';
import type { Company } from '../../shared/types';
import { CamposRfcDomicilio } from './CamposRfcDomicilio';

export interface AjustesEmpresaTabProps {
  activeCompany: Company;
  compName: string;
  setCompName: (v: string) => void;
  compRfc: string;
  setCompRfc: (v: string) => void;
  compRegimen: string;
  setCompRegimen: (v: string) => void;
  compCp: string;
  setCompCp: (v: string) => void;
  compMask: string;
  isRfcValid: boolean;
  isCpValid: boolean;
  isCompanyDirty: boolean;
  onResetCompany: () => void;
  rfcModulo11: { isValidCheckDigit: boolean; expectedCheckDigit?: string | null; expectedRfc?: string | null } | null;
  updateCompanyMutation: { mutate: () => void; isPending: boolean };
  periodLock?: { isLocked: boolean } | null;
  togglePeriodLockMutation: { mutate: (lock: boolean) => void; isPending: boolean };
  isReadOnly?: boolean;
  canEditRules?: boolean;
}

export function AjustesEmpresaTab(estado: AjustesEmpresaTabProps) {
  const {
    activeCompany, compName, setCompName, compRegimen, setCompRegimen, compMask, isRfcValid,
    isCpValid, isCompanyDirty, onResetCompany, updateCompanyMutation, periodLock,
    togglePeriodLockMutation, isReadOnly = false, canEditRules = !isReadOnly
  } = estado;

  return (
    <section className="space-y-5">
      {isReadOnly && (
        <AlertBanner tone="info" icon={<Eye className="w-4 h-4" aria-hidden="true" />}>
          {canEditRules ? (
            <>
              <strong>Consulta de ficha fiscal:</strong> Puedes consultar la ficha fiscal y el candado de periodo (su edición corresponde a un Contador o Socio). Las reglas contables automáticas siguen disponibles abajo.
            </>
          ) : (
            <>
              <strong>Modo Solo lectura:</strong> Puedes consultar la ficha fiscal, candado de periodo y reglas contables de la empresa, pero no realizar modificaciones.
            </>
          )}
        </AlertBanner>
      )}

      {/* Grid Equilibrado: Formulario Fiscal + Parámetros de Operación */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Columna 1: Formulario de Identidad Fiscal Oficial (CSF) */}
        <SectionCard as="div" className="p-0! overflow-x-clip" bodyClassName="mt-0!">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isReadOnly && compName.trim()) updateCompanyMutation.mutate();
            }}
            className="flex flex-col justify-between"
          >
          <div>
            <div className="p-5 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Ficha y Régimen Fiscal (Constancia de Situación Fiscal)
                </h3>
                <p className="text-xs text-slate-600">
                  Modifica los datos fiscales conforme a tu CSF vigente emitida por el SAT.
                </p>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <FormField htmlFor="set-name" label="Razón Social o Denominación Oficial" required error={!compName.trim() ? 'La razón social es obligatoria.' : undefined}>
                <Input
                  id="set-name"
                  type="text"
                  required
                  autoComplete="organization"
                  spellCheck={false}
                  disabled={isReadOnly}
                  aria-invalid={!compName.trim()}
                  aria-describedby={!compName.trim() ? 'set-name-error' : undefined}
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  className="font-semibold"
                  placeholder="Ej. TECNOLOGIAS NUBE DEL NORTE S.A. DE C.V."
                />
              </FormField>

              <CamposRfcDomicilio estado={estado} />

              <FormField htmlFor="set-regimen" label="Régimen Fiscal (Catálogo SAT c_RegimenFiscal)" required>
                <Select
                  id="set-regimen"
                  disabled={isReadOnly}
                  value={compRegimen}
                  onChange={(e) => setCompRegimen(e.target.value)}
                  className="font-medium"
                >
                  {REGIMENES_FISCALES_SAT.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>
          </div>

          <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
            <div role="status" aria-live="polite" className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] text-slate-600 font-medium">
                {!compName.trim()
                  ? 'Ingresa la razón social'
                  : !isRfcValid
                  ? 'Ingresa un RFC válido (12 o 13 car.)'
                  : !isCpValid
                  ? 'C.P. debe tener 5 dígitos'
                  : isCompanyDirty
                  ? 'Hay cambios pendientes por guardar'
                  : 'Identidad fiscal al día'}
              </span>
              {isCompanyDirty && <StatusBadge tone="amber">Cambios sin guardar</StatusBadge>}
            </div>
            <div className="flex flex-wrap items-center gap-2 ml-auto">
              {isCompanyDirty && !isReadOnly && (
                <Button
                  variant="secondary"
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
                  onClick={onResetCompany}
                >
                  Restablecer
                </Button>
              )}
              <Button
                type="submit"
                variant="primary"
                disabled={isReadOnly || updateCompanyMutation.isPending || !compName.trim() || !isRfcValid || !isCpValid || !isCompanyDirty}
                loading={updateCompanyMutation.isPending}
                title={
                  isReadOnly
                    ? 'Modo solo lectura: no tienes permisos para editar la ficha fiscal'
                    : !compName.trim() || !isRfcValid || !isCpValid
                    ? 'Verifica Razón Social, RFC y Código Postal'
                    : !isCompanyDirty
                    ? 'No hay modificaciones pendientes por guardar'
                    : undefined
                }
                leftIcon={<Save className="w-4 h-4 shrink-0" aria-hidden="true" />}
              >
                {updateCompanyMutation.isPending ? 'Guardando...' : 'Guardar Datos Fiscales'}
              </Button>
            </div>
          </div>
          </form>
        </SectionCard>

        {/* Columna 2: Candado de Periodo + Estructura Contable + Garantía SAT */}
        <AjustesEmpresaComplianceCards
          activeCompany={activeCompany}
          compMask={compMask}
          periodLock={periodLock}
          togglePeriodLockMutation={togglePeriodLockMutation}
          isReadOnly={isReadOnly}
        />
      </div>

      {/* Reglas Contables Aprendidas por RFC / ClaveProdServ y No Deducibles (801) */}
      <AccountingRulesCard companyId={activeCompany.id} />

      {/* Segmentos de Negocio / Centros de Costos */}
      <BusinessSegmentsCard companyId={activeCompany.id} isReadOnly={!canEditRules} />
    </section>
  );
}
