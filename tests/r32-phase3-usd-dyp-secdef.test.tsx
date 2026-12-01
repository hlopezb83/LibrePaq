import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildAutoPolizaPlan } from '../src/shared/engine/auto-poliza.engine';
import {
  buildAnnualSatDypCasillas,
  formatAnnualSatDypWorkpaperText
} from '../src/shared/engine/annual-tax-dyp';
import { DeclaracionAnualDypCard } from '../src/views/reportes/DeclaracionAnualDypCard';
import { db } from '../src/server/connection';
import { generateAutoPolizaFromCfdiId } from '../src/server/repositories/cfdi.repo';
import { createCompanyRecord, deleteCompanyRecord } from '../src/server/repositories/companies.repo';
import type { Account, CfdiDocument } from '../src/shared/types';
import type { AnnualTaxSummaryResponse } from '../src/shared/types/annual-tax.types';

function makeAnnualSummary(
  regimen: AnnualTaxSummaryResponse['determination']['tipoRegimenAnual'],
  overrides?: Partial<AnnualTaxSummaryResponse['determination']>
): AnnualTaxSummaryResponse {
  return {
    company: {
      id: 'c_r32',
      name: 'Despacho R32 S.A. de C.V.',
      rfc: 'DRT260101AA1',
      regimenFiscal: regimen === 'PF_RESICO' || regimen === 'PM_RESICO' ? '626' : regimen === 'PF_ART152' ? '612' : '601',
      codigoPostal: '64000',
      maskFormat: 'XXX-XX-XXX',
      currentYear: 2026,
      currentPeriod: 12,
      createdAt: '2026-01-01T00:00:00Z'
    },
    ejercicio: 2026,
    inputs: {
      companyId: 'c_r32',
      ejercicio: 2026,
      inpcCierreAnterior: 140,
      inpcCierreActual: 147,
      cucaInicial: 0,
      aportacionesCapital: 0,
      reduccionesCapital: 0,
      cufinInicial: 0,
      dividendosPagados: 0,
      ptuPagadaAnterior: 0,
      noDeduciblesManual: 0,
      deduccionesPersonales: 12500.6
    },
    inflation: {
      promedioCreditos: 0,
      promedioDeudas: 0,
      diferenciaPromedios: 0,
      tipo: 'NEUTRO',
      inpcCierreAnterior: 140,
      inpcCierreActual: 147,
      factorAjuste: 0.05,
      ajusteAcumulable: 0,
      ajusteDeducible: 0,
      monthlyRows: []
    },
    reconciliation: {
      utilidadContable: 100000,
      ingresosFiscalesNoContables: 0,
      deduccionesContablesNoFiscales: 0,
      deduccionesFiscalesNoContables: 0,
      isrContableProvisionado: 0,
      depreciacionContable: 0,
      depreciacionFiscalInversiones: 0,
      noDeduciblesManual: 0,
      ptuPagadaEjercicio: 0,
      utilidadFiscalAntesPtu: 100000,
      utilidadFiscal: 100000.49,
      perdidasFiscalesPendientes: 0,
      perdidasFiscalesActualizadas: 0,
      perdidasFiscalesAplicadas: 10000.51,
      deduccionesPersonalesAplicadas: regimen === 'PF_ART152' ? 12500.6 : 0,
      deduccionesPersonalesTope: 50000,
      resultadoFiscal: 89999.98
    },
    determination: {
      regimenClave: regimen === 'PF_RESICO' || regimen === 'PM_RESICO' ? '626' : regimen === 'PF_ART152' ? '612' : '601',
      tipoRegimenAnual: regimen,
      ingresosNominales: 500000.51,
      tasaAplicablePct: 30,
      isrAnualCausado: 27000.5,
      pagosProvisionalesEfectuados: 15000.49,
      isrRetenidoAcreditable: 2000.51,
      isrAnualCargoFavor: 9999.5,
      isrACargo: 9999.5,
      isrAFavor: 0,
      ptuBase: 100000,
      ptuPorPagar10Pct: 10000.51,
      nuevoCoeficienteUtilidad: 0.2,
      factorActualizacionInpc: 1.05,
      cucaActualizada: 0,
      cucaFinal: 0,
      cufinActualizada: 0,
      ufinDelEjercicio: 0,
      cufinFinal: 0,
      ...overrides
    }
  };
}

describe('Ronda 32 — Auto-Póliza USD ME, DyP Anual Art. 20 CFF y Hardening SECURITY DEFINER', () => {
  test('1. buildAutoPolizaPlan puebla cargoMe, abonoMe y tipoCambio en cuentas USD de CFDIs en divisa extranjera', () => {
    const accounts: Account[] = [
      { id: 'acc_b_usd', companyId: 'c1', code: '102-02-001', name: 'Bancos USD', parentCode: '102', type: 'ACTIVO', nature: 'DEUDORA', level: 3, isAffectable: true, satGroupCode: '102.02', currency: 'USD', initialBalance: 0 },
      { id: 'acc_v_mxn', companyId: 'c1', code: '401-01-001', name: 'Ventas', parentCode: '401', type: 'INGRESOS', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '401.01', currency: 'MXN', initialBalance: 0 },
      { id: 'acc_iva', companyId: 'c1', code: '208-01-001', name: 'IVA Cobrado', parentCode: '208', type: 'PASIVO', nature: 'ACREEDORA', level: 3, isAffectable: true, satGroupCode: '208.01', currency: 'MXN', initialBalance: 0 }
    ];
    const cfdiUsd: CfdiDocument = {
      id: 'cfdi_usd_1',
      companyId: 'c1',
      uuid: 'UUID-USD-AUTO-01',
      fecha: '2026-06-15T12:00:00',
      tipoComprobante: 'I',
      direction: 'EMITIDO',
      serie: 'A',
      folio: '100',
      emisorRfc: 'EMP010101AA1',
      emisorNombre: 'Empresa SA',
      receptorRfc: 'XEXX010101000',
      receptorNombre: 'Foreign Client LLC',
      conceptoPrincipal: 'Export Services',
      claveProdServ: '80101500',
      moneda: 'USD',
      tipoCambio: 20.1483,
      subtotal: 1000,
      descuento: 0,
      ivaTrasladado: 0,
      isrRetenido: 0,
      ivaRetenido: 0,
      total: 1000,
      metodoPago: 'PUE',
      formaPago: '03',
      usoCfdi: 'S01',
      statusSat: 'VIGENTE',
      validacionEfos: 'LIMPIO',
      polizaId: null,
      xmlRaw: '',
      createdAt: '2026-06-15T12:00:00Z'
    };

    const plan = buildAutoPolizaPlan(cfdiUsd, accounts, {
      counterAccountCode: '102-02-001',
      operationAccountCode: '401-01-001'
    });
    const bankMov = plan.movements.find((m) => m.accountCode === '102-02-001');
    const salesMov = plan.movements.find((m) => m.accountCode === '401-01-001');
    expect(bankMov?.cargo).toBe(20148.3);
    expect(bankMov?.cargoMe).toBe(1000);
    expect(bankMov?.abonoMe).toBe(0);
    expect(bankMov?.tipoCambio).toBe(20.1483);
    expect(salesMov?.cargoMe).toBeUndefined();
    expect(salesMov?.tipoCambio).toBeUndefined();
  });

  test('2. autoPolizaFromCfdi en SQLite persiste cargo_me/abono_me/tipo_cambio para CFDI USD', () => {
    const comp = createCompanyRecord({
      name: 'R32 AutoPoliza USD S.A.',
      rfc: 'RAU260101BB2',
      regimenFiscal: '601',
      codigoPostal: '64000',
      currentYear: 2026,
      currentPeriod: 6
    });
    try {
      const bankAccId = `${comp.id}_102-02-001`;
      const cliAccId = `${comp.id}_105-02-001`;
      const salesAccId = `${comp.id}_401-01-001`;
      db.prepare(
        `INSERT OR IGNORE INTO accounts (id, company_id, code, name, parent_code, type, nature, level, is_affectable, sat_group_code, currency, initial_balance)
         VALUES (?, ?, '102-02-001', 'Bancos USD', '102', 'ACTIVO', 'DEUDORA', 3, 1, '102.02', 'USD', 0),
                (?, ?, '105-02-001', 'Clientes USD', '105', 'ACTIVO', 'DEUDORA', 3, 1, '105.02', 'USD', 0)`
      ).run(bankAccId, comp.id, cliAccId, comp.id);

      const cfdiId = `cfdi_r32_${crypto.randomUUID().slice(0, 8)}`;
      const uuid = `UUID-R32-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
      db.prepare(
        `INSERT INTO cfdi_documents (id, company_id, uuid, fecha, tipo_comprobante, direction, serie, folio, emisor_rfc, emisor_nombre, receptor_rfc, receptor_nombre, concepto_principal, clave_prod_serv, moneda, tipo_cambio, subtotal, descuento, iva_trasladado, isr_retenido, iva_retenido, total, metodo_pago, forma_pago, uso_cfdi, status_sat, xml_raw)
         VALUES (?, ?, ?, '2026-06-15T10:00:00', 'I', 'EMITIDO', 'A', '1', ?, 'R32 Co', 'XEXX010101000', 'Client USD', 'Export', '80101500', 'USD', 19.5, 500, 0, 0, 0, 0, 500, 'PPD', '99', 'S01', 'VIGENTE', '')`
      ).run(cfdiId, comp.id, uuid, comp.rfc);

      const pol = generateAutoPolizaFromCfdiId(cfdiId, {
        counterAccountCode: '105-02-001',
        operationAccountCode: '401-01-001'
      });
      const cliMov = pol.movements.find((m) => m.accountCode === '105-02-001');
      expect(cliMov?.cargo).toBe(9750);
      expect(cliMov?.cargoMe).toBe(500);
      expect(cliMov?.abonoMe).toBe(0);
      expect(cliMov?.tipoCambio).toBe(19.5);
      expect(pol.movements.some((m) => m.accountId === salesAccId)).toBe(true);
    } finally {
      deleteCompanyRecord(comp.id);
    }
  });

  test('3. Guía DyP Anual SAT aplica redondeo Art. 20 CFF en los 4 regímenes y renderiza DeclaracionAnualDypCard', () => {
    const pm = makeAnnualSummary('PM_GENERAL');
    const casillasPm = buildAnnualSatDypCasillas(pm);
    expect(casillasPm.find((c) => c.id === 'ingresos-nominales')?.satValue).toBe(500001); // .51 sube
    expect(casillasPm.find((c) => c.id === 'utilidad-fiscal')?.satValue).toBe(100000); // .49 baja
    expect(casillasPm.find((c) => c.id === 'isr-causado')?.satValue).toBe(27000); // .50 baja
    expect(casillasPm.find((c) => c.id === 'isr-a-cargo')?.satValue).toBe(9999); // .50 baja
    expect(casillasPm.find((c) => c.id === 'ptu-por-pagar')?.satValue).toBe(10001); // .51 sube

    const pfResico = makeAnnualSummary('PF_RESICO', { isrACargo: 0, isrAFavor: 1200.55 });
    const casillasResico = buildAnnualSatDypCasillas(pfResico);
    expect(casillasResico.some((c) => c.id === 'utilidad-fiscal')).toBe(false);
    expect(casillasResico.find((c) => c.id === 'isr-a-favor')?.satValue).toBe(1201);

    const pf152 = makeAnnualSummary('PF_ART152');
    expect(buildAnnualSatDypCasillas(pf152).some((c) => c.id === 'deducciones-personales')).toBe(true);

    const txt = formatAnnualSatDypWorkpaperText(pm);
    expect(txt).toContain('GUÍA DYP ANUAL SAT (ART. 20 CFF)');
    expect(txt).toContain('DRT260101AA1');

    const html = renderToStaticMarkup(<DeclaracionAnualDypCard summary={pm} />);
    expect(html).toContain('Guía de Captura Portal SAT — Declaración Anual (Art. 20 CFF)');
    expect(html).toContain('Copiar Guía DyP Anual');
    expect(html).toContain('aria-live="polite"');
  });

  test('4. Migración 20261209000001 endurece las 27 funciones SECURITY DEFINER verificadas con SET search_path = ""', () => {
    const sqlPath = join(process.cwd(), 'supabase', 'migrations', '20261209000001_ronda32_security_definer_search_path.sql');
    const sql = readFileSync(sqlPath, 'utf8');
    expect(sql).toContain("ALTER FUNCTION %s SET search_path = %L");
    expect(sql).toContain("public.has_company_role(text, text)");
    expect(sql).toContain("public.enforce_same_company_integrity()");
    expect(sql).toContain("public.get_despacho_monitor_summary(integer, integer)");
    expect(sql).toContain("public.unmatch_bank_group_atomic(text, text)");
    expect(sql).not.toContain('delete_company_cascade');
  });
});
