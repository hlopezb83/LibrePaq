import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { Button, FormField, Input } from '../../components/ui';
import { c38 } from '../../components/ui/cls';

interface AdminCompanyDeleteZoneProps {
  companyId: string;
  companyName?: string;
  companyRfc: string;
  isDeleting: boolean;
  onDeleteCompany: (companyId: string) => Promise<void> | void;
  onDeleted: () => void;
}

export function AdminCompanyDeleteZone({
  companyId,
  companyName,
  companyRfc,
  isDeleting,
  onDeleteCompany,
  onDeleted
}: AdminCompanyDeleteZoneProps) {
  const [confirmRfc, setConfirmRfc] = useState('');
  const [showDeleteZone, setShowDeleteZone] = useState(false);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setConfirmRfc('');
    setShowDeleteZone(false);
  }, [companyId]);

  const closeDeleteZone = () => {
    if (isDeleting) return;
    setShowDeleteZone(false);
    setConfirmRfc('');
    requestAnimationFrame(() => deleteTriggerRef.current?.focus());
  };

  const isRfcMatch = confirmRfc.trim().toUpperCase() === companyRfc.toUpperCase();

  const handleDelete = async () => {
    if (!isRfcMatch || isDeleting) return;
    try {
      await onDeleteCompany(companyId);
      onDeleted();
    } catch {
      /* toast handled in mutation onError */
    }
  };

  return (
    <section aria-labelledby="danger-zone-title" className="p-4 rounded-xl border border-red-200 bg-red-50/60 space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
        <div>
          <h3 id="danger-zone-title" className="font-bold text-red-900 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 text-red-700" aria-hidden="true" />
            Zona Peligrosa — Baja Definitiva de Empresa
          </h3>
          <p className="text-red-800 mt-0.5">
            Elimina permanentemente la empresa, pólizas, cuentas, CFDIs y conciliaciones.
          </p>
        </div>
        {!showDeleteZone && (
          <Button
            ref={deleteTriggerRef}
            variant="danger-outline"
            size="sm"
            onClick={() => setShowDeleteZone(true)}
            leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
          >
            Depurar / Eliminar Empresa
          </Button>
        )}
      </div>
      {showDeleteZone && (
        <div
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="danger-zone-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !isDeleting) {
              e.stopPropagation();
              closeDeleteZone();
            }
          }}
          className="p-3 rounded-lg bg-white border border-red-200 space-y-2.5 text-xs"
        >
          <FormField
            htmlFor="confirm-delete-rfc"
            label={
              <>
                Escribe el RFC exacto <span className="font-mono font-bold text-red-700">{companyRfc}</span>{' '}
                {companyName ? (
                  <>
                    para eliminar definitivamente <span className={c38}>{companyName}</span>:
                  </>
                ) : (
                  'para confirmar:'
                )}
              </>
            }
          >
            <Input
              id="confirm-delete-rfc"
              name="confirmDeleteRfc"
              type="text"
              size="sm"
              disabled={isDeleting}
              value={confirmRfc}
              onChange={(e) => setConfirmRfc(e.target.value)}
              placeholder={companyRfc}
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
            />
          </FormField>
          <div className="flex items-center justify-end gap-2">
            <Button
              variant="secondary"
              size="sm"
              autoFocus
              disabled={isDeleting}
              onClick={closeDeleteZone}
            >
              Cancelar
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={!isRfcMatch || isDeleting}
              loading={isDeleting}
              title={
                isDeleting
                  ? 'Eliminando empresa y registros...'
                  : !isRfcMatch
                    ? 'Escribe el RFC exacto para habilitar la baja'
                    : undefined
              }
              onClick={() => void handleDelete()}
            >
              {isDeleting ? 'Eliminando...' : 'Confirmar Eliminación'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
