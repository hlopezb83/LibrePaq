import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import type { DiotTipoOperacion } from '../../shared/types/fiscal-annual.types';
import type { AccountWithBalance, Efos69BStatus } from '../../shared/types';
import type { PadronArt5Classification } from './PadronFiscalFieldsRow';
import { resolvePadronDefaultAccounts } from './cuentasPredeterminadasPadron';

interface UsePadronProveedoresParams {
  companyId: string;
  accounts: AccountWithBalance[];
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
}

export function useDirectorioTerceros({
  companyId,
  accounts,
  isReadOnlyClient = false,
  onFeedback
}: UsePadronProveedoresParams) {
  const queryClient = useQueryClient();
  const affectableAccounts = accounts.filter((a) => a.isAffectable);

  const {
    data: thirdParties = [],
    isLoading: loadingTp,
    isError: isErrorTp,
    refetch: refetchTp
  } = useQuery({
    queryKey: ['third-parties', companyId],
    queryFn: () => apiClient.getThirdParties(companyId),
    enabled: Boolean(companyId)
  });

  const defaultProveedorAccs = useMemo(() => resolvePadronDefaultAccounts(accounts, 'PROVEEDOR'), [accounts]);
  const defaultClienteAccs = useMemo(() => resolvePadronDefaultAccounts(accounts, 'CLIENTE'), [accounts]);

  const [tpRfc, setTpRfc] = useState('');
  const [tpNombre, setTpNombre] = useState('');
  const [tpRol, setTpRol] = useState<'PROVEEDOR' | 'CLIENTE' | 'AMBOS'>('PROVEEDOR');
  const [tpTipoTercero, setTpTipoTercero] = useState<'04' | '05' | '15'>('04');
  const [tpIdFiscal, setTpIdFiscal] = useState('');
  const [tpPais, setTpPais] = useState('');
  const [tpJurisdiccionFiscal, setTpJurisdiccionFiscal] = useState('');
  const [tpContrapartidaAcc, setTpContrapartidaAcc] = useState(defaultProveedorAccs.cuentaContrapartidaCode);
  const [tpOperacion, setTpOperacion] = useState<DiotTipoOperacion>('03');
  const [tpExpenseAcc, setTpExpenseAcc] = useState(defaultProveedorAccs.cuentaOperacionCode);
  const [tpIvaRate, setTpIvaRate] = useState<16 | 8 | 0>(16);
  const [tpRegionFronteriza, setTpRegionFronteriza] = useState<'NORTE' | 'SUR'>('NORTE');
  const [tpDeductiblePct, setTpDeductiblePct] = useState<number>(100);
  const [tpArt5Classification, setTpArt5Classification] = useState<PadronArt5Classification>('');
  const [tpEfos, setTpEfos] = useState<Efos69BStatus>('LIMPIO');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingRfc, setEditingRfc] = useState<string | null>(null);
  const [is69BModalOpen, setIs69BModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const handleRolChange = useCallback((nextRol: 'PROVEEDOR' | 'CLIENTE' | 'AMBOS') => {
    setTpRol(nextRol);
    const nextDefaults = nextRol === 'CLIENTE' ? defaultClienteAccs : defaultProveedorAccs;
    setTpContrapartidaAcc((prev) =>
      prev === defaultClienteAccs.cuentaContrapartidaCode ||
      prev === defaultProveedorAccs.cuentaContrapartidaCode ||
      prev === '105-01-001' ||
      prev === '201-01-001'
        ? nextDefaults.cuentaContrapartidaCode
        : prev
    );
    setTpExpenseAcc((prev) =>
      prev === defaultClienteAccs.cuentaOperacionCode ||
      prev === defaultProveedorAccs.cuentaOperacionCode ||
      prev === '601-01-002' ||
      prev === '401-01-001'
        ? nextDefaults.cuentaOperacionCode
        : prev
    );
  }, [defaultClienteAccs, defaultProveedorAccs]);

  const isEditing = useMemo(
    () => Boolean(editingId) || Boolean(editingRfc) || (tpRfc.trim().length >= 12 && thirdParties.some((tp) => tp.rfc === tpRfc.trim())),
    [editingId, editingRfc, thirdParties, tpRfc]
  );

  const filteredThirdParties = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return thirdParties;
    return thirdParties.filter(
      (tp) =>
        tp.rfc.toLowerCase().includes(q) ||
        tp.nombre.toLowerCase().includes(q) ||
        tp.cuentaOperacionCode.toLowerCase().includes(q)
    );
  }, [thirdParties, searchQuery]);

  return {
    companyId, accounts, isReadOnlyClient, onFeedback, queryClient, affectableAccounts,
    thirdParties, loadingTp, isErrorTp, refetchTp, defaultProveedorAccs, tpRfc, setTpRfc,
    tpNombre, setTpNombre, tpRol, setTpRol, tpTipoTercero, setTpTipoTercero, tpIdFiscal,
    setTpIdFiscal, tpPais, setTpPais, tpJurisdiccionFiscal, setTpJurisdiccionFiscal,
    tpContrapartidaAcc, setTpContrapartidaAcc, tpOperacion, setTpOperacion, tpExpenseAcc,
    setTpExpenseAcc, tpIvaRate, setTpIvaRate, tpRegionFronteriza, setTpRegionFronteriza,
    tpDeductiblePct, setTpDeductiblePct, tpArt5Classification, setTpArt5Classification,
    tpEfos, setTpEfos, editingId, setEditingId, editingRfc, setEditingRfc, is69BModalOpen,
    setIs69BModalOpen, searchQuery, setSearchQuery, handleRolChange, isEditing,
    filteredThirdParties
  };
}
