import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Company } from '../../shared/types';
import type { DespachoRole } from '../../shared/types/despacho-rbac.types';
import { getCompanyInitials, getCompanyTheme, type CompanyTheme } from './companyThemes';
import { CambioEmpresa } from './CambioEmpresa';

export { getCompanyInitials, getCompanyTheme, type CompanyTheme };

interface CompanySwitcherModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose?: () => void;
  companies: Company[];
  activeCompanyId: string;
  onSelectCompany: (company: Company) => void;
  onOpenNewCompanyWizard: () => void;
  isReadOnlyClient?: boolean;
  effectiveCompanyRole?: DespachoRole | 'OWNER' | null;
}

export function useCambioEmpresa({
  dialogRef,
  isOpen,
  onClose,
  companies,
  activeCompanyId,
  onSelectCompany,
  onOpenNewCompanyWizard,
  isReadOnlyClient = false,
  effectiveCompanyRole = null
}: CompanySwitcherModalProps) {
  const canCreateNewCompany = !isReadOnlyClient && (!effectiveCompanyRole || effectiveCompanyRole === 'SOCIO' || effectiveCompanyRole === 'OWNER');
  const [search, setSearch] = useState('');
  const [pendingTargetCompany, setPendingTargetCompany] = useState<Company | null>(null);
  const [hasAcknowledged, setHasAcknowledged] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const optionRefs = useRef<(HTMLDivElement | null)[]>([]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) ?? companies[0] ?? null,
    [companies, activeCompanyId]
  );

  const filteredCompanies = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return companies;
    return companies.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.rfc.toLowerCase().includes(q) ||
        c.regimenFiscal.toLowerCase().includes(q)
    );
  }, [companies, search]);

  const handleClose = () => {
    setPendingTargetCompany(null);
    setHasAcknowledged(false);
    setSearch('');
    setHighlightedIdx(-1);
    if (dialogRef.current?.open) dialogRef.current.close();
    onClose?.();
  };

  useEffect(() => {
    if (highlightedIdx >= 0 && highlightedIdx < filteredCompanies.length) {
      optionRefs.current[highlightedIdx]?.scrollIntoView({ block: 'nearest' });
    }
  }, [highlightedIdx, filteredCompanies.length]);

  const highlightedCompany =
    highlightedIdx >= 0 && highlightedIdx < filteredCompanies.length
      ? filteredCompanies[highlightedIdx] ?? null
      : null;
  const activeOptionId = highlightedCompany ? `company-option-${highlightedCompany.id}` : undefined;

  const handleRequestClose = () => {
    if (pendingTargetCompany) { setPendingTargetCompany(null); setHasAcknowledged(false); return; }
    handleClose();
  };
  const handleStartSwitch = (target: Company) => {
    if (target.id === activeCompanyId) return;
    setPendingTargetCompany(target); setHasAcknowledged(false);
  };
  const handleConfirmSwitch = () => {
    if (!pendingTargetCompany || !hasAcknowledged) return;
    const target = pendingTargetCompany;
    handleClose(); onSelectCompany(target);
  };

  const currentTheme = activeCompany ? getCompanyTheme(activeCompany.rfc) : getCompanyTheme('');
  const targetTheme = pendingTargetCompany ? getCompanyTheme(pendingTargetCompany.rfc) : null;

  return {
    dialogRef, isOpen, companies, activeCompanyId, onOpenNewCompanyWizard, isReadOnlyClient,
    canCreateNewCompany, search, setSearch, pendingTargetCompany, setPendingTargetCompany,
    hasAcknowledged, setHasAcknowledged, highlightedIdx, setHighlightedIdx, optionRefs,
    activeCompany, filteredCompanies, handleClose, highlightedCompany, activeOptionId,
    handleRequestClose, handleStartSwitch, handleConfirmSwitch, currentTheme, targetTheme
  };
}

export function CompanySwitcherModal(props: CompanySwitcherModalProps) {
  const estado = useCambioEmpresa(props);
  return <CambioEmpresa {...estado} />;
}
