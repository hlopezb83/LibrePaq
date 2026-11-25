import { useState } from 'react';
import { AlertTriangle, ArrowLeft, ShieldCheck } from 'lucide-react';
import type { Company } from '../../shared/types';
import { Button, Checkbox } from '../ui';

interface CommandPaletteCompanyConfirmProps {
  activeCompany: Company | null;
  targetCompany: Company;
  onCancel: () => void;
  onConfirm: () => void;
}

export function CommandPaletteCompanyConfirm({
  activeCompany,
  targetCompany,
  onCancel,
  onConfirm
}: CommandPaletteCompanyConfirmProps) {
  const [confirmed, setConfirmed] = useState(false);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
        {activeCompany && (
          <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-700 space-y-0.5">
            <span className="text-[10px] font-bold uppercase text-slate-300 block">
              Empresa Actual
            </span>
            <span className="font-bold text-slate-100 block truncate">{activeCompany.name}</span>
            <span className="font-mono text-[11px] text-slate-300 block">
              RFC: {activeCompany.rfc}
            </span>
          </div>
        )}
        <div className="p-3 rounded-xl bg-blue-950/60 border-2 border-blue-500 space-y-0.5">
          <span className="text-[10px] font-bold uppercase text-blue-200 block">
            Empresa Destino
          </span>
          <span className="font-bold text-white block truncate">{targetCompany.name}</span>
          <span className="font-mono text-[11px] font-bold text-cyan-200 block">
            RFC: {targetCompany.rfc}
          </span>
        </div>
      </div>

      <div className="p-3 rounded-xl bg-amber-950/50 border border-amber-700/80 text-xs text-amber-100">
        <Checkbox
          id="cmd-switch-rfc-confirm"
          autoFocus
          checked={confirmed}
          onChange={setConfirmed}
          label={
            <span className="font-semibold leading-snug text-amber-100">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-300 inline mr-1 -mt-0.5" aria-hidden="true" />
              Confirmo que deseo cambiar la sesión contable al RFC{' '}
              <strong className="font-mono text-cyan-200">{targetCompany.rfc}</strong>.
            </span>
          }
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
        <Button
          variant="secondary"
          leftIcon={<ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />}
          onClick={onCancel}
          className="dark-focus-ring bg-slate-800! hover:bg-slate-700! text-slate-100! border-slate-700!"
        >
          Volver
        </Button>
        <Button
          variant="primary"
          disabled={!confirmed}
          title={!confirmed ? 'Marca la casilla de confirmación para habilitar el cambio' : undefined}
          leftIcon={<ShieldCheck className="w-4 h-4" aria-hidden="true" />}
          onClick={onConfirm}
          className="dark-focus-ring"
        >
          Confirmar y Cambiar Empresa
        </Button>
      </div>
    </div>
  );
}
