import type { Account, Company, ThirdPartyRecord } from '../../shared/types';
import type { TypedSupabaseClient } from '../supabase';
import { normalizeForeignNoCfdiRecord } from '../../shared/cfdi-xml-foreign';
import type { Proposal } from './types';
import { currencyRate, fail } from './cuentas';
import { sha256Hex, sourceDigest } from './huellaPdf';
import { validDate } from './propuesta';
import { downloadOriginalPdf } from './pdf';
import { reviewError } from './erroresRevision';

function validSupplier(company: string, third: ThirdPartyRecord) {
  const country = third.pais?.trim().toUpperCase(), taxId = third.idFiscal?.trim().toUpperCase();
  return third.companyId === company && third.rol !== 'CLIENTE' && !!third.nombre?.trim() &&
    !!country && !['MX', 'MEX', 'MEXICO', 'MÉXICO', 'OTRO', 'SIN PAÍS', 'SIN PAIS', 'N/A'].includes(country) &&
    !!taxId && !['XEXX010101000', 'XAXX010101000', 'N/A'].includes(taxId) && !!third.cuentaContrapartidaCode?.trim();
}
export function foreignSuppliers(company: string, parties: ThirdPartyRecord[], accounts: Account[]) {
  const payable = new Set(accounts.filter(a => a.companyId === company && a.type === 'PASIVO' && a.isAffectable)
    .map(a => a.code));
  return parties.filter(t => validSupplier(company, t) && payable.has(t.cuentaContrapartidaCode));
}

export async function foreignRow(company: Company, p: Proposal, third?: ThirdPartyRecord) {
  if (!third || !validSupplier(company.id, third)) {
    fail('Selecciona un proveedor con país, registro fiscal y cuenta de pasivo en el catálogo de terceros.');
  }
  const d = p.data;
  if (!sourceDigest(d.support)) fail('Falta un PDF original acreditado con SHA-256.');
  if (!d.reference.trim() || d.reference.trim().toUpperCase() === p.source.trim().toUpperCase() ||
    !d.thirdParty?.trim() || !p.source.trim()) {
    fail('Falta el folio o el proveedor de origen.');
  }
  if (!validDate(d.date) || !['USD', 'MXN', 'EUR'].includes(d.currency) || !Number.isFinite(d.amount) || d.amount <= 0) {
    fail('Revisa la fecha, la moneda y el importe de la compra extranjera.');
  }
  if (!Number.isSafeInteger(p.version) || p.version <= 0 || p.company_id !== company.id) {
    fail('La identidad de la propuesta extranjera no corresponde a la empresa y versión.');
  }
  currencyRate(d.currency, d.rate);
  const identity = JSON.stringify([p.company_id, p.kind, p.source, p.version]);
  const uuid = 'EXT-LC-' + (await sha256Hex(new TextEncoder().encode(identity).buffer)).toUpperCase();
  const n = normalizeForeignNoCfdiRecord({
    companyId: company.id,
    isForeignNoCfdi: true,
    mode: 'EXTRANJERO',
    direction: 'RECIBIDO',
    numFactExt: d.reference,
    taxId: third.idFiscal!,
    country: third.pais!,
    counterpartyName: third.nombre,
    conceptoPrincipal: d.reference,
    moneda: d.currency,
    tipoCambio: d.rate ?? undefined,
    subtotal: d.amount,
    fecha: d.date,
    metodoPago: d.method === 'PUE' ? 'PUE' : 'PPD',
  }, company);
  if (n.total !== d.amount) fail('Coteja el importe de la compra extranjera al centavo antes de aprobar.');
  return {
    uuid,
    third_party_id: third.id,
    foreign_country: n.country,
    foreign_tax_id: n.taxId,
    fecha: n.fecha,
    tipo_comprobante: p.kind === 'purchase_credit' ? 'E' : 'I',
    direction: n.direction,
    serie: n.serie,
    folio: n.folio,
    emisor_rfc: n.emisorRfc,
    emisor_nombre: n.emisorNombre,
    receptor_rfc: n.receptorRfc,
    receptor_nombre: n.receptorNombre,
    concepto_principal: n.conceptoPrincipal,
    clave_prod_serv: n.claveProdServ,
    moneda: n.moneda,
    tipo_cambio: n.tipoCambio,
    subtotal: n.subtotal,
    total: n.total,
    metodo_pago: n.metodoPago,
    forma_pago: n.formaPago,
    uso_cfdi: n.usoCfdi,
    xml_raw: '',
    is_foreign_no_cfdi: true,
    tax_breakdown: n.taxBreakdown,
  };
}

export async function checkedForeignRow(company: Company, p: Proposal, third: ThirdPartyRecord | undefined, db: TypedSupabaseClient) {
  const row = await foreignRow(company, p, third);
  const check = await db.rpc('lc_foreign_check', {
    p_company: company.id, p_event: p.id, p_supplier: row.third_party_id,
  });
  if (check.error || check.data !== true) fail(reviewError(check.error?.message || 'LC_FOREIGN_IDENTITY', true));
  // La previsualización se vuelve a calcular al aprobar. Verificar el contenido privado en ambos pasos.
  await downloadOriginalPdf(company.id, { event: p.id, support: p.data.support! }, db);
  return row;
}
