import { BookOpen, CreditCard, FileSpreadsheet } from 'lucide-react';
import { Checkbox, RadioCard, StatusBadge } from '../ui';

interface WizardStep2CatalogProps {
  catalogPreset: 'SAT_STANDARD' | 'RESICO_SIMPLIFIED' | 'CUSTOM';
  setCatalogPreset: (preset: 'SAT_STANDARD' | 'RESICO_SIMPLIFIED' | 'CUSTOM') => void;
  replaceBaseCatalog?: boolean;
  setReplaceBaseCatalog?: (replace: boolean) => void;
}

export function WizardStep2Catalog({
  catalogPreset,
  setCatalogPreset,
  replaceBaseCatalog = false,
  setReplaceBaseCatalog
}: WizardStep2CatalogProps) {
  return (
    <fieldset className="space-y-3.5">
      <legend className="text-xs text-slate-600 mb-1">
        Selecciona la estructura del catálogo de cuentas que mejor se adapte al régimen y giro del contribuyente:
      </legend>

      <RadioCard
        id="preset-sat-standard"
        name="catalogPreset"
        value="SAT_STANDARD"
        checked={catalogPreset === 'SAT_STANDARD'}
        onChange={() => setCatalogPreset('SAT_STANDARD')}
        label={
          <span className="inline-flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-blue-100 text-blue-800 inline-flex items-center justify-center shrink-0">
              <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <span>Catálogo General SAT Anexo 24</span>
          </span>
        }
        badge={
          <StatusBadge tone="blue" shape="tag">
            Recomendado
          </StatusBadge>
        }
        description="54 cuentas prediseñadas en 3 niveles con agrupadores oficiales listos para Balanza XML."
      />

      <RadioCard
        id="preset-resico"
        name="catalogPreset"
        value="RESICO_SIMPLIFIED"
        checked={catalogPreset === 'RESICO_SIMPLIFIED'}
        onChange={() => setCatalogPreset('RESICO_SIMPLIFIED')}
        label={
          <span className="inline-flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 inline-flex items-center justify-center shrink-0">
              <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <span>Catálogo Simplificado RESICO / Servicios</span>
          </span>
        }
        description="Especializado para flujo de efectivo, retenciones de ISR 1.25% e IVA 2/3."
      />

      <div className="space-y-2">
        <RadioCard
          id="preset-custom"
          name="catalogPreset"
          value="CUSTOM"
          checked={catalogPreset === 'CUSTOM'}
          onChange={() => setCatalogPreset('CUSTOM')}
          label={
            <span className="inline-flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-slate-100 text-slate-700 inline-flex items-center justify-center shrink-0">
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <span>Migración CONTPAQi / Catálogo Propio (.CSV / .TXT / .XML)</span>
            </span>
          }
          description={
            <>
              Se iniciará con la estructura base; mientras no registres pólizas podrás usar{' '}
              <strong>Reemplazar catálogo base</strong> al importar desde Catálogo de Cuentas.
            </>
          }
        />

        {catalogPreset === 'CUSTOM' && (
          <div className="ml-3 sm:ml-6 p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-blue-950">
            {setReplaceBaseCatalog ? (
              <Checkbox
                id="wizard-replace-base-catalog"
                checked={replaceBaseCatalog}
                onChange={setReplaceBaseCatalog}
                label="Reemplazar catálogo base al importar archivo propio (empresa sin pólizas)"
              />
            ) : (
              <span className="font-medium">
                Opción <strong>Reemplazar catálogo base</strong> habilitada automáticamente mientras la empresa no tenga pólizas.
              </span>
            )}
          </div>
        )}
      </div>
    </fieldset>
  );
}
