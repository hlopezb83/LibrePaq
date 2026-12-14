import type { Company, ThirdPartyRecord } from '../../shared/types';
import { normalizeForeignNoCfdiRecord } from '../../shared/cfdi-xml-foreign';
import type { Proposal } from './types';
import { fail } from './cuentas';
import { sha256Hex, sourceDigest } from './huellaPdf';
export async function foreignRow(company: Company, p: Proposal, third?: ThirdPartyRecord) {
  if (
    third?.companyId !== company.id || !third.idFiscal?.trim() || !third.pais?.trim() ||
    !third.nombre?.trim() ||
    third.rol === 'CLIENTE'
  ) fail('Selecciona un proveedor con país y registro fiscal en el catálogo de terceros.');
  const d = p.data;
  if (!sourceDigest(d.support)) fail('Falta un PDF original acreditado con SHA-256.');
  if (!d.reference.trim() || !d.thirdParty || !p.source.trim()) {
    fail('Falta el folio o el proveedor de origen.');
  }
  if (!Number.isSafeInteger(p.version) || p.version <= 0 || p.company_id !== company.id) {
    fail('La identidad de la propuesta extranjera no corresponde a la empresa y versión.');
  }
  const identity = JSON.stringify([p.company_id, p.kind, p.source, p.version]);
  const uuid = 'EXT-LC-' + (await sha256Hex(new TextEncoder().encode(identity).buffer)).toUpperCase();
  const n = normalizeForeignNoCfdiRecord({
    companyId: company.id,
    isForeignNoCfdi: true,
    mode: 'EXTRANJERO',
    direction: 'RECIBIDO',
    numFactExt: d.reference,
    taxId: third.idFiscal,
    country: third.pais,
    counterpartyName: third.nombre,
    conceptoPrincipal: d.reference,
    moneda: d.currency,
    tipoCambio: d.rate ?? undefined,
    subtotal: d.amount,
    fecha: d.date,
    metodoPago: d.method === 'PUE' ? 'PUE' : 'PPD',
  }, company);
  return {
    uuid,
    third_party_id: third.id,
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
