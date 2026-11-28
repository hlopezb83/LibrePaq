import { useEffect, useState } from 'react';
import { FormField, Input, Select } from '../../components/ui';
import { parseDecimalDraft, sanitizeDecimalInput } from '../../lib/decimal-input';
import type { Efos69BStatus } from '../../shared/types';
import type { DiotTipoOperacion } from '../../shared/types/ronda11.types';

export type PadronArt5Classification = 'GRAVADO' | 'EXENTO' | 'MIXTO' | '';

export interface PadronFiscalFieldsRowProps {
  isReadOnly: boolean;
  tpIvaRate: 16 | 8 | 0;
  setTpIvaRate: (val: 16 | 8 | 0) => void;
  tpRegionFronteriza: 'NORTE' | 'SUR';
  setTpRegionFronteriza: (val: 'NORTE' | 'SUR') => void;
  tpDeductiblePct: number;
  setTpDeductiblePct: (val: number) => void;
  tpArt5Classification: PadronArt5Classification;
  setTpArt5Classification: (val: PadronArt5Classification) => void;
  tpOperacion: DiotTipoOperacion;
  setTpOperacion: (val: DiotTipoOperacion) => void;
  tpEfos: Efos69BStatus;
  setTpEfos: (val: Efos69BStatus) => void;
}

export function PadronFiscalFieldsRow({
  isReadOnly,
  tpIvaRate,
  setTpIvaRate,
  tpRegionFronteriza,
  setTpRegionFronteriza,
  tpDeductiblePct,
  setTpDeductiblePct,
  tpArt5Classification,
  setTpArt5Classification,
  tpOperacion,
  setTpOperacion,
  tpEfos,
  setTpEfos
}: PadronFiscalFieldsRowProps) {
  const [deductibleDraft, setDeductibleDraft] = useState(String(tpDeductiblePct));

  useEffect(() => {
    if (parseDecimalDraft(deductibleDraft) !== tpDeductiblePct) {
      setDeductibleDraft(String(tpDeductiblePct));
    }
  }, [tpDeductiblePct]);

  return (
    <>
      <FormField label="Tasa IVA" htmlFor="tp-iva-rate">
        <Select
          id="tp-iva-rate"
          size="sm"
          disabled={isReadOnly}
          value={tpIvaRate}
          onChange={(e) => setTpIvaRate(Number(e.target.value) as 16 | 8 | 0)}
          className="font-mono"
        >
          <option value={16}>16%</option>
          <option value={8}>8% Frontera</option>
          <option value={0}>0%</option>
        </Select>
      </FormField>

      {tpIvaRate === 8 && (
        <FormField label="Región Fronteriza" htmlFor="tp-region-fronteriza">
          <Select
            id="tp-region-fronteriza"
            size="sm"
            disabled={isReadOnly}
            value={tpRegionFronteriza}
            onChange={(e) => setTpRegionFronteriza(e.target.value as 'NORTE' | 'SUR')}
          >
            <option value="NORTE">Norte (Decreto)</option>
            <option value="SUR">Sur (Decreto)</option>
          </Select>
        </FormField>
      )}

      <FormField label="% Deducible" htmlFor="tp-deductible-pct">
        <Input
          id="tp-deductible-pct"
          size="sm"
          type="text"
          inputMode="decimal"
          disabled={isReadOnly}
          value={deductibleDraft}
          onChange={(e) => {
            const cleaned = sanitizeDecimalInput(e.target.value, 2);
            setDeductibleDraft(cleaned);
            setTpDeductiblePct(Math.max(0, Math.min(100, parseDecimalDraft(cleaned, 2))));
          }}
          onBlur={() => {
            const clamped = Math.max(0, Math.min(100, parseDecimalDraft(deductibleDraft, 2)));
            setTpDeductiblePct(clamped);
            setDeductibleDraft(String(clamped));
          }}
          className="font-mono tabular-nums text-right"
        />
      </FormField>

      <FormField label="Dest. IVA Art. 5-V" htmlFor="tp-art5-iva">
        <Select
          id="tp-art5-iva"
          size="sm"
          disabled={isReadOnly}
          value={tpArt5Classification}
          onChange={(e) => setTpArt5Classification(e.target.value as PadronArt5Classification)}
          title="Clasificación predeterminada para acreditamiento Art. 5 fracc. V LIVA cuando hay actos exentos"
        >
          <option value="">Automático (según actos)</option>
          <option value="GRAVADO">GRAVADO (100% acreditable)</option>
          <option value="EXENTO">EXENTO (0% acreditable)</option>
          <option value="MIXTO">MIXTO (Prorrateo Art. 5-V)</option>
        </Select>
      </FormField>

      <FormField label="Op. DIOT" htmlFor="tp-operacion-diot">
        <Select
          id="tp-operacion-diot"
          size="sm"
          disabled={isReadOnly}
          value={tpOperacion}
          onChange={(e) => setTpOperacion(e.target.value as DiotTipoOperacion)}
          className="font-mono"
        >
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
        <Select
          id="tp-efos"
          size="sm"
          disabled={isReadOnly}
          value={tpEfos}
          onChange={(e) => setTpEfos(e.target.value as Efos69BStatus)}
        >
          <option value="LIMPIO">Limpio</option>
          <option value="PRESUNTO_EFOS">Presunto</option>
          <option value="DEFINITIVO_EFOS">Definitivo</option>
          <option value="DESVIRTUADO">Desvirtuado</option>
        </Select>
      </FormField>
    </>
  );
}
