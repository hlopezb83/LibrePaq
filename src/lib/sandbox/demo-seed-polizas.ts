import { buildAutoPolizaPlan, fromCents, toCents } from '../../shared/accounting-engine';
import { parseCalendarDate } from '../../shared/date-utils';
import type { Account, BankStatementLine, CfdiDocument, Poliza } from '../../shared/types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';

export function autoPostDemoCfdi(
  cfdi: CfdiDocument,
  accounts: Account[],
  polizas: Poliza[],
  createdAt: string
): void {
  const accountsWithBal = accounts.map((a) => ({
    ...a,
    initialBalanceComputed: a.initialBalance,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: a.initialBalance
  }));
  const plan = buildAutoPolizaPlan(cfdi, accountsWithBal);
  const { year: pYear, month: pPeriod } = parseCalendarDate(cfdi.fecha);
  const polId = `pol_${cfdi.id}`;
  const folio = polizas.filter((p) => p.tipo === plan.polizaType).length + 1;
  const totC = fromCents(plan.movements.reduce((s, m) => s + toCents(m.cargo), 0));
  const totA = fromCents(plan.movements.reduce((s, m) => s + toCents(m.abono), 0));
  polizas.push({
    id: polId,
    companyId: cfdi.companyId,
    tipo: plan.polizaType,
    folio,
    fecha: cfdi.fecha,
    ejercicio: pYear,
    periodo: pPeriod,
    concepto: plan.polizaConcept,
    cfdiUuid: cfdi.uuid,
    cfdiUuids: [cfdi.uuid],
    origin: 'ADD_AUTO',
    totalCargos: totC,
    totalAbonos: totA,
    isBalanced: Math.abs(totC - totA) < 0.01,
    createdAt,
    movements: plan.movements.map((m, i) => ({
      id: `mov_${polId}_${i + 1}`,
      polizaId: polId,
      accountId: m.accountId,
      accountCode: m.accountCode,
      accountName: m.accountName,
      referencia: m.referencia || '',
      concepto: m.concepto,
      cargo: m.cargo,
      abono: m.abono,
      cfdiUuid: cfdi.uuid
    }))
  });
  cfdi.polizaId = polId;
  cfdi.polizaFolio = `${plan.polizaType.slice(0, 3)}-${folio}`;
}

export function createOpeningPoliza(
  companyId: string,
  accounts: Account[],
  year: number,
  amount: number,
  bankLabel: string,
  createdAt: string,
  polizaId: string
): Poliza | null {
  const bankAcc = accounts.find((a) => a.code === '102-01-001');
  const capAcc = accounts.find((a) => a.code === '301-01-001');
  if (!bankAcc || !capAcc) return null;
  return {
    id: polizaId,
    companyId,
    tipo: 'DIARIO',
    folio: 1,
    fecha: `${year}-01-01`,
    ejercicio: year,
    periodo: 1,
    concepto: `Póliza de Apertura — Saldo Inicial ${bankLabel}`,
    cfdiUuid: null,
    origin: 'MANUAL',
    totalCargos: amount,
    totalAbonos: amount,
    isBalanced: true,
    createdAt,
    movements: [
      {
        id: `mov_${polizaId}_1`,
        polizaId,
        accountId: bankAcc.id,
        accountCode: bankAcc.code,
        accountName: bankAcc.name,
        referencia: 'APERTURA',
        concepto: `Saldo inicial ${bankLabel}`,
        cargo: amount,
        abono: 0,
        cfdiUuid: null
      },
      {
        id: `mov_${polizaId}_2`,
        polizaId,
        accountId: capAcc.id,
        accountCode: capAcc.code,
        accountName: capAcc.name,
        referencia: 'APERTURA',
        concepto: 'Aportación capital apertura',
        cargo: 0,
        abono: amount,
        cfdiUuid: null
      }
    ]
  };
}

export function buildBankPairForPoliza(
  companyId: string,
  poliza: Poliza | undefined,
  bankAccId: string,
  lineId: string
): { line: BankStatementLine; match: BankN1MatchRecord } | null {
  if (!poliza) return null;
  const bankMov = poliza.movements.find((m) => m.accountCode.startsWith('102-'));
  if (!bankMov) return null;
  const matchedPolizaFolio = `${poliza.tipo.slice(0, 3)}-${poliza.folio}`;
  const line: BankStatementLine = {
    id: lineId,
    companyId,
    accountId: bankAccId,
    fecha: poliza.fecha,
    ejercicio: poliza.ejercicio,
    periodo: poliza.periodo,
    referencia: `SPEI-${poliza.folio}`,
    descripcion: poliza.concepto.slice(0, 68),
    cargoBanco: bankMov.abono,
    abonoBanco: bankMov.cargo,
    matchedMovementId: bankMov.id,
    matchedPolizaFolio
  };
  const match: BankN1MatchRecord = {
    id: `bmat_${lineId}`,
    companyId,
    bankLineId: line.id,
    movementId: bankMov.id,
    polizaId: poliza.id,
    matchedAmount: Math.max(bankMov.cargo, bankMov.abono),
    createdAt: poliza.createdAt
  };
  return { line, match };
}
