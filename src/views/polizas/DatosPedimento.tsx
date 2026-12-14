import { DollarSign, FileText } from 'lucide-react';
import { FormField, Input, Select, StatusBadge } from '../../components/ui';
import type { useEditorPedimento } from './PedimentoEditorModal';

type Estado = ReturnType<typeof useEditorPedimento>;

type Props = {
  estado: Estado;
};

export function DatosPedimento({
  estado
}: Props) {
  const {
    f
  } = estado;
  return (
    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-bold text-slate-800 flex items-center gap-1.5">
          <FileText className="w-4 h-4 text-blue-600" aria-hidden="true" />
          <span>1. Identificación y Formato Oficial del Pedimento (15 dígitos: 2+2+4+7)</span>
        </div>
        <StatusBadge tone="blue" shape="tag" className="text-[11px] px-2">
          {(f.ano || '--').padStart(2, '0')} {(f.aduana || '--').padStart(2, '0')}{' '}
          {(f.patente || '----').padStart(4, '0')} {(f.consecutivo || '-------').padStart(7, '0')}
        </StatusBadge>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono">
        <FormField htmlFor="ped-ano" label="Año (2)" required>
          <Input
            id="ped-ano" size="sm" type="text" autoFocus required minLength={2} maxLength={2}
            inputMode="numeric" pattern="[0-9]{2}" value={f.ano}
            onChange={(e) => f.setAno(e.target.value.replace(/\D/g, '').slice(0, 2))}
            placeholder="26" className="tabular-nums"
          />
        </FormField>
        <FormField htmlFor="ped-aduana" label="Aduana (2)" required>
          <Input
            id="ped-aduana" size="sm" type="text" required minLength={2} maxLength={2}
            inputMode="numeric" pattern="[0-9]{2}" value={f.aduana}
            onChange={(e) => f.setAduana(e.target.value.replace(/\D/g, '').slice(0, 2))}
            placeholder="Ej. 24" className="tabular-nums"
          />
        </FormField>
        <FormField htmlFor="ped-patente" label="Patente (4)" required>
          <Input
            id="ped-patente" size="sm" type="text" required minLength={4} maxLength={4}
            inputMode="numeric" pattern="[0-9]{4}" value={f.patente}
            onChange={(e) => f.setPatente(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="Ej. 3820" className="tabular-nums"
          />
        </FormField>
        <FormField htmlFor="ped-consecutivo" label="Consecutivo (7)" required className="sm:col-span-2">
          <Input
            id="ped-consecutivo" size="sm" type="text" required minLength={7} maxLength={7}
            inputMode="numeric" pattern="[0-9]{7}" value={f.consecutivo}
            onChange={(e) => f.setConsecutivo(e.target.value.replace(/\D/g, '').slice(0, 7))}
            placeholder="Ej. 4001234" className="tabular-nums"
          />
        </FormField>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <FormField htmlFor="ped-clave" label="Clave de Pedimento">
          <Select
            id="ped-clave" size="sm" value={f.clave}
            onChange={(e) => f.setClave(e.target.value as 'A1' | 'IN' | 'AF')}
            className="font-semibold"
          >
            <option value="A1">A1 - Importación Definitiva</option>
            <option value="IN">IN - Temporal para Elaboración / IMMEX</option>
            <option value="AF">AF - Importación Activo Fijo</option>
          </Select>
        </FormField>
        <FormField htmlFor="ped-fecha" label="Fecha de Pago">
          <Input
            id="ped-fecha" size="sm" type="date" value={f.fecha}
            onChange={(e) => f.setFecha(e.target.value)}
            className="font-mono tabular-nums"
          />
        </FormField>
        <div>
          <span className="block text-xs font-semibold text-slate-700 mb-1">Tipo Cambio DOF</span>
          <div className="flex items-center gap-1 font-mono tabular-nums text-slate-800 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-100/60">
            <DollarSign className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
            <span>${f.tcSugerido.toFixed(4)} MXN</span>
          </div>
        </div>
      </div>
    </div>
  );
}
