import { useId, useState } from 'react';
import type { SatDownloadRequestRecord } from '../../../shared/types';
import { useToast } from '../../../context/ToastContext';
import { useCopyToClipboard } from '../../../hooks/useCopyToClipboard';
import { HistorialSatContenido } from './HistorialSatContenido';

export interface SatRequestsHistoryCardProps {
  satRequests: SatDownloadRequestRecord[];
  isRegimen605?: boolean;
  defaultOpen?: boolean;
}

export function useHistorialSat({
  satRequests,
  isRegimen605 = false,
  defaultOpen = false
}: SatRequestsHistoryCardProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [showAll, setShowAll] = useState(false);
  const historyPanelId = useId();
  const toast = useToast();
  const { copy: copyFolio } = useCopyToClipboard<string>({
    onSuccess: (folio) => toast.success('Folio SAT Copiado', folio)
  });

  if (satRequests.length === 0) return null;

  const visibleRequests = showAll ? satRequests : satRequests.slice(0, 10);

  const handleCopy = (folio: string) => {
    void copyFolio(folio, folio);
  };

  return {
    satRequests, isOpen, setIsOpen, showAll, setShowAll, historyPanelId, visibleRequests,
    handleCopy, isRegimen605
  };
}

export function SatRequestsHistoryCard(props: SatRequestsHistoryCardProps) {
  const estado = useHistorialSat(props);
  return estado && <HistorialSatContenido {...estado} />;
}
