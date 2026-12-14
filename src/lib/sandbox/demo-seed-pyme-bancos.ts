import type { Account, BankStatementLine, Poliza } from '../../shared/types';
import type { BankN1MatchRecord } from '../../shared/types/bank-n1.types';
import { buildBankPairForPoliza, pad2 } from './demo-seed-helpers';
export function buildPymeBankSample(companyId: string, accounts: Account[], polizas: Poliza[], year: number, period: number) {
  const bankLines: BankStatementLine[] = [];
  const bankMatches: BankN1MatchRecord[] = [];
  const bankAcc = accounts.find((a) => a.code === '102-01-001');
  if (bankAcc) {
    const periodPolizas = polizas.filter(
      (p) => p.periodo === period && (p.tipo === 'INGRESO' || p.tipo === 'EGRESO')
    );
    periodPolizas.slice(0, 3).forEach((pol, i) => {
      const pair = buildBankPairForPoliza(companyId, pol, bankAcc.id, `bline_pyme_${i + 1}`);
      if (pair) {
        bankLines.push(pair.line);
        bankMatches.push(pair.match);
      }
    });
    const mm = pad2(period);
    bankLines.push(
      {
        id: 'bline_pyme_unmatched_1',
        companyId,
        accountId: bankAcc.id,
        fecha: `${year}-${mm}-20`,
        ejercicio: year,
        periodo: period,
        referencia: 'COM-BBVA-01',
        descripcion: 'Comisión bancaria mensual manejo de cuenta',
        cargoBanco: 450,
        abonoBanco: 0,
        matchedMovementId: null,
        matchedPolizaFolio: null
      },
      {
        id: 'bline_pyme_unmatched_2',
        companyId,
        accountId: bankAcc.id,
        fecha: `${year}-${mm}-22`,
        ejercicio: year,
        periodo: period,
        referencia: 'DEP-CLI-908',
        descripcion: 'Transferencia SPEI cliente sin identificar',
        cargoBanco: 0,
        abonoBanco: 15000,
        matchedMovementId: null,
        matchedPolizaFolio: null
      }
    );
  }

  return { bankLines, bankMatches };
}
