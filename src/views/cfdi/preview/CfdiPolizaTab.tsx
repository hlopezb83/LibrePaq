import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { linkedPolizaSearch } from '../../../lib/linked-poliza';
import { apiClient } from '../../../lib/api-client';
import { buildAutoPolizaPlan } from '../../../shared/accounting-engine';
import type { CfdiDocument } from '../../../shared/types';
import { getCfdiContabilizarDisabledReason, isCfdiNonContabilizable } from '../../../lib/services/cfdi-display.helpers';
import { PolizaComprobanteContenido } from './PolizaComprobanteContenido';

interface CfdiPolizaTabProps {
  cfdi: CfdiDocument;
  autoPlan: ReturnType<typeof buildAutoPolizaPlan> | null;
  bankReview?: boolean;
  projectionError?: string;
  isWriteBlocked?: boolean;
  onContabilizar?: (cfdi: CfdiDocument) => void;
  onClose: () => void;
}

export function usePolizaComprobante({
  cfdi, bankReview,
  autoPlan,
  projectionError,
  isWriteBlocked = false,
  onContabilizar,
  onClose
}: CfdiPolizaTabProps) {
  const navigate = useNavigate();
  const isNonContabilizable = isCfdiNonContabilizable(cfdi);
  const isDisabled = isWriteBlocked || isNonContabilizable;
  const disabledReason = getCfdiContabilizarDisabledReason(cfdi, { isWriteBlocked });
  const headingLabel = cfdi.polizaId
    ? `Póliza Contable Registrada${cfdi.polizaFolio ? ` (${cfdi.polizaFolio})` : ''}`
    : 'Vista Previa Sugerida de Póliza Contable';

  const { data: savedPoliza = null, isFetching, refetch, isError } = useQuery({
    queryKey: ['poliza-preview', cfdi.companyId, cfdi.polizaId],
    queryFn: async () => {
      if (!cfdi.polizaId) return null;
      const list = await apiClient.getPolizas(cfdi.companyId, undefined, 'ALL', cfdi.polizaId);
      return list.find((p) => p.id === cfdi.polizaId && p.companyId === cfdi.companyId) ?? null;
    },
    enabled: Boolean(cfdi.companyId && cfdi.polizaId), retry: false
  });

  const isLoadingSavedPoliza = isFetching && !savedPoliza;
  const activeMovements = savedPoliza
    ? savedPoliza.movements.map((m) => ({
        accountCode: m.accountCode,
        accountName: m.accountName,
        concepto: m.concepto || m.referencia || '',
        cargo: m.cargo,
        abono: m.abono
      }))
    : autoPlan?.movements ?? [];

  const activeConcept = savedPoliza ? savedPoliza.concepto : autoPlan?.polizaConcept ?? '';
  const activeType = savedPoliza ? savedPoliza.tipo : autoPlan?.polizaType;
  const hasMovements = Boolean(savedPoliza || (!cfdi.polizaId && autoPlan));
  const showEstimatedNotice = Boolean(cfdi.polizaId && !isLoadingSavedPoliza && (!savedPoliza || isError));
  const handleOpenPolizaInBooks = () => {
    if (!savedPoliza || bankReview) return;
    onClose();
    void navigate({
      to: '/polizas',
      search: linkedPolizaSearch(savedPoliza)
    });
  };

  return {
    cfdi, bankReview, onContabilizar, onClose, isDisabled, disabledReason, projectionError, headingLabel, savedPoliza,
    isLoadingSavedPoliza, activeMovements, activeConcept, activeType, hasMovements,
    showEstimatedNotice, handleOpenPolizaInBooks, isError, retry: () => void refetch()
  };
}

export function CfdiPolizaTab(props: CfdiPolizaTabProps) {
  const estado = usePolizaComprobante(props);
  return <PolizaComprobanteContenido {...estado} />;
}
