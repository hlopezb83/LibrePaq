import { Layers, UserCheck } from 'lucide-react';
import { Button, SectionCard, StatusBadge } from '../../components/ui';
import { usePersonal605Mode } from '../../lib/regime-605-mode';
import type { Company } from '../../shared/types';
import { c1 } from '../../components/ui/cls';

export function AjustesMode605Card({ company }: { company?: Company | null }) {
  const { isRegimen605, isPersonal605Active, forceFullErp, setForceFullErp } = usePersonal605Mode(company);
  if (!isRegimen605) return null;

  return (
    <SectionCard
      title="Modo de Operación — Régimen 605 (Sueldos y Salarios)"
      subtitle={
        isPersonal605Active
          ? 'Actualmente estás en Modo Asalariado (Nómina, Deducciones Personales y Declaración Anual) sin módulos contables.'
          : 'Modo ERP Completo activo: Pólizas, Catálogo de Cuentas y Bancos están visibles.'
      }
      icon={<UserCheck className="w-4 h-4" aria-hidden="true" />}
      badge={
        <StatusBadge tone={isPersonal605Active ? 'emerald' : 'blue'}>
          {isPersonal605Active ? 'Modo Asalariado 605' : 'ERP Completo'}
        </StatusBadge>
      }
      actions={
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setForceFullErp(!forceFullErp)}
          leftIcon={<Layers className="w-3.5 h-3.5" aria-hidden="true" />}
        >
          {isPersonal605Active ? 'Habilitar modo ERP contable completo' : 'Volver a Modo Asalariado 605'}
        </Button>
      }
    >
      <p className={c1}>
        {isPersonal605Active
          ? 'Tu información contable previa se conserva intacta. Puedes alternar a ERP Completo cuando necesites revisar pólizas o cuentas.'
          : 'Puedes regresar al Modo Asalariado (605) en cualquier momento para ver únicamente Nómina, Deducciones y Declaración Anual.'}
      </p>
    </SectionCard>
  );
}
