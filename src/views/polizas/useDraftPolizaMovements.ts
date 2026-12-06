import { useState, useCallback } from 'react';
import { useToast } from '../../context/ToastContext';
import { formatCurrency } from '../../lib/formatters';
import {
  fromCents,
  resolveFiscalAccount,
  sumCents,
  toCents
} from '../../shared/accounting-engine';
import type { Account, PolizaTemplate, PolizaType } from '../../shared/types';
import type { DraftMovement } from './PolizaEditorModal';

export function useDraftPolizaMovements(
  accounts: Account[],
  predictedNextFolio: number,
  setTipo: (t: PolizaType) => void,
  setConcepto: (c: string) => void
) {
  const toast = useToast();
  const [movements, setMovements] = useState<DraftMovement[]>([
    { _rowId: 'init-0', accountId: '', referencia: 'REF-01', concepto: '', cargo: 0, abono: 0 },
    { _rowId: 'init-1', accountId: '', referencia: 'REF-01', concepto: '', cargo: 0, abono: 0 }
  ]);

  const totalCargosCents = sumCents(movements.map((m) => m.cargo));
  const totalAbonosCents = sumCents(movements.map((m) => m.abono));
  const totalCargos = fromCents(totalCargosCents);
  const totalAbonos = fromCents(totalAbonosCents);
  const diffCents = totalCargosCents - totalAbonosCents;
  const difference = fromCents(diffCents);
  const isBalanced = totalCargosCents === totalAbonosCents && totalCargosCents > 0;

  const tryResolveAccount = useCallback(
    (roleKey: Parameters<typeof resolveFiscalAccount>[1]): Account | null => {
      try {
        return resolveFiscalAccount(accounts, roleKey);
      } catch {
        return null;
      }
    },
    [accounts]
  );

  const autoBalanceDifference = useCallback(() => {
    if (diffCents === 0 || movements.length === 0) return;
    const absDiff = fromCents(Math.abs(diffCents));
    const targetIdx = movements.findIndex((m) => m.cargo === 0 && m.abono === 0);
    if (targetIdx !== -1) {
      setMovements((prev) =>
        prev.map((m, idx) => {
          if (idx !== targetIdx) return m;
          return {
            ...m,
            cargo: diffCents < 0 ? absDiff : 0,
            abono: diffCents > 0 ? absDiff : 0
          };
        })
      );
      toast.success('Renglón Cuadrado', `Se asignó la diferencia de ${formatCurrency(absDiff)}.`);
      return;
    }
    const defaultAcc = tryResolveAccount(
      diffCents > 0 ? 'BANCO_PRINCIPAL' : 'PROVEEDORES_NACIONALES'
    );
    setMovements((prev) => [
      ...prev,
      {
        _rowId: crypto.randomUUID(),
        accountId: defaultAcc?.id ?? '',
        referencia: 'AJUSTE',
        concepto: 'Cuadre automático de partida doble',
        cargo: diffCents < 0 ? absDiff : 0,
        abono: diffCents > 0 ? absDiff : 0
      }
    ]);
    if (defaultAcc) {
      toast.success('Partida de Cuadre Agregada', `Se insertó renglón con cuenta ${defaultAcc.code}.`);
    } else {
      toast.warning(
        'Partida de cuadre sin cuenta automática',
        'No se encontró la cuenta sugerida en el catálogo. Selecciónala manualmente.'
      );
    }
  }, [diffCents, movements, tryResolveAccount, toast]);

  const applyBalanceToRow = useCallback((rowIndex: number, type?: 'cargo' | 'abono') => {
    if (diffCents === 0 || rowIndex < 0 || rowIndex >= movements.length) return;
    const absDiff = fromCents(Math.abs(diffCents));
    const targetType = type || (diffCents < 0 ? 'cargo' : 'abono');
    setMovements((prev) => {
      const prevCargos = sumCents(prev.map((m) => m.cargo));
      const prevAbonos = sumCents(prev.map((m) => m.abono));
      return prev.map((m, idx) => {
        if (idx !== rowIndex) return m;
        const otherCargos = prevCargos - toCents(m.cargo);
        const otherAbonos = prevAbonos - toCents(m.abono);
        let nextCargo = 0;
        let nextAbono = 0;
        if (targetType === 'cargo') {
          const desiredCargo = otherAbonos - otherCargos;
          if (desiredCargo >= 0) {
            nextCargo = fromCents(desiredCargo);
          } else {
            nextAbono = fromCents(Math.abs(desiredCargo));
          }
        } else {
          const desiredAbono = otherCargos - otherAbonos;
          if (desiredAbono >= 0) {
            nextAbono = fromCents(desiredAbono);
          } else {
            nextCargo = fromCents(Math.abs(desiredAbono));
          }
        }
        const acc = accounts.find((a) => a.id === m.accountId);
        const tc =
          typeof m.tipoCambio === 'number' && Number.isFinite(m.tipoCambio) && m.tipoCambio > 0
            ? m.tipoCambio
            : 0;
        if (acc?.currency === 'USD' && tc > 0) {
          return {
            ...m,
            cargo: nextCargo,
            abono: nextAbono,
            cargoMe: nextCargo > 0 ? fromCents(Math.round(toCents(nextCargo) / tc)) : 0,
            abonoMe: nextAbono > 0 ? fromCents(Math.round(toCents(nextAbono) / tc)) : 0
          };
        }
        return { ...m, cargo: nextCargo, abono: nextAbono };
      });
    });
    toast.success('Fila Cuadrada', `Se ajustó la diferencia de ${formatCurrency(absDiff)}.`);
  }, [accounts, diffCents, movements.length, toast]);

  const addIva16Line = useCallback((baseIndex: number) => {
    const baseRow = movements[baseIndex];
    if (!baseRow) return;
    const isIvaAccountCode = (code?: string | null) =>
      /^(118|119|208|209)/.test((code || '').trim());
    const baseAcc = accounts.find((a) => a.id === baseRow.accountId);
    if (isIvaAccountCode(baseAcc?.code)) {
      toast.info(
        'Partida de IVA existente',
        'La fila seleccionada ya corresponde a una cuenta de IVA; selecciona la partida base de ingreso o gasto.'
      );
      return;
    }
    const rowCents = baseRow.cargo > 0 ? toCents(baseRow.cargo) : toCents(baseRow.abono);
    if (rowCents <= 0) {
      toast.info(
        'Ingresa un importe base primero',
        'Captura un Cargo o Abono mayor a $0.00 en la partida para desglosar el IVA 16% (F4).'
      );
      return;
    }
    const sameSideIsCargo = baseRow.cargo > 0;
    const baseCents = sumCents(
      movements
        .filter((m) => {
          const mAcc = accounts.find((a) => a.id === m.accountId);
          return !isIvaAccountCode(mAcc?.code);
        })
        .map((m) => (sameSideIsCargo ? m.cargo : m.abono))
    );
    const ivaCents = Math.round(baseCents * 0.16);
    const hasExistingIva = movements.some((m, idx) => {
      if (idx === baseIndex) return false;
      const mAcc = accounts.find((a) => a.id === m.accountId);
      if (!isIvaAccountCode(mAcc?.code)) return false;
      const mCents = sameSideIsCargo ? toCents(m.cargo) : toCents(m.abono);
      const sameRef =
        Boolean(baseRow.referencia.trim()) &&
        m.referencia.trim().toUpperCase() === baseRow.referencia.trim().toUpperCase();
      return sameRef || mCents === ivaCents;
    });
    if (hasExistingIva) {
      toast.info(
        'IVA 16% ya desglosado',
        'Esta operación ya cuenta con una partida de IVA registrada y no se duplicará.'
      );
      return;
    }
    const ivaAcc = tryResolveAccount(
      baseRow.cargo > 0 ? 'IVA_ACREDITABLE_PAGADO' : 'IVA_TRASLADADO_COBRADO'
    );
    const ivaRowData = {
      accountId: ivaAcc?.id ?? '',
      referencia: baseRow.referencia,
      concepto: `IVA 16% de ${baseRow.referencia || 'operación'}`,
      cargo: baseRow.cargo > 0 ? fromCents(ivaCents) : 0,
      abono: baseRow.abono > 0 ? fromCents(ivaCents) : 0
    };
    const nextRow = movements[baseIndex + 1];
    const isNextRowEmpty =
      nextRow !== undefined &&
      nextRow.cargo === 0 &&
      nextRow.abono === 0 &&
      !nextRow.concepto.trim();

    if (isNextRowEmpty) {
      setMovements((prev) =>
        prev.map((m, idx) => (idx === baseIndex + 1 ? { ...m, ...ivaRowData } : m))
      );
    } else {
      setMovements((prev) => [
        ...prev,
        {
          _rowId: crypto.randomUUID(),
          ...ivaRowData
        }
      ]);
    }
    if (ivaAcc) {
      toast.info('Línea de IVA 16% Generada', `Calculado sobre ${formatCurrency(fromCents(baseCents))}.`);
    } else {
      toast.warning(
        'Línea de IVA 16% agregada sin cuenta',
        `Se calculó el IVA sobre ${formatCurrency(fromCents(baseCents))}; selecciona la cuenta de IVA manualmente.`
      );
    }
  }, [movements, tryResolveAccount, toast]);

  const applyQuickTemplate = useCallback((tpl: 'GASTO_16' | 'VENTA_PPD' | 'PAGO_IMPUESTOS') => {
    const ref = `TPL-${String(predictedNextFolio).padStart(3, '0')}`;
    let hasMissing = false;
    const pickId = (roleKey: Parameters<typeof resolveFiscalAccount>[1]): string => {
      const acc = tryResolveAccount(roleKey);
      if (!acc) hasMissing = true;
      return acc?.id ?? '';
    };

    if (tpl === 'GASTO_16') {
      setTipo('EGRESO');
      setConcepto('Pago de Servicios Operativos con IVA Acreditable 16%');
      setMovements([
        { _rowId: crypto.randomUUID(), accountId: pickId('HONORARIOS_SERVICIOS'), referencia: ref, concepto: 'Gasto operativo gravado 16%', cargo: 1000, abono: 0 },
        { _rowId: crypto.randomUUID(), accountId: pickId('IVA_ACREDITABLE_PAGADO'), referencia: ref, concepto: 'IVA Acreditable Pagado 16%', cargo: 160, abono: 0 },
        { _rowId: crypto.randomUUID(), accountId: pickId('BANCO_PRINCIPAL'), referencia: ref, concepto: 'Pago desde Bancos', cargo: 0, abono: 1160 }
      ]);
    } else if (tpl === 'VENTA_PPD') {
      setTipo('DIARIO');
      setConcepto('Venta de Servicios a Crédito (PPD) con IVA por Cobrar');
      setMovements([
        { _rowId: crypto.randomUUID(), accountId: pickId('CLIENTES_NACIONALES'), referencia: ref, concepto: 'Cliente Nacional (Factura PPD)', cargo: 5800, abono: 0 },
        { _rowId: crypto.randomUUID(), accountId: pickId('INGRESOS_TASA_16'), referencia: ref, concepto: 'Ingresos por Venta Tasa 16%', cargo: 0, abono: 5000 },
        { _rowId: crypto.randomUUID(), accountId: pickId('IVA_TRASLADADO_NO_COBRADO'), referencia: ref, concepto: 'IVA Trasladado No Cobrado 16%', cargo: 0, abono: 800 }
      ]);
    } else {
      setTipo('EGRESO');
      setConcepto('Pago de Impuestos Federales SAT (ISR / IVA Día 17)');
      setMovements([
        { _rowId: crypto.randomUUID(), accountId: pickId('PROVISION_ISR_POR_PAGAR'), referencia: ref, concepto: 'Pago ISR Provisional del Periodo', cargo: 2000, abono: 0 },
        { _rowId: crypto.randomUUID(), accountId: pickId('PROVISION_IVA_POR_PAGAR'), referencia: ref, concepto: 'Pago IVA Definitivo del Periodo', cargo: 1500, abono: 0 },
        { _rowId: crypto.randomUUID(), accountId: pickId('BANCO_PRINCIPAL'), referencia: ref, concepto: 'Transferencia Pago de Impuestos SAT', cargo: 0, abono: 3500 }
      ]);
    }
    if (hasMissing) {
      toast.warning(
        'Plantilla aplicada con cuentas faltantes',
        'Algunas cuentas sugeridas no existen en el catálogo; selecciónalas manualmente.'
      );
    } else {
      toast.success('Plantilla Contable Aplicada', 'Se preconfiguraron las cuentas e importes balanceados.');
    }
  }, [predictedNextFolio, tryResolveAccount, setTipo, setConcepto, toast]);

  const applySavedTemplate = useCallback((tpl: PolizaTemplate, baseAmount = 1000) => {
    const affectable = accounts.filter((a) => a.isAffectable);
    const affectableByCode = new Map(affectable.map((a) => [a.code, a]));
    const missingCodes: string[] = [];
    setTipo(tpl.tipo);
    setConcepto(tpl.conceptoDefault || tpl.name);
    const baseCents = toCents(baseAmount);
    const nextMovs: DraftMovement[] = tpl.movementsJson.map((m, idx) => {
      const resolvedAcc = affectableByCode.get(m.accountCode);
      if (!resolvedAcc && m.accountCode) {
        missingCodes.push(m.accountCode);
      }
      const cargo =
        m.cargoFixed !== undefined && m.cargoFixed > 0
          ? Number(m.cargoFixed)
          : m.cargoPct && m.cargoPct > 0
            ? fromCents(Math.round((baseCents * m.cargoPct) / 100))
            : 0;
      const abono =
        m.abonoFixed !== undefined && m.abonoFixed > 0
          ? Number(m.abonoFixed)
          : m.abonoPct && m.abonoPct > 0
            ? fromCents(Math.round((baseCents * m.abonoPct) / 100))
            : 0;
      return {
        _rowId: crypto.randomUUID(),
        accountId: resolvedAcc?.id || '',
        referencia: m.referencia || `PRE-${idx + 1}`,
        concepto: m.concepto || tpl.conceptoDefault || tpl.name,
        cargo,
        abono,
        businessSegmentId: m.businessSegmentId ?? null
      };
    });
    if (nextMovs.length > 0) setMovements(nextMovs);
    if (missingCodes.length > 0) {
      toast.warning(
        `Pre-póliza "${tpl.name}" aplicada con cuentas faltantes`,
        `Selecciona cuenta afectable manualmente para: ${Array.from(new Set(missingCodes)).join(', ')}.`
      );
    } else {
      toast.success(`Pre-póliza "${tpl.name}" aplicada`, 'Revisa los importes antes de guardar.');
    }
  }, [accounts, setTipo, setConcepto, toast]);

  const resetDraftMovements = useCallback(() => {
    setMovements([
      { _rowId: crypto.randomUUID(), accountId: '', referencia: 'REF-01', concepto: '', cargo: 0, abono: 0 },
      { _rowId: crypto.randomUUID(), accountId: '', referencia: 'REF-01', concepto: '', cargo: 0, abono: 0 }
    ]);
  }, []);

  return {
    movements,
    setMovements,
    resetDraftMovements,
    totalCargos,
    totalAbonos,
    difference,
    isBalanced,
    autoBalanceDifference,
    applyBalanceToRow,
    addIva16Line,
    applyQuickTemplate,
    applySavedTemplate
  };
}
