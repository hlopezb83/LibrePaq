import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, RefreshCw, ShieldAlert, Users } from 'lucide-react';
import { Button, ClearFiltersButton, EmptyState, LoadingState, SearchInput, SectionCard } from '../../components/ui';
import { useCompany } from '../../context/CompanyContext';
import { apiClient } from '../../lib/api-client';
import { queryKeys } from '../../lib/query-keys';
import { isReadOnlyWriteBlocked } from '../../lib/support-impersonation';
import type { DiotTipoOperacion } from '../../shared/types/fiscal-annual.types';
import type { AccountWithBalance } from '../../shared/types';
import { Importar69BModal } from './Importar69BModal';
import { PadronProveedoresForm } from './PadronProveedoresForm';
import { PadronProveedoresTable } from './PadronProveedoresTable';
import { extractThirdPartyDraft, usePadronProveedores } from './usePadronProveedores';

export interface PadronProveedoresTabProps {
  companyId: string;
  accounts: AccountWithBalance[];
  isReadOnlyClient?: boolean;
  onFeedback: (msg: string, type?: 'success' | 'error') => void;
  initialRfcToClassify?: { rfc: string; nombre?: string; tipoTercero?: '04' | '05' | '15'; tipoOperacion?: DiotTipoOperacion } | null;
  onClearInitialClassify?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function PadronProveedoresTab({
  companyId,
  accounts,
  isReadOnlyClient: isReadOnlyClientProp = false,
  onFeedback,
  initialRfcToClassify,
  onClearInitialClassify,
  onDirtyChange
}: PadronProveedoresTabProps) {
  const { isReadOnlyClient, isReadOnlySupportMode } = useCompany();
  const isReadOnly = Boolean(isReadOnlyClientProp) || isReadOnlyClient || isReadOnlySupportMode;
  const {
    affectableAccounts,
    thirdParties,
    filteredThirdParties,
    searchQuery,
    setSearchQuery,
    selectThirdPartyForEdit,
    resetForm,
    isEditing,
    loadingTp,
    isErrorTp,
    refetchTp,
    tpRfc,
    tpNombre,
    setTpNombre,
    tpRol,
    setTpRol,
    tpTipoTercero,
    setTpTipoTercero,
    tpIdFiscal,
    setTpIdFiscal,
    tpPais,
    setTpPais,
    tpJurisdiccionFiscal,
    setTpJurisdiccionFiscal,
    tpContrapartidaAcc,
    setTpContrapartidaAcc,
    tpOperacion,
    setTpOperacion,
    tpExpenseAcc,
    setTpExpenseAcc,
    tpIvaRate,
    setTpIvaRate,
    tpRegionFronteriza,
    setTpRegionFronteriza,
    tpDeductiblePct,
    setTpDeductiblePct,
    tpArt5Classification,
    setTpArt5Classification,
    tpEfos,
    setTpEfos,
    is69BModalOpen,
    setIs69BModalOpen,
    tpRfcRes,
    handleRfcChange,
    handle69BImportComplete,
    saveThirdPartyMutation,
    deleteThirdPartyMutation
  } = usePadronProveedores({ companyId, accounts, isReadOnlyClient: isReadOnly, onFeedback });

  const editingTp = isEditing ? thirdParties.find((tp) => tp.rfc === tpRfc.trim()) : undefined;
  const editingDraft = editingTp ? extractThirdPartyDraft(editingTp, accounts) : null;
  const isFormDirty = editingDraft
    ? tpNombre !== editingDraft.nombre ||
      tpRol !== editingDraft.rol ||
      tpTipoTercero !== editingDraft.tipoTerceroDiot ||
      tpIdFiscal !== editingDraft.idFiscal ||
      tpPais !== editingDraft.pais ||
      tpJurisdiccionFiscal !== editingDraft.jurisdiccionFiscal ||
      tpContrapartidaAcc !== editingDraft.cuentaContrapartidaCode ||
      tpExpenseAcc !== editingDraft.cuentaOperacionCode ||
      tpIvaRate !== editingDraft.tasaIvaDefault ||
      tpRegionFronteriza !== editingDraft.regionFronteriza ||
      tpDeductiblePct !== editingDraft.deductiblePct ||
      tpArt5Classification !== editingDraft.art5IvaClassification ||
      tpOperacion !== editingDraft.tipoOperacionDiot ||
      tpEfos !== editingDraft.estatus69B
    : Boolean(isEditing) || tpRfc.trim() !== '' || tpNombre.trim() !== '';

  useEffect(() => {
    onDirtyChange?.(isFormDirty);
    return () => onDirtyChange?.(false);
  }, [isFormDirty, onDirtyChange]);

  const queryClient = useQueryClient();
  const cloud69bRfcs = useMemo(
    () =>
      Array.from(
        new Set(thirdParties.map((tp) => tp.rfc.trim().toUpperCase()).filter((r) => r.length >= 12))
      ).sort(),
    [thirdParties]
  );
  const cloud69bRfcsKey = cloud69bRfcs.join(',');
  useQuery({
    queryKey: queryKeys.cloud69bCheck(companyId, cloud69bRfcsKey),
    queryFn: async () => {
      const res = await apiClient.checkRfcsAgainstCloud69B(cloud69bRfcs, companyId);
      if (res.matches.length > 0) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.thirdParties(companyId) });
      }
      return res;
    },
    enabled: Boolean(!isReadOnly && !isReadOnlyWriteBlocked() && companyId && cloud69bRfcs.length > 0),
    staleTime: 5 * 60_000,
    retry: false
  });

  useEffect(() => {
    if (!initialRfcToClassify) return;
    const match = thirdParties.find((tp) => tp.rfc === initialRfcToClassify.rfc);
    if (match) {
      selectThirdPartyForEdit(match);
    } else if (!loadingTp) {
      handleRfcChange(initialRfcToClassify.rfc);
      if (initialRfcToClassify.nombre) setTpNombre(initialRfcToClassify.nombre);
      if (initialRfcToClassify.tipoTercero) setTpTipoTercero(initialRfcToClassify.tipoTercero);
      if (initialRfcToClassify.tipoOperacion) setTpOperacion(initialRfcToClassify.tipoOperacion);
      document.getElementById('tp-operacion-diot')?.focus();
    }
    if (!loadingTp) {
      onClearInitialClassify?.();
    }
  }, [
    initialRfcToClassify,
    thirdParties,
    loadingTp,
    selectThirdPartyForEdit,
    handleRfcChange,
    setTpNombre,
    setTpTipoTercero,
    setTpOperacion,
    onClearInitialClassify
  ]);

  return (
    <div className="space-y-5">
      <SectionCard as="div" bodyClassName="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2.5">
            <Users className="w-5 h-5 text-blue-700" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Padrón Fiscal por RFC, Cuentas Contables Predeterminadas y Lista 69-B SAT
              </h2>
              <p className="text-xs text-slate-600">
                Asigna la cuenta de gasto/ingreso por proveedor o cliente para que el Contabilizador Automático de CFDIs use cuentas específicas
              </p>
            </div>
          </div>
          <Button
            variant="danger-outline"
            size="sm"
            disabled={isReadOnly}
            onClick={() => { if (!isReadOnly) setIs69BModalOpen(true); }}
            title={isReadOnly ? 'Modo solo lectura' : undefined}
            leftIcon={<ShieldAlert className="w-4 h-4" aria-hidden="true" />}
          >
            Importar Lista 69-B del SAT (.CSV)
          </Button>
        </div>

        <PadronProveedoresForm
          isReadOnly={isReadOnly}
          isEditing={isEditing}
          isPending={saveThirdPartyMutation.isPending}
          affectableAccounts={affectableAccounts}
          tpRfc={tpRfc}
          onRfcChange={handleRfcChange}
          tpRfcRes={tpRfcRes}
          tpNombre={tpNombre}
          setTpNombre={setTpNombre}
          tpRol={tpRol}
          setTpRol={setTpRol}
          tpTipoTercero={tpTipoTercero}
          setTpTipoTercero={setTpTipoTercero}
          tpIdFiscal={tpIdFiscal}
          setTpIdFiscal={setTpIdFiscal}
          tpPais={tpPais}
          setTpPais={setTpPais}
          tpJurisdiccionFiscal={tpJurisdiccionFiscal}
          setTpJurisdiccionFiscal={setTpJurisdiccionFiscal}
          tpContrapartidaAcc={tpContrapartidaAcc}
          setTpContrapartidaAcc={setTpContrapartidaAcc}
          tpExpenseAcc={tpExpenseAcc}
          setTpExpenseAcc={setTpExpenseAcc}
          tpIvaRate={tpIvaRate}
          setTpIvaRate={setTpIvaRate}
          tpRegionFronteriza={tpRegionFronteriza}
          setTpRegionFronteriza={setTpRegionFronteriza}
          tpDeductiblePct={tpDeductiblePct}
          setTpDeductiblePct={setTpDeductiblePct}
          tpArt5Classification={tpArt5Classification}
          setTpArt5Classification={setTpArt5Classification}
          tpOperacion={tpOperacion}
          setTpOperacion={setTpOperacion}
          tpEfos={tpEfos}
          setTpEfos={setTpEfos}
          onSubmit={() => saveThirdPartyMutation.mutate()}
          onReset={resetForm}
        />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="w-full sm:w-80">
              <label htmlFor="padron-search" className="visually-hidden">
                Buscar proveedor o cliente por RFC, Razón Social o cuenta
              </label>
              <SearchInput
                id="padron-search"
                size="sm"
                value={searchQuery}
                onChange={setSearchQuery}
                clearLabel="Limpiar búsqueda de padrón"
                placeholder="Buscar RFC, razón social o cuenta..."
              />
            </div>
            {searchQuery.trim() !== '' && (
              <ClearFiltersButton
                onClick={() => setSearchQuery('')}
                label={`Limpiar (${filteredThirdParties.length}/${thirdParties.length})`}
              />
            )}
          </div>
          <span role="status" aria-live="polite" className="text-[11px] font-mono text-slate-600">
            Mostrando <strong>{filteredThirdParties.length}</strong> de {thirdParties.length} terceros
          </span>
        </div>

        {isErrorTp ? (
          <div role="alert" className="max-w-lg mx-auto my-6">
            <EmptyState
              variant="dashed"
              tone="red"
              icon={<AlertCircle className="w-6 h-6" aria-hidden="true" />}
              title="Error al cargar el padrón fiscal de terceros"
              actions={
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => void refetchTp()}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Reintentar
                </Button>
              }
            />
          </div>
        ) : loadingTp ? (
          <LoadingState title="Cargando padrón fiscal de terceros..." />
        ) : (
          <PadronProveedoresTable
            thirdParties={filteredThirdParties}
            totalCount={thirdParties.length}
            editingRfc={tpRfc}
            isReadOnlyClient={isReadOnly}
            isDeleting={deleteThirdPartyMutation.isPending}
            onEditThirdParty={selectThirdPartyForEdit}
            onDeleteThirdParty={(id, options) => deleteThirdPartyMutation.mutate(id, options)}
            onClearSearch={() => setSearchQuery('')}
          />
        )}
      </SectionCard>

      <Importar69BModal
        isOpen={!isReadOnly && is69BModalOpen}
        onClose={() => setIs69BModalOpen(false)}
        onImportComplete={handle69BImportComplete}
      />
    </div>
  );
}
