import { Plus, Save } from 'lucide-react';
import { AlertBanner, Button, FormField, Select, StatusBadge } from '../../components/ui';
import type { DiotTipoOperacion } from '../../shared/types/fiscal-annual.types';
import type { AccountWithBalance, Efos69BStatus, ThirdPartyRecord } from '../../shared/types';
import { PadronFiscalFieldsRow, type PadronArt5Classification } from './PadronFiscalFieldsRow';
import { PadronIdentificacion } from './PadronIdentificacion';
import { PadronCuentas } from './PadronCuentas';

export interface PadronProveedoresFormProps {
  isReadOnly: boolean;
  isEditing: boolean;
  isPending: boolean;
  affectableAccounts: AccountWithBalance[];
  tpRfc: string;
  onRfcChange: (val: string) => void;
  tpRfcRes: {
    isValidFormat: boolean;
    isValidCheckDigit: boolean;
    expectedCheckDigit?: string | null;
    expectedRfc?: string | null;
  } | null;
  tpNombre: string;
  setTpNombre: (val: string) => void;
  tpRol: ThirdPartyRecord['rol'];
  setTpRol: (val: ThirdPartyRecord['rol']) => void;
  tpTipoTercero: '04' | '05' | '15';
  setTpTipoTercero: (val: '04' | '05' | '15') => void;
  tpIdFiscal: string;
  setTpIdFiscal: (val: string) => void;
  tpPais: string;
  setTpPais: (val: string) => void;
  tpJurisdiccionFiscal: string;
  setTpJurisdiccionFiscal: (val: string) => void;
  tpContrapartidaAcc: string;
  setTpContrapartidaAcc: (val: string) => void;
  tpExpenseAcc: string;
  setTpExpenseAcc: (val: string) => void;
  tpIvaRate: 16 | 8 | 0;
  setTpIvaRate: (val: 16 | 8 | 0) => void;
  tpRegionFronteriza: 'NORTE' | 'SUR';
  setTpRegionFronteriza: (val: 'NORTE' | 'SUR') => void;
  tpDeductiblePct: number;
  setTpDeductiblePct: (val: number) => void;
  tpArt5Classification?: PadronArt5Classification;
  setTpArt5Classification?: (val: PadronArt5Classification) => void;
  tpOperacion: DiotTipoOperacion;
  setTpOperacion: (val: DiotTipoOperacion) => void;
  tpEfos: Efos69BStatus;
  setTpEfos: (val: Efos69BStatus) => void;
  onSubmit: () => void;
  onReset: () => void;
}

export function PadronProveedoresForm({
  isReadOnly, isEditing, isPending, affectableAccounts, tpRfc, onRfcChange, tpRfcRes,
  tpNombre, setTpNombre, tpRol, setTpRol, tpTipoTercero, setTpTipoTercero,
  tpIdFiscal, setTpIdFiscal, tpPais, setTpPais, tpJurisdiccionFiscal, setTpJurisdiccionFiscal,
  tpContrapartidaAcc, setTpContrapartidaAcc, tpExpenseAcc, setTpExpenseAcc,
  tpIvaRate, setTpIvaRate, tpRegionFronteriza, setTpRegionFronteriza,
  tpDeductiblePct, setTpDeductiblePct, tpArt5Classification = '', setTpArt5Classification = () => undefined,
  tpOperacion, setTpOperacion, tpEfos, setTpEfos,
  onSubmit, onReset
}: PadronProveedoresFormProps) {
  const selectedExpenseAccountId = affectableAccounts.find((acc) => acc.code === tpExpenseAcc)?.id ?? '';
  const selectedContrapartidaId = affectableAccounts.find((acc) => acc.code === tpContrapartidaAcc)?.id ?? '';
  const rfcError =
    tpRfc.trim().length > 0 && tpRfcRes && !tpRfcRes.isValidFormat
      ? 'Formato de RFC inválido (12 caracteres PM o 13 PF).'
      : undefined;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!isReadOnly && !rfcError) onSubmit();
      }}
      className="bg-slate-50 p-3.5 rounded-xl border border-slate-200 space-y-3"
    >
      {isEditing && (
        <AlertBanner
          tone="blue"
          liveMode="status"
          className="py-2! rounded-xl!"
          action={
            <Button type="button" size="sm" variant="ghost" onClick={onReset} className="text-blue-800 hover:bg-blue-100">
              Cancelar edición
            </Button>
          }
        >
          <span className="inline-flex items-center gap-1.5 font-bold">
            <StatusBadge tone="blue">Editando RFC</StatusBadge>
            <span className="font-mono">{tpRfc}</span>
          </span>
        </AlertBanner>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-8 gap-3">
        <PadronIdentificacion
          isReadOnly={isReadOnly} tpRfc={tpRfc} onRfcChange={onRfcChange} tpRfcRes={tpRfcRes} tpNombre={tpNombre}
          setTpNombre={setTpNombre} tpRol={tpRol} setTpRol={setTpRol} tpTipoTercero={tpTipoTercero}
          setTpTipoTercero={setTpTipoTercero} tpIdFiscal={tpIdFiscal} setTpIdFiscal={setTpIdFiscal} tpPais={tpPais}
          setTpPais={setTpPais} tpJurisdiccionFiscal={tpJurisdiccionFiscal}
          setTpJurisdiccionFiscal={setTpJurisdiccionFiscal} rfcError={rfcError}
        />

        <PadronCuentas
          isReadOnly={isReadOnly} affectableAccounts={affectableAccounts} tpRol={tpRol}
          setTpContrapartidaAcc={setTpContrapartidaAcc} setTpExpenseAcc={setTpExpenseAcc}
          selectedExpenseAccountId={selectedExpenseAccountId} selectedContrapartidaId={selectedContrapartidaId}
        />

        <PadronFiscalFieldsRow
          isReadOnly={isReadOnly}
          tpIvaRate={tpIvaRate}
          setTpIvaRate={setTpIvaRate}
          tpRegionFronteriza={tpRegionFronteriza}
          setTpRegionFronteriza={setTpRegionFronteriza}
          tpDeductiblePct={tpDeductiblePct}
          setTpDeductiblePct={setTpDeductiblePct}
          tpArt5Classification={tpArt5Classification}
          setTpArt5Classification={setTpArt5Classification}
        />

        <FormField label="Op. DIOT" htmlFor="tp-operacion-diot">
          <Select id="tp-operacion-diot" size="sm" disabled={isReadOnly} value={tpOperacion} onChange={(e) => setTpOperacion(e.target.value as DiotTipoOperacion)} className="font-mono">
            <option value="02">02 Enajenación de bienes</option>
            <option value="03">03 Serv. Prof.</option>
            <option value="06">06 Arrend.</option>
            <option value="07">07 Imp. Bienes</option>
            <option value="08">08 Imp. Servicios</option>
            <option value="85">85 Otros</option>
            <option value="87">87 Global (Tercero 15)</option>
          </Select>
        </FormField>

        <FormField label="Lista 69-B" htmlFor="tp-efos">
          <Select id="tp-efos" size="sm" disabled={isReadOnly} value={tpEfos} onChange={(e) => setTpEfos(e.target.value as Efos69BStatus)}>
            <option value="LIMPIO">Limpio</option>
            <option value="PRESUNTO_EFOS">Presunto</option>
            <option value="DEFINITIVO_EFOS">Definitivo</option>
            <option value="DESVIRTUADO">Desvirtuado</option>
          </Select>
        </FormField>

        <div className="lg:col-span-2 flex items-end justify-end gap-2">
          {(tpRfc || tpNombre) && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isReadOnly || isPending}
              onClick={onReset}
              title="Limpiar formulario"
            >
              Limpiar
            </Button>
          )}
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={isPending}
            disabled={isReadOnly || Boolean(rfcError)}
            title={
              isReadOnly
                ? 'Modo solo lectura'
                : rfcError
                  ? rfcError
                  : isEditing
                    ? 'Actualizar datos del tercero'
                    : 'Guardar nuevo tercero en el padrón'
            }
            leftIcon={
              isEditing
                ? <Save className="w-3.5 h-3.5" aria-hidden="true" />
                : <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            }
          >
            <span>{isPending ? (isEditing ? 'Actualizando...' : 'Guardando...') : isEditing ? 'Actualizar' : 'Guardar'}</span>
          </Button>
        </div>
      </div>
    </form>
  );
}
