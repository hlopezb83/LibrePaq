import React from 'react';
import type { Account, BusinessSegment, CfdiDocument } from '../../shared/types';
import type { DraftMovement } from './poliza-editor.types';
import { TablaMovimientos } from './TablaMovimientos';

interface PolizaMovementsTableProps {
  isPeriodLocked?: boolean;
  movements: DraftMovement[];
  setMovements: React.Dispatch<React.SetStateAction<DraftMovement[]>>;
  accounts: Account[];
  affectableAccounts: Account[];
  businessSegments?: BusinessSegment[];
  cfdiUuids?: string[];
  allCfdis?: CfdiDocument[];
  concepto: string;
  difference: number;
  totalCargos: number;
  totalAbonos: number;
  accountRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  referenciaRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  conceptoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  cargoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  abonoRefs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  addIva16Line: (idx: number) => void;
  autoBalanceDifference: () => void;
  applyBalanceToRow: (idx: number, type: 'cargo' | 'abono') => void;
  onLastRowSubmitFocus: () => void;
}

export function useTablaMovimientos({
  isPeriodLocked = false,
  movements,
  setMovements,
  accounts,
  affectableAccounts,
  businessSegments = [],
  cfdiUuids = [],
  allCfdis = [],
  concepto,
  difference,
  totalCargos,
  totalAbonos,
  accountRefs,
  referenciaRefs,
  conceptoRefs,
  cargoRefs,
  abonoRefs,
  addIva16Line,
  autoBalanceDifference,
  applyBalanceToRow,
  onLastRowSubmitFocus
}: PolizaMovementsTableProps) {
  const [activeRowIdx, setActiveRowIdx] = React.useState(0);
  const [liveAnnouncement, setLiveAnnouncement] = React.useState('');
  const prevLengthRef = React.useRef(movements.length);

  React.useEffect(() => {
    if (movements.length > prevLengthRef.current) {
      const targetIdx = movements.length - 1;
      setLiveAnnouncement(`Partida ${movements.length} agregada. Total: ${movements.length} partidas.`);
      requestAnimationFrame(() => {
        const targetInput = accountRefs.current[targetIdx];
        targetInput?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        targetInput?.focus();
        targetInput?.select();
      });
    }
    prevLengthRef.current = movements.length;
  }, [movements.length, accountRefs]);

  const handleDeleteRow = React.useCallback(
    (idx: number) => {
      setLiveAnnouncement(
        `Partida ${idx + 1} eliminada. Quedan ${Math.max(0, movements.length - 1)} partidas.`
      );
      setMovements((prev) => prev.filter((_, i) => i !== idx));
      const fallbackIdx = Math.max(0, idx - 1);
      requestAnimationFrame(() => {
        accountRefs.current[fallbackIdx]?.focus();
      });
    },
    [movements.length, setMovements, accountRefs]
  );

  const accountsById = React.useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  const cfdisByUuid = React.useMemo(
    () => new Map(allCfdis.map((c) => [c.uuid.toUpperCase(), c])),
    [allCfdis]
  );

  return {
    isPeriodLocked, movements, setMovements, accounts, affectableAccounts, businessSegments,
    cfdiUuids, concepto, difference, totalCargos, totalAbonos, accountRefs, referenciaRefs,
    conceptoRefs, cargoRefs, abonoRefs, addIva16Line, autoBalanceDifference,
    applyBalanceToRow, onLastRowSubmitFocus, activeRowIdx, setActiveRowIdx, liveAnnouncement,
    handleDeleteRow, accountsById, cfdisByUuid
  };
}

export function PolizaMovementsTable(props: PolizaMovementsTableProps) {
  const estado = useTablaMovimientos(props);
  return <TablaMovimientos {...estado} />;
}
