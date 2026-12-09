import { ArrowRight, Building2, CheckCircle2, Trash2 } from 'lucide-react';
import { Button, IconButton, StatusBadge } from '../../components/ui';
import { CopyableChip } from '../../components/ui/CopyableChip';
import { validateRfcModulo11 } from '../../shared/accounting-engine';
import type { Company } from '../../shared/types';

interface AjustesDirectorioCompanyCardProps {
  company: Company;
  isCurrent: boolean;
  companiesCount: number;
  canDeleteCompany: boolean;
  isReadOnly?: boolean;
  confirmDeleteCompany: boolean;
  setConfirmDeleteCompany: (val: boolean) => void;
  onSelectCompany: (company: Company) => void;
  onConfigureFicha: () => void;
  onRequestDeleteCompany: (company: Company) => void;
}

export function AjustesDirectorioCompanyCard({
  company: c,
  isCurrent,
  companiesCount,
  canDeleteCompany,
  isReadOnly = false,
  confirmDeleteCompany,
  setConfirmDeleteCompany,
  onSelectCompany,
  onConfigureFicha,
  onRequestDeleteCompany
}: AjustesDirectorioCompanyCardProps) {
  const m11 = validateRfcModulo11(c.rfc);

  return (
    <div
      className={`rounded-2xl border p-5 flex flex-col justify-between transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-out)] ${
        isCurrent
          ? 'bg-gradient-to-br from-emerald-50/50 via-white to-blue-50/40 border-emerald-300 ring-2 ring-emerald-500/30 shadow-xs'
          : 'bg-white border-slate-300/90 hover:border-slate-400 hover:shadow-xs'
      }`}
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-sm text-slate-900 leading-snug">{c.name}</span>
              {isCurrent && (
                <StatusBadge tone="emerald" icon={<CheckCircle2 className="w-3 h-3" aria-hidden="true" />}>
                  Activa en Uso
                </StatusBadge>
              )}
            </div>
            <p className="text-xs text-slate-600 line-clamp-1">{c.regimenFiscal}</p>
          </div>

          <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border bg-slate-50 border-slate-200 text-slate-600">
            <Building2 className="w-4 h-4" aria-hidden="true" />
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs font-mono flex-wrap pt-1">
          <span className="inline-flex items-center gap-1.5">
            <CopyableChip value={c.rfc} label={`RFC: ${c.rfc}`} ariaLabel={`Copiar RFC ${c.rfc}`} />
            {m11.isValidCheckDigit ? (
              <span title="Dígito verificador SAT Módulo 11 válido" className="text-emerald-700 text-[11px] cursor-help">
                <span aria-hidden="true">✓ </span>M11
                <span className="visually-hidden"> (Dígito verificador SAT Módulo 11 válido)</span>
              </span>
            ) : m11.expectedCheckDigit ? (
              <span
                title={`Dígito verificador SAT Módulo 11 esperado: ${m11.expectedCheckDigit}`}
                className="text-amber-700 text-[11px] cursor-help"
              >
                <span aria-hidden="true">⚠ </span>M11:{m11.expectedCheckDigit}
                <span className="visually-hidden">
                  {' '}
                  (Dígito verificador SAT Módulo 11 esperado: {m11.expectedCheckDigit})
                </span>
              </span>
            ) : null}
          </span>
          <span className="bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700">
            CP: {c.codigoPostal || 'Sin C.P.'}
          </span>
          <span className="bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700">
            Ejercicio: {c.currentYear}
          </span>
          <span className="bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200 text-slate-700">
            Periodo: P{String(c.currentPeriod || 1).padStart(2, '0')}
          </span>
        </div>
      </div>

      <div className="mt-5 pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          {isCurrent ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={onConfigureFicha}
              rightIcon={<ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />}
              className="text-blue-700 bg-blue-50 hover:bg-blue-100 border-blue-200 font-bold"
            >
              {isReadOnly ? 'Consultar Ficha Fiscal' : 'Configurar Ficha Fiscal'}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              onClick={() => onSelectCompany(c)}
              rightIcon={<ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Abrir Empresa
            </Button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!isCurrent && canDeleteCompany && (
            <IconButton
              size="md"
              variant="ghost"
              onClick={() => onRequestDeleteCompany(c)}
              ariaLabel={`Eliminar empresa ${c.name}`}
              title={`Eliminar empresa ${c.name}`}
              className="text-slate-600 hover:text-red-700 hover:bg-red-50"
              icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
            />
          )}
          {isCurrent && companiesCount > 1 && canDeleteCompany && (
            <Button
              size="sm"
              variant="ghost"
              aria-haspopup="dialog"
              title="Abrir opciones para dar de baja esta empresa"
              onClick={() => setConfirmDeleteCompany(!confirmDeleteCompany)}
              className="text-[11px] text-slate-600 hover:text-red-700 underline"
            >
              Opciones de baja
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
