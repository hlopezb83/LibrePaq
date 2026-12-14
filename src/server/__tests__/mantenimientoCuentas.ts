import { expect, test } from 'bun:test';
import { createAccountRecord, deleteAccountRecord, getAccounts, updateAccountRecord } from '../repositories/accounts.repo';
import { AccountingInvariantError } from '../../shared/accounting-engine';

export function probarMantenimientoCuentas(escenario: () => {
  testCompanyId: string;
}) {
  test('createAccountRecord adds subaccount with valid hierarchy', () => {
    const { testCompanyId } = escenario();
    const created = createAccountRecord({
      companyId: testCompanyId,
      code: '102-01-009',
      name: 'Cuenta Especial USD',
      parentCode: '102-00-000',
      type: 'ACTIVO',
      nature: 'DEUDORA',
      level: 3,
      isAffectable: true,
      satGroupCode: '102.02',
      initialBalance: 5000
    });
    expect(created.code).toBe('102-01-009');

    const accounts = getAccounts(testCompanyId);
    const found = accounts.find((a) => a.code === '102-01-009');
    expect(found).toBeDefined();
    expect(found?.name).toBe('Cuenta Especial USD');
  });

  test('createAccountRecord rejects duplicate account code', () => {
    const { testCompanyId } = escenario();
    expect(() =>
      createAccountRecord({
        companyId: testCompanyId,
        code: '102-01-009',
        name: 'Duplicado',
        parentCode: '102-00-000',
        type: 'ACTIVO',
        nature: 'DEUDORA',
        level: 3,
        isAffectable: true,
        satGroupCode: '102.02',
        initialBalance: 0
      })
    ).toThrow(AccountingInvariantError);
  });

  test('updateAccountRecord modifies account name and sat group', () => {
    const { testCompanyId } = escenario();
    const accId = `${testCompanyId}_102-01-009`;
    const ok = updateAccountRecord(accId, {
      name: 'Cuenta Especial USD (Modificada)',
      satGroupCode: '102.02',
      nature: 'DEUDORA',
      type: 'ACTIVO',
      initialBalance: 7500
    });
    expect(ok).toBe(true);

    const accounts = getAccounts(testCompanyId);
    const acc = accounts.find((a) => a.id === accId);
    expect(acc?.name).toBe('Cuenta Especial USD (Modificada)');
    expect(acc?.initialBalance).toBe(7500);
  });

  test('deleteAccountRecord deletes unused account after clearing initialBalance', () => {
    const { testCompanyId } = escenario();
    const accId = `${testCompanyId}_102-01-009`;
    const blocked = deleteAccountRecord(accId);
    expect(blocked.deleted).toBe(false);
    expect(blocked.hasInitialBalance).toBe(true);

    updateAccountRecord(accId, {
      name: 'Cuenta Especial USD (Modificada)',
      satGroupCode: '102.02',
      nature: 'DEUDORA',
      type: 'ACTIVO',
      initialBalance: 0
    });

    const res = deleteAccountRecord(accId);
    expect(res.deleted).toBe(true);
    expect(res.hasMovements).toBe(false);

    const accounts = getAccounts(testCompanyId);
    expect(accounts.find((a) => a.id === accId)).toBeUndefined();
  });
}
