import { useRef } from 'react';
import { useContpaqMigrationWizard } from './useContpaqMigrationWizard';
import { DialogoMigracion } from './DialogoMigracion';

interface ContpaqMigrationWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
  companyId: string;
  companyName: string;
  currentYear: number;
  currentPeriod: number;
}

export function useDialogoMigracion({
  isOpen,
  onClose,
  companyId,
  companyName,
  currentYear,
  currentPeriod
}: ContpaqMigrationWizardModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const w = useContpaqMigrationWizard({ isOpen, companyId, currentYear, currentPeriod });

  const handleClose = () => {
    if (w.isImportingCatalog || w.isImportingPolizas) return;
    w.resetWizard();
    onClose();
  };

  const pendingPolizas = w.polizaPreview
    ? w.polizaPreview.polizas.filter((p) => p.canImport && !w.importedPolizaKeys.has(p.key))
    : [];

  return {
    isOpen, companyName, currentYear, currentPeriod, dialogRef, w, handleClose,
    pendingPolizas
  };
}

export function ContpaqMigrationWizardModal(props: ContpaqMigrationWizardModalProps) {
  const estado = useDialogoMigracion(props);
  return <DialogoMigracion {...estado} />;
}
