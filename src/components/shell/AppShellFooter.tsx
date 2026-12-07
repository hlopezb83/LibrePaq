import { useMemo } from 'react';
import { BookOpen, Keyboard, ShieldCheck } from 'lucide-react';
import { sumCents } from '../../shared/accounting-engine';
import type { AccountWithBalance, Company } from '../../shared/types';
import { WhatsAppSupportButton } from '../WhatsAppSupportButton';
import { CopyableChip, Kbd } from '../ui';

interface AppShellFooterProps {
  activeCompany: Company;
  currentTheme: { bg: string };
  onOpenShortcuts: () => void;
  accounts: AccountWithBalance[];
}

export function AppShellFooter({
  activeCompany,
  currentTheme,
  onOpenShortcuts,
  accounts
}: AppShellFooterProps) {
  const hasAccounts = accounts.length > 0;
  const isTrialBalanced = useMemo(() => {
    const affectable = accounts.filter((a) => a.isAffectable);
    const cargosCents = sumCents(affectable.map((a) => a.periodCharges));
    const abonosCents = sumCents(affectable.map((a) => a.periodCredits));
    if (cargosCents !== abonosCents) return false;

    const initDeudorCents = sumCents(
      affectable.filter((a) => a.nature === 'DEUDORA').map((a) => a.initialBalanceComputed)
    );
    const initAcreedorCents = sumCents(
      affectable.filter((a) => a.nature === 'ACREEDORA').map((a) => a.initialBalanceComputed)
    );
    if (initDeudorCents !== initAcreedorCents) return false;

    const finalDeudorCents = sumCents(
      affectable.filter((a) => a.nature === 'DEUDORA').map((a) => a.finalBalance)
    );
    const finalAcreedorCents = sumCents(
      affectable.filter((a) => a.nature === 'ACREEDORA').map((a) => a.finalBalance)
    );
    return finalDeudorCents === finalAcreedorCents;
  }, [accounts]);

  return (
    <footer className="dark-surface lg:sticky lg:bottom-0 z-20 bg-[#0A1120] text-slate-300 border-t border-[#1E293B] px-3 sm:px-4 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] lg:py-1 text-[11px] no-print">
      <div className="max-w-[1800px] mx-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        {/* Indicadores de Entorno Fiscal y Régimen SAT */}
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex items-center gap-1.5 font-mono text-slate-300 font-medium truncate">
            <span className={`w-2 h-2 rounded-full shrink-0 ${currentTheme.bg}`} aria-hidden="true" />
            <span
              title={activeCompany.regimenFiscal}
              className="font-mono text-slate-300 text-[11px] truncate max-w-md"
            >
              Régimen {activeCompany.regimenFiscal}
            </span>
          </span>
          {activeCompany.rfc && (
            <CopyableChip
              value={activeCompany.rfc}
              surface="dark"
              size="sm"
              ariaLabel={`Copiar RFC ${activeCompany.rfc}`}
              className="shrink-0"
            />
          )}
        </div>

        {/* Indicadores de Sistema y Auditoría */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-3 min-w-0">
          <a
            href="/Manual_Usuario_LibrePaq_Pro.pdf"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Abrir Manual de Usuario en PDF (abre en nueva pestaña)"
            title="Abrir o descargar el Manual de Usuario de LibrePaq Pro (PDF)"
            className="erp-touch-target dark-focus-ring inline-flex items-center gap-1 min-h-[24px] px-2 py-1 rounded-md bg-[#111C35] hover:bg-slate-800 text-slate-200 hover:text-white border border-slate-700 font-mono text-[11px] transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] touch-manipulation cursor-pointer"
          >
            <BookOpen className="w-3 h-3 text-emerald-400" aria-hidden="true" />
            <span className="hidden sm:inline">Manual PDF</span>
            <span className="sm:hidden">Manual</span>
          </a>
          <button
            type="button"
            onClick={onOpenShortcuts}
            aria-label="Abrir guía de atajos de teclado (F1)"
            title="Abrir Centro Unificado de Atajos de Teclado (F1 o ?)"
            className="erp-touch-target dark-focus-ring inline-flex items-center gap-1 min-h-[24px] px-2 py-1 rounded-md bg-[#111C35] hover:bg-slate-800 text-slate-200 hover:text-white border border-slate-700 font-mono text-[11px] transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] touch-manipulation cursor-pointer"
          >
            <Keyboard className="w-3 h-3 text-blue-400" aria-hidden="true" />
            <span className="hidden sm:inline">Atajos</span>
            <Kbd tone="dark">F1</Kbd>
          </button>
          <WhatsAppSupportButton variant="inline" />
          <span className="text-slate-600" aria-hidden="true">|</span>
          <span
            aria-live="polite"
            className={`inline-flex items-center gap-1 font-semibold ${
              !hasAccounts
                ? 'text-slate-300'
                : isTrialBalanced
                ? 'text-emerald-400'
                : 'text-red-400'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {!hasAccounts ? (
                'Sin cuentas / Verificando'
              ) : isTrialBalanced ? (
                <>
                  Balanza Cuadrada <span aria-hidden="true">✔</span>
                </>
              ) : (
                <>
                  Balanza Descuadrada <span aria-hidden="true">⚠</span>
                </>
              )}
            </span>
          </span>
        </div>
      </div>
    </footer>
  );
}
