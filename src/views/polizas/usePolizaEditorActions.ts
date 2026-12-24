import { useCallback, useEffect, useRef } from 'react';
import { useToast } from '../../context/ToastContext';
import { toFriendlyErrorMessage } from '../../lib/friendly-error';
import type { AccountWithBalance, CfdiDocument, Poliza, PolizaTemplate, PolizaType } from '../../shared/types';
import { buildPlanDraftsFromCfdi, collectPolizaUniqueUuids, type PolizaPeriodScope } from './filterPolizas';
import {
  buildInitialPolizaMovements,
  createPolizaSnapshot,
  mapPolizaMovementsToDraft,
  type PolizaEditorSnapshot
} from './polizaDirtyCheck';
import { isPolizaPeriodLockedForScope } from './polizaEditorHelpers';
import type { DraftMovement } from './PolizaEditorModal';
import { limpiarBancosDeCopia } from './bancosDePoliza';
import { bankChoiceRequired } from '../../shared/engine/add-posting-bank-choice';

export function usePolizaEditorActions(params: {
  accounts: AccountWithBalance[];
  affectableAccounts: AccountWithBalance[];
  cfdis: CfdiDocument[];
  defaultPeriodDate: string;
  periodScope: PolizaPeriodScope;
  isPeriodLocked: boolean;
  isReadOnlyClient: boolean;
  isWriteBlocked: boolean;
  isAuxiliar: boolean;
  periodLocksMap: Record<number, boolean>;
  tipo: PolizaType;
  fecha: string;
  concepto: string;
  cfdiUuids: string[];
  movements: DraftMovement[];
  isDraftDirtyRef: React.MutableRefObject<boolean>;
  setEditingPolizaId: React.Dispatch<React.SetStateAction<string | null>>;
  setEditingPolizaPeriodo: React.Dispatch<React.SetStateAction<number | null>>;
  setTipo: React.Dispatch<React.SetStateAction<PolizaType>>;
  setFecha: React.Dispatch<React.SetStateAction<string>>;
  setConcepto: React.Dispatch<React.SetStateAction<string>>;
  setCfdiUuids: React.Dispatch<React.SetStateAction<string[]>>;
  setPendingCfdiOverwriteUuid: React.Dispatch<React.SetStateAction<string | null>>;
  setFormError: React.Dispatch<React.SetStateAction<string | null>>;
  setMovements: React.Dispatch<React.SetStateAction<DraftMovement[]>>;
  setInitialSnapshot: React.Dispatch<React.SetStateAction<PolizaEditorSnapshot | null>>;
  setEditorSessionId: React.Dispatch<React.SetStateAction<number>>;
  setIsEditorOpen: React.Dispatch<React.SetStateAction<boolean>>;
  applySavedTemplate: (tpl: PolizaTemplate) => void;
}) {
  const {
    accounts, affectableAccounts, cfdis, defaultPeriodDate, periodScope, isPeriodLocked, isReadOnlyClient,
    isWriteBlocked, isAuxiliar, periodLocksMap, tipo, fecha, concepto, cfdiUuids, movements, isDraftDirtyRef,
    setEditingPolizaId, setEditingPolizaPeriodo, setTipo, setFecha, setConcepto, setCfdiUuids,
    setPendingCfdiOverwriteUuid, setFormError, setMovements, setInitialSnapshot, setEditorSessionId,
    setIsEditorOpen, applySavedTemplate
  } = params;
  const toast = useToast();
  const pendingTemplateSnapshotRef = useRef(false);

  const openEditorWithDraft = useCallback(
    (p: {
      editId: string | null;
      editPeriodo?: number | null;
      nextTipo: PolizaType;
      nextFecha: string;
      nextConcepto: string;
      nextUuids: string[];
      nextMovements: ReturnType<typeof buildInitialPolizaMovements>;
    }) => {
      setEditingPolizaId(p.editId);
      setEditingPolizaPeriodo(p.editPeriodo ?? null);
      setTipo(p.nextTipo);
      setFecha(p.nextFecha);
      setConcepto(p.nextConcepto);
      setCfdiUuids(p.nextUuids);
      setFormError(null);
      setMovements(p.nextMovements);
      setInitialSnapshot(
        createPolizaSnapshot({
          tipo: p.nextTipo, fecha: p.nextFecha, concepto: p.nextConcepto, cfdiUuids: p.nextUuids, movements: p.nextMovements
        })
      );
      setEditorSessionId((prev) => prev + 1);
      setIsEditorOpen(true);
      requestAnimationFrame(() => document.getElementById('pol-concepto')?.focus());
    },
    [setEditingPolizaId, setEditingPolizaPeriodo, setTipo, setFecha, setConcepto, setCfdiUuids, setFormError, setMovements, setInitialSnapshot, setEditorSessionId, setIsEditorOpen]
  );

  const openNewPolizaModal = useCallback(() => {
    if (isWriteBlocked) return;
    openEditorWithDraft({
      editId: null, editPeriodo: null, nextTipo: 'DIARIO', nextFecha: defaultPeriodDate,
      nextConcepto: '', nextUuids: [], nextMovements: buildInitialPolizaMovements(affectableAccounts)
    });
  }, [isWriteBlocked, openEditorWithDraft, defaultPeriodDate, affectableAccounts]);

  const openEditPolizaModal = useCallback((pol: Poliza) => {
    const targetLocked = isPolizaPeriodLockedForScope({ periodScope, periodo: pol.periodo, isPeriodLocked, periodLocksMap });
    if (isReadOnlyClient || targetLocked || (isAuxiliar && (pol.reviewStatus ?? 'APROBADA') === 'APROBADA')) return;
    openEditorWithDraft({
      editId: pol.id, editPeriodo: pol.periodo, nextTipo: pol.tipo, nextFecha: pol.fecha,
      nextConcepto: pol.concepto, nextUuids: collectPolizaUniqueUuids(pol), nextMovements: mapPolizaMovementsToDraft(pol, true)
    });
  }, [isReadOnlyClient, isAuxiliar, periodScope, isPeriodLocked, periodLocksMap, openEditorWithDraft]);

  const openDuplicatePolizaModal = (pol: Poliza) => {
    const targetLocked = isPolizaPeriodLockedForScope({ periodScope, periodo: pol.periodo, isPeriodLocked, periodLocksMap });
    if (isReadOnlyClient || targetLocked) return;
    openEditorWithDraft({
      editId: null, editPeriodo: null, nextTipo: pol.tipo,
      nextFecha: periodScope !== 'CURRENT' && isPeriodLocked ? pol.fecha : defaultPeriodDate,
      nextConcepto: `${pol.concepto} (Copia)`, nextUuids: [],
      nextMovements: limpiarBancosDeCopia(mapPolizaMovementsToDraft(pol, false), accounts)
    });
    toast.info('Póliza Duplicada', 'Revisa los importes y fecha antes de guardar.');
  };

  const openNewPolizaWithTemplate = useCallback((tpl: PolizaTemplate) => {
    if (isWriteBlocked) return;
    openNewPolizaModal();
    pendingTemplateSnapshotRef.current = true;
    applySavedTemplate(tpl);
  }, [isWriteBlocked, openNewPolizaModal, applySavedTemplate]);

  useEffect(() => {
    if (!pendingTemplateSnapshotRef.current) return;
    pendingTemplateSnapshotRef.current = false;
    setInitialSnapshot(createPolizaSnapshot({ tipo, fecha, concepto, cfdiUuids, movements }));
  }, [tipo, fecha, concepto, cfdiUuids, movements, setInitialSnapshot]);

  const handleAddCfdiUuid = (rawUuid: string) => {
    const clean = rawUuid.trim().toUpperCase();
    if (clean) setCfdiUuids((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
  };

  const handleRemoveCfdiUuid = (rawUuid: string) => {
    const clean = rawUuid.trim().toUpperCase();
    setCfdiUuids((prev) => prev.filter((u) => u !== clean));
    setMovements((prev) => prev.map((mv) => (mv.cfdiUuid?.trim().toUpperCase() === clean ? { ...mv, cfdiUuid: null } : mv)));
  };

  const handleSelectCfdiForForm = (uuid: string, options?: { confirmed?: boolean }) => {
    const clean = uuid.trim().toUpperCase();
    if (!clean) { setCfdiUuids([]); setPendingCfdiOverwriteUuid(null); return; }
    if (!options?.confirmed && isDraftDirtyRef.current) { setPendingCfdiOverwriteUuid(clean); return; }
    const target = cfdis.find((c) => c.uuid.toUpperCase() === clean);
    setPendingCfdiOverwriteUuid(null);
    const attach = () => setCfdiUuids((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    const registered = bankChoiceRequired(accounts);
    if (!registered || !target) attach();
    if (!target) return;
    try {
      const built = buildPlanDraftsFromCfdi(target, accounts);
      if (registered) attach();
      setTipo(built.tipo); setFecha(built.fecha); setConcepto(built.concepto);
      setMovements(built.movements); setFormError(null);
      toast.info('Asiento Pre-Llenado desde CFDI', 'Cuentas e IVA sugeridos por el ADD.');
    } catch (err: unknown) {
      const msg = toFriendlyErrorMessage(err, 'No fue posible pre-llenar el asiento desde el CFDI.');
      setFormError(registered ? `${msg} Abre el comprobante en la Bóveda para revisar la contracuenta.` : msg);
    }
  };

  return {
    openNewPolizaModal,
    openEditPolizaModal,
    openDuplicatePolizaModal,
    openNewPolizaWithTemplate,
    handleAddCfdiUuid,
    handleRemoveCfdiUuid,
    handleSelectCfdiForForm
  };
}
