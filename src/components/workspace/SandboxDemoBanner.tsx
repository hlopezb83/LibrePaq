import { useEffect, useRef, useState } from 'react';
import { FlaskConical, Plus, Trash2 } from 'lucide-react';
import type { Company } from '../../shared/types';
import { AlertBanner, Button, InlineConfirm, StatusBadge } from '../ui';
import { useSandboxDemoActions } from './useWorkspaceActions';

interface SandboxDemoBannerProps {
  company: Company;
  onOpenNewCompanyWizard: () => void;
  onDemoDeleted: () => void;
}

export function SandboxDemoBanner({
  company,
  onOpenNewCompanyWizard,
  onDemoDeleted
}: SandboxDemoBannerProps) {
  const { isDeleting, handleDeleteDemo } = useSandboxDemoActions(company.id, onDemoDeleted);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteBtnRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingRef = useRef(false);

  useEffect(() => {
    if (confirmDelete) {
      wasConfirmingRef.current = true;
    } else if (wasConfirmingRef.current) {
      wasConfirmingRef.current = false;
      requestAnimationFrame(() => deleteBtnRef.current?.focus());
    }
  }, [confirmDelete]);

  return (
    <aside aria-label="Aviso de Empresa Ejemplo" className="mb-4 no-print">
      <AlertBanner
        tone="warning"
        variant="card"
        liveMode="none"
        icon={<FlaskConical className="w-4 h-4" aria-hidden="true" />}
        title={
          <span className="inline-flex flex-wrap items-center gap-2">
            <StatusBadge tone="amber" shape="tag">
              Empresa Ejemplo
            </StatusBadge>
            <span>Estás explorando una Empresa Ejemplo con pólizas y CFDIs de prueba.</span>
          </span>
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
              onClick={onOpenNewCompanyWizard}
            >
              Crear Mi Empresa Real
            </Button>

            {confirmDelete ? (
              <InlineConfirm
                message="¿Eliminar Empresa Ejemplo?"
                confirmLabel={isDeleting ? 'Eliminando...' : 'Sí, eliminar'}
                cancelLabel="Cancelar"
                tone="danger"
                busy={isDeleting}
                ariaLabel="Confirmar eliminación de Empresa Ejemplo"
                onCancel={() => setConfirmDelete(false)}
                onConfirm={() => void handleDeleteDemo()}
              />
            ) : (
              <Button
                ref={deleteBtnRef}
                variant="danger-outline"
                size="sm"
                disabled={isDeleting}
                leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                onClick={() => setConfirmDelete(true)}
              >
                Borrar Ejemplo
              </Button>
            )}
          </div>
        }
      >
        <p className="text-[11px] text-amber-900 mt-0.5">
          Inspecciona Pólizas, Balanza Anexo 24, Bóveda CFDI y Cédula Día 17 sin afectar tu contabilidad real.
        </p>
      </AlertBanner>
    </aside>
  );
}
