import { BookOpen, Pencil, Plus, X } from 'lucide-react';
import { Button, IconButton, Kbd } from '../../components/ui';
import type { AccountWithBalance } from '../../shared/types';

export interface CatalogoKeyboardShortcutsBarProps {
  selectedAccount: AccountWithBalance | null;
  isWriteBlocked?: boolean;
  onOpenLedger?: (id: string) => void;
  onOpenEditModal?: (acc: AccountWithBalance) => void;
  onOpenCreateSubaccount?: (acc: AccountWithBalance) => void;
  onClearSelection?: () => void;
}

export function CatalogoKeyboardShortcutsBar({
  selectedAccount,
  isWriteBlocked = false,
  onOpenLedger,
  onOpenEditModal,
  onOpenCreateSubaccount,
  onClearSelection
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
        <span className="inline-flex items-center gap-1" title="Pulsa Espacio o haz clic en el código, nombre o botón Mayor para abrir el Libro Mayor (clic en la fila solo selecciona)">
          <Kbd>Espacio</Kbd>
          <span>Abrir Mayor (clic en código, nombre o botón Mayor; la fila solo selecciona)</span>
        </span>
        <span className="text-slate-300" aria-hidden="true">|</span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd>
          <span>Deseleccionar</span>
        </span>
      </div>

      {selectedAccount ? (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full font-sans font-medium text-blue-900 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-200 text-xs">
          <div role="status" aria-live="polite" className="flex items-center gap-1.5 min-w-0 max-w-full">
            <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse shrink-0" />
            <span className="truncate">
              Seleccionada: <strong className="font-mono">{selectedAccount.code}</strong> - {selectedAccount.name}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1 shrink-0 ml-0.5">
            {onOpenLedger && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onOpenLedger(selectedAccount.id)}
                title={`Abrir Libro Mayor de ${selectedAccount.code} (Espacio)`}
                aria-label={`Abrir Libro Mayor de ${selectedAccount.code}`}
                leftIcon={<BookOpen className="w-3 h-3 text-blue-700" aria-hidden="true" />}
                className="min-h-[24px]! py-0.5! px-1.5! text-[11px]!"
              >
                Mayor
              </Button>
            )}
            {!isWriteBlocked && onOpenEditModal && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onOpenEditModal(selectedAccount)}
                title={`Editar cuenta ${selectedAccount.code} (F2)`}
                aria-label={`Editar cuenta seleccionada ${selectedAccount.code}`}
                leftIcon={<Pencil className="w-3 h-3 text-slate-600" aria-hidden="true" />}
                className="min-h-[24px]! py-0.5! px-1.5! text-[11px]!"
              >
                Editar
              </Button>
            )}
            {!isWriteBlocked && selectedAccount.level < 4 && onOpenCreateSubaccount && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onOpenCreateSubaccount(selectedAccount)}
                title={`Crear subcuenta bajo ${selectedAccount.code} (Insert)`}
                aria-label={`Crear subcuenta bajo ${selectedAccount.code}`}
                leftIcon={<Plus className="w-3 h-3 text-emerald-700" aria-hidden="true" />}
                className="min-h-[24px]! py-0.5! px-1.5! text-[11px]!"
              >
                Subcuenta
              </Button>
            )}
            {onClearSelection && (
              <IconButton
                size="sm"
                variant="ghost"
                ariaLabel="Quitar selección de cuenta (Esc)"
                title="Quitar selección (Esc)"
                onClick={onClearSelection}
                className="min-w-[24px]! min-h-[24px]! w-6! h-6! text-blue-800 hover:bg-blue-100"
                icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
              />
            )}
          </div>
        </div>
      ) : (
        <span className="text-[11px] text-slate-600 font-sans italic">
          <span className="md:hidden">Toca una fila o código para abrir su Libro Mayor</span>
          <span className="hidden md:inline">Usa las flechas ↑↓ o haz clic en una fila para seleccionarla</span>
        </span>
      )}
    </div>
  );
}
