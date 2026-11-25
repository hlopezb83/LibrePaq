import { Building2, CreditCard } from 'lucide-react';
import { REGIMENES_FISCALES_SAT } from '../../shared/sat-constants';
import { RadioCard } from '../ui';

interface WizardPersonTypeSelectorProps {
  personType: 'MORAL' | 'FISICA';
  onSelectPersonType: (type: 'MORAL' | 'FISICA', defaultRegimen: string) => void;
}

export function WizardPersonTypeSelector({
  personType,
  onSelectPersonType
}: WizardPersonTypeSelectorProps) {
  return (
    <div>
      <span
        id="wizard-person-type-label"
        className="block text-xs font-bold text-slate-700 mb-1.5 uppercase tracking-wider"
      >
        Tipo de Contribuyente SAT
      </span>
      <div
        role="radiogroup"
        aria-labelledby="wizard-person-type-label"
        className="grid grid-cols-1 sm:grid-cols-2 gap-2.5"
      >
        <RadioCard
          name="wizard-person-type"
          value="MORAL"
          checked={personType === 'MORAL'}
          onChange={() =>
            onSelectPersonType(
              'MORAL',
              REGIMENES_FISCALES_SAT[0] ?? '601 - General de Ley Personas Morales'
            )
          }
          label={
            <span className="inline-flex items-center gap-1.5">
              <Building2
                className={`w-4 h-4 shrink-0 ${
                  personType === 'MORAL' ? 'text-blue-700' : 'text-slate-500'
                }`}
                aria-hidden="true"
              />
              <span>Persona Moral</span>
            </span>
          }
          description="Empresas S.A., S.A.P.I., S. de R.L. (RFC 12)"
        />

        <RadioCard
          name="wizard-person-type"
          value="FISICA"
          checked={personType === 'FISICA'}
          onChange={() =>
            onSelectPersonType(
              'FISICA',
              '612 - Personas Físicas con Actividades Empresariales y Profesionales'
            )
          }
          label={
            <span className="inline-flex items-center gap-1.5">
              <CreditCard
                className={`w-4 h-4 shrink-0 ${
                  personType === 'FISICA' ? 'text-blue-700' : 'text-slate-500'
                }`}
                aria-hidden="true"
              />
              <span>Persona Física</span>
            </span>
          }
          description="Honorarios, RESICO, Actividad Emp. (RFC 13)"
        />
      </div>
    </div>
  );
}
