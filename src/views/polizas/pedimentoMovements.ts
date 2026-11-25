/**
 * Ronda 16 (P1-25): helpers puros del Pedimento Aduanal.
 * - Las cuentas por defecto solo pueden ser AFECTABLES (nunca acumuladoras `118-00-000`).
 * - No se emiten partidas en $0.00 (Partida Doble las rechaza).
 * - No se inventan IDs `acc_...`: si la cuenta no existe en el catálogo se lanza un error claro.
 */
import type { Account } from '../../shared/types';

export interface PedimentoMovementDraft {
  accountCode: string;
  concepto: string;
  cargo: number;
  abono: number;
}

type AccountLike = Pick<Account, 'id' | 'code' | 'isAffectable'> & { name?: string };

function round2(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/** Selecciona la cuenta afectable preferida (código exacto) o la primera afectable del prefijo. */
export function pickDefaultAffectableAccount<T extends AccountLike>(
  accounts: ReadonlyArray<T>,
  preferredCode: string,
  prefix: string
): T | undefined {
  const affectable = accounts.filter((a) => a.isAffectable !== false);
  return (
    affectable.find((a) => a.code === preferredCode) ??
    affectable.find((a) => a.code.startsWith(prefix))
  );
}

/** Construye las partidas del pedimento omitiendo importes en cero. */
export function buildPedimentoDraftMovements(input: {
  pedimentoCompleto: string;
  ivaPagado: number;
  dta: number;
  prv: number;
  cuentaIvaCode: string;
  cuentaGastoCode: string;
  cuentaBancoCode: string;
}): PedimentoMovementDraft[] {
  const iva = round2(input.ivaPagado);
  const gastos = round2(input.dta + input.prv);
  const total = round2(iva + gastos);
  const ped = input.pedimentoCompleto;
  const rows: PedimentoMovementDraft[] = [
    {
      accountCode: input.cuentaIvaCode,
      concepto: `IVA Acreditable Aduana Pedimento ${ped}`,
      cargo: iva,
      abono: 0
    },
    {
      accountCode: input.cuentaGastoCode,
      concepto: `DTA y Prevalidación Aduanal Pedimento ${ped}`,
      cargo: gastos,
      abono: 0
    },
    {
      accountCode: input.cuentaBancoCode,
      concepto: `Liquidación Contribuciones al Comercio Exterior Ped. ${ped}`,
      cargo: 0,
      abono: total
    }
  ];
  return rows.filter((r) => r.cargo > 0 || r.abono > 0);
}

/** Mapea código → accountId real; error claro si la cuenta no existe o no es afectable. */
export function buildPedimentoMovementsForAccounts(
  movements: ReadonlyArray<PedimentoMovementDraft>,
  accounts: ReadonlyArray<AccountLike>
): Array<{ accountId: string; concepto: string; cargo: number; abono: number }> {
  return movements
    .filter((mov) => round2(mov.cargo) > 0 || round2(mov.abono) > 0)
    .map((mov) => {
      const found = accounts.find((a) => a.code === mov.accountCode);
      if (!found) {
        throw new Error(
          `La cuenta ${mov.accountCode} no existe en el catálogo de la empresa. Selecciona una cuenta afectable válida para el pedimento.`
        );
      }
      if (found.isAffectable === false) {
        throw new Error(
          `La cuenta ${mov.accountCode} es acumuladora (no afectable). Selecciona una subcuenta de detalle para el pedimento.`
        );
      }
      return {
        accountId: found.id,
        concepto: mov.concepto,
        cargo: round2(mov.cargo),
        abono: round2(mov.abono)
      };
    });
}
