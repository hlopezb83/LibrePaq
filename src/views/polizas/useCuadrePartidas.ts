import { useCallback } from 'react';
import { calculateDraftIva, isIvaAccountCode } from './ivaDraft';
import { formatCurrency } from '../../lib/formatters';
import { fromCents, sumCents, toCents } from '../../shared/accounting-engine';
import { type useEstadoPartidas } from './useEstadoPartidas';

type Partidas = ReturnType<typeof useEstadoPartidas>;

function cuadrarImportes(
  m: Partidas['movements'][number], accounts: Partidas['accounts'], nextCargo: number, nextAbono: number
) {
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
}

export function useCuadrePartidas(state: ReturnType<typeof useEstadoPartidas>) {
  const {
    accounts, toast, movements, setMovements, diffCents, tryResolveAccount
  } = state;

  const autoBalanceDifference = useCallback(() => {
    if (diffCents === 0 || movements.length === 0) return;
    const absDiff = fromCents(Math.abs(diffCents));
    const targetIdx = movements.findIndex((m) => m.cargo === 0 && m.abono === 0);
    if (targetIdx !== -1) {
      setMovements((prev) =>
        prev.map((m, idx) => {
          if (idx !== targetIdx) return m;
          return cuadrarImportes(m, accounts, diffCents < 0 ? absDiff : 0, diffCents > 0 ? absDiff : 0);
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
  }, [accounts, diffCents, movements, tryResolveAccount, toast]);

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
        return cuadrarImportes(m, accounts, nextCargo, nextAbono);
      });
    });
    toast.success('Fila Cuadrada', `Se ajustó la diferencia de ${formatCurrency(absDiff)}.`);
  }, [accounts, diffCents, movements.length, toast]);

  const addIva16Line = useCallback((baseIndex: number) => {
    const baseRow = movements[baseIndex];
    if (!baseRow) return;
    const baseAcc = accounts.find((a) => a.id === baseRow.accountId);
    if (isIvaAccountCode(baseAcc?.code)) {
      toast.info(
        'Partida de IVA existente',
        'La fila seleccionada ya corresponde a una cuenta de IVA; selecciona la partida base de ingreso o gasto.'
      );
      return;
    }
    const { baseCents, ivaCents, hasExistingIva } = calculateDraftIva(baseRow, movements, accounts);
    if (baseCents <= 0 || ivaCents <= 0) {
      toast.info(
        'Ingresa un importe base primero',
        'Captura un Cargo o Abono mayor a $0.00 en la partida para desglosar el IVA 16% (F4).'
      );
      return;
    }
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
      _ivaBaseRowId: baseRow._rowId,
      businessSegmentId: baseRow.businessSegmentId ?? null,
      cfdiUuid: baseRow.cfdiUuid ?? null,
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
  }, [accounts, movements, tryResolveAccount, toast]);


  return { autoBalanceDifference, applyBalanceToRow, addIva16Line };
}
