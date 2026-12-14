import type { AccountWithBalance, Poliza } from './types';
import { assertSolicitudAttrsIfStrict, buildAnexo24SolicitudAttrs, truncXml } from './sat-anexo24-auxiliaries';
import { createUniqueSatPolizaIdResolver, fmtAnexoAmount, isDomesticMexicanRfc, isGastoSinCfdiComprobante, resolveForeignTaxId, resolveMontoTotalMxn } from './sat-anexo24-helpers';
import { buildBankPaymentNode, resolveMovementCounterpart, type SatAnexo24Options } from './sat-anexo24-payments';
import type { SatAnexo24XmlResult } from './sat-anexo24';

const UUID_V4_LIKE_REGEX = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;

export function construirPolizasPeriodo(
  cleanRfc: string, safeRfc: string, year: number, period: number,
  trialBalance: readonly AccountWithBalance[], polizas: readonly Poliza[],
  options?: SatAnexo24Options
): SatAnexo24XmlResult {
    const polMes = Math.max(1, Math.min(12, period));
    const polMesStr = String(polMes).padStart(2, '0');
    const solicitudAttrs = buildAnexo24SolicitudAttrs(options);
    assertSolicitudAttrsIfStrict(solicitudAttrs, options?.strictSolicitud);
    const { tipoSolicitud, reqSolicitudAttr } = solicitudAttrs;
    const warnings: string[] = [];
    const resolvePolId = createUniqueSatPolizaIdResolver();
    const satGroupByAccId = new Map<string, string>();
    const satGroupByCode = new Map<string, string>();
    for (const acc of trialBalance) {
      const sat = (acc.satGroupCode || '').trim();
      if (!sat) continue;
      if (acc.id) satGroupByAccId.set(acc.id, sat);
      if (acc.code) satGroupByCode.set(acc.code, sat);
    }

    const polizasXml = polizas
      .map((p) => {
        const polId = resolvePolId(p);
        const fecha = p.fecha ? p.fecha.slice(0, 10) : `${year}-${polMesStr}-01`;
        const concepto = truncXml(p.concepto || `Póliza ${p.tipo} ${p.folio}`, 300);
        const emittedPolizaUuids = new Set<string>();
        const movements = p.movements || [];
        const headerUuids = Array.from(
          new Set([...(p.cfdiUuids || []), ...(p.cfdiUuid ? [p.cfdiUuid] : [])].map((u) => u.trim().toUpperCase()).filter(Boolean))
        );
        const movExplicitSet = new Set(
          movements.map((mv) => mv.cfdiUuid?.trim().toUpperCase() || '').filter(Boolean)
        );
        const unassignedHeaderUuids = headerUuids.filter((u) => !movExplicitSet.has(u));
        const firstUnlinkedIdx = movements.findIndex((mv) => !mv.cfdiUuid?.trim());
        const attachHeaderIdx = firstUnlinkedIdx >= 0 ? firstUnlinkedIdx : 0;
        let polMissingRfcWarned = false;

        const transaccionesXml = movements
          .map((m, idx) => {
            const numCta = truncXml(m.accountCode, 100);
            const desCta = truncXml(m.accountName, 200);
            const movConcepto = truncXml(m.concepto || p.concepto || 'Movimiento contable', 300);
            const debe = fmtAnexoAmount(m.cargo || 0);
            const haber = fmtAnexoAmount(m.abono || 0);

            const uuidsForMov = [
              ...(m.cfdiUuid?.trim() ? [m.cfdiUuid.trim().toUpperCase()] : []),
              ...(idx === attachHeaderIdx ? unassignedHeaderUuids : [])
            ];

            const compNalNodes: string[] = [];
            const compExtNodes: string[] = [];
            for (const candUuid of uuidsForMov) {
              if (!candUuid || emittedPolizaUuids.has(candUuid)) continue;
              emittedPolizaUuids.add(candUuid);
              const resolved = resolveMovementCounterpart(cleanRfc, p, m, options, candUuid);
              if (resolved.missingCounterpartRfc && !polMissingRfcWarned) {
                polMissingRfcWarned = true;
                warnings.push(`Póliza ${polId}: falta RFC de contraparte; se usó XAXX010101000.`);
              }
              const monto = resolveMontoTotalMxn({
                cfdiTotal: resolved.cfdiInfo?.total,
                movCfdiTotal: m.cfdiTotal,
                fallback: m.cargo > 0 ? m.cargo : m.abono,
                moneda: resolved.monedaRaw,
                tipoCambio: resolved.tcVal
              });
              if (UUID_V4_LIKE_REGEX.test(candUuid)) {
                compNalNodes.push(`\n    <PLZ:CompNal UUID_CFDI="${truncXml(candUuid, 36)}" RFC="${truncXml(resolved.thirdPartyRfc, 13)}" MontoTotal="${monto}"${resolved.fxAttrs}/>`);
              } else if (!isGastoSinCfdiComprobante(candUuid, resolved.rawRfc)) {
                if (
                  (isDomesticMexicanRfc(resolved.thirdPartyRfc) || isDomesticMexicanRfc(resolved.rawRfc)) &&
                  !resolved.cfdiInfo?.idFiscal?.trim() &&
                  !candUuid.startsWith('EXT-')
                ) {
                  warnings.push(
                    `Póliza ${polId}: UUID "${candUuid}" no tiene formato CFDI válido para RFC nacional ${resolved.thirdPartyRfc}; omitido de CompNal/CompExt.`
                  );
                  continue;
                }
                const taxId = resolveForeignTaxId({
                  rawRfc: resolved.rawRfc,
                  thirdPartyRfc: resolved.thirdPartyRfc,
                  cfdiIdFiscal: resolved.cfdiInfo?.idFiscal,
                  cfdiEmisorNombre: resolved.cfdiInfo?.emisorNombre,
                  movBeneficiaryName: m.beneficiaryName,
                  movRfc: m.beneficiaryRfc || m.rfcContraparte,
                  polizaConcepto: p.concepto,
                  thirdParties: options?.thirdParties
                });
                compExtNodes.push(`\n    <PLZ:CompExt NumFactExt="${truncXml(candUuid, 36)}" TaxID="${truncXml(taxId, 30)}" MontoTotal="${monto}"${resolved.fxAttrs}/>`);
              }
            }
            // XSD v1.3: CompNal* precede a CompExt*; se concatenan ambos sin perder ninguno.
            const compNodes = [...compNalNodes, ...compExtNodes].join('');

            const primaryCounterpart = resolveMovementCounterpart(cleanRfc, p, m, options);
            const movSatGroupCode = satGroupByAccId.get(m.accountId) ?? satGroupByCode.get(m.accountCode);
            const paymentNode = buildBankPaymentNode(
              fecha,
              p,
              m,
              primaryCounterpart.thirdPartyRfc,
              primaryCounterpart.fxAttrs,
              primaryCounterpart.cfdiInfo,
              movSatGroupCode
            );
            if (paymentNode && primaryCounterpart.missingCounterpartRfc && !m.beneficiaryRfc && !polMissingRfcWarned) {
              polMissingRfcWarned = true;
              warnings.push(`Póliza ${polId}: falta RFC en nodo de pago bancario; se usó XAXX010101000.`);
            }

            return `  <PLZ:Transaccion NumCta="${numCta}" DesCta="${desCta}" Concepto="${movConcepto}" Debe="${debe}" Haber="${haber}">${compNodes}${paymentNode}\n  </PLZ:Transaccion>`;
          })
          .join('\n');

        return `  <PLZ:Poliza NumUnIdenPol="${polId}" Fecha="${fecha}" Concepto="${concepto}">\n${transaccionesXml}\n  </PLZ:Poliza>`;
      })
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PLZ:Polizas xmlns:PLZ="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/PolizasPeriodo/PolizasPeriodo_1_3.xsd" Version="1.3" RFC="${safeRfc}" Mes="${polMesStr}" Anio="${year}" TipoSolicitud="${tipoSolicitud}"${reqSolicitudAttr}>
${polizasXml}
</PLZ:Polizas>`;

    return {
      filename: `${cleanRfc}${year}${polMesStr}PL.xml`,
      type: 'Pólizas del Periodo Anexo 24 (1.3)',
      xml,
      ...(warnings.length > 0 ? { warnings } : {})
    };
}
