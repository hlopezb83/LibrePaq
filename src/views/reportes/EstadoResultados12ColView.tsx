import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useToast, type ToastContextType } from '../../context/ToastContext';
import { apiClient } from '../../lib/api-client';
import { exportEr12ColXlsx } from '../../lib/excel-er12-sheet';
import { downloadBlobFile } from '../../lib/formatters';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { DeliverableBrandingConfig } from '../../lib/deliverable-branding';
import { buildIncomeStatement12ColCsv, computeMonthlyIncomeStatement12Col } from '../../shared/engine/income-statement-12m.engine';
import type { Company } from '../../shared/types';
import { buildEr12SegmentSlug } from './estadoResultadosHelpers';
import { ContenidoResultadosMensuales } from './ContenidoResultadosMensuales';

export interface EstadoResultados12ColViewProps {
  company: Company;
  ejercicio: number;
  selectedSegmentId?: string;
  segmentLabel?: string | null;
  branding?: Partial<DeliverableBrandingConfig> | null;
  onSelectAccount: (accountId: string) => void;
}

const NOOP_TOAST: Pick<ToastContextType, 'success' | 'error'> = {
  success: () => '',
  error: () => ''
};

/**
 * Vista matricial de Estado de Resultados 12 Columnas (Enero a Diciembre + Total Anual + % Ventas)
 * con columna de Cuenta fija a la izquierda y exportación CSV / Excel (.xlsx).
 */
export function useResultadosMensuales({
  company, ejercicio, selectedSegmentId, segmentLabel, branding, onSelectAccount
}: EstadoResultados12ColViewProps) {
  let toast: Pick<ToastContextType, 'success' | 'error'>;
  try {
    toast = useToast();
  } catch {
    // Fallback para renders SSR aislados sin ToastProvider; useToast() siempre invoca useContext primero.
    toast = NOOP_TOAST;
  }
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);

  const accountsQuery = useQuery({
    queryKey: ['accounts', company.id, ejercicio, 12],
    queryFn: () => apiClient.getAccounts(company.id, ejercicio, 12),
    enabled: Boolean(company.id)
  });

  const polizasQuery = useQuery({
    queryKey: ['polizas', company.id, ejercicio, 'ALL'],
    queryFn: () => apiClient.getPolizas(company.id, ejercicio, 'ALL'),
    enabled: Boolean(company.id)
  });

  const data12 = useMemo(() => {
    if (!accountsQuery.data || !polizasQuery.data) return null;
    return computeMonthlyIncomeStatement12Col(company, accountsQuery.data, polizasQuery.data, ejercicio, {
      businessSegmentId: selectedSegmentId || null
    });
  }, [company, accountsQuery.data, polizasQuery.data, ejercicio, selectedSegmentId]);

  const handleExportCsv = () => {
    if (!data12) return;
    try {
      const csv = buildIncomeStatement12ColCsv(data12, company, segmentLabel);
      const safeRfc = company.rfc.replace(/[^a-zA-Z0-9]/g, '');
      const slug = buildEr12SegmentSlug(segmentLabel);
      downloadBlobFile(`Estado_Resultados_12M_${safeRfc}_${ejercicio}${slug}.csv`, csv, 'text/csv;charset=utf-8;');
      toast.success('Estado de Resultados 12 Columnas exportado en CSV');
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar el CSV de 12 columnas.'));
    }
  };

  const handleExportXlsx = async () => {
    if (!data12) return;
    setIsExportingXlsx(true);
    try {
      const fileName = await exportEr12ColXlsx({ data: data12, company, branding, segmentLabel });
      toast.success(`Excel generado: ${fileName}`);
    } catch (err) {
      toast.error(toFriendlyErrorMessage(err, 'No se pudo exportar el archivo Excel (.xlsx).'));
    } finally {
      setIsExportingXlsx(false);
    }
  };

  return {
    company, ejercicio, onSelectAccount, isExportingXlsx, accountsQuery, polizasQuery, data12,
    handleExportCsv, handleExportXlsx
  };
}

export function EstadoResultados12ColView(props: EstadoResultados12ColViewProps) {
  const estado = useResultadosMensuales(props);
  return <ContenidoResultadosMensuales {...estado} />;
}
