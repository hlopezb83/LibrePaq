import { useEffect, useState } from 'react';
import { useUIModal } from '../../context/UIModalContext';
import type { Company } from '../../shared/types';
import { DirectorioEmpresas } from './DirectorioEmpresas';

export interface AjustesDirectorioTabProps {
  companies: Company[];
  activeCompany: Company | null;
  setActiveCompanyId: (id: string) => void;
  deleteCompanyMutation: {
    mutate: (id: string, options?: { onSuccess?: () => void }) => void;
    isPending: boolean;
  };
  confirmDeleteCompany: boolean;
  setConfirmDeleteCompany: (val: boolean) => void;
  onConfigureFicha: () => void;
  onOpenEfirma?: () => void;
  canDeleteCompany?: boolean;
  canCreateCompany?: boolean;
  canViewDespachoMonitor?: boolean;
  toast: {
    success: (msg: string) => void;
    error: (msg: string) => void;
  };
}

export function useDirectorioEmpresas({
  companies,
  activeCompany,
  setActiveCompanyId,
  deleteCompanyMutation,
  confirmDeleteCompany,
  setConfirmDeleteCompany,
  onConfigureFicha,
  onOpenEfirma,
  canDeleteCompany = true,
  canCreateCompany = true,
  canViewDespachoMonitor = false,
  toast
}: AjustesDirectorioTabProps) {
  const { openCompanyWizard } = useUIModal();
  const [companySearch, setCompanySearch] = useState('');
  const [viewMode, setViewMode] = useState<'tarjetas' | 'semaforo'>('tarjetas');
  const [companyPendingDelete, setCompanyPendingDelete] = useState<Company | null>(null);
  const targetDeleteCompany =
    companyPendingDelete ??
    (confirmDeleteCompany && companies.length > 1 && activeCompany ? activeCompany : null);

  const filteredCompanies = companies.filter((c) => {
    if (!companySearch.trim()) return true;
    const q = companySearch.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      c.rfc.toLowerCase().includes(q) ||
      c.regimenFiscal.toLowerCase().includes(q)
    );
  });

  const handleSelectCompany = (companyId: string, name: string, rfc: string) => {
    if (companyId === activeCompany?.id) return;
    setActiveCompanyId(companyId);
    toast.success(`Cambiado a: ${name} (${rfc})`);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'F3' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const input = document.getElementById('directorio-company-search') as HTMLInputElement | null;
        if (input) {
          e.preventDefault();
          input.focus();
          input.select();
        }
        return;
      }
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || active?.isContentEditable) return;
      if (
        (e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey) ||
        (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'f')
      ) {
        const input = document.getElementById('directorio-company-search') as HTMLInputElement | null;
        if (input) {
          e.preventDefault();
          input.focus();
          input.select();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return {
    companies, activeCompany, deleteCompanyMutation, confirmDeleteCompany,
    setConfirmDeleteCompany, onConfigureFicha, onOpenEfirma, canDeleteCompany,
    canCreateCompany, canViewDespachoMonitor, openCompanyWizard, companySearch,
    setCompanySearch, viewMode, setViewMode, setCompanyPendingDelete, targetDeleteCompany,
    filteredCompanies, handleSelectCompany
  };
}

export function AjustesDirectorioTab(props: AjustesDirectorioTabProps) {
  const estado = useDirectorioEmpresas(props);
  return <DirectorioEmpresas {...estado} />;
}
