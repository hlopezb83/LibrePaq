import { afterAll, beforeAll } from 'bun:test';
import { initDatabase } from '../schema';
import { createCompanyRecord, deleteCompanyRecord } from '../repositories/companies.repo';
import type { Company } from '../../shared/types';

type Alta = Parameters<typeof createCompanyRecord>[0];

export function empresaDeOctubre(
  { name, rfc, regimenFiscal = '601', ...banco }: Pick<Alta, 'name' | 'rfc'> & Partial<Alta>,
  preparar: (empresa: Company) => void
) {
  let id = '';
  beforeAll(() => {
    initDatabase();
    const empresa = createCompanyRecord({
      name, rfc, regimenFiscal, codigoPostal: '64000', currentYear: 2026, currentPeriod: 10, ...banco
    });
    id = empresa.id;
    preparar(empresa);
  });
  afterAll(() => {
    if (id) deleteCompanyRecord(id);
  });
}
