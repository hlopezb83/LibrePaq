import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { useToast } from '../../context/ToastContext';
import { type BroadcastType } from './AdminActiveBroadcastCard';
import { toDatetimeLocalValue, toIsoOrNull } from './adminFormatters';
import { ComunicadoGlobal } from './ComunicadoGlobal';

export function useComunicado({ canManage = true }: { canManage?: boolean }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const publishBtnRef = useRef<HTMLButtonElement>(null);

  const { data: currentBroadcast, isLoading, isError, refetch } = useQuery({
    queryKey: ['platform-broadcast'],
    queryFn: () => apiClient.getActiveBroadcast(),
    staleTime: 60_000,
    retry: false
  });

  const [syncedId, setSyncedId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [type, setType] = useState<BroadcastType>('info');
  const [expiresAtInput, setExpiresAtInput] = useState('');
  const [pendingPayload, setPendingPayload] = useState<{
    title: string;
    message: string;
    type: BroadcastType;
    expiresAt: string | null;
  } | null>(null);

  const cancelPending = () => {
    setPendingPayload(null);
    requestAnimationFrame(() => publishBtnRef.current?.focus());
  };

  useEffect(() => {
    const incomingId = currentBroadcast?.active ? currentBroadcast.id : null;
    if (incomingId && incomingId !== syncedId) {
      setTitle(currentBroadcast?.title ?? '');
      setMessage(currentBroadcast?.message ?? '');
      setType(currentBroadcast?.type ?? 'info');
      setExpiresAtInput(toDatetimeLocalValue(currentBroadcast?.expiresAt));
      setPendingPayload(null);
      setSyncedId(incomingId);
    } else if (!incomingId && syncedId !== null) {
      setSyncedId(null);
    }
  }, [currentBroadcast, syncedId]);

  const invalidateBroadcastQueries = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['platform-broadcast'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs'] }),
      queryClient.invalidateQueries({ queryKey: ['admin-audit-logs-paginated'] })
    ]);
  };

  const publishMutation = useMutation({
    mutationFn: (payload: { title: string; message: string; type: BroadcastType; expiresAt?: string | null }) =>
      apiClient.publishBroadcast(payload),
    onSuccess: async (published) => {
      queryClient.setQueryData(['platform-broadcast'], published);
      setSyncedId(published.id);
      setPendingPayload(null);
      await invalidateBroadcastQueries();
      toast.success('¡Comunicado global publicado en la nube! Visible para todos los despachos.');
    },
    onError: (err) => toast.error(toFriendlyErrorMessage(err, 'Error al publicar comunicado.'))
  });

  const clearMutation = useMutation({
    mutationFn: () => apiClient.clearBroadcast(),
    onSuccess: async () => {
      queryClient.setQueryData(['platform-broadcast'], null);
      setSyncedId(null);
      setTitle('');
      setMessage('');
      setExpiresAtInput('');
      await invalidateBroadcastQueries();
      toast.info('El comunicado global ha sido retirado de la plataforma.');
    },
    onError: (err) => toast.error(toFriendlyErrorMessage(err, 'Error al retirar comunicado.'))
  });

  const isPending = publishMutation.isPending || clearMutation.isPending;

  const handleSaveBroadcast = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !message.trim()) {
      toast.warning('Ingresa un título y mensaje para el comunicado.');
      return;
    }
    const expiresAt = toIsoOrNull(expiresAtInput);
    if (expiresAtInput && !expiresAt) {
      toast.warning('La fecha y hora de expiración no tiene un formato válido.');
      return;
    }
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      toast.warning('La fecha de expiración debe ser posterior al momento actual.');
      return;
    }
    setPendingPayload({ title: title.trim(), message: message.trim(), type, expiresAt });
  };

  return {
    canManage, publishBtnRef, currentBroadcast, isLoading, isError, refetch, title, setTitle,
    message, setMessage, type, setType, expiresAtInput, setExpiresAtInput, pendingPayload,
    setPendingPayload, cancelPending, publishMutation, clearMutation, isPending,
    handleSaveBroadcast
  };
}

export function SuperAdminBroadcastTab(props: { canManage?: boolean }) {
  const estado = useComunicado(props);
  return <ComunicadoGlobal {...estado} />;
}
