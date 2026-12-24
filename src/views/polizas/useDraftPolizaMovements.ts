import { useCallback } from 'react';
import { fromCents, resolveFiscalAccount, toCents } from '../../shared/accounting-engine';
import type { PolizaTemplate } from '../../shared/types';
import type { DraftMovement } from './PolizaEditorModal';
import { useCuadrePartidas } from './useCuadrePartidas';
import { cuentasSinBanco } from './bancosDePoliza';
import { useEstadoPartidas } from './useEstadoPartidas';

export function useDraftPolizaMovements(...args: Parameters<typeof useEstadoPartidas>) {
  const state = useEstadoPartidas(...args);
  const {
    accounts, predictedNextFolio, setTipo, setConcepto, toast, movements, setMovements,
    totalCargos, totalAbonos, difference, isBalanced, tryResolveAccount
  } = state;
  const { autoBalanceDifference, applyBalanceToRow, addIva16Line } = useCuadrePartidas(state);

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
    const affectable = cuentasSinBanco(accounts.filter((a) => a.isAffectable));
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
