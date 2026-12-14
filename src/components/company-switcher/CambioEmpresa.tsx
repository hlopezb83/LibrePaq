import { Building2, FolderLock, Plus } from 'lucide-react';
import { CompanySwitchConfirmView } from './CompanySwitchConfirmView';
import { Button, Kbd, ModalShell } from '../ui';
import type { useCambioEmpresa } from './CompanySwitcherModal';
import { EmpresasDisponibles } from './EmpresasDisponibles';

export function CambioEmpresa(estado: ReturnType<typeof useCambioEmpresa>) {
  const {
    dialogRef, isOpen, onOpenNewCompanyWizard, canCreateNewCompany, pendingTargetCompany,
    setPendingTargetCompany, hasAcknowledged, setHasAcknowledged, activeCompany, handleClose,
    handleRequestClose, handleConfirmSwitch, currentTheme, targetTheme
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      deferClose={Boolean(pendingTargetCompany)}
      onClose={handleRequestClose}
      noPrint
      maxWidth="2xl"
      titleId="switcher-modal-title"
      closeLabel="Cerrar conmutador de empresa"
      icon={<Building2 className="w-5 h-5" aria-hidden="true" />}
      iconTone="blue"
      title="Conmutador de Empresa (Multi-RFC)"
      subtitle="Cierra la sesión contable en curso e inicia el espacio de trabajo de la entidad seleccionada."
      headerExtra={<Kbd size="sm" className="hidden sm:inline-flex">Ctrl+E</Kbd>}
      footerJustify={!canCreateNewCompany ? 'end' : 'between'}
      footer={
        !pendingTargetCompany ? (
          <>
            {canCreateNewCompany && (
              <Button
                variant="secondary"
                leftIcon={<Plus className="w-3.5 h-3.5" aria-hidden="true" />}
                onClick={() => {
                  handleClose();
                  onOpenNewCompanyWizard();
                }}
              >
                Nueva Empresa
              </Button>
            )}
            <Button variant="ghost" onClick={handleClose}>
              Cerrar (Esc)
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setPendingTargetCompany(null);
                setHasAcknowledged(false);
              }}
            >
              ← Volver a la Lista
            </Button>
            <Button
              variant="primary"
              data-confirm-switch="true"
              disabled={!hasAcknowledged}
              title={
                !hasAcknowledged
                  ? 'Marca la casilla de confirmación fiscal arriba para continuar'
                  : undefined
              }
              leftIcon={<FolderLock className="w-4 h-4" aria-hidden="true" />}
              onClick={handleConfirmSwitch}
            >
              Confirmar y Abrir Empresa
            </Button>
          </>
        )
      }
    >
      {!pendingTargetCompany ? (
        <EmpresasDisponibles {...estado} />
      ) : (
        targetTheme && (
          <CompanySwitchConfirmView
            activeCompany={activeCompany}
            pendingTargetCompany={pendingTargetCompany}
            currentTheme={currentTheme}
            targetTheme={targetTheme}
            hasAcknowledged={hasAcknowledged}
            setHasAcknowledged={setHasAcknowledged}
          />
        )
      )}
    </ModalShell>
  );
}
