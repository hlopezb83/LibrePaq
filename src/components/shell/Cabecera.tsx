import { Briefcase, ChevronDown, Plus } from 'lucide-react';
import { PeriodLockConfirmDialog } from './PeriodLockConfirmDialog';
import { Button, Kbd } from '../ui';
import type { useCabecera } from './AppShellTopHeader';
import { ControlesDespacho } from './ControlesDespacho';

export function Cabecera(estado: ReturnType<typeof useCabecera>) {
  const {
    workspaceName, activeCompany, currentTheme, onOpenCompanySwitcher, onOpenNewCompany,
    isPeriodLocked, isTogglingLock, onTogglePeriodLock, preLockCheck, pendingCfdisCount,
    unreconciledBankLinesCount, isReadOnlyBlocked, lockConfirmDialogRef, isLockConfirmOpen,
    setIsLockConfirmOpen, companyInitials, wsLabel, wsPrefixMatch
  } = estado;

  return (
    <header className="@container bg-white/95 backdrop-blur-md border-b border-slate-300/80 px-2 sm:px-3.5 pt-[max(0.375rem,env(safe-area-inset-top))] pb-1.5 shadow-2xs no-print">
      <div className="max-w-[1800px] mx-auto flex flex-wrap @[640px]:flex-nowrap items-center justify-between gap-1.5">
        {/* Despacho y Conmutador de Empresa Activa */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {activeCompany ? (
            <button
              type="button"
              onClick={onOpenCompanySwitcher}
              title={`Empresa cliente: ${activeCompany.name} (${activeCompany.rfc}) · Despacho: ${workspaceName || 'Mi Despacho'} (Atajo: Ctrl+E)`}
              aria-label={`Empresa cliente activa: ${activeCompany.name}, RFC: ${activeCompany.rfc}. Despacho: ${workspaceName || 'Mi Despacho'}. Presiona para cambiar de empresa (Ctrl+E)`}
              className="w-full @[600px]:w-auto @[600px]:max-w-full flex items-center gap-2 bg-slate-50 hover:bg-white border border-slate-300/90 hover:border-blue-500 hover:shadow-xs rounded-xl px-2 py-1 transition-[background-color,border-color,box-shadow,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] touch-manipulation group cursor-pointer text-left min-w-0"
            >
              <div
                aria-hidden="true"
                className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg ${currentTheme.bg} ${currentTheme.text} font-mono font-bold text-[11px] flex items-center justify-center shrink-0 shadow-2xs border ${currentTheme.border}`}
              >
                {companyInitials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 min-w-0">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 truncate">
                    {wsPrefixMatch ? (
                      <>
                        <span className="hidden sm:inline">{wsPrefixMatch[1]}</span>
                        {wsPrefixMatch[2]}
                      </>
                    ) : (
                      wsLabel
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
                  <span className="text-xs font-bold text-slate-900 truncate group-hover:text-blue-800 transition-colors duration-150 leading-tight">
                    {activeCompany.name}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-slate-800 bg-white px-1.5 py-0.5 rounded border border-slate-300/90 shadow-2xs shrink-0 inline-flex items-center gap-0.5">
                    <span className="hidden @[840px]:inline text-[11px] font-semibold text-slate-600 uppercase">RFC</span>
                    <span>{activeCompany.rfc}</span>
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1 pl-1.5 border-l border-slate-200 text-slate-500 group-hover:text-blue-700 shrink-0">
                <span className="hidden @[840px]:inline text-[11px] font-bold text-slate-600 group-hover:text-blue-700">
                  Cambiar
                </span>
                <Kbd className="hidden @[1280px]:inline">Ctrl+E</Kbd>
                <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </div>
            </button>
          ) : (
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-2 py-1 min-w-0 flex-1 @[600px]:flex-initial">
                <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-blue-100 text-blue-700 border border-blue-200 flex items-center justify-center shrink-0">
                  <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />
                </div>
                <div className="min-w-0 max-w-[180px] sm:max-w-[240px]">
                  <span className="block text-[11px] font-bold uppercase tracking-wider text-blue-700 leading-tight">
                    Despacho Activo
                  </span>
                  <span className="block text-xs font-bold text-slate-900 truncate leading-tight">
                    {wsPrefixMatch ? (
                      <>
                        <span className="hidden sm:inline">{wsPrefixMatch[1]}</span>
                        {wsPrefixMatch[2]}
                      </>
                    ) : (
                      workspaceName || 'Mi Despacho Contable'
                    )}
                  </span>
                </div>
              </div>

              {!isReadOnlyBlocked && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={onOpenNewCompany}
                  aria-label="Dar de alta nueva empresa"
                  title="Dar de alta nueva empresa"
                  leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  <span className="hidden @[440px]:inline">Nueva Empresa</span>
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Controles Superiores: Periodo, Candado y Sesión */}
        <ControlesDespacho {...estado} />
      </div>
      {activeCompany && (
        <PeriodLockConfirmDialog
          dialogRef={lockConfirmDialogRef}
          isOpen={isLockConfirmOpen}
          isPeriodLocked={isPeriodLocked}
          companyName={activeCompany.name}
          companyRfc={activeCompany.rfc}
          period={activeCompany.currentPeriod}
          year={activeCompany.currentYear}
          isPending={isTogglingLock}
          preLockCheck={preLockCheck}
          pendingCfdisCount={pendingCfdisCount}
          unreconciledBankLinesCount={unreconciledBankLinesCount}
          onCancel={() => setIsLockConfirmOpen(false)}
          onConfirm={async () => {
            try {
              await onTogglePeriodLock(!isPeriodLocked);
              setIsLockConfirmOpen(false);
            } catch {
              // Error toast handled by mutation; keep dialog open for retry/cancel
            }
          }}
        />
      )}
    </header>
  );
}
