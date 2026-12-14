import { readFiscalPanel } from './fiscal-bancos-codigo';
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import { computeCashBasisFiscalSummary } from '../src/shared/engine/cash-basis-fiscal.engine';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { validateDiotBatchLines } from '../src/shared/engine/diot-validation';
import { resolveOpenUsdPpdCfdis } from '../src/shared/engine/fiscal-trial-balance.helper';
import { computePayrollExtendedAmarre } from '../src/shared/engine/payroll-summary.engine';
import { SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026 } from '../src/shared/engine/payroll-summary-helpers';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import { extractCartaPorteComplemento } from '../src/shared/cfdi-preview-complements';
import { XMLParser } from 'fast-xml-parser';
import type { XmlNode } from '../src/shared/cfdi-xml-nodes';
import type { AccountWithBalance, CfdiDocument, Company, FiscalWorkpaperResponse } from '../src/shared/types';

const ROOT = join(import.meta.dir, '..');

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r22',
    rfc: 'EMP260101AA1',
    name: 'Empresa R22 SA de CV',
    regimenFiscal: '601',
    codigoPostal: '06700',
    maskFormat: 'XXX-XX-XXX',
    currentYear: 2026,
    currentPeriod: 5,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi_r22',
    companyId: 'comp_r22',
    uuid: 'AAAA1111-1111-4111-8111-111111111111',
    fecha: '2026-05-15',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    serie: 'A',
    folio: '1',
    emisorRfc: 'PROV010101AA1',
    emisorNombre: 'Proveedor SA',
    receptorRfc: 'EMP260101AA1',
    receptorNombre: 'Empresa R22 SA de CV',
    conceptoPrincipal: 'Servicios profesionales',
    claveProdServ: '81112100',
    moneda: 'MXN',
    tipoCambio: 1,
    subtotal: 10_000,
    descuento: 0,
    ivaTrasladado: 1_600,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 11_600,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    uuidRelacionado: null,
    statusSat: 'VIGENTE',
    polizaId: 'pol_1',
    xmlRaw: '',
    ...overrides
  };
}

function makeAcc(code: string, name: string, type: AccountWithBalance['type'] = 'ACTIVO'): AccountWithBalance {
  return {
    id: `acc_${code}`,
    companyId: 'comp_r22',
    code,
    name,
    parentCode: null,
    type,
    nature: type === 'ACTIVO' || type === 'GASTOS' ? 'DEUDORA' : 'ACREEDORA',
    level: 3,
    isAffectable: true,
    satGroupCode: code.slice(0, 3),
    currency: 'MXN',
    initialBalance: 0,
    initialBalanceComputed: 0,
    periodCharges: 0,
    periodCredits: 0,
    finalBalance: 0
  };
}

describe('Ronda 22 — Auditoría Integral SAT 2026, Bancos N:M, RBAC y CFDI 4.0', () => {
  it('1. buildTaxProvisionMovements cancela 118-01 hacia 601-01-012 cuando ivaExentoNoAcreditable > 0', () => {
    const accounts: AccountWithBalance[] = [
      makeAcc('601-01-099', 'ISR del Ejercicio', 'GASTOS'),
      makeAcc('213-01-001', 'ISR por Pagar', 'PASIVO'),
      makeAcc('208-01-001', 'IVA Trasladado Cobrado', 'PASIVO'),
      makeAcc('118-01-001', 'IVA Acreditable Pagado', 'ACTIVO'),
      makeAcc('213-01-002', 'IVA por Pagar', 'PASIVO'),
      makeAcc('113-01-001', 'IVA a Favor', 'ACTIVO'),
      makeAcc('601-01-012', 'IVA No Acreditable', 'GASTOS')
    ];
    const wp = {
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 5,
      regimenFiscal: '601',
      isrProvisional: {
        ingresosMes: 100_000,
        ingresosAcumulados: 100_000,
        deduccionesAutorizadas: 0,
        utilidadFiscal: 100_000,
        coeficienteUtilidad: 0.1,
        baseGravable: 10_000,
        tasaIsr: 0.3,
        isrCausado: 3_000,
        pagosProvisionalesAnteriores: 0,
        isrRetenidoAplicable: 0,
        isrNetoAPagar: 3_000
      },
      ivaDefinitivo: {
        ivaTrasladadoCobrado: 1_600,
        ivaAcreditablePagado: 0,
        ivaRetenidoAcreditable: 0,
        ivaRetenidoPorEnterar: 0,
        saldoFavorAnterior: 0,
        ivaCargoOFavor: 1_600
      },
      ivaBreakdown: {
        ivaAcreditableSinProrrateo: 0,
        ivaAcreditableProrrateado: 0,
        prorationFactor: 1
      },
      art5IvaBreakdown: {
        ivaAcreditableIntacto: 0,
        ivaExentoNoAcreditable: 800,
        ivaMixtoSinProrrateo: 0,
        ivaMixtoAcreditable: 0,
        ivaMixtoNoAcreditable: 0
      }
    } as unknown as FiscalWorkpaperResponse;

    const movs = buildTaxProvisionMovements(wp, accounts, 5, 2026);
    const mov601 = movs.find((m) => m.accountCode === '601-01-012');
    const mov118 = movs.find((m) => m.accountCode === '118-01-001');
    expect(mov601?.cargo).toBe(800);
    expect(mov118?.abono).toBe(800);
  });

  it('2. Paridad computeCashBasisFiscalSummary vs computeDiotReportData para NC Tipo E sobre PPD parcial', () => {
    const company = makeCompany();
    const ppdUuid = 'BBBB2222-2222-4222-8222-222222222222';
    const ppdInv = makeCfdi({
      id: 'cfdi_ppd',
      uuid: ppdUuid,
      fecha: '2026-05-01',
      metodoPago: 'PPD',
      formaPago: '99',
      subtotal: 10_000,
      ivaTrasladado: 1_600,
      total: 11_600
    });
    const repParcial = makeCfdi({
      id: 'cfdi_rep',
      uuid: 'CCCC3333-3333-4333-8333-333333333333',
      fecha: '2026-05-10',
      fechaPago: '2026-05-10',
      tipoComprobante: 'P',
      metodoPago: 'PUE',
      subtotal: 5_000,
      ivaTrasladado: 800,
      total: 5_800,
      relatedDocs: [
        {
          idDocumento: ppdUuid,
          monedaDr: 'MXN',
          equivalenciaDr: 1,
          numParcialidad: 1,
          impSaldoAnt: 11_600,
          impPagado: 5_800,
          impSaldoInsoluto: 5_800
        }
      ]
    });
    const ncSobrePpd = makeCfdi({
      id: 'cfdi_nc',
      uuid: 'DDDD4444-4444-4444-8444-444444444444',
      fecha: '2026-05-20',
      tipoComprobante: 'E',
      metodoPago: 'PUE',
      subtotal: 8_000,
      ivaTrasladado: 1_280,
      total: 9_280,
      uuidRelacionado: ppdUuid
    });

    const cfdis = [ppdInv, repParcial, ncSobrePpd];
    const polizaIds = new Set(['pol_1']);
    const cashBasis = computeCashBasisFiscalSummary({ company, ejercicio: 2026, periodo: 5, cfdis, polizaIdsInPeriod: polizaIds });
    const diot = computeDiotReportData({ company, ejercicio: 2026, periodo: 5, cfdis, polizaIdsInPeriod: polizaIds, trialBalance: [] });

    expect(diot.totals.ivaAcreditable16).toBeCloseTo(cashBasis.ivaAcreditablePagadoPeriodo, 2);
  });

  it('3. assertRelatedCfdiAllowedForPoliza bloquea NC > saldo insoluto por defecto, permite override y bloquea CANCELADO', async () => {
    const { assertRelatedCfdiAllowedForPoliza } = await import('../src/shared/engine/auto-poliza-related-guard');
    const ppdUuid = 'EEEE5555-5555-4555-8555-555555555555';
    const ncCfdi = makeCfdi({
      tipoComprobante: 'E',
      total: 5_000,
      uuidRelacionado: ppdUuid
    });

    // NC > saldo insoluto bloqueado por defecto
    expect(() =>
      assertRelatedCfdiAllowedForPoliza(ncCfdi, {
        relatedDocsMetaByUuid: { [ppdUuid]: { statusSat: 'VIGENTE', saldoInsolutoMxn: 3_000 } }
      })
    ).toThrow();

    // Override allowOverAppliedCredit: true lo permite
    expect(() =>
      assertRelatedCfdiAllowedForPoliza(
        ncCfdi,
        { relatedDocsMetaByUuid: { [ppdUuid]: { statusSat: 'VIGENTE', saldoInsolutoMxn: 3_000 } } },
        { allowOverAppliedCredit: true }
      )
    ).not.toThrow();

    // CANCELADO siempre bloqueado incluso con override
    expect(() =>
      assertRelatedCfdiAllowedForPoliza(
        ncCfdi,
        { relatedDocsMetaByUuid: { [ppdUuid]: { statusSat: 'CANCELADO', saldoInsolutoMxn: 10_000 } } },
        { allowOverAppliedCredit: true }
      )
    ).toThrow();
  });

  it('4a. tipoCambioInvalido bloquea buildAutoPolizaPlan y mapCfdiRow mapea tipo_cambio_invalido', async () => {
    const { mapCfdiRow } = await import('../src/server/connection');
    const mapped = mapCfdiRow({
      id: 'c1',
      company_id: 'comp_r22',
      uuid: 'FFFF6666-6666-4666-8666-666666666666',
      fecha: '2026-05-15',
      tipo_comprobante: 'I',
      direction: 'RECIBIDO',
      moneda: 'USD',
      tipo_cambio: 1,
      tipo_cambio_invalido: 1,
      subtotal: 100,
      total: 116,
      status_sat: 'VIGENTE'
    } as unknown as Parameters<typeof mapCfdiRow>[0]);
    expect((mapped as CfdiDocument & { tipoCambioInvalido?: boolean }).tipoCambioInvalido).toBe(true);

    const accounts = [
      makeAcc('601-01-001', 'Gastos Generales', 'GASTOS'),
      makeAcc('119-01-001', 'IVA Pendiente', 'ACTIVO'),
      makeAcc('201-01-001', 'Proveedores', 'PASIVO')
    ];
    expect(() => buildAutoPolizaPlan(mapped, accounts)).toThrow();
  });

  it('4b. resolveOpenUsdPpdCfdis convierte DR en MXN usando EquivalenciaDR', () => {
    const invUuid = 'AAAA7777-7777-4777-8777-777777777777';
    const usdInv = makeCfdi({
      id: 'usd_1',
      uuid: invUuid,
      fecha: '2026-05-01',
      moneda: 'USD',
      tipoCambio: 20,
      metodoPago: 'PPD',
      formaPago: '99',
      subtotal: 1_000,
      ivaTrasladado: 160,
      total: 1_160
    });
    const repMxn = makeCfdi({
      id: 'rep_mxn',
      uuid: 'BBBB7777-7777-4777-8777-777777777777',
      fecha: '2026-05-15',
      tipoComprobante: 'P',
      moneda: 'XXX',
      tipoCambio: 1,
      relatedDocs: [
        {
          idDocumento: invUuid,
          monedaDr: 'MXN',
          equivalenciaDr: 0.05, // 1 MXN = 0.05 USD (TC = 20)
          pagoTipoCambio: 20,
          numParcialidad: 1,
          impSaldoAnt: 23_200,
          impPagado: 11_600, // 580 USD
          impSaldoInsoluto: 11_600
        }
      ]
    });
    const open = resolveOpenUsdPpdCfdis([usdInv, repMxn], 2026, 5);
    expect(open).toHaveLength(1);
    expect(open[0]?.saldoInsolutoUsd).toBeCloseTo(580, 2);
  });

  it('5. Contratos RBAC Hono: SUPPORT_READONLY, cfdi-unlink PERIOD_LOCKED + poliza_cfdis, y auto-revocación SOCIO', () => {
    const apiSrc = readFileSync(join(ROOT, 'src/server/api.ts'), 'utf8');
    const routeHelpersSrc = readFileSync(join(ROOT, 'src/server/routes/route-helpers.ts'), 'utf8');
    const unlinkSrc = readFileSync(join(ROOT, 'src/server/repositories/cfdi-unlink.repo.ts'), 'utf8');
    const membersRoutesSrc = readFileSync(join(ROOT, 'src/server/routes/workspace-members.routes.ts'), 'utf8');
    const membersRepoSrc = readFileSync(join(ROOT, 'src/server/repositories/workspace-members.repo.ts'), 'utf8');

    expect(apiSrc).toContain('SUPPORT_READONLY');
    expect(routeHelpersSrc).toContain('SUPPORT_READONLY');
    expect(unlinkSrc).toContain('assertPeriodOpen');
    expect(unlinkSrc).toContain('poliza_cfdis');
    expect(membersRoutesSrc).toContain('SUPPORT_READONLY');
    expect(membersRepoSrc).toContain('SOCIO');
  });

  it('6. sat-cfdi40-validation y nodos obligatorios de Carta Porte 3.1', async () => {
    const sat40 = await import('../src/shared/catalogs/sat-cfdi40-validation');
    const warnings = sat40.validateCfdi40CrossChecks({
      regimenFiscalReceptor: '626',
      usoCfdi: 'D01',
      metodoPago: 'PPD',
      formaPago: '03',
      receptorRfc: 'XAXX010101000',
      hasInformacionGlobal: true
    });
    expect(warnings.length).toBeGreaterThanOrEqual(2);

    const cpXml = `
      <cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:cartaporte31="http://www.sat.gob.mx/CartaPorte31" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" TipoDeComprobante="T" Fecha="2026-10-01T12:00:00" SubTotal="0" Total="0" Moneda="XXX" LugarExpedicion="64000" Exportacion="01">
        <cfdi:Emisor Rfc="AAA010101AAA" Nombre="EMISOR SA" RegimenFiscal="601" />
        <cfdi:Receptor Rfc="AAA010101AAA" Nombre="EMISOR SA" UsoCFDI="S01" RegimenFiscalReceptor="601" DomicilioFiscalReceptor="64000" />
        <cfdi:Conceptos>
          <cfdi:Concepto ClaveProdServ="78101800" Cantidad="1" ClaveUnidad="E48" Descripcion="Traslado" ValorUnitario="0" Importe="0" ObjetoImp="01" />
        </cfdi:Conceptos>
        <cfdi:Complemento>
          <cartaporte31:CartaPorte Version="3.1" IdCCP="CCC12345-1234-4123-8123-123456789012" TranspInternac="No" TotalDistRec="120">
            <cartaporte31:Ubicaciones>
              <cartaporte31:Ubicacion TipoUbicacion="Origen" />
              <cartaporte31:Ubicacion TipoUbicacion="Destino" />
            </cartaporte31:Ubicaciones>
            <cartaporte31:Mercancias NumTotalMercancias="1">
              <cartaporte31:Mercancia BienesTransp="10101500" Cantidad="1" ClaveUnidad="H87" PesoEnKg="10" />
            </cartaporte31:Mercancias>
          </cartaporte31:CartaPorte>
          <tfd:TimbreFiscalDigital Version="1.1" UUID="11111111-1111-4111-8111-111111111111" FechaTimbrado="2026-10-01T12:00:00" />
        </cfdi:Complemento>
      </cfdi:Comprobante>`;
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      removeNSPrefix: true
    });
    const parsed = parser.parse(cpXml) as Record<string, XmlNode>;
    const cp = extractCartaPorteComplemento(parsed.Comprobante as XmlNode);
    expect(cp?.idCcpValid).toBe(true);
    expect(cp?.hasUbicacionesOrigenDestino).toBe(true);
    expect(cp?.hasMercancias).toBe(true);
    expect(cp?.isComplete).toBe(true);
  });

  it('7a. Acumulado mensual por CURP de Subsidio al Empleo 2026 detecta rebase en computePayrollExtendedAmarre', () => {
    const curp = 'LOPH850101HDFRXX01';
    const makeNom = (id: string, subCausado: number) =>
      makeCfdi({
        id,
        uuid: `NNNN-${id}-4111-8111-111111111111`,
        tipoComprobante: 'N',
        direction: 'EMITIDO',
        fecha: '2026-05-15',
        fechaPago: '2026-05-15',
        receptorRfc: 'LOPH850101XX1',
        receptorNombre: 'Juan Perez',
        subtotal: 4000,
        ivaTrasladado: 0,
        total: 4000,
        xmlRaw: `<nomina12:Nomina TipoNomina="O" NumDiasPagados="15"><nomina12:Receptor Curp="${curp}" /><nomina12:OtrosPagos><nomina12:OtroPago TipoOtroPago="002" Importe="0.00"><nomina12:SubsidioAlEmpleo SubsidioCausado="${subCausado.toFixed(2)}" /></nomina12:OtroPago></nomina12:OtrosPagos></nomina12:Nomina>`
      });

    // Cada recibo individual está debajo del tope (~535.69), pero acumulados por CURP lo rebasan (300 + 300 = 600)
    const amarre = computePayrollExtendedAmarre({
      cfdis: [makeNom('q1', 300), makeNom('q2', 300)],
      trialBalance: [],
      ejercicio: 2026,
      periodo: 5
    });
    expect(amarre.subsidioAlerts).toHaveLength(1);
    expect(amarre.subsidioAlerts[0]?.curp).toBe(curp);
    expect(amarre.subsidioAlerts[0]?.subsidioCausadoAcumulado).toBe(600);
    expect(amarre.subsidioAlerts[0]?.topeMensual).toBe(SUBSIDIO_EMPLEO_TOPE_MENSUAL_2026);
  });

  it('7b. diot-validation valida formato RFC nacional para tercero 04', () => {
    const invalidRfcWarnings = validateDiotBatchLines([
      { rfc: 'BADRFC', nombre: 'Proveedor Malo', batchLine: '04|85|BADRFC|||||0|0|0|0|1000|0|0|0|0|0|0|0|0|0|0|0|0' }
    ]);
    expect(invalidRfcWarnings.length).toBeGreaterThanOrEqual(1);
  });

  it('7c. Ola 4: ConciliacionBancosTab/BankStatementTable N:M y autoMatchBankReconciliation period_locks', () => {
    const tabSrc = readFiscalPanel('ConciliacionBancosTab');
    const tableSrc = readFileSync(join(ROOT, 'src/views/fiscal-bancos/BankStatementTable.tsx'), 'utf8');
    const bankSrc = readFileSync(join(ROOT, 'src/lib/supabase/supabase-bank.ts'), 'utf8');

    expect(tabSrc).toContain('actions.selectedLineIds');
    expect(tabSrc).toContain('actions.toggleLineId');
    expect(tabSrc).toContain('lineIds: selectedLines.map((l) => l.id)');
    expect(tableSrc).toContain('selectedLineIds');
    expect(tableSrc).toContain('onToggleLine');
    expect(bankSrc).toContain("from('period_locks')");
    expect(bankSrc).toContain("eq('is_locked', true)");
  });
});
