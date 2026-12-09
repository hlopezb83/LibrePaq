import { fromCents, toCents } from './invariants-and-math';

export interface ManualIvaSummaryMovementInput {
  accountId: string;
  cargo: number;
  abono: number;
}

export interface ManualIvaSummaryAccountInput {
  id: string;
  code: string;
  satGroupCode?: string | null;
  name: string;
}

export interface ManualIvaControlSummary {
  baseOperacion: number;
  ivaAcreditable: number;
  ivaTrasladado: number;
}

/**
 * Resume en centavos exactos la base de operación (4xx/5xx/6xx), el IVA acreditable (118.01/118.02)
 * y el IVA trasladado (208.01) a partir de los movimientos del editor manual de pólizas.
 */
export function computeManualIvaControlSummary<T extends ManualIvaSummaryMovementInput>(
  movements: readonly T[],
  accounts: readonly ManualIvaSummaryAccountInput[]
): ManualIvaControlSummary {
  const accById = new Map(accounts.map((a) => [a.id, a]));
  let ivaAcreditableCents = 0;
  let ivaTrasladadoCents = 0;
  let baseOperacionCents = 0;

  for (const m of movements) {
    const acc = accById.get(m.accountId);
    if (!acc) continue;
    const sat = (acc.satGroupCode ?? '').trim();
    const cargoCents = toCents(Number(m.cargo) || 0);
    const abonoCents = toCents(Number(m.abono) || 0);

    if (
      acc.code.startsWith('118-01') ||
      acc.code.startsWith('118-02') ||
      sat.startsWith('118.01') ||
      sat.startsWith('118.02')
    ) {
      ivaAcreditableCents += cargoCents - abonoCents;
    } else if (acc.code.startsWith('208-01') || sat.startsWith('208.01')) {
      ivaTrasladadoCents += abonoCents - cargoCents;
    } else if (/^(4|5|6)\d{2}/.test(acc.code)) {
      baseOperacionCents += acc.code.startsWith('4')
        ? abonoCents - cargoCents
        : cargoCents - abonoCents;
    }
  }

  return {
    baseOperacion: fromCents(baseOperacionCents),
    ivaAcreditable: fromCents(ivaAcreditableCents),
    ivaTrasladado: fromCents(ivaTrasladadoCents)
  };
}
