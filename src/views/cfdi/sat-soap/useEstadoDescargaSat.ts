import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, invalidateAccountingQueries } from '../../../lib/api-client';
import { useToast } from '../../../context/ToastContext';
import { useSubmitLock } from '../../../hooks/useSubmitLock';
import { getTodayLocalIso } from '../../../shared/date-utils';

export interface UseSatSoapFielManagerParams {
  companyId: string;
  companyRfc: string;
  defaultStartDate: string;
  defaultEndDate: string;
  isDemoCompany?: boolean;
  isReadOnlyClient?: boolean;
  isRegimen605?: boolean;
  onDownloadSuccess?: (message: string) => void;
}

export function useEstadoDescargaSat({
  companyId,
  companyRfc,
  defaultStartDate,
  defaultEndDate,
  isDemoCompany,
  isReadOnlyClient = false,
  isRegimen605 = false,
  onDownloadSuccess
}: UseSatSoapFielManagerParams) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const fielLock = useSubmitLock();
  const verifyLock = useSubmitLock();
  const cerInputRef = useRef<HTMLInputElement>(null);
  const keyInputRef = useRef<HTMLInputElement>(null);
  const latestCompanyIdRef = useRef(companyId);
  latestCompanyIdRef.current = companyId;

  const [cerFileName, setCerFileName] = useState('');
  const [keyFileName, setKeyFileName] = useState('');
  const [cerBase64, setCerBase64] = useState('');
  const [keyBase64, setKeyBase64] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [showChangeFiel, setShowChangeFiel] = useState(false);
  const [tipoSolicitud, setTipoSolicitud] = useState<'RECIBIDOS' | 'EMITIDOS' | 'AMBOS'>('AMBOS');
  const [fechaInicial, setFechaInicial] = useState(defaultStartDate);
  const [fechaFinal, setFechaFinal] = useState(defaultEndDate);
  const [modoEjecucion, setModoEjecucion] = useState<'SAT_LIVE' | 'SANDBOX_CRYPTO'>('SAT_LIVE');

  const [panelFeedback, setPanelFeedback] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [generatedTestFiles, setGeneratedTestFiles] = useState<{
    cerBase64: string;
    keyBase64: string;
    passphrase: string;
  } | null>(null);

  useEffect(() => {
    const today = getTodayLocalIso();
    setFechaInicial(defaultStartDate);
    setFechaFinal(defaultEndDate > today ? today : defaultEndDate);
  }, [defaultStartDate, defaultEndDate]);

  useEffect(() => {
    setCerFileName('');
    setKeyFileName('');
    setCerBase64('');
    setKeyBase64('');
    setPassphrase('');
    setShowChangeFiel(false);
    setPanelFeedback(null);
    setPanelError(null);
    setGeneratedTestFiles(null);
  }, [companyId]);

  const { data: fielStatus } = useQuery({
    queryKey: ['fiel-status', companyId],
    queryFn: () => apiClient.getFielStatus(companyId),
    enabled: Boolean(companyId)
  });
  const { data: satRequests = [] } = useQuery({
    queryKey: ['sat-requests', companyId],
    queryFn: () => apiClient.getSatDownloadRequests(companyId),
    enabled: Boolean(companyId),
    refetchInterval: (q) => (q.state.data?.some((r) => r.estadoSolicitud === 'ACEPTADA' || r.estadoSolicitud === 'EN_PROCESO') ? 30000 : false)
  });

  const prevPendingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const pendingSet = new Set(
      satRequests
        .filter((r) => r.estadoSolicitud === 'ACEPTADA' || r.estadoSolicitud === 'EN_PROCESO')
        .map((r) => r.id)
    );
    let shouldRefresh = false;
    for (const prevId of prevPendingIdsRef.current) {
      if (!pendingSet.has(prevId)) {
        const done = satRequests.find((r) => r.id === prevId && r.estadoSolicitud === 'TERMINADA');
        if (done) {
          shouldRefresh = true;
          toast.success('¡Sincronización SAT Completada!', (done.cfdisDescargados || 0) > 0 ? `${done.cfdisDescargados} comprobantes integrados a tu Bóveda ADD.` : 'El SAT confirmó 0 comprobantes en el rango solicitado.');
          continue;
        }
        const partial = satRequests.find(
          (r) => r.id === prevId && (r.estadoSolicitud === 'PARCIAL' || r.estadoSolicitud === 'ERROR_LIMITE')
        );
        if (partial) {
          shouldRefresh = true;
          toast.warning('Descarga SAT Parcial', partial.mensajeSat || `Se integraron ${partial.cfdisDescargados || 0} comprobante(s) antes de alcanzar el límite del SAT.`);
        }
      }
    }
    if (shouldRefresh) invalidateAccountingQueries(queryClient, ['cfdis', 'third-parties', 'dashboard', 'fiscal-workpaper'], companyId);
    prevPendingIdsRef.current = pendingSet;
  }, [satRequests, toast, queryClient, companyId]);

  const assertWritable = () => {
    if (isReadOnlyClient) throw new Error('Acceso de solo lectura: acción bloqueada.');
    return companyId;
  };

  return {
    companyId, companyRfc, isDemoCompany, isReadOnlyClient, isRegimen605, onDownloadSuccess, toast,
    queryClient, fielLock, verifyLock, cerInputRef, keyInputRef, latestCompanyIdRef,
    cerFileName, setCerFileName, keyFileName, setKeyFileName, cerBase64, setCerBase64,
    keyBase64, setKeyBase64, passphrase, setPassphrase, showChangeFiel, setShowChangeFiel,
    tipoSolicitud, setTipoSolicitud, fechaInicial, setFechaInicial, fechaFinal, setFechaFinal,
    modoEjecucion, setModoEjecucion, panelFeedback, setPanelFeedback, panelError,
    setPanelError, generatedTestFiles, setGeneratedTestFiles, fielStatus, satRequests,
    assertWritable
  };
}
