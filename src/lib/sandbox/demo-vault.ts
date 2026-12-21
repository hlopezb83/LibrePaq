import { orderVaultRows, vaultBlock, type VaultReader } from '../../shared/vault-query';
import { computeCfdiTotals, filterCfdis, getCfdiEffectivePeriodDate, isCfdiPendingForPoliza } from '../services/cfdi-filter';
import { sortCfdis } from '../services/cfdi-display.helpers';
import { guestDemoPolizasCfdi } from './guest-demo-polizas-cfdi';

import { journalSummary, orderJournal, type JournalReader } from '../../shared/journal-query';

import { pendingInPeriod, type CountReader } from '../../shared/workspace-count';
import { getGuestDemoState, requireDemoCompany } from './guest-demo-store';

export const demoVault: VaultReader & JournalReader & CountReader = {
  async getWorkspaceCount(company, metric, year, month, account) {
    const state = getGuestDemoState();
    requireDemoCompany(company);
    if (metric === 'bank') return state.bankLines.filter(line => line.companyId === company &&
      (!account || line.accountId === account) && !line.matchedMovementId &&
      (line.ejercicio < year || (line.ejercicio === year && line.periodo <= month))).length;
    if (metric === 'accounts') return state.accounts.filter(a => a.companyId === company).length;
    if (metric === 'journals') return state.polizas.filter(p => p.companyId === company).length;
    const period = year + '-' + String(month).padStart(2, '0');
    return state.cfdis.filter(d => d.companyId === company && (metric === 'documents' || pendingInPeriod(d, period))).length;
  },
  async getJournalIndex(company, filters) {
    return journalSummary(await guestDemoPolizasCfdi.getPolizas(company, filters.year), filters);
  },
  async getJournalRows(company, ids) {
    return orderJournal(company, vaultBlock.parse(ids), await guestDemoPolizasCfdi.getPolizas(company));
  },
  async getVaultIndex(companyId, q) {
    const all = await guestDemoPolizasCfdi.getCfdis(companyId);
    const month = q.year + '-' + String(q.month).padStart(2,'0');
    const yearly = all.filter(c => getCfdiEffectivePeriodDate(c).startsWith(String(q.year)));
    const monthly = yearly.filter(c => getCfdiEffectivePeriodDate(c).startsWith(month));
    const scope = q.scope === 'ALL' ? yearly : monthly;
    const matches = filterCfdis(all,q.tab,q.kind,q.search,q.scope,month,q.method,q.status,q.payment);
    return {
      ids: sortCfdis(matches,q.sort,q.dir).map(c => c.id), totals: computeCfdiTotals(matches),
      year: yearly.length, month: monthly.length,
      issued: scope.filter(c => c.direction === 'EMITIDO').length,
      received: scope.filter(c => c.direction === 'RECIBIDO').length,
      invalid: scope.filter(c => c.tipoCambioInvalido).length,
      pending: scope.filter(isCfdiPendingForPoliza).map(c => c.id),
      cancelled: scope.flatMap(c => c.statusSat === 'CANCELADO' && c.polizaId
        ? [{ id: c.id, uuid: c.uuid, polizaId: c.polizaId }] : [])
    };
  },
  async getVaultRows(companyId, ids, xml) {
    return orderVaultRows(companyId, vaultBlock.parse(ids), await guestDemoPolizasCfdi.getCfdis(companyId, { includeXml: xml }));
  }
};
