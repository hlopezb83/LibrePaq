import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { FormField, Input, Select } from '../../components/ui';
import type { ThirdPartyRecord } from '../../shared/types';
import { PadronExtranjeroSubpanel } from './PadronExtranjeroSubpanel';
import type { PadronProveedoresFormProps } from './PadronProveedoresForm';
import { c35 } from '../../components/ui/cls';

type PadronIdentificacionProps = Pick<PadronProveedoresFormProps,
  'isReadOnly' | 'tpRfc' | 'onRfcChange' | 'tpRfcRes' | 'tpNombre' | 'setTpNombre' | 'tpRol' |
  'setTpRol' | 'tpTipoTercero' | 'setTpTipoTercero' | 'tpIdFiscal' | 'setTpIdFiscal' |
  'tpPais' | 'setTpPais' | 'tpJurisdiccionFiscal' | 'setTpJurisdiccionFiscal'
> & {
  rfcError: string | undefined;
};

export function PadronIdentificacion({
  isReadOnly, tpRfc, onRfcChange, tpRfcRes, tpNombre, setTpNombre, tpRol, setTpRol,
  tpTipoTercero, setTpTipoTercero, tpIdFiscal, setTpIdFiscal, tpPais, setTpPais,
  tpJurisdiccionFiscal, setTpJurisdiccionFiscal, rfcError
}: PadronIdentificacionProps) {
  return (
    <>
      <FormField
        label="RFC Proveedor / Cliente"
        htmlFor="tp-rfc"
        required
        error={rfcError}
        className="lg:col-span-2"
        labelExtra={
          <div className={c35}>
            {tpTipoTercero === '05' && tpRfc !== 'XEXX010101000' && (
              <button
                type="button"
                disabled={isReadOnly}
                onClick={() => onRfcChange('XEXX010101000')}
                className="text-[11px] font-bold text-blue-700 hover:text-blue-900 underline disabled:opacity-50 cursor-pointer"
              >
                Usar XEXX010101000
              </button>
            )}
            {tpRfcRes && tpRfcRes.isValidFormat && (
              <div className="flex items-center gap-1">
                {tpRfcRes.isValidCheckDigit ? (
                  <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-0.5">
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" aria-hidden="true" /> RFC válido
                  </span>
                ) : (
                  <span className="text-[11px] font-bold text-amber-800 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3 text-amber-600" aria-hidden="true" /> M11: {tpRfcRes.expectedCheckDigit}
                    {tpRfcRes.expectedRfc && (
                      <button
                        type="button"
                        disabled={isReadOnly}
                        onClick={() => onRfcChange(tpRfcRes.expectedRfc!)}
                        className="underline text-blue-700 hover:text-blue-900 disabled:opacity-50 cursor-pointer font-bold"
                      >
                        Corregir
                      </button>
                    )}
                  </span>
                )}
              </div>
            )}
          </div>
        }
      >
        <Input
          id="tp-rfc"
          name="rfc"
          size="sm"
          type="text"
          autoComplete="off"
          spellCheck={false}
          required
          disabled={isReadOnly}
          minLength={12}
          maxLength={13}
          value={tpRfc}
          onChange={(e) => onRfcChange(e.target.value)}
          placeholder="TLE180920K71"
          className="font-mono uppercase"
        />
      </FormField>

      <FormField label="Razón Social" htmlFor="tp-nombre" required className="lg:col-span-2">
        <Input
          id="tp-nombre"
          size="sm"
          type="text"
          required
          disabled={isReadOnly}
          value={tpNombre}
          onChange={(e) => setTpNombre(e.target.value)}
          placeholder="Transportes y Logística Empresarial SA de CV"
        />
      </FormField>

      <FormField label="Rol" htmlFor="tp-rol">
        <Select
          id="tp-rol"
          size="sm"
          disabled={isReadOnly}
          value={tpRol}
          onChange={(e) => setTpRol(e.target.value as ThirdPartyRecord['rol'])}
        >
          <option value="PROVEEDOR">Proveedor</option>
          <option value="CLIENTE">Cliente</option>
          <option value="AMBOS">Proveedor y Cliente</option>
        </Select>
      </FormField>

      <FormField label="Tipo Tercero DIOT" htmlFor="tp-tipo-tercero">
        <Select
          id="tp-tipo-tercero"
          size="sm"
          disabled={isReadOnly}
          value={tpTipoTercero}
          onChange={(e) => setTpTipoTercero(e.target.value as '04' | '05' | '15')}
        >
          <option value="04">04 Nacional</option>
          <option value="05">05 Extranjero</option>
          <option value="15">15 Global</option>
        </Select>
      </FormField>

      {tpTipoTercero === '05' && (
        <PadronExtranjeroSubpanel
          isReadOnly={isReadOnly}
          tpIdFiscal={tpIdFiscal}
          setTpIdFiscal={setTpIdFiscal}
          tpPais={tpPais}
          setTpPais={setTpPais}
          tpJurisdiccionFiscal={tpJurisdiccionFiscal}
          setTpJurisdiccionFiscal={setTpJurisdiccionFiscal}
        />
      )}
    </>
  );
}
