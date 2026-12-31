import { useCallback } from 'react';
import { fromCents, toCents } from '../../shared/accounting-engine';
import type { PolizaTemplate } from '../../shared/types';
import type { DraftMovement } from './PolizaEditorModal';
import { useCuadrePartidas } from './useCuadrePartidas';
import { cuentasSinBanco } from './bancosDePoliza';
import { buildInitialPolizaMovements } from './polizaDirtyCheck';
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
    const line = (role: Parameters<typeof tryResolveAccount>[0], concepto: string, cargo: number, abono: number) => {
      const _rowId = crypto.randomUUID();
      const acc = tryResolveAccount(role);
      if (!acc) hasMissing = true;
      return { _rowId, accountId: acc?.id ?? '', referencia: ref, concepto, cargo, abono };
    };

    if (tpl === 'GASTO_16') {
      setTipo('EGRESO');
      setConcepto('Pago de Servicios Operativos con IVA Acreditable 16%');
      setMovements([
        line('HONORARIOS_SERVICIOS', 'Gasto operativo gravado 16%', 1000, 0),
        line('IVA_ACREDITABLE_PAGADO', 'IVA Acreditable Pagado 16%', 160, 0),
        line('BANCO_PRINCIPAL', 'Pago desde Bancos', 0, 1160)
      ]);
    } else if (tpl === 'VENTA_PPD') {
      setTipo('DIARIO');
      setConcepto('Venta de Servicios a Crédito (PPD) con IVA por Cobrar');
      setMovements([
        line('CLIENTES_NACIONALES', 'Cliente Nacional (Factura PPD)', 5800, 0),
        line('INGRESOS_TASA_16', 'Ingresos por Venta Tasa 16%', 0, 5000),
        line('IVA_TRASLADADO_NO_COBRADO', 'IVA Trasladado No Cobrado 16%', 0, 800)
      ]);
    } else {
      setTipo('EGRESO');
      setConcepto('Pago de Impuestos Federales SAT (ISR / IVA Día 17)');
      setMovements([
        line('PROVISION_ISR_POR_PAGAR', 'Pago ISR Provisional del Periodo', 2000, 0),
        line('PROVISION_IVA_POR_PAGAR', 'Pago IVA Definitivo del Periodo', 1500, 0),
        line('BANCO_PRINCIPAL', 'Transferencia Pago de Impuestos SAT', 0, 3500)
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
    const amount = (fixed?: number, pct?: number) => {
      if (fixed !== undefined && fixed > 0) return Number(fixed);
      return pct && pct > 0 ? fromCents(Math.round((baseCents * pct) / 100)) : 0;
    };
    const nextMovs: DraftMovement[] = tpl.movementsJson.map((m, idx) => {
      const resolvedAcc = affectableByCode.get(m.accountCode);
      if (!resolvedAcc && m.accountCode) {
        missingCodes.push(m.accountCode);
      }
      const cargo = amount(m.cargoFixed, m.cargoPct);
      const abono = amount(m.abonoFixed, m.abonoPct);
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
    setMovements(buildInitialPolizaMovements([]));
  }, [setMovements]);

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
