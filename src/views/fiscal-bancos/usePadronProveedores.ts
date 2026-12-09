import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api-client';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import { getReadOnlyWriteErrorMessage, isReadOnlyWriteBlocked } from '../../lib/support-impersonation';
import { validateRfcModulo11 } from '../../shared/accounting-engine';
import { VALID_DIOT_OPERACIONES } from '../../shared/engine/diot-txt';
import { checkRfc69BStatus } from '../../shared/sat-69b';
import type { DiotTipoOperacion } from '../../shared/types/fiscal-annual.types';
import type { AccountWithBalance, Efos69BStatus, ThirdPartyRecord } from '../../shared/types';
import type { PadronArt5Classification } from './PadronFiscalFieldsRow';

interface UsePadronProveedoresParams {
  companyId: string;
  accounts: AccountWithBalance[];
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
}

export function resolvePadronDefaultAccounts(
  accounts: readonly AccountWithBalance[],
  rol: 'PROVEEDOR' | 'CLIENTE' | 'AMBOS'
): { cuentaContrapartidaCode: string; cuentaOperacionCode: string } {
  const affectable = accounts.filter((a) => a.isAffectable);
  const findByCode = (code: string) => affectable.find((a) => a.code === code)?.code;
  const findByPrefix = (prefix: string) =>
    affectable.find((a) => (a.satGroupCode || '').startsWith(prefix) || a.code.startsWith(prefix))?.code;

  let cuentaContrapartidaCode: string;
  if (rol === 'CLIENTE') {
    cuentaContrapartidaCode =
      findByCode('105-01-001') ??
      findByPrefix('105') ??
      affectable.find((a) => a.type === 'ACTIVO' && /cliente/i.test(a.name))?.code ??
      affectable.find((a) => a.type === 'ACTIVO')?.code ??
      '105-01-001';
  } else {
    cuentaContrapartidaCode =
      findByCode('201-01-001') ??
      findByPrefix('201') ??
      affectable.find((a) => a.type === 'PASIVO' && /proveedor/i.test(a.name))?.code ??
      affectable.find((a) => a.type === 'PASIVO')?.code ??
      '201-01-001';
  }

  let cuentaOperacionCode: string;
  if (rol === 'CLIENTE') {
    cuentaOperacionCode =
      findByCode('401-01-001') ??
      findByPrefix('401') ??
      affectable.find((a) => a.type === 'INGRESOS')?.code ??
      affectable[0]?.code ??
      '401-01-001';
  } else {
    cuentaOperacionCode =
      findByCode('601-01-002') ??
      findByPrefix('601') ??
      findByPrefix('501') ??
      affectable.find((a) => a.type === 'GASTOS' || a.type === 'COSTOS')?.code ??
      affectable[0]?.code ??
      '601-01-002';
  }

  return { cuentaContrapartidaCode, cuentaOperacionCode };
}

export function extractThirdPartyDraft(
  tp: ThirdPartyRecord,
  accounts: readonly AccountWithBalance[] = []
) {
  const rol = tp.rol || ('PROVEEDOR' as const);
  const defaults = resolvePadronDefaultAccounts(accounts, rol);
  return {
    rfc: tp.rfc,
    nombre: tp.nombre,
    rol,
    tipoTerceroDiot: (tp.tipoTerceroDiot as '04' | '05' | '15') || '04',
    idFiscal: tp.idFiscal || '',
    pais: tp.pais || '',
    jurisdiccionFiscal: tp.jurisdiccionFiscal || '',
    cuentaContrapartidaCode: tp.cuentaContrapartidaCode || defaults.cuentaContrapartidaCode,
    cuentaOperacionCode: tp.cuentaOperacionCode || defaults.cuentaOperacionCode,
    tasaIvaDefault: (tp.tasaIvaDefault as 16 | 8 | 0) ?? 16,
    regionFronteriza: (tp.regionFronteriza as 'NORTE' | 'SUR' | undefined) ?? 'NORTE',
    deductiblePct: tp.deductiblePct ?? 100,
    art5IvaClassification: (tp.art5IvaClassification ?? '') as PadronArt5Classification,
    tipoOperacionDiot: VALID_DIOT_OPERACIONES.has(tp.tipoOperacionDiot as DiotTipoOperacion)
      ? (tp.tipoOperacionDiot as DiotTipoOperacion)
      : ('03' as DiotTipoOperacion),
    estatus69B: tp.estatus69B || ('LIMPIO' as const)
  };
}

export function usePadronProveedores({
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

  const selectThirdPartyForEdit = useCallback((tp: ThirdPartyRecord) => {
    const draft = extractThirdPartyDraft(tp, accounts);
    setEditingId(tp.id);
    setEditingRfc(draft.rfc);
    setTpRfc(draft.rfc);
    setTpNombre(draft.nombre);
    setTpRol(draft.rol);
    setTpTipoTercero(draft.tipoTerceroDiot);
    setTpIdFiscal(draft.idFiscal);
    setTpPais(draft.pais);
    setTpJurisdiccionFiscal(draft.jurisdiccionFiscal);
    setTpContrapartidaAcc(draft.cuentaContrapartidaCode);
    setTpExpenseAcc(draft.cuentaOperacionCode);
    setTpIvaRate(draft.tasaIvaDefault);
    setTpRegionFronteriza(draft.regionFronteriza);
    setTpDeductiblePct(draft.deductiblePct);
    setTpArt5Classification(draft.art5IvaClassification);
    setTpOperacion(draft.tipoOperacionDiot);
    setTpEfos(draft.estatus69B);
    document.getElementById('tp-nombre')?.focus();
  }, []);

  const resetForm = useCallback(() => {
    setEditingId(null);
    setEditingRfc(null);
    setTpRfc('');
    setTpNombre('');
    setTpRol('PROVEEDOR');
    setTpTipoTercero('04');
    setTpIdFiscal('');
    setTpPais('');
    setTpJurisdiccionFiscal('');
    setTpContrapartidaAcc(defaultProveedorAccs.cuentaContrapartidaCode);
    setTpExpenseAcc(defaultProveedorAccs.cuentaOperacionCode);
    setTpIvaRate(16);
    setTpRegionFronteriza('NORTE');
    setTpDeductiblePct(100);
    setTpArt5Classification('');
    setTpOperacion('03');
    setTpEfos('LIMPIO');
  }, [defaultProveedorAccs]);

  useEffect(() => {
    resetForm();
    setSearchQuery('');
    setIs69BModalOpen(false);
  }, [companyId, resetForm]);

  const tpRfcRes = useMemo(() => {
    if (!tpRfc.trim()) return null;
    return validateRfcModulo11(tpRfc);
  }, [tpRfc]);

  const handleRfcChange = (val: string) => {
    const clean = val.toUpperCase().replace(/[^A-Z0-9&Ñ]/g, '');
    setTpRfc(clean);
    if (editingRfc && clean !== editingRfc) {
      setEditingRfc(null);
    }
    if (clean.length >= 12) {
      const check = checkRfc69BStatus(clean);
      setTpEfos(check.status);
    } else {
      setTpEfos('LIMPIO');
    }
  };

  const saveThirdPartyMutation = useMutation({
    mutationFn: async () => {
      if (isReadOnlyClient || isReadOnlyWriteBlocked()) {
        throw new Error(isReadOnlyWriteBlocked() ? getReadOnlyWriteErrorMessage() : 'Modo solo lectura: no es posible modificar el padrón de terceros.');
      }
      const paisNorm = tpPais.trim().toUpperCase();
      const payload = {
        ...(editingId ? { id: editingId } : {}),
        companyId,
        rfc: tpRfc,
        nombre: tpNombre,
        rol: tpRol,
        cuentaOperacionCode: tpExpenseAcc,
        cuentaContrapartidaCode: tpContrapartidaAcc,
        tipoTerceroDiot: tpTipoTercero,
        tipoOperacionDiot: tpOperacion as ThirdPartyRecord['tipoOperacionDiot'],
        tasaIvaDefault: tpIvaRate,
        regionFronteriza: tpIvaRate === 8 ? tpRegionFronteriza : undefined,
        deductiblePct: tpDeductiblePct,
        art5IvaClassification: tpArt5Classification || null,
        estatus69B: tpEfos,
        idFiscal: tpTipoTercero === '05' ? tpIdFiscal.trim() || null : null,
        pais: tpTipoTercero === '05' ? paisNorm || null : null,
        jurisdiccionFiscal:
          tpTipoTercero === '05' && paisNorm === 'ZZZ' ? tpJurisdiccionFiscal.trim() || null : null
      };
      return apiClient.saveThirdParty(payload);
    },
    onSuccess: (saved) => {
      const targetCompanyId = saved.companyId || companyId;
      void queryClient.invalidateQueries({ queryKey: ['third-parties', targetCompanyId] });
      void queryClient.invalidateQueries({ queryKey: ['diot', targetCompanyId] });
      void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', targetCompanyId] });
      resetForm();
      onFeedback(
        `RFC ${saved.rfc} guardado en el Padrón Fiscal con cuenta contable predeterminada ${saved.cuentaOperacionCode}.`
      );
    },
    onError: (err: Error) => {
      onFeedback(toFriendlyErrorMessage(err, 'No se pudo guardar el tercero en el padrón.'), 'error');
    }
  });

  const deleteThirdPartyMutation = useMutation({
    mutationFn: async (thirdPartyId: string) => {
      if (isReadOnlyClient || isReadOnlyWriteBlocked()) {
        throw new Error(isReadOnlyWriteBlocked() ? getReadOnlyWriteErrorMessage() : 'Modo solo lectura: no es posible eliminar terceros.');
      }
      return apiClient.deleteThirdParty(companyId, thirdPartyId);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['third-parties', companyId] });
      void queryClient.invalidateQueries({ queryKey: ['diot', companyId] });
      onFeedback('Tercero eliminado del Padrón Fiscal.');
    },
    onError: (err: Error) => onFeedback(toFriendlyErrorMessage(err, 'No se pudo eliminar el tercero.'), 'error')
  });

  const handle69BImportComplete = (count: number) => {
    if (isReadOnlyClient || isReadOnlyWriteBlocked()) return;
    void queryClient.invalidateQueries({ queryKey: ['third-parties', companyId] });
    void queryClient.invalidateQueries({ queryKey: ['diot', companyId] });
    void queryClient.invalidateQueries({ queryKey: ['fiscal-workpaper', companyId] });
    onFeedback(`¡Lista 69-B del SAT actualizada con éxito! (${count.toLocaleString()} RFCs procesados)`);
  };

  return {
    affectableAccounts, thirdParties, filteredThirdParties, searchQuery, setSearchQuery,
    selectThirdPartyForEdit, resetForm, isEditing, loadingTp, isErrorTp, refetchTp,
    tpRfc, setTpRfc: handleRfcChange, tpNombre, setTpNombre,
    tpRol, setTpRol: handleRolChange, tpTipoTercero, setTpTipoTercero,
    tpIdFiscal, setTpIdFiscal, tpPais, setTpPais, tpJurisdiccionFiscal, setTpJurisdiccionFiscal,
    tpContrapartidaAcc, setTpContrapartidaAcc, tpOperacion, setTpOperacion,
    tpExpenseAcc, setTpExpenseAcc, tpIvaRate, setTpIvaRate,
    tpRegionFronteriza, setTpRegionFronteriza, tpDeductiblePct, setTpDeductiblePct,
    tpArt5Classification, setTpArt5Classification,
    tpEfos, setTpEfos, is69BModalOpen, setIs69BModalOpen, tpRfcRes,
    handleRfcChange, handle69BImportComplete, saveThirdPartyMutation, deleteThirdPartyMutation
  };
}
