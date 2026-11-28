import { describe, expect, test } from 'bun:test';
import { unzipSync } from 'fflate';
import { buildDeliverablesSheets } from '../src/lib/excel-export';
import type { DeliverableBrandingConfig } from '../src/lib/supabase/supabase-deliverables-branding';
import { validateBankNmMatchGroup } from '../src/lib/supabase/supabase-bank-n1';
import { getSeedAccountsForPreset } from '../src/shared/catalogs/base-accounts.seed';
import { parseCfdiXmlString } from '../src/shared/cfdi-xml';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { computeExecutiveFinancialRatios } from '../src/shared/engine/financial-ratios.engine';
import { computeFinancialStatementsData } from '../src/shared/engine/financial-reports.engine';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import {
  evaluateResicoPmInvestmentCap,
  RESICO_PM_DEPRECIATION_RATES
} from '../src/shared/engine/fixed-assets.engine';
import { buildSatAnexo24Xml } from '../src/shared/sat-anexo24';
import { buildSatAnexo24CombinedMonthlyZip, validateAnexo24XmlXsd } from '../src/shared/sat-anexo24-zip';
import type { AccountWithBalance, CfdiDocument, Company, FixedAssetRecord, Poliza } from '../src/shared/types';

const RESICO_PM: Company = {
  id: 'comp_e2e_resico',
  name: 'SOLUCIONES TECNOLOGICAS DEL NORTE S.A. DE C.V.',
  rfc: 'STN220101AB1',
  regimenFiscal: '626 - Régimen Simplificado de Confianza',
  codigoPostal: '64000',
  maskFormat: 'XXX-XX-XXX',
  currentYear: 2026,
  currentPeriod: 10,
  createdAt: '2026-01-01T00:00:00.000Z'
};

const BRANDING: DeliverableBrandingConfig = {
  firmName: 'DESPACHO CONTABLE E2E S.C.',
  preparerName: 'C.P. Ana Torres',
  auditorName: 'C.P.C. Carlos Ruiz',
  auditorCedula: 'Céd. Prof. 7788990',
  legalRepName: 'Ing. Sofía Vega',
  legalRepTitle: 'Administradora Única',
  issuanceCity: 'Monterrey, Nuevo León',
  logoDataUrl: '',
  accountantNotes: 'Cierre mensual RESICO PM conciliado al 100%.'
};

function makeCfdiXml(params: {
  uuid: string;
  fecha: string;
  emisorRfc: string;
  emisorNombre: string;
  receptorRfc: string;
  receptorNombre: string;
  subtotal: number;
  iva: number;
  total: number;
}): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital"
  Version="4.0" Fecha="${params.fecha}" TipoDeComprobante="I" MetodoPago="PUE" FormaPago="03"
  Moneda="MXN" SubTotal="${params.subtotal.toFixed(2)}" Total="${params.total.toFixed(2)}" LugarExpedicion="64000">
  <cfdi:Emisor Rfc="${params.emisorRfc}" Nombre="${params.emisorNombre}" RegimenFiscal="626" />
  <cfdi:Receptor Rfc="${params.receptorRfc}" Nombre="${params.receptorNombre}" DomicilioFiscalReceptor="64000" RegimenFiscalReceptor="601" UsoCFDI="G03" />
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="81112100" Cantidad="1" ClaveUnidad="E48" Descripcion="Servicios profesionales" ValorUnitario="${params.subtotal.toFixed(2)}" Importe="${params.subtotal.toFixed(2)}" ObjetoImp="02">
      <cfdi:Impuestos>
        <cfdi:Traslados>
          <cfdi:Traslado Base="${params.subtotal.toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${params.iva.toFixed(2)}" />
        </cfdi:Traslados>
      </cfdi:Impuestos>
    </cfdi:Concepto>
  </cfdi:Conceptos>
  <cfdi:Impuestos TotalImpuestosTrasladados="${params.iva.toFixed(2)}">
    <cfdi:Traslados>
      <cfdi:Traslado Base="${params.subtotal.toFixed(2)}" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="${params.iva.toFixed(2)}" />
    </cfdi:Traslados>
  </cfdi:Impuestos>
  <cfdi:Complemento>
    <tfd:TimbreFiscalDigital Version="1.1" UUID="${params.uuid}" FechaTimbrado="${params.fecha}" />
  </cfdi:Complemento>
</cfdi:Comprobante>`;
}

describe('Ola 4 End-to-End Monthly Accounting Cycle (PyME & RESICO PM)', () => {
  test('Full cycle: CFDI -> Auto-poliza -> Fixed Assets Art.209 -> Bank N:M -> Día 17 + DIOT -> Anexo 24 ZIP -> Dossier Excel', () => {
    const catalog: AccountWithBalance[] = getSeedAccountsForPreset('SAT_STANDARD').map((a) => ({
      ...a,
      id: `${RESICO_PM.id}_${a.code}`,
      companyId: RESICO_PM.id,
      satGroupCode: a.satGroupCode || `${a.code.slice(0, 3)}.01`,
      initialBalance: 0,
      initialBalanceComputed: 0,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: 0
    }));

    // 1. Parse Emitted & Received CFDIs
    const saleXml = makeCfdiXml({
      uuid: '11111111-1111-4111-8111-111111111111',
      fecha: '2026-10-10T12:00:00',
      emisorRfc: RESICO_PM.rfc,
      emisorNombre: RESICO_PM.name,
      receptorRfc: 'CLI200101AA1',
      receptorNombre: 'CLIENTE NACIONAL SA',
      subtotal: 100_000,
      iva: 16_000,
      total: 116_000
    });
    const expXml = makeCfdiXml({
      uuid: '22222222-2222-4222-8222-222222222222',
      fecha: '2026-10-12T12:00:00',
      emisorRfc: 'PRO200101BB1',
      emisorNombre: 'PROVEEDOR TI SA',
      receptorRfc: RESICO_PM.rfc,
      receptorNombre: RESICO_PM.name,
      subtotal: 40_000,
      iva: 6_400,
      total: 46_400
    });

    const parsedSale = parseCfdiXmlString(saleXml);
    const parsedExp = parseCfdiXmlString(expXml);
    expect(parsedSale.total).toBe(116_000);
    expect(parsedExp.ivaTrasladado).toBe(6_400);

    const saleCfdi: CfdiDocument = {
      ...parsedSale,
      id: 'cfdi_sale_1',
      companyId: RESICO_PM.id,
      direction: 'EMITIDO',
      statusSat: 'VIGENTE',
      polizaId: 'pol_sale_1',
      xmlRaw: saleXml,
      createdAt: '2026-10-10T12:05:00.000Z'
    };
    const expCfdi: CfdiDocument = {
      ...parsedExp,
      id: 'cfdi_exp_1',
      companyId: RESICO_PM.id,
      direction: 'RECIBIDO',
      statusSat: 'VIGENTE',
      polizaId: 'pol_exp_1',
      xmlRaw: expXml,
      createdAt: '2026-10-12T12:05:00.000Z'
    };

    // 2. Auto-poliza generation with businessSegmentId
    const salePlan = buildAutoPolizaPlan(saleCfdi, catalog, { businessSegmentId: 'seg_norte' });
    const expPlan = buildAutoPolizaPlan(expCfdi, catalog, { businessSegmentId: 'seg_norte' });
    expect(salePlan.movements.length).toBeGreaterThanOrEqual(2);
    expect(salePlan.movements[0]?.businessSegmentId).toBe('seg_norte');

    const sumCargos = (movs: typeof salePlan.movements) => movs.reduce((s, m) => s + m.cargo, 0);
    const sumAbonos = (movs: typeof salePlan.movements) => movs.reduce((s, m) => s + m.abono, 0);
    expect(Math.abs(sumCargos(salePlan.movements) - sumAbonos(salePlan.movements))).toBeLessThan(0.01);
    expect(Math.abs(sumCargos(expPlan.movements) - sumAbonos(expPlan.movements))).toBeLessThan(0.01);

    // 3. Fixed Assets Art. 209 RESICO PM + $3M cap
    expect(RESICO_PM_DEPRECIATION_RATES.COMPUTO_30.defaultPct).toBe(50);
    const assets = [
      {
        id: 'fa_1',
        companyId: RESICO_PM.id,
        name: 'Servidores',
        category: 'COMPUTO_30',
        fechaAdquisicion: '2026-05-01',
        montoOriginalInversion: 200_000,
        depreciationRatePct: 50,
        accumulatedDepreciation: 0,
        assetAccountCode: '156-01-001',
        accumDepAccountCode: '171-05-001',
        expenseAccountCode: '601-01-006',
        isActive: true,
        createdAt: '2026-05-01T00:00:00.000Z'
      }
    ] as unknown as FixedAssetRecord[];
    const capCheck = evaluateResicoPmInvestmentCap(assets, 2026);
    expect(capCheck.exceeded).toBe(false);
    expect(capCheck.totalMoiEjercicio).toBe(200_000);

    // 4. Bank N:M matching (2 deposits summing $116,000 vs 1 bank movement $116,000)
    const bankAccount = catalog.find((a) => a.code === '102-01-001')!;
    const nmCheck = validateBankNmMatchGroup({
      accountId: bankAccount.id,
      lines: [
        { id: 'bl_1', accountId: bankAccount.id, cargoBanco: 0, abonoBanco: 66_000, ejercicio: 2026, periodo: 10 },
        { id: 'bl_2', accountId: bankAccount.id, cargoBanco: 0, abonoBanco: 50_000, ejercicio: 2026, periodo: 10 }
      ],
      movements: [
        { movementId: 'mov_bank_sale', polizaId: 'pol_sale_1', accountId: bankAccount.id, cargo: 116_000, abono: 0 }
      ]
    });
    expect(nmCheck.ok).toBe(true);

    // 5. Financial Statements -> Día 17 + DIOT tie-out
    const rawMovs = [
      ...salePlan.movements.map((m) => ({
        account_id: m.accountId,
        cargo: m.cargo,
        abono: m.abono,
        polizas: { company_id: RESICO_PM.id, ejercicio: 2026, periodo: 10 }
      })),
      ...expPlan.movements.map((m) => ({
        account_id: m.accountId,
        cargo: m.cargo,
        abono: m.abono,
        polizas: { company_id: RESICO_PM.id, ejercicio: 2026, periodo: 10 }
      }))
    ];
    const reportsData = computeFinancialStatementsData(RESICO_PM, catalog, rawMovs, 2026, 10);
    expect(reportsData.balanceSheet.isBalanced).toBe(true);

    const periodPolizas: Poliza[] = [
      {
        id: 'pol_sale_1',
        companyId: RESICO_PM.id,
        tipo: 'INGRESO',
        folio: 1,
        fecha: '2026-10-10',
        ejercicio: 2026,
        periodo: 10,
        concepto: 'Venta PUE',
        cfdiUuid: saleCfdi.uuid,
        origin: 'ADD_AUTO',
        totalCargos: 116_000,
        totalAbonos: 116_000,
        isBalanced: true,
        movements: [],
        createdAt: '2026-10-10T12:05:00.000Z'
      },
      {
        id: 'pol_exp_1',
        companyId: RESICO_PM.id,
        tipo: 'EGRESO',
        folio: 1,
        fecha: '2026-10-12',
        ejercicio: 2026,
        periodo: 10,
        concepto: 'Gasto PUE',
        cfdiUuid: expCfdi.uuid,
        origin: 'ADD_AUTO',
        totalCargos: 46_400,
        totalAbonos: 46_400,
        isBalanced: true,
        movements: [],
        createdAt: '2026-10-12T12:05:00.000Z'
      }
    ];

    const fiscalData = computeFiscalWorkpaperFromTrialBalance({
      company: RESICO_PM,
      ejercicio: 2026,
      periodo: 10,
      parameters: {
        companyId: RESICO_PM.id,
        ejercicio: 2026,
        coeficienteUtilidad: 0,
        perdidasFiscalesPendientes: 0,
        pagosProvisionalesAnteriores: 0,
        saldoFavorIvaAnterior: 0,
        tipoCambioDofCierre: 20
      },
      trialBalance: reportsData.trialBalance,
      cfdis: [saleCfdi, expCfdi],
      periodPolizas
    });
    const diotData = computeDiotReportData({
      company: RESICO_PM,
      ejercicio: 2026,
      periodo: 10,
      cfdis: [saleCfdi, expCfdi],
      polizaIdsInPeriod: new Set(periodPolizas.map((p) => p.id)),
      trialBalance: reportsData.trialBalance,
      thirdParties: [],
      periodPolizas
    });

    expect(fiscalData.ivaDefinitivo.ivaTrasladadoCobrado).toBe(16_000);
    expect(fiscalData.ivaDefinitivo.ivaAcreditablePagado).toBe(6_400);
    expect(diotData.totals.ivaAcreditable16).toBe(6_400);

    // 6. Anexo 24 CT + BN ZIP & XSD validation
    const ctXmlRes = buildSatAnexo24Xml(RESICO_PM, 2026, 10, 'catalogo', reportsData.trialBalance);
    const bnXmlRes = buildSatAnexo24Xml(RESICO_PM, 2026, 10, 'balanza', reportsData.trialBalance);
    expect(validateAnexo24XmlXsd('catalogo', ctXmlRes.xml).errors).toEqual([]);
    expect(validateAnexo24XmlXsd('balanza', bnXmlRes.xml).errors).toEqual([]);

    const monthlyZip = buildSatAnexo24CombinedMonthlyZip({
      company: RESICO_PM,
      year: 2026,
      period: 10,
      ctXml: ctXmlRes.xml,
      bnXml: bnXmlRes.xml
    });
    const zipEntries = unzipSync(monthlyZip.zipBytes);
    expect(Object.keys(zipEntries)).toContain(monthlyZip.ctFilename);
    expect(Object.keys(zipEntries)).toContain(monthlyZip.bnFilename);

    // 7. Dossier Excel with Resumen Ejecutivo & Branding
    const ratios = computeExecutiveFinancialRatios(reportsData);
    const sheets = buildDeliverablesSheets({
      reportsData,
      fiscalData,
      company: RESICO_PM,
      year: 2026,
      period: 10,
      formatVerticalPct: (a, b) => (b ? `${((a / b) * 100).toFixed(1)}%` : '0.0%'),
      mesNombre: 'Octubre',
      includeCoverRatios: true,
      branding: BRANDING,
      ratios
    });
    expect(sheets[0]?.sheet).toBe('Resumen Ejecutivo');
    const coverText = sheets[0]!.data.flat().map((c) => (typeof c === 'object' && c && 'value' in c ? String(c.value) : '')).join(' | ');
    expect(coverText).toContain(BRANDING.firmName);
    expect(coverText).toContain('Razón de Liquidez (Circulante)');
    expect(coverText).toContain(BRANDING.accountantNotes);
  });
});
