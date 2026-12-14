import { AlertTriangle } from 'lucide-react';
import { AlertBanner, Button, FormField, Input, ModalShell } from '../../components/ui';
import type { usePanelRespaldos } from './AjustesRespaldosTab';

type Estado = ReturnType<typeof usePanelRespaldos>;

type Props = {
  estado: Estado;
};

export function ConfirmacionRestauracion({
  estado
}: Props) {
  const {
    activeCompany, isRestoringBackup, pendingRestore, confirmRestoreBackup,
    cancelRestoreBackup, canRestoreBackup, restoreDialogRef, confirmRfcText,
    setConfirmRfcText, isRfcMismatch, isRfcConfirmMatched
  } = estado;
  return (
    <>
      <ModalShell
        dialogRef={restoreDialogRef}
        isOpen={Boolean(pendingRestore)}
        onClose={cancelRestoreBackup}
        busy={isRestoringBackup}
        role="alertdialog"
        maxWidth="lg"
        icon={<AlertTriangle className="w-5 h-5" aria-hidden="true" />}
        iconTone={isRfcMismatch ? 'red' : 'amber'}
        titleId="confirm-restore-backup-title"
        title="Confirmar restauración de respaldo"
        subtitle={
          pendingRestore ? (
            <>
              Archivo de <strong className="text-slate-900">{pendingRestore.backupName}</strong> (
              <span className="font-mono font-semibold">{pendingRestore.backupRfc}</span>)
            </>
          ) : undefined
        }
        closeLabel="Cerrar confirmación de restauración"
        bodyClassName="space-y-4 text-xs"
        footer={
          <>
            <Button
              variant="secondary"
              autoFocus
              disabled={isRestoringBackup}
              onClick={cancelRestoreBackup}
            >
              Cancelar
            </Button>
            <Button
              variant={isRfcMismatch ? 'danger' : 'primary'}
              disabled={isRestoringBackup || !canRestoreBackup || !isRfcConfirmMatched}
              loading={isRestoringBackup}
              onClick={confirmRestoreBackup}
            >
              {isRestoringBackup ? 'Restaurando empresa...' : 'Confirmar y restaurar respaldo'}
            </Button>
          </>
        }
      >
        {pendingRestore && (
          <>
            {isRfcMismatch && (
              <AlertBanner
                tone="danger"
                title="Alerta: El RFC del respaldo no coincide con la empresa activa"
              >
                <p className="mt-0.5">
                  Respaldo: <span className="font-mono font-bold">{pendingRestore.backupRfc}</span> · Empresa activa:{' '}
                  <span className="font-mono font-bold">{activeCompany.rfc}</span>. Se restaurará la empresa destino indicada en el respaldo.
                </p>
                <div className="mt-2.5">
                  <FormField
                    htmlFor="confirm-restore-rfc-input"
                    label={`Para continuar, escribe el RFC del respaldo (${pendingRestore.backupRfc}):`}
                  >
                    <Input
                      id="confirm-restore-rfc-input"
                      name="confirmRestoreRfc"
                      size="sm"
                      type="text"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      aria-invalid={confirmRfcText.trim().length > 0 && !isRfcConfirmMatched ? true : undefined}
                      value={confirmRfcText}
                      onChange={(e) => setConfirmRfcText(e.target.value.toUpperCase())}
                      placeholder={pendingRestore.backupRfc}
                      className="font-mono uppercase border-red-300 focus-visible:border-red-600 focus-visible:ring-red-600/20"
                    />
                  </FormField>
                </div>
              </AlertBanner>
            )}

            <p className="text-slate-700 leading-relaxed">
              Se cargarán <strong className="font-mono tabular-nums">{pendingRestore.polCount} pólizas</strong> y{' '}
              <strong className="font-mono tabular-nums">{pendingRestore.accCount} cuentas</strong>. Los registros actuales de esa empresa serán reemplazados por el estado del respaldo.
            </p>
          </>
        )}
      </ModalShell>
    </>
  );
}
