import { useEffect, useRef, useState } from 'react';
import { HelpCircle, Lock, X } from 'lucide-react';
import { Button, IconButton, Kbd, StatusBadge } from '../../components/ui';
import type { Company, PolizaType } from '../../shared/types';
import { c25 } from '../../components/ui/cls';

export function PolizaEditorTitle({
  editingPolizaId,
  isPeriodLocked,
  predictedNextFolio,
  tipo
}: {
  editingPolizaId: string | null;
  isPeriodLocked: boolean;
  predictedNextFolio: number;
  tipo: PolizaType;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 sm:gap-2 flex-wrap min-w-0">
      <span className="sm:hidden">{editingPolizaId ? 'Editar póliza' : 'Nueva póliza'}</span>
      <span className="hidden sm:inline">
        {editingPolizaId ? 'Editar Póliza Contable' : 'Capturar Nueva Póliza Contable'}
      </span>
      <StatusBadge tone="blue" shape="tag" className="px-2 py-0.5 text-[11px]">
        {editingPolizaId ? 'Modo Edición' : `Folio: ${tipo} #${predictedNextFolio}`}
      </StatusBadge>
      {isPeriodLocked && (
        <StatusBadge
          tone="amber"
          shape="tag"
          icon={<Lock className="w-3 h-3" aria-hidden="true" />}
        >
          Periodo Bloqueado
        </StatusBadge>
      )}
    </span>
  );
}

export function PolizaEditorSubtitle({
  activeCompany,
  currentYear,
  currentPeriod
}: {
  activeCompany?: Company | null;
  currentYear?: number;
  currentPeriod?: number;
}) {
  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap text-[11px] text-slate-600 min-w-0">
      <span
        title={activeCompany?.name}
        className="font-bold text-slate-800 truncate max-w-[160px] sm:max-w-xs"
      >
        {activeCompany?.name}
      </span>
      {activeCompany?.rfc && (
        <StatusBadge tone="slate" shape="tag">
          {activeCompany.rfc}
        </StatusBadge>
      )}
      <span className="text-slate-600" aria-hidden="true">•</span>
      <span className="font-mono tabular-nums text-[11px] text-blue-700 font-semibold">
        P{String(currentPeriod ?? 1).padStart(2, '0')}/{currentYear ?? 2026}
      </span>
    </span>
  );
}

export function PolizaShortcutsPopover({ editingPolizaId }: { editingPolizaId: string | null }) {
  const [showShortcuts, setShowShortcuts] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const shortcutsButtonRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!showShortcuts) return;
    requestAnimationFrame(() => closeButtonRef.current?.focus());
    const onOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowShortcuts(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowShortcuts(false);
        requestAnimationFrame(() => shortcutsButtonRef.current?.focus());
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [showShortcuts]);

  return (
    <div className="relative" ref={popoverRef}>
      <Button
        ref={shortcutsButtonRef}
        variant="secondary"
        size="sm"
        aria-expanded={showShortcuts}
        aria-haspopup="dialog"
        aria-label="Ver atajos rápidos de teclado CONTPAQi"
        onClick={() => setShowShortcuts((prev) => !prev)}
        title="Ver atajos rápidos de teclado CONTPAQi"
        leftIcon={<HelpCircle className={c25} aria-hidden="true" />}
        className={`text-[11px]! shadow-none! ${
          showShortcuts
            ? 'bg-blue-50! border-blue-300! text-blue-800!'
            : 'bg-slate-50! hover:bg-slate-100! border-slate-200! text-slate-700!'
        }`}
      >
        <span className="hidden sm:inline">Atajos</span>
      </Button>

      {showShortcuts && (
        <div
          role="dialog"
          aria-label="Atajos de teclado para captura de póliza"
          className="absolute right-0 top-full mt-1.5 w-64 sm:w-72 max-w-[calc(100vw-3rem)] bg-white rounded-xl shadow-xl border border-slate-300 p-3 z-40 text-[11px] text-slate-700 space-y-1.5"
        >
          <div className="font-bold text-slate-900 pb-1 border-b border-slate-200 flex items-center justify-between">
            <span>Atajos Rápidos CONTPAQi</span>
            <IconButton
              ref={closeButtonRef}
              size="sm"
              variant="ghost"
              ariaLabel="Cerrar lista de atajos"
              onClick={() => {
                setShowShortcuts(false);
                requestAnimationFrame(() => shortcutsButtonRef.current?.focus());
              }}
              className="min-h-0! min-w-0! w-6! h-6! text-slate-600 hover:text-slate-900"
              icon={<X className="w-3.5 h-3.5" aria-hidden="true" />}
            />
          </div>
          <ul className="space-y-1 font-mono text-[11px]">
            <li><Kbd>Tab / Enter</Kbd> Avanzar celda</li>
            <li><Kbd>Insert</Kbd> Agregar partida</li>
            <li><Kbd>&quot; / F3</Kbd> Copiar renglón superior</li>
            <li><Kbd>= / Espacio</Kbd> Auto-cuadrar diferencia</li>
            {!editingPolizaId && (
              <li><Kbd>Alt+1..3</Kbd> Plantillas rápidas</li>
            )}
            <li><Kbd>F4</Kbd> Desglosar IVA 16%</li>
            <li><Kbd>F2</Kbd> Abrir catálogo de cuentas</li>
            <li><Kbd>Ctrl+Enter</Kbd> Guardar y aplicar</li>
          </ul>
        </div>
      )}
    </div>
  );
}
