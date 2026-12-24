import { isBankAccount } from '../bank-registry';
import { bankChoiceRequired, selectableBank } from './add-posting-bank-choice';
import type { Account, PolizaType } from '../types';
import { resolveFiscalAccount } from './auto-poliza-account-resolver';
import {
  assertAccountingInvariant,
  fromCents,
  toCents,
  validateDoubleEntryMovements
} from './invariants-and-math';

interface BankLinePolizaMovementDraft {
  accountId: string;
  accountCode: string;
  accountName: string;
  referencia: string;
  concepto: string;
  cargo: number;
  abono: number;
  isBankMovement: boolean;
}

export interface BankLinePolizaPlan {
  tipo: PolizaType;
  bankAcc: Account;
  isWithdrawal: boolean;
  amountCents: number;
  movements: BankLinePolizaMovementDraft[];
}

export interface BankCounterLineInput {
  accountCode: string;
  side?: 'CARGO' | 'ABONO';
  amount: number;
  concepto?: string;
}

/**
 * Construye el plan contable de una póliza automática a partir de un movimiento
 * bancario (cargo o abono en estado de cuenta), aplicando desglose opcional de IVA 16%
 * o múltiples contracuentas (impuestos DyP, PPD con reclasificación de IVA, etc.).
 */
export function buildBankLinePolizaPlan(params: {
  accounts: Account[];
  accountId: string;
  fecha?: string;
  cargoBanco: number;
  abonoBanco: number;
  referencia: string;
  descripcion: string;
  desglosarIva?: boolean;
  counterAccountCode?: string;
  counterLines?: ReadonlyArray<BankCounterLineInput>;
}): BankLinePolizaPlan {
  const { accounts, accountId, cargoBanco, abonoBanco, referencia, descripcion, counterLines } = params;
  const bankAcc = accounts.find(a => a.id === accountId);
  assertAccountingInvariant(bankAcc !== undefined && isBankAccount(bankAcc), 'BANK_ACCOUNT_REQUIRED',
    'Verifica el auxiliar de origen. No se encontró la cuenta bancaria del movimiento.');
  if (bankChoiceRequired(accounts)) {
    assertAccountingInvariant((bankAcc.bankEligibility === undefined || !!params.fecha) && !!selectableBank(bankAcc, params.fecha),
      'BANK_NOT_VERIFIED', 'Elige una cuenta acreditada y vigente el día de la operación.');
    assertAccountingInvariant(bankAcc.currency === 'MXN', 'BANK_NOMINAL_REQUIRED',
      'Para USD registra el nominal y la paridad en una póliza revisada por el despacho.');
    assertAccountingInvariant(!!counterLines?.length || (!!params.counterAccountCode && params.desglosarIva !== undefined),
      'BANK_REVIEW_REQUIRED', 'Determina la naturaleza de la operación, la contracuenta y el tratamiento del IVA.');
  }
  assertAccountingInvariant(
    bankAcc.isAffectable,
    'NON_AFFECTABLE_ACCOUNT',
    `La cuenta bancaria ${bankAcc.code} (${bankAcc.name}) es acumulativa (de mayor) y no permite cargos ni abonos directos.`
  );

  // P2-07: una línea bancaria es cargo XOR abono; nunca ambos ni ninguno.
  assertAccountingInvariant(
    (toCents(cargoBanco) > 0) !== (toCents(abonoBanco) > 0),
    'BANK_LINE_CARGO_XOR_ABONO',
    'La línea bancaria debe tener cargo o abono (no ambos ni ninguno) para generar la póliza.'
  );
  const isWithdrawal = toCents(cargoBanco) > 0;
  const amountCents = isWithdrawal ? toCents(cargoBanco) : toCents(abonoBanco);
  const tipo: PolizaType = isWithdrawal ? 'EGRESO' : 'INGRESO';
  const accountsById = new Map(accounts.map((a) => [a.id, a]));

  if (counterLines && counterLines.length > 0) {
    const validLines = counterLines.filter((cl) => toCents(cl.amount) > 0 && cl.accountCode.trim() !== '');
    assertAccountingInvariant(validLines.length > 0, 'EMPTY_COUNTER_LINES', 'Agrega al menos una contracuenta con importe mayor a $0.00.');
    const movements: BankLinePolizaMovementDraft[] = [];
    if (!isWithdrawal) {
      movements.push({
        accountId: bankAcc.id, accountCode: bankAcc.code, accountName: bankAcc.name,
        referencia: referencia || 'BANCO', concepto: descripcion || 'Entrada a banco',
        cargo: fromCents(amountCents), abono: 0, isBankMovement: true
      });
    }
    for (const cl of validLines) {
      const acc = accounts.find((a) => a.code === cl.accountCode && a.isAffectable);
      assertAccountingInvariant(acc !== undefined, 'INVALID_COUNTER_ACCOUNT', `La contracuenta ${cl.accountCode} no existe o no es afectable.`);
      const side = cl.side ?? (isWithdrawal ? 'CARGO' : 'ABONO');
      const amt = fromCents(toCents(cl.amount));
      movements.push({
        accountId: acc.id, accountCode: acc.code, accountName: acc.name,
        referencia: referencia || 'MOV-BANCO', concepto: cl.concepto?.trim() || descripcion || acc.name,
        cargo: side === 'CARGO' ? amt : 0, abono: side === 'ABONO' ? amt : 0, isBankMovement: false
      });
    }
    if (isWithdrawal) {
      movements.push({
        accountId: bankAcc.id, accountCode: bankAcc.code, accountName: bankAcc.name,
        referencia: referencia || 'BANCO', concepto: descripcion || 'Salida de banco',
        cargo: 0, abono: fromCents(amountCents), isBankMovement: true
      });
    }
    validateDoubleEntryMovements(movements, accountsById);
    return { tipo, bankAcc, isWithdrawal, amountCents, movements };
  }

  const desglosarIva = params.desglosarIva !== undefined ? Boolean(params.desglosarIva) : true;
  const counterAcc = isWithdrawal
    ? resolveFiscalAccount(accounts, 'COMISIONES_BANCARIAS', params.counterAccountCode)
    : resolveFiscalAccount(accounts, 'INGRESOS_TASA_16', params.counterAccountCode);

  const subtotalCents = desglosarIva ? Math.round(amountCents / 1.16) : amountCents;
  const ivaCents = desglosarIva ? amountCents - subtotalCents : 0;
  const ivaAcc = ivaCents > 0
    ? resolveFiscalAccount(accounts, isWithdrawal ? 'IVA_ACREDITABLE_PAGADO' : 'IVA_TRASLADADO_COBRADO')
    : null;

  const movements: BankLinePolizaMovementDraft[] = isWithdrawal
    ? [
        { accountId: counterAcc.id, accountCode: counterAcc.code, accountName: counterAcc.name, referencia: referencia || 'MOV-BANCO', concepto: descripcion || 'Gasto registrado desde banco', cargo: fromCents(subtotalCents), abono: 0, isBankMovement: false },
        ...(ivaAcc ? [{ accountId: ivaAcc.id, accountCode: ivaAcc.code, accountName: ivaAcc.name, referencia: referencia || 'IVA', concepto: 'IVA Acreditable Pagado 16% desglosado de banco', cargo: fromCents(ivaCents), abono: 0, isBankMovement: false }] : []),
        { accountId: bankAcc.id, accountCode: bankAcc.code, accountName: bankAcc.name, referencia: referencia || 'BANCO', concepto: descripcion || 'Salida de banco', cargo: 0, abono: fromCents(amountCents), isBankMovement: true }
      ]
    : [
        { accountId: bankAcc.id, accountCode: bankAcc.code, accountName: bankAcc.name, referencia: referencia || 'BANCO', concepto: descripcion || 'Entrada a banco', cargo: fromCents(amountCents), abono: 0, isBankMovement: true },
        { accountId: counterAcc.id, accountCode: counterAcc.code, accountName: counterAcc.name, referencia: referencia || 'INGRESO', concepto: descripcion || 'Ingreso cobrado en banco', cargo: 0, abono: fromCents(subtotalCents), isBankMovement: false },
        ...(ivaAcc ? [{ accountId: ivaAcc.id, accountCode: ivaAcc.code, accountName: ivaAcc.name, referencia: referencia || 'IVA', concepto: 'IVA Trasladado Cobrado 16% desglosado de banco', cargo: 0, abono: fromCents(ivaCents), isBankMovement: false }] : [])
      ];

  validateDoubleEntryMovements(movements, accountsById);
  return { tipo, bankAcc, isWithdrawal, amountCents, movements };
}
