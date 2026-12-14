import { readRows, readPeriodLocks } from './validated-rows';
import { supabase } from '../supabase';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { fetchAllRows } from './supabase-pagination';
import { exportOptionalBackupTables, type ExtendedBackupBundle } from './supabase-backup-optional';
import { enrichBackupSupabaseCfdi, enrichBackupSupabaseFixedAsset, enrichBackupSupabasePoliza, enrichBackupSupabaseThirdParty, exportExtraBackupTables } from './supabase-backup-extras';
import { exportPolizaPedimentos } from './supabase-backup-pedimentos';
import type { Account, FixedAssetRecord, PeriodLock, Poliza, TaxParametersRecord } from '../../shared/types';
import { mapSupabaseAccount, supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { mapSupabasePoliza } from './supabase-polizas';
import { mapSupabaseCfdi } from './supabase-cfdi';
import { mapSupabaseFixedAsset, mapSupabaseThirdParty } from './supabase-fiscal-assets-helpers';

export const backupExporter = {
  async exportCompanyBackup(companyId: string): Promise<ExtendedBackupBundle> {
    if (isGuestDemoMode()) {
      throw new Error('DEMO_SANDBOX_UNSUPPORTED: La exportación de respaldos en la nube no está disponible en Modo Demo.');
    }
    const client = supabase;
    if (!client) throw new Error('Supabase no disponible');

    const companies = await supabaseCompaniesAndAccounts.getCompanies();
    const company = companies.find((c) => c.id === companyId);
    if (!company) throw new Error(`Empresa no encontrada: ${companyId}`);

    const [
      rawAccounts, rawCfdis, rawPolizas,
      rawThirdParties, rawFixedAssets,
      rawPeriodLocks, rawTaxParams, rawBankLines, optionalTables, extraTables
    ] = await Promise.all([
      fetchAllRows((from, to) => client.from('accounts').select('*').eq('company_id', companyId).order('id').range(from, to)),
      fetchAllRows((from, to) => client.from('cfdi_documents').select('*').eq('company_id', companyId).order('id').range(from, to)),
      fetchAllRows((from, to) => client.from('polizas').select('*, poliza_movements(*)').eq('company_id', companyId).order('id').range(from, to)),
      fetchAllRows((from, to) => client.from('third_parties').select('*').eq('company_id', companyId).order('id').range(from, to)),
      fetchAllRows((from, to) => client.from('fixed_assets').select('*').eq('company_id', companyId).order('id').range(from, to)),
      fetchAllRows((from, to) => client.from('period_locks').select('*').eq('company_id', companyId).order('ejercicio').order('periodo').range(from, to)),
      fetchAllRows((from, to) => client.from('tax_parameters').select('*').eq('company_id', companyId).order('ejercicio').order('periodo').range(from, to)),
      fetchAllRows((from, to) => client.from('bank_statement_lines').select('*').eq('company_id', companyId).order('id').range(from, to)),
      exportOptionalBackupTables(client, companyId),
      exportExtraBackupTables(client, companyId)
    ]);

    const accounts: Account[] = readRows(rawAccounts, companyId).map((r) => mapSupabaseAccount(r));
    const cfdis = readRows(rawCfdis, companyId).map((r) =>
      enrichBackupSupabaseCfdi(mapSupabaseCfdi(r), r)
    );
    const polizas: Poliza[] = readRows(rawPolizas, companyId).map((r) =>
      enrichBackupSupabasePoliza(mapSupabasePoliza(r, r.poliza_movements), r.poliza_movements)
    );
    const thirdParties = readRows(rawThirdParties, companyId).map((r) =>
      enrichBackupSupabaseThirdParty(mapSupabaseThirdParty(r), r)
    );
    const fixedAssets: FixedAssetRecord[] = readRows(rawFixedAssets, companyId).map((r) =>
      enrichBackupSupabaseFixedAsset(mapSupabaseFixedAsset(r), r)
    );

    const polizaPedimentos = await exportPolizaPedimentos(client, polizas.map((p) => p.id));

    const periodLocks: PeriodLock[] = readRows(rawPeriodLocks, companyId).flatMap((r) =>
      readPeriodLocks([r], companyId, Number(r.ejercicio))
    );

    const taxParameters: TaxParametersRecord[] = readRows(rawTaxParams, companyId).map((r) => ({
      companyId: String(r.company_id),
      ejercicio: Number(r.ejercicio),
      periodo: Number(r.periodo ?? 0),
      coeficienteUtilidad: Number(r.coeficiente_utilidad ?? 0),
      perdidasFiscalesPendientes: Number(r.perdidas_fiscales_pendientes ?? 0),
      pagosProvisionalesAnteriores: Number(r.pagos_provisionales_anteriores ?? 0),
      saldoFavorIvaAnterior: Number(r.saldo_favor_iva_anterior ?? 0),
      tipoCambioDofCierre: Number(r.tipo_cambio_dof_cierre ?? 0),
      ptuPagadaEjercicio: Number(r.ptu_pagada_ejercicio ?? 0)
    }));

    const bankStatementLines = readRows(rawBankLines, companyId).map((b) => ({
      id: String(b.id), companyId: String(b.company_id), accountId: String(b.account_id),
      fecha: String(b.fecha), ejercicio: Number(b.ejercicio), periodo: Number(b.periodo),
      referencia: String(b.referencia || ''), descripcion: String(b.descripcion || ''),
      cargoBanco: Number(b.cargo_banco || 0), abonoBanco: Number(b.abono_banco || 0),
      matchedMovementId: b.matched_movement_id ? String(b.matched_movement_id) : null,
      matchedPolizaFolio: b.matched_poliza_folio ? String(b.matched_poliza_folio) : null
    }));

    return {
      version: '2.1',
      exportedAt: new Date().toISOString(),
      company,
      accounts,
      cfdis,
      polizas,
      thirdParties,
      fixedAssets,
      periodLocks,
      taxParameters,
      bankStatementLines,
      accountingRules: optionalTables.accountingRules,
      annualTaxSnapshots: optionalTables.annualTaxSnapshots,
      inventoryPeriods: optionalTables.inventoryPeriods,
      bankStatementMatches: optionalTables.bankStatementMatches,
      payrollPeriodSettings: optionalTables.payrollPeriodSettings,
      polizaCfdis: optionalTables.polizaCfdis,
      bankReconciliationClosures: optionalTables.bankReconciliationClosures,
      deliverableBranding: optionalTables.deliverableBranding,
      polizaPedimentos,
      businessSegments: extraTables.businessSegments,
      polizaTemplates: extraTables.polizaTemplates,
      customInpcEntries: extraTables.customInpcEntries,
      fiscalLossCarryforwards: extraTables.fiscalLossCarryforwards
    };
  },
};
