import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../lib/api-client';
import { AlertBanner } from '../ui';

const DISMISSED_BROADCAST_STORAGE_KEY = 'librepaq_dismissed_broadcast_id';

function readDismissedBroadcastId(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_BROADCAST_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeDismissedBroadcastId(broadcastId: string): void {
  try {
    window.localStorage.setItem(DISMISSED_BROADCAST_STORAGE_KEY, broadcastId);
  } catch {
    // Ignorar errores de cuota o almacenamiento restringido
  }
}

export function BroadcastBanner() {
  const { user, session, loading, isGuest } = useAuth();
  const [dismissedId, setDismissedId] = useState<string | null>(() => readDismissedBroadcastId());

  const { data: broadcast } = useQuery({
    queryKey: ['platform-broadcast'],
    queryFn: () => apiClient.getActiveBroadcast(),
    enabled: !loading && !isGuest && Boolean(user && session),
    staleTime: 60_000,
    retry: false
  });

  if (!broadcast || !broadcast.active) return null;
  if (broadcast.startsAt && new Date(broadcast.startsAt).getTime() > Date.now()) return null;
  if (broadcast.expiresAt && new Date(broadcast.expiresAt).getTime() <= Date.now()) return null;
  if (dismissedId === broadcast.id) return null;

  const handleDismiss = () => {
    writeDismissedBroadcastId(broadcast.id);
    setDismissedId(broadcast.id);
  };

  const tone =
    broadcast.type === 'warning'
      ? 'warning'
      : broadcast.type === 'success'
      ? 'success'
      : 'info';

  return (
    <div role="region" aria-label="Aviso oficial de la plataforma" className="no-print">
      <AlertBanner
        variant="bar"
        tone={tone}
        liveMode="status"
        title={`${broadcast.title}:`}
        onDismiss={handleDismiss}
        dismissLabel="Cerrar aviso"
      >
        <span title={`${broadcast.title}: ${broadcast.message}`}>{broadcast.message}</span>
      </AlertBanner>
    </div>
  );
}
