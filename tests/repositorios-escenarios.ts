import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import { getAccounts } from '../src/server/repositories/accounts.repo';
import { createPolizaTransaction } from '../src/server/repositories/polizas-write.repo';
import type { Company } from '../src/shared/types';

export function limpiarEmpresas(
  ids: readonly string[],
  { propietario, ignorarErrores }: { propietario?: string; ignorarErrores?: boolean } = {}
) {
  for (const id of ids) {
    try {
      if (propietario) deleteCompanyRecord(id, propietario);
      deleteCompanyRecord(id);
    } catch (error) {
      if (!ignorarErrores) throw error;
    }
  }
}

export function openBooks() {
  return createCompanyRecord({
    name: 'Prueba de repositorio', rfc: 'RPO' + crypto.randomUUID().slice(0, 6).toUpperCase() + 'AA1',
    regimenFiscal: '601', codigoPostal: '06600', currentYear: 2026, currentPeriod: 10, catalogPreset: 'SAT_STANDARD',
  });
}

export function withBooks(run: (company: Company) => void) {
  const company = openBooks();
  try { run(company); } finally { deleteCompanyRecord(company.id); }
}

export function account(company: Company, prefix: string) {
  const item = getAccounts(company.id).find(a => a.isAffectable && a.code.startsWith(prefix + '-'));
  if (!item) throw Error('Falta cuenta ' + prefix);
  return item;
}

export function book(company: Company, debit: string, credit: string, amount: number, month = 10, year = 2026) {
  return createPolizaTransaction({
    companyId: company.id, ejercicio: year, periodo: month,
    fecha: year + '-' + String(month).padStart(2, '0') + '-08',
    tipo: 'DIARIO', concepto: 'Servicio de transporte', origin: 'MANUAL', cfdiUuid: null,
    movements: [
      { accountId: account(company, debit).id, referencia: 'Servicio', cargo: amount, abono: 0 },
      { accountId: account(company, credit).id, referencia: 'Servicio', cargo: 0, abono: amount },
    ],
  });
}
