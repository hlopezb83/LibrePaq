import type { AccountWithBalance, Company, Poliza } from './types';
import { getTodayLocalIso } from './date-utils';
import {
  assertSolicitudAttrsIfStrict,
  buildAnexo24SolicitudAttrs,
  buildAuxiliarCuentasXml,
  computeCatalogoRetainedTree,
  hasEmptyAnexo24Body,
  isLevel1StructuralRubro,
  isValidSatNumOrden,
  isValidSatNumTramite,
  truncXml
} from './sat-anexo24-auxiliaries';
import { buildAuxiliarFoliosXml } from './sat-anexo24-folios';
import {
  createUniqueSatPolizaIdResolver,
  fmtAnexoAmount,
  isDomesticMexicanRfc,
  isGastoSinCfdiComprobante,
  resolveForeignTaxId,
  resolveMontoTotalMxn
} from './sat-anexo24-helpers';
import {
  buildBankPaymentNode,
  resolveMovementCounterpart,
  type Anexo24CfdiMetadata,
  type SatAnexo24Options
} from './sat-anexo24-payments';

export {
  hasEmptyAnexo24Body,
  isValidSatNumOrden,
  isValidSatNumTramite,
  type Anexo24CfdiMetadata,
  type SatAnexo24Options
};

export type SatXmlType =
  | 'balanza'
  | 'catalogo'
  | 'polizas'
  | 'auxiliar_folios'
  | 'auxiliar_cuentas';

export interface SatAnexo24XmlResult {
  filename: string;
  type: string;
  xml: string;
  warnings?: string[];
}

const UUID_V4_LIKE_REGEX = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;

function isZeroBalanceAccount(acc: AccountWithBalance): boolean {
  return (
    Math.abs(acc.initialBalanceComputed || 0) < 0.005 &&
    Math.abs(acc.periodCharges || 0) < 0.005 &&
    Math.abs(acc.periodCredits || 0) < 0.005 &&
    Math.abs(acc.finalBalance || 0) < 0.005
  );
}

export function isBeyondN2BalanzaAccount(code: string, level?: number): boolean {
  if (level !== undefined) return level > 3;
  return /^\d{3}-\d{2}-\d{3}-.+/.test((code || '').trim());
}

/**
 * Generador Oficial de Archivos XML de Contabilidad Electrónica SAT (Anexo 24 v1.3).
 */
export function buildSatAnexo24Xml(
  company: Company,
  year: number,
  period: number,
  type: SatXmlType | string,
  trialBalance: readonly AccountWithBalance[],
  polizas: readonly Poliza[] = [],
  options?: SatAnexo24Options
): SatAnexo24XmlResult {
  const safePeriodBal = Math.max(1, Math.min(13, period));
  const mesBalStr = String(safePeriodBal).padStart(2, '0');
  const cleanRfc = (company.rfc || '').trim().toUpperCase();
  const safeRfc = truncXml(cleanRfc, 13);

  // 1. Catálogo de Cuentas (CT.xml — Mes permitido 01..12)
  if (type === 'catalogo') {
    const catMes = Math.max(1, Math.min(12, period));
    const catMesStr = String(catMes).padStart(2, '0');
    const missingSatGroupCodes: string[] = [];
    const ctasXml = computeCatalogoRetainedTree(trialBalance)
      .map(({ acc, nivel, subCtaDe }) => {
        const rawSatCode = (acc.satGroupCode || '').trim();
        if (!rawSatCode) {
          missingSatGroupCodes.push(`${acc.code} (${acc.name})`);
        }
        const codAgrup = truncXml(rawSatCode, 15);
        const numCta = truncXml(acc.code, 100);
        const desc = truncXml(acc.name, 200);
        const subCtaAttr = subCtaDe ? `SubCtaDe="${truncXml(subCtaDe, 100)}" ` : '';
        const natur = acc.nature === 'DEUDORA' ? 'D' : 'A';
        return `  <catalogocuentas:Ctas CodAgrup="${codAgrup}" NumCta="${numCta}" Desc="${desc}" ${subCtaAttr}Nivel="${nivel}" Natur="${natur}"/>`;
      })
      .join('\n');

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<catalogocuentas:Catalogo xmlns:catalogocuentas="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/CatalogoCuentas/CatalogoCuentas_1_3.xsd" Version="1.3" RFC="${safeRfc}" Mes="${catMesStr}" Anio="${year}">
${ctasXml}
</catalogocuentas:Catalogo>`;

    const warnings =
      missingSatGroupCodes.length > 0
        ? [`Falta Código Agrupador SAT (satGroupCode) en ${missingSatGroupCodes.length} cuenta(s): ${missingSatGroupCodes.slice(0, 3).join(', ')}.`]
        : undefined;

    return {
      filename: `${cleanRfc}${year}${catMesStr}CT.xml`,
      type: 'Catálogo de Cuentas Anexo 24 (1.3)',
      xml,
      ...(warnings ? { warnings } : {})
    };
  }

  // 2. Auxiliar de Folios (XF.xml) y Auxiliar de Cuentas (XC.xml)
  if (type === 'auxiliar_folios' || type === 'xf') {
    return buildAuxiliarFoliosXml(company, year, period, polizas, options);
  }
  if (type === 'auxiliar_cuentas' || type === 'xc') {
    return buildAuxiliarCuentasXml(company, year, period, trialBalance, polizas, options);
  }

  // 3. Pólizas del Periodo (PL.xml — Mes permitido 01..12 en XSD v1.3)
  if (type === 'polizas') {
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

  // 4. Balanza de Comprobación (BN.xml / BC.xml — Mes permitido 01..13)
  const tipoEnvio = options?.tipoEnvio || 'N';
  const fechaModBalAttr =
    tipoEnvio === 'C'
      ? ` FechaModBal="${truncXml(options?.fechaModBal || getTodayLocalIso(), 10)}"`
      : '';
  const fileSuffix = `B${tipoEnvio}.xml`;

  const retainedNonZeroCodes = new Set<string>();
  if (options?.omitZeroAccounts) {
    const byCode = new Map(trialBalance.map((a) => [a.code, a]));
    for (const acc of trialBalance) {
      if (isZeroBalanceAccount(acc)) continue;
      let cur: AccountWithBalance | undefined = acc;
      const visited = new Set<string>();
      while (cur && !visited.has(cur.code)) {
        visited.add(cur.code);
        retainedNonZeroCodes.add(cur.code);
        cur = cur.parentCode ? byCode.get(cur.parentCode) : undefined;
      }
    }
  }

  const balanzaCtasXml = trialBalance
    .filter((acc) => {
      if (isLevel1StructuralRubro(acc)) return false;
      if (options?.balanzaLevel === 'N2' && isBeyondN2BalanzaAccount(acc.code, acc.level)) return false;
      if (options?.omitZeroAccounts && !retainedNonZeroCodes.has(acc.code)) return false;
      return true;
    })
    .map((acc) => {
      const numCta = truncXml(acc.code, 100);
      const fmtVal = fmtAnexoAmount;
      const saldoIni = fmtVal(acc.initialBalanceComputed || 0);
      const debe = fmtVal(acc.periodCharges || 0);
      const haber = fmtVal(acc.periodCredits || 0);
      const saldoFin = fmtVal(acc.finalBalance || 0);
      return `  <BCE:Ctas NumCta="${numCta}" SaldoIni="${saldoIni}" Debe="${debe}" Haber="${haber}" SaldoFin="${saldoFin}"/>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<BCE:Balanza xmlns:BCE="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion http://www.sat.gob.mx/esquemas/ContabilidadE/1_3/BalanzaComprobacion/BalanzaComprobacion_1_3.xsd" Version="1.3" RFC="${safeRfc}" Mes="${mesBalStr}" Anio="${year}" TipoEnvio="${tipoEnvio}"${fechaModBalAttr}>
${balanzaCtasXml}
</BCE:Balanza>`;

  return {
    filename: `${cleanRfc}${year}${mesBalStr}${fileSuffix}`,
    type: 'Balanza de Comprobación Anexo 24 (1.3)',
    xml
  };
}
