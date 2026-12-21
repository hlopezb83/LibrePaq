import { buildLibreCargaProposal as build } from '../src/lib/librecarga/propuesta';
import { createMockCatalog } from '../src/shared/__tests__/test-helpers';
import { roleKeys } from '../src/lib/librecarga/cuentas';
import { documentDirection } from '../src/lib/librecarga/documentos';
import type { CfdiDocument } from '../src/shared/types';
import type { BridgeData, PlanContext, Proposal, SourceKind } from '../src/lib/librecarga/types';

export const company = 'comp-test', day = '2026-12-13', uuid = 'A0000000-0000-4000-8000-000000000001';
const base: BridgeData = {
  date: day,
  currency: 'MXN',
  amount: 116,
  rate: 1,
  reference: 'F100',
  state: 'active',
  bankId: 'bank-1',
};
export function event(kind: SourceKind, changes: Partial<BridgeData> = {}): Proposal {
  const devengo = kind.startsWith('accrual_') || kind.startsWith('commission');
  const amount = changes.amount ?? base.amount;
  const evidence: Partial<BridgeData> = !devengo ? {} : {
    bankId: kind === 'commission_payment' ? 'bank-1' : undefined,
    ...(kind.startsWith('accrual_') ? { originalAmount: amount, coveredAmount: 0 }
      : { thirdParty: uuid, category: 'vendedor' }),
    ...(kind === 'commission_payment' ? { commissions: [{ source: uuid, amount }] }
      : { support: uuid, allocations: [{ shipmentId: uuid, reference: 'E1', mode: 'LOCAL', amount }] }),
  };
  return {
    id: 'e1',
    kind,
    company_id: company,
    source: devengo ? uuid : 'r1',
    version: 1,
    data: { ...base, ...evidence, ...changes },
    status: 'pending',
    reason: null,
    poliza_id: null,
    previous_poliza_id: null,
    created_at: day,
    updated_at: day,
  };
}
export function context(): PlanContext {
  const { accounts } = createMockCatalog();
  const keys = [
    ...roleKeys.map((k) => 'role:' + k),
    'clearing:receipt',
    'clearing:payment',
    'bank:bank-1',
    'bank:bank-2',
    'cash:MXN',
  ];
  const defaults: Record<string, string> = {
    'role:revenue': 'acc-ventas',
    'role:cost': 'acc-costo-cloud',
    'role:receivable': 'acc-clientes',
    'role:payable': 'acc-proveedores',
    'bank:bank-1': 'acc-bancos',
  };
  const mappings = keys.map((key, i) => {
    let id = defaults[key];
    if (!id) {
      id = 'mapping-' + i;
      const major = key.startsWith('bank:') ? '102' : key.startsWith('cash:') ? '101'
        : key === 'role:opening' ? '301' : '110';
      accounts.push({ ...accounts[1]!, code: major + '-90-' + String(i).padStart(3, '0'), id, name: key,
        type: key === 'role:opening' ? 'CAPITAL' : ['role:commission_payable','role:accrual_cost'].includes(key) ? 'PASIVO' : 'ACTIVO' });
    }
    return { company_id: company, key, account_id: id, segment_id: null };
  });
  return {
    companyId: company,
    companyRfc: 'AAA010101AAA',
    accounts,
    mappings: [...mappings, { company_id: company, key: 'mode:LOCAL', account_id: null, segment_id: 'local' }],
    segments: [{ companyId: company, id: 'local', name: 'Local', code: 'L', isActive: true }],
    documents: [],
    parties: [],
    locked: false,
    options: { date: day, openingVerified: false },
  };
}
export function cfdi(p: Proposal, extra: Partial<CfdiDocument> = {}): CfdiDocument {
  const dir = documentDirection(p), received = dir === 'RECIBIDO';
  return {
    id: 'c',
    companyId: company,
    uuid,
    fecha: day,
    tipoComprobante: 'I',
    direction: dir,
    serie: 'F',
    folio: '100',
    emisorRfc: received ? 'BBB010101BBB' : 'AAA010101AAA',
    emisorNombre: 'Emisor',
    receptorRfc: received ? 'AAA010101AAA' : 'BBB010101BBB',
    receptorNombre: 'Receptor',
    conceptoPrincipal: 'Servicio',
    claveProdServ: '01010101',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 100,
    descuento: 0,
    ivaTrasladado: 16,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 116,
    metodoPago: 'PPD',
    formaPago: '99',
    usoCfdi: 'G03',
    statusSat: 'VIGENTE',
    polizaId: null,
    xmlRaw: '',
    ...extra,
  };
}
export function amount(rows: ReturnType<typeof build>['movements'], id: string) {
  return rows.filter((m) => m.accountId === id).reduce((v, m) => v + m.cargo - m.abono, 0);
}
export function id(c: PlanContext, key: string) {
  return c.mappings.find((m) => m.key === key)!.account_id!;
}
