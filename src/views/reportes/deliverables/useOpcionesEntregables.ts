import type { DeliverableTabId } from '../../../context/UIModalContext';
import { useEffect, useRef, useState } from 'react';
import { useCompany } from '../../../context/CompanyContext';
import { useToast } from '../../../context/ToastContext';
import type { Company } from '../../../shared/types';
import { useCopyToClipboard } from '../../../hooks/useCopyToClipboard';
import { useDeliverableBranding } from './useDeliverableBranding';

export type { DeliverableTabId };

interface UseExecutiveDeliverablesParams {
  company: Company;
  year: number;
  period: number;
  isOpen: boolean;
  onClose: () => void;
  initialTab?: DeliverableTabId;
}

export function useOpcionesEntregables({
  company, year, period, isOpen, initialTab = 'DOSSIER'
}: UseExecutiveDeliverablesParams) {
  const toast = useToast();
  const { isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = isReadOnlyClient || isReadOnlySupportMode;
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [activeTab, setActiveTabState] = useState<DeliverableTabId>(initialTab);
  const [isExporting, setIsExporting] = useState(false);
  const [selectedSegmentId, setSelectedSegmentId] = useState('');
  const branding = useDeliverableBranding(company, isReadOnly, year, period);

  useEffect(() => {
    setSelectedSegmentId('');
  }, [company.id]);

  const [includeCoverRatios, setIncludeCoverRatios] = useState(true);
  const [includeBalanza, setIncludeBalanza] = useState(true);
  const [includeResultados, setIncludeResultados] = useState(true);
  const [includeBalance, setIncludeBalance] = useState(true);
  const [includeNifAging, setIncludeNifAging] = useState(true);
  const [includeDia17, setIncludeDia17] = useState(true);
  const [hideZeroAccounts, setHideZeroAccounts] = useState(false);

  const selectedDocsCount = [
    includeCoverRatios, includeBalanza, includeResultados, includeBalance, includeNifAging, includeDia17
  ].filter(Boolean).length;
  const { copiedKey, copy: copySummaryToClipboard } = useCopyToClipboard<'summary'>(3000);
  const copiedSummary = copiedKey === 'summary';

  useEffect(() => {
    if (isOpen && initialTab) setActiveTabState(initialTab);
  }, [isOpen, initialTab]);

  const setActiveTab = (next: DeliverableTabId) => setActiveTabState(next);

  return {
    company, year, period, isOpen, toast, isReadOnly, dialogRef, activeTab, isExporting,
    setIsExporting, selectedSegmentId, setSelectedSegmentId, branding, includeCoverRatios,
    setIncludeCoverRatios, includeBalanza, setIncludeBalanza, includeResultados,
    setIncludeResultados, includeBalance, setIncludeBalance, includeNifAging,
    setIncludeNifAging, includeDia17, setIncludeDia17, hideZeroAccounts, setHideZeroAccounts,
    selectedDocsCount, copySummaryToClipboard, copiedSummary, setActiveTab
  };
}
