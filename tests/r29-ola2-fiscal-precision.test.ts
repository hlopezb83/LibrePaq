import { readAjustesComponent } from './ajustes-codigo';
import { readFiscalPanel } from './fiscal-bancos-codigo';
import './setup-test-db';
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeliverableDia17Doc } from '../src/views/reportes/deliverables/DeliverableDia17Doc';
import { buildDia17SheetData } from '../src/lib/excel-dia17-sheet';
import { BASE_ACCOUNTS_ACTIVO } from '../src/shared/catalogs/base-accounts-activo.seed';
import { BASE_ACCOUNTS_PASIVO_CAPITAL } from '../src/shared/catalogs/base-accounts-pasivo-capital.seed';
import { BASE_ACCOUNTS_RESULTADOS } from '../src/shared/catalogs/base-accounts-resultados.seed';
import { calculateArt106PfIsr } from '../src/shared/engine/art106-tax.engine';
import { buildCreditNoteEgresoMovements } from '../src/shared/engine/auto-poliza-rules';
import { extractBreakdownCents } from '../src/shared/engine/cash-basis-fiscal.helper';
import { resolveDiotDocAmounts } from '../src/shared/engine/diot-txt';
import { computeDiotReportData } from '../src/shared/engine/diot.engine';
import { computeFiscalWorkpaperFromTrialBalance } from '../src/shared/engine/fiscal-trial-balance.engine';
import { computeFiscalWorkpaper } from '../src/shared/engine/fiscal.engine';
import { toCents } from '../src/shared/engine/invariants-and-math';
import { buildSatDypCasillas, formatSatDypWorkpaperText } from '../src/shared/engine/sat-dyp-formatter';
import { buildTaxProvisionMovements } from '../src/shared/engine/tax-provision.engine';
import type {
  AccountWithBalance,
  CfdiDocument,
  Company,
  FiscalWorkpaperResponse,
  TaxParametersRecord,
  ThirdPartyRecord
} from '../src/shared/types';
import {
  DEFAULT_FISCAL_SAVED_PARAMS,
  getSharedIvaRetDraft,
  hasFiscalParamsUserEdits,
  setSharedIvaRetDraft
} from '../src/views/ajustes/useAjustesFiscalParams';
import { PadronProveedoresTable } from '../src/views/fiscal-bancos/PadronProveedoresTable';
import { PapelDia17IsrCard, PapelDia17UsdCard } from '../src/views/fiscal-bancos/PapelDia17Cards';

const ROOT = join(import.meta.dir, '..');
const readText = (rel: string): string => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

function makeCompany(overrides: Partial<Company> = {}): Company {
  return {
    id: 'comp_r29_o2',
    name: 'R29 Ola 2 Fiscal SA',
    rfc: 'ROF260101AA1',
    regimenFiscal: '601 - General de Ley Personas Morales',
    codigoPostal: '06600',
    maskFormat: '###-##-###',
    currentYear: 2026,
    currentPeriod: 4,
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}

function makeParams(overrides: Partial<TaxParametersRecord> = {}): TaxParametersRecord {
  return {
    companyId: 'comp_r29_o2',
    ejercicio: 2026,
    periodo: 4,
    coeficienteUtilidad: 0.2,
    perdidasFiscalesPendientes: 0,
    pagosProvisionalesAnteriores: 0,
    saldoFavorIvaAnterior: 0,
    tipoCambioDofCierre: 19.5,
    ptuPagadaEjercicio: 0,
    overridePagosAnteriores: false,
    overrideSaldoFavorIva: false,
    overridePerdidasFiscales: false,
    ivaRetenidoEnteradoMesAnterior: 0,
    overrideIvaRetenidoEnterado: false,
    ...overrides
  };
}

function makeAccounts(overridesByCode: Record<string, Partial<AccountWithBalance>> = {}): AccountWithBalance[] {
  return [...BASE_ACCOUNTS_ACTIVO, ...BASE_ACCOUNTS_PASIVO_CAPITAL, ...BASE_ACCOUNTS_RESULTADOS].map((a) => {
    const ov = overridesByCode[a.code] ?? {};
    return {
      ...a,
      id: ov.id ?? `acc_${a.code}`,
      companyId: 'comp_r29_o2',
      initialBalance: 0,
      initialBalanceComputed: 0,
      periodCharges: 0,
      periodCredits: 0,
      finalBalance: 0,
      ...ov
    };
  });
}

function makeCfdi(overrides: Partial<CfdiDocument> = {}): CfdiDocument {
  return {
    id: 'cfdi_1',
    companyId: 'comp_r29_o2',
    uuid: 'UUID-R29-001',
    serie: '',
    folio: '',
    claveProdServ: '',
    tipoComprobante: 'I',
    direction: 'RECIBIDO',
    fecha: '2026-04-10',
    emisorRfc: 'PRV260101AA1',
    emisorNombre: 'Proveedor Test SA',
    receptorRfc: 'ROF260101AA1',
    receptorNombre: 'R29 Ola 2 Fiscal SA',
    subtotal: 1000,
    descuento: 0,
    ivaTrasladado: 160,
    isrRetenido: 0,
    ivaRetenido: 0,
    total: 1160,
    moneda: 'MXN',
    tipoCambio: 1,
    metodoPago: 'PUE',
    formaPago: '03',
    usoCfdi: 'G03',
    conceptoPrincipal: 'Servicios profesionales',
    xmlRaw: '',
    statusSat: 'VIGENTE',
    polizaId: 'pol-1',
    ...overrides
  };
}

describe('Ronda 29 — Ola 2: Precisión Fiscal, AL-04..AL-07, H-07..H-12 y Tooltip Auxiliar', () => {
  test('AL-04: buildCreditNoteEgresoMovements (recibido PUE con retención IVA) divide 118-01 y revierte 119-01-002 respetando deducibilidad', () => {
    const accounts = makeAccounts();
    const ncRecibidaPue = makeCfdi({
      tipoComprobante: 'E',
      direction: 'RECIBIDO',
      metodoPago: 'PUE',
      formaPago: '03',
      subtotal: 1000,
      ivaTrasladado: 160,
      isrRetenido: 100,
      ivaRetenido: 106.67,
      total: 953.33
    });

    const plan = buildCreditNoteEgresoMovements(ncRecibidaPue, accounts);
    const totalDebe = plan.movements.reduce((s, m) => s + toCents(m.cargo), 0);
    const totalHaber = plan.movements.reduce((s, m) => s + toCents(m.abono), 0);
    expect(totalDebe).toBe(totalHaber);

    const abono118 = plan.movements.find((m) => m.accountCode === '118-01-001');
    const abono119 = plan.movements.find((m) => m.accountCode === '119-01-002');
    expect(abono118?.abono).toBe(53.33);
    expect(abono119?.abono).toBe(106.67);
    expect(abono119?.cargo).toBe(0);

    // Con deductiblePct = 50%, tanto 118-01 como 119-01-002 dividen 50% a 801 manteniendo cuadre exacto
    const plan50 = buildCreditNoteEgresoMovements(ncRecibidaPue, accounts, { deductiblePct: 50 });
    expect(plan50.movements.reduce((s, m) => s + toCents(m.cargo), 0)).toBe(
      plan50.movements.reduce((s, m) => s + toCents(m.abono), 0)
    );
    const abono119Half = plan50.movements.find((m) => m.accountCode === '119-01-002');
    const abono118Half = plan50.movements.find(m => m.accountCode === '118-01-001');
    expect(abono118Half?.abono).toBe(26.67);
    expect(abono119Half?.abono).toBe(53.33);
    expect(toCents(abono118Half!.abono) + toCents(abono119Half!.abono)).toBe(8000);

    // PPD no debe tocar 119-01-002 (usa 119-01-001 IVA pendiente de acreditar)
    const ncPpd = makeCfdi({ ...ncRecibidaPue, metodoPago: 'PPD', formaPago: '99' });
    const planPpd = buildCreditNoteEgresoMovements(ncPpd, accounts);
    expect(planPpd.movements.some((m) => m.accountCode === '119-01-002')).toBe(false);
    expect(planPpd.movements.find((m) => m.accountCode === '119-01-001')?.abono).toBe(160);
  });

  test('AL-05 & Tooltip AUXILIAR: isrRetenidoBancos=0 en RESICO PF; desglose Terceros vs Bancos en Cards/PDF/Excel y lockTitle en PapelDia17UsdCard', () => {
    const resicoPf = makeCompany({ rfc: 'XAXX010101000', regimenFiscal: '626' });
    const tb = [
      ...makeAccounts({
        '113-02-001': { finalBalance: 250, periodCharges: 250 }
      }),
      {
        id: 'acc_113-02-002',
        companyId: 'comp_r29_o2',
        code: '113-02-002',
        name: 'ISR Retenido Bancos Art. 54',
        parentCode: '113-00-000',
        type: 'ACTIVO' as const,
        nature: 'DEUDORA' as const,
        level: 3,
        isAffectable: true,
        satGroupCode: '113.02',
        currency: 'MXN' as const,
        initialBalance: 0,
        initialBalanceComputed: 0,
        periodCharges: 150,
        periodCredits: 0,
        finalBalance: 150
      }
    ];
    const wpResico = computeFiscalWorkpaperFromTrialBalance({
      company: resicoPf,
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams(),
      trialBalance: tb,
      cfdis: []
    });
    expect(wpResico.isrProvisional.isrRetenidoBancos ?? 0).toBe(0);
    expect(wpResico.isrProvisional.isrRetenidoPeriodo).toBe(250);

    // En PM 601 sí conserva isrRetenidoBancos y desglosa en UI/PDF/Excel
    const pm601 = makeCompany({ rfc: 'ROF260101AA1', regimenFiscal: '601' });
    const wpPm = computeFiscalWorkpaperFromTrialBalance({
      company: pm601,
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams(),
      trialBalance: tb,
      cfdis: []
    });
    expect(wpPm.isrProvisional.isrRetenidoBancos).toBe(150);
    expect(wpPm.isrProvisional.isrRetenidoPeriodo).toBe(400);

    const cardHtml = renderToStaticMarkup(React.createElement(PapelDia17IsrCard, { workpaper: wpPm, period: 4 }));
    expect(cardHtml).toContain('ISR Retenido por Terceros:');
    expect(cardHtml).toContain('ISR Retenido por Bancos (Art. 54 LISR):');

    const docHtml = renderToStaticMarkup(
      React.createElement(DeliverableDia17Doc, {
        company: pm601,
        year: 2026,
        period: 4,
        mesNombre: 'Abril',
        firmName: 'Despacho Demo',
        issuanceDate: '2026-04-30',
        fechaVencimientoDia17: '2026-05-18',
        fiscalData: wpPm,
        isrSaldoNoAplicado: 0,
        auditorName: 'CPC Demo',
        auditorCedula: '123456',
        legalRepName: 'Rep Legal',
        legalRepTitle: 'Administrador'
      })
    );
    expect(docHtml).toContain('ISR retenido por terceros');
    expect(docHtml).toContain('ISR retenido por bancos (Art. 54 LISR)');

    const sheet = buildDia17SheetData(wpPm, pm601, 2026, 4, 'Abril');
    const labels = sheet.map((row) => String((row[0] as { value?: unknown })?.value ?? ''));
    expect(labels).toContain('(-) ISR Retenido por Terceros');
    expect(labels).toContain('(-) ISR Retenido por Bancos (Art. 54 LISR)');

    const auxMsg = 'Rol Auxiliar: solo OWNER, SOCIO o CONTADOR pueden editar parámetros fiscales o provisionar impuestos';
    const usdHtml = renderToStaticMarkup(
      React.createElement(PapelDia17UsdCard, {
        workpaper: {
          ...wpPm,
          fluctuacionCambiaria: { ...wpPm.fluctuacionCambiaria, diferenciaCambiariaMxn: 200, tipoDiferencia: 'UTILIDAD_CAMBIARIA' }
        },
        isPeriodLocked: true,
        isReadOnlyClient: false,
        lockTitle: auxMsg,
        genExchangePolizaMutation: { isPending: false, mutate: () => undefined }
      })
    );
    expect(usdHtml).toContain(auxMsg);
    for (const dirty of [false, true]) {
      const blocked = renderToStaticMarkup(React.createElement(PapelDia17UsdCard, {
        workpaper: {
          ...wpPm,
          fluctuacionCambiaria: {
            ...wpPm.fluctuacionCambiaria,
            diferenciaCambiariaMxn: dirty ? -1.17 : 0,
            tipoDiferencia: dirty ? 'PERDIDA_CAMBIARIA' : 'SIN_CAMBIO',
          },
        },
        existingExchangePoliza: { folio: 48 },
        hasUnsavedParams: dirty,
        genExchangePolizaMutation: { isPending: false, mutate: () => undefined },
      }));
      expect(blocked).toContain('Póliza #48');
      expect(blocked).toContain('disabled=""');
      expect(blocked).toContain(dirty ? 'Aplica los cambios con Recalcular' : 'Sin diferencia cambiaria pendiente');
    }

    expect(usdHtml).not.toContain('Periodo fiscal bloqueado ante el SAT');
    expect(readFiscalPanel('PapelDia17Tab')).toContain('lockTitle={lockTitle}');
  });

  test('AL-06: prorationFactor < 1 expone ivaRetenidoEnteradoNoAcreditable, abona 119-01-002 (topado) vs 601-01-012 y PapelDia17Tab advierte en InlineConfirm', () => {
    const wp = computeFiscalWorkpaper({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams({ verifiedIva: { 4: { credit: 60000, expense: 40000 } } }),
      ingresosPeriodo: 10000,
      ingresosAcumuladosEjercicio: 10000,
      deduccionesAutorizadasPeriodo: 0,
      ivaTrasladadoCobrado: 1600,
      ivaAcreditablePagado: 0,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: [],
      ivaBreakdown: {
        base16: 6000,
        base8: 0,
        base0: 0,
        baseExento: 4000,
        iepsAcreditable: 0,
        prorationFactor: 0.6,
        ivaAcreditableSinProrrateo: 0,
        ivaAcreditableProrrateado: 0
      }
    });
    expect(wp.ivaDefinitivo.ivaRetenidoEnteradoMesAnterior).toBe(600);
    expect(wp.ivaDefinitivo.ivaRetenidoEnteradoNoAcreditable).toBe(400);

    // Una aplicación indivisible de 1000 requiere saldo completo en 119-01-002.
    const accounts = makeAccounts({
      '208-01-001': { finalBalance: 1600, periodCredits: 1600 },
      '119-01-002': { finalBalance: 900, periodCharges: 900 }
    });
    expect(() => buildTaxProvisionMovements(wp, accounts, 4, 2026)).toThrow('Saldo insuficiente');
    const movs = buildTaxProvisionMovements(wp, makeAccounts({
      '208-01-001': { finalBalance: 1600, periodCredits: 1600 },
      '119-01-002': { finalBalance: 1000, periodCharges: 1000 }
    }), 4, 2026);
    const abonos119 = movs.filter((m) => m.accountCode === '119-01-002').reduce((s, m) => s + toCents(m.abono), 0);
    const cargos601 = movs.filter((m) => m.accountCode === '601-01-012').reduce((s, m) => s + toCents(m.cargo), 0);
    expect(abonos119).toBe(100000);
    expect(cargos601).toBe(40000);
    expect(movs.reduce((s, m) => s + toCents(m.cargo), 0)).toBe(movs.reduce((s, m) => s + toCents(m.abono), 0));

    // Prorrateo 0%: solo existe porción no acreditable y también cuadra contra 119-01-002 -> 601-01-012
    const wpZero = computeFiscalWorkpaper({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      parameters: makeParams({ verifiedIva: { 4: { credit: 0, expense: 50000 } } }),
      ingresosPeriodo: 10000,
      ingresosAcumuladosEjercicio: 10000,
      deduccionesAutorizadasPeriodo: 0,
      ivaTrasladadoCobrado: 0,
      ivaAcreditablePagado: 0,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: [],
      ivaBreakdown: {
        base16: 0,
        base8: 0,
        base0: 0,
        baseExento: 10000,
        iepsAcreditable: 0,
        prorationFactor: 0,
        ivaAcreditableSinProrrateo: 0,
        ivaAcreditableProrrateado: 0
      }
    });
    expect(wpZero.ivaDefinitivo.ivaRetenidoEnteradoNoAcreditable).toBe(500);
    const movsZero = buildTaxProvisionMovements(wpZero, makeAccounts({ '119-01-002': { finalBalance: 500 } }), 4, 2026);
    expect(movsZero.find((m) => m.accountCode === '119-01-002')?.abono).toBe(500);
    expect(movsZero.find((m) => m.accountCode === '601-01-012')?.cargo).toBe(500);

    const tabSrc = readFiscalPanel('PapelDia17Tab');
    expect(tabSrc).toContain('Advertencia: hay {unpostedPaidCfdisCount} CFDI(s) pagado(s) sin póliza contable');
  });

  test('AL-07 & H-07: mesPagoPtu condiciona PTU en RESICO PM/PF 612; Ajustes propaga overrides y expone ivaRetenidoEnteradoMesAnterior', () => {
    const resicoPm = makeCompany({ rfc: 'RPM260101AA1', regimenFiscal: '626' });
    const pf612 = makeCompany({ rfc: 'XAXX010101000', regimenFiscal: '612' });
    const baseInput = {
      ejercicio: 2026,
      ingresosPeriodo: 100000,
      ingresosAcumuladosEjercicio: 100000,
      deduccionesAutorizadasPeriodo: 20000,
      deduccionesAcumuladasEjercicio: 20000,
      ivaTrasladadoCobrado: 0,
      ivaAcreditablePagado: 0,
      isrRetenidoPorPagar: 0,
      ivaRetenidoPorPagar: 0,
      isrRetenidoFavorPeriodo: 0,
      usdCfdis: []
    };

    const wpPmAbr = computeFiscalWorkpaper({
      ...baseInput,
      company: resicoPm,
      periodo: 4,
      parameters: makeParams({ ptuPagadaEjercicio: 10000 })
    });
    expect(wpPmAbr.isrProvisional.ptuPagadaAplicada).toBe(0);

    const wpPmMay = computeFiscalWorkpaper({
      ...baseInput,
      company: resicoPm,
      periodo: 5,
      parameters: makeParams({ ptuPagadaEjercicio: 10000 })
    });
    expect(wpPmMay.isrProvisional.ptuPagadaAplicada).toBe(10000);

    const wpPfMay = computeFiscalWorkpaper({
      ...baseInput,
      company: pf612,
      periodo: 5,
      parameters: makeParams({ ptuPagadaEjercicio: 10000 })
    });
    expect(wpPfMay.isrProvisional.ptuPagadaAplicada).toBe(0);

    const wpPfCustom = computeFiscalWorkpaper({
      ...baseInput,
      company: pf612,
      periodo: 5,
      parameters: makeParams({ ptuPagadaEjercicio: 10000, mesPagoPtu: 5 })
    });
    expect(wpPfCustom.isrProvisional.ptuPagadaAplicada).toBe(10000);

    const hookSrc = readText('src/views/ajustes/useAjustesFiscalParams.ts');
    expect(hookSrc).toContain('overridePerdidasFiscales: perdidasChanged ? true : Boolean(origParams?.overridePerdidasFiscales)');
    expect(hookSrc).not.toContain('overrideIvaRetenidoEnterado:');

    expect(
      hasFiscalParamsUserEdits(
        {
          coefUtilidad: String(DEFAULT_FISCAL_SAVED_PARAMS.coeficienteUtilidad),
          tcDof: '0',
          perdidasAnt: '0',
          pagosAnt: '0',
          saldoIvaAnt: '0',
          ptuPagada: '0',
          ivaRetEnteradoAnt: '450'
        },
        DEFAULT_FISCAL_SAVED_PARAMS
      )
    ).toBe(true);

    setSharedIvaRetDraft('comp_r29_o2', 2026, 4, '750');
    expect(getSharedIvaRetDraft('comp_r29_o2', 2026, 4, 0)).toBe('750');
    expect(getSharedIvaRetDraft('comp_other', 2026, 4, 0)).toBe('0');

    const ajustesSrc = readAjustesComponent('src/views/ajustes/AjustesFiscalTab.tsx');
    expect(ajustesSrc).not.toContain('p-iva-ret-enterado');
    expect(ajustesSrc).toContain('Sólo se acreditan aplicaciones aprobadas');
    expect(ajustesSrc).toContain('useSharedIvaRetDraft(');
  });

  test('H-08..H-12: Art. 106 lowerLimit +$0.01, DyP suma roundArt20Cff por obligación, NC 01 en DIOT, mixto 04+01 y badge Art. 5-V', () => {
    const art106R1 = calculateArt106PfIsr(10000, 1, 2026); // $100.00 MXN
    expect(art106R1.bracketDetail?.lowerLimit).toBe(0.01);
    expect(art106R1.bracketDetail?.excedente).toBe(99.99);

    const art106R2M2 = calculateArt106PfIsr(200000, 2, 2026); // $2,000.00 MXN (prevLimit = 844.59 * 2 = 1689.18)
    expect(art106R2M2.bracketDetail?.lowerLimit).toBe(1689.19);
    expect(art106R2M2.bracketDetail?.excedente).toBe(310.81);

    // SAT DyP: dos obligaciones ISR 1000.40 + 500.40 -> 1000 + 500 = 1500 (vs round(1500.80) = 1501)
    const wpDyp: FiscalWorkpaperResponse = {
      ...computeFiscalWorkpaper({
        company: makeCompany(),
        ejercicio: 2026,
        periodo: 4,
        parameters: makeParams(),
        ingresosPeriodo: 10000,
        ingresosAcumuladosEjercicio: 10000,
        deduccionesAutorizadasPeriodo: 0,
        ivaTrasladadoCobrado: 0,
        ivaAcreditablePagado: 0,
        isrRetenidoPorPagar: 1500.8,
        ivaRetenidoPorPagar: 100.4,
        isrRetenidoFavorPeriodo: 0,
        usdCfdis: []
      }),
      retencionesDesglose: [
        { code: '216-01-001', satGroupCode: '216.01', name: 'ISR Sueldos', tipo: 'ISR', amount: 1000.4 },
        { code: '216-04-001', satGroupCode: '216.04', name: 'ISR Honorarios', tipo: 'ISR', amount: 500.4 },
        { code: '216-01-002', satGroupCode: '216.10', name: 'IVA Retenido', tipo: 'IVA', amount: 100.4 }
      ]
    };
    const casillas = buildSatDypCasillas(wpDyp, 2026, 4);
    expect(casillas.find((c) => c.id === 'ret-isr')?.valuePesos).toBe(1500);
    expect(casillas.find((c) => c.id === 'ret-iva')?.valuePesos).toBe(100);
    expect(casillas.find((c) => c.id === 'total-dia17')?.valuePesos).toBe(
      (casillas.find((c) => c.id === 'isr-pagar')?.valuePesos ?? 0) + 1500 + 100
    );
    const dypTxt = formatSatDypWorkpaperText(wpDyp, 2026, 4);
    expect(dypTxt).toContain('Retenciones de ISR por Enterar: $1,500');

    // NC ObjetoImp="01" en DIOT va a actosNoObjeto (no a baseCero) y se resta en computeDiotReportData
    const fac01 = makeCfdi({
      id: 'f-01',
      uuid: 'U-F01',
      subtotal: 1000,
      ivaTrasladado: 0,
      total: 1000,
      taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 0, baseExento: 0, baseNoObjeto: 1000, ieps: 0, objetoImp: '01' }
    });
    const nc01 = makeCfdi({
      id: 'nc-01',
      uuid: 'U-NC01',
      tipoComprobante: 'E',
      subtotal: 300,
      ivaTrasladado: 0,
      total: 300,
      taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 0, baseExento: 0, baseNoObjeto: 300, ieps: 0, objetoImp: '01' }
    });
    const amtNc01 = resolveDiotDocAmounts(nc01);
    expect(amtNc01.actosNoObjeto).toBe(300);
    expect(amtNc01.baseCero).toBe(0);

    const diotRes = computeDiotReportData({
      company: makeCompany(),
      ejercicio: 2026,
      periodo: 4,
      cfdis: [fac01, nc01],
      polizaIdsInPeriod: new Set(['pol-1']),
      trialBalance: makeAccounts()
    });
    expect(diotRes.rows[0]?.batchLine.split('|')[51]).toBe('700');

    // Mixto "04" + "01": preserva baseNoObjeto tanto en DIOT como en extractBreakdownCents
    const mixto0401 = makeCfdi({
      subtotal: 5000,
      ivaTrasladado: 0,
      total: 5000,
      taxBreakdown: { base16: 0, iva16: 0, base8: 0, iva8: 0, base0: 0, baseExento: 2000, baseNoObjeto: 3000, ieps: 0, objetoImp: '04' }
    });
    const amtMix = resolveDiotDocAmounts(mixto0401);
    expect(amtMix.baseExenta).toBe(2000);
    expect(amtMix.actosNoObjeto).toBe(3000);
    const bdMix = extractBreakdownCents(mixto0401, 500000, 1);
    expect(bdMix.bEx).toBe(200000);
    expect(bdMix.bNoObj).toBe(300000);

    // KPI DIOT clarificado y badge Art. 5-V en PadronProveedoresTable
    expect(readFiscalPanel('DiotDeclaracionTab')).toContain('Base gravada pagada (16%/8%/Imp.)');
    const tp: ThirdPartyRecord = {
      id: 'tp-1',
      companyId: 'comp_r29_o2',
      rfc: 'PRV260101AA1',
      nombre: 'Proveedor Art 5',
      rol: 'PROVEEDOR',
      cuentaOperacionCode: '601-01-001',
      cuentaContrapartidaCode: '201-01-001',
      tipoTerceroDiot: '04',
      tipoOperacionDiot: '85',
      tasaIvaDefault: 16,
      estatus69B: 'LIMPIO',
      art5IvaClassification: 'MIXTO',
      updatedAt: '2026-04-01T00:00:00Z'
    };
    const padronHtml = renderToStaticMarkup(
      React.createElement(PadronProveedoresTable, {
        thirdParties: [tp],
        totalCount: 1,
        onEditThirdParty: () => undefined
      })
    );
    expect(padronHtml).toContain('Art. 5-V: MIXTO');
  });
});
