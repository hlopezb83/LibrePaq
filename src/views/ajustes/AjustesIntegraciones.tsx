import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertBanner, Button, InlineConfirm, SectionCard, StatusBadge } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { setLibreCargaEnabled } from '../../lib/librecarga/configuracion';
import type { Company } from '../../shared/types';

export function AjustesIntegraciones({ company }: { company: Company }) {
  const [confirm, setConfirm] = useState(false);
  const enabled = company.libreCargaEnabled === true;
  const client = useQueryClient();
  const { user } = useAuth();
  const toggle = useMutation({
    mutationFn: (next: boolean) => setLibreCargaEnabled(company.id, next),
    onSuccess: async (next) => {
      setConfirm(false);
      const queryKey = ['companies', user?.id];
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData<Company[]>(
        queryKey,
        (rows) => rows?.map((row) => row.id === company.id ? { ...row, libreCargaEnabled: next } : row),
      );
      client.removeQueries({ queryKey: ['lc', company.id] });
      await client.invalidateQueries({ queryKey, exact: true });
    },
  });

  return (
    <SectionCard title='LibreCarga'>
      <div className='space-y-3 text-xs text-slate-700'>
        <div className='flex flex-wrap items-center gap-2'>
          <strong>{company.name} · {company.rfc}</strong>
          <StatusBadge tone={enabled ? 'emerald' : 'slate'}>
            {enabled ? 'Activada' : 'Desactivada'}
          </StatusBadge>
        </div>
        <p>
          {enabled
            ? 'Abre Integraciones → LibreCarga para vincular esta empresa, revisar las propuestas y configurar las cuentas.'
            : 'Activa el módulo para vincular esta empresa con LibreCarga. Recibir movimientos requiere un código de vinculación y el mismo RFC en ambos sistemas.'}
        </p>
        {confirm
          ? (
            <InlineConfirm
              tone='warning'
              ariaLabel='Confirmar desactivación de LibreCarga'
              message={`Se detendrán los envíos a ${company.name} y se invalidarán la conexión y sus códigos. Las pólizas y los PDF archivados se conservarán. Para volver a vincular se necesitará otro código.`}
              confirmLabel='Desactivar y desvincular'
              cancelLabel='Cancelar'
              busy={toggle.isPending}
              onCancel={() => setConfirm(false)}
              onConfirm={() => toggle.mutate(false)}
            />
          )
          : (
            <Button
              type='button'
              disabled={!user || toggle.isPending}
              variant={enabled ? 'danger-outline' : 'primary'}
              onClick={() => enabled ? setConfirm(true) : toggle.mutate(true)}
            >
              {enabled ? 'Desactivar LibreCarga' : 'Activar LibreCarga'}
            </Button>
          )}
        {toggle.error && (
          <AlertBanner tone='danger' liveMode='alert'>
            {toggle.error.message}
          </AlertBanner>
        )}
        {toggle.isSuccess && (
          <AlertBanner tone='success' liveMode='status'>
            Configuración guardada para {company.name}.
          </AlertBanner>
        )}
      </div>
    </SectionCard>
  );
}
