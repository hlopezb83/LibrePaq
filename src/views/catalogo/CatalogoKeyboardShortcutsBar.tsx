import { Kbd } from '../../components/ui';
import type { AccountWithBalance } from '../../shared/types';

export interface CatalogoKeyboardShortcutsBarProps {
  selectedAccount: AccountWithBalance | null;
  isWriteBlocked?: boolean;
}

export function CatalogoKeyboardShortcutsBar({
  selectedAccount,
  isWriteBlocked = false
}: CatalogoKeyboardShortcutsBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-slate-50 border-b border-slate-200 text-[10.5px] text-slate-600 font-mono no-print">
      <div className="hidden md:flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1">
          <Kbd>F3</Kbd>
          <span>Buscar</span>
        </span>
        <span className="text-slate-300" aria-hidden="true">|</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>↑↓</Kbd>
          <span>Navegar</span>
        </span>
        {!isWriteBlocked && (
          <>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <span className="inline-flex items-center gap-1">
              <Kbd>Enter/F2</Kbd>
              <span>Editar</span>
            </span>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <span className="inline-flex items-center gap-1">
              <Kbd>Insert</Kbd>
              <span>+ Subcuenta</span>
            </span>
          </>
        )}
        <span className="text-slate-300" aria-hidden="true">|</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>→</Kbd>
          <Kbd>←</Kbd>
          <span>Plegar/Desplegar</span>
        </span>
        <span className="text-slate-300" aria-hidden="true">|</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Espacio</Kbd>
          <span>Mayor</span>
        </span>
        <span className="text-slate-300" aria-hidden="true">|</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd>
          <span>Deseleccionar</span>
        </span>
      </div>

      {selectedAccount ? (
        <div className="flex items-center gap-1.5 font-sans font-medium text-blue-900 bg-blue-50 px-2 py-0.5 rounded border border-blue-200 text-xs">
          <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
          <span>
            Seleccionada: <strong className="font-mono">{selectedAccount.code}</strong> - {selectedAccount.name}
          </span>
        </div>
      ) : (
        <span className="text-[10px] text-slate-600 font-sans italic">
          Usa las flechas ↑↓ o haz clic en una fila para seleccionarla
        </span>
      )}
    </div>
  );
}
