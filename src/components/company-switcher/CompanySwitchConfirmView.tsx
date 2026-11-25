import type { Company } from '../../shared/types';
import { getCompanyInitials, type CompanyTheme } from './companyThemes';
import { AlertBanner, Checkbox } from '../ui';

interface CompanySwitchConfirmViewProps {
  activeCompany: Company | null;
  pendingTargetCompany: Company;
  currentTheme: CompanyTheme;
  targetTheme: CompanyTheme;
  hasAcknowledged: boolean;
  setHasAcknowledged: (val: boolean) => void;
}

export function CompanySwitchConfirmView({
  activeCompany,
  pendingTargetCompany,
  currentTheme,
  targetTheme,
  hasAcknowledged,
  setHasAcknowledged
}: CompanySwitchConfirmViewProps) {
  return (
    <div className="space-y-4">
      {/* Comparativa Visual De -> A */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
          Cambio de empresa activa
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
          {activeCompany && (
            <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-2xs space-y-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-600 block">
                Sesión que se cerrará:
              </span>
              <div className="flex items-center gap-2">
                <div
                  aria-hidden="true"
                  className={`w-6 h-6 rounded-md ${currentTheme.bg} ${currentTheme.text} font-mono font-bold text-[10px] flex items-center justify-center shrink-0`}
                >
                  {getCompanyInitials(activeCompany.name)}
                </div>
                <span className="text-xs font-bold text-slate-800 truncate">
                  {activeCompany.name}
                </span>
              </div>
              <span className="font-mono text-[10px] text-slate-600 block">
                RFC: {activeCompany.rfc}
              </span>
            </div>
          )}

          <div className="p-3 rounded-xl bg-blue-50/70 border-2 border-blue-600 shadow-xs space-y-1">
            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-800 block">
              Nueva Empresa Activa:
            </span>
            <div className="flex items-center gap-2">
              <div
                aria-hidden="true"
                className={`w-6 h-6 rounded-md ${targetTheme.bg} ${targetTheme.text} font-mono font-bold text-[10px] flex items-center justify-center shrink-0 shadow-2xs`}
              >
                {getCompanyInitials(pendingTargetCompany.name)}
              </div>
              <span className="text-xs font-bold text-slate-900 truncate">
                {pendingTargetCompany.name}
              </span>
            </div>
            <span className="font-mono text-[11px] font-bold text-blue-900 block">
              RFC: {pendingTargetCompany.rfc}
            </span>
          </div>
        </div>
      </div>

      {/* Alerta de Responsabilidad Contable */}
      <AlertBanner
        tone="warning"
        liveMode="none"
        title="Verificación Obligatoria de Cambio de Empresa"
      >
        <div className="space-y-2.5 mt-1">
          <p className="text-xs text-amber-950 leading-relaxed">
            Asegúrate de que tus comprobantes digitales (CFDI 4.0), XMLs de nómina, estados de cuenta bancarios y pólizas correspondan estrictamente a{' '}
            <strong>{pendingTargetCompany.name}</strong> con RFC{' '}
            <strong className="font-mono">{pendingTargetCompany.rfc}</strong>.
          </p>
          <p className="text-[11px] text-amber-900">
            Trabajar en la empresa equivocada puede distorsionar la Contabilidad Electrónica y generar discrepancias en las declaraciones definitivas ante el SAT.
          </p>

          <div className="pt-2 border-t border-amber-200">
            <Checkbox
              id="switch-company-ack"
              autoFocus
              checked={hasAcknowledged}
              onChange={setHasAcknowledged}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && hasAcknowledged) {
                  e.preventDefault();
                  e.currentTarget.closest('dialog')?.querySelector<HTMLButtonElement>('[data-confirm-switch]')?.click();
                }
              }}
              label={
                <span className="text-amber-950">
                  He verificado y confirmo que deseo trabajar sobre la contabilidad del RFC{' '}
                  <span className="font-mono text-blue-900">{pendingTargetCompany.rfc}</span>.
                </span>
              }
            />
          </div>
        </div>
      </AlertBanner>
    </div>
  );
}
