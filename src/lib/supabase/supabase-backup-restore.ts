import { parseCompanyBackup } from '../../shared/backup-input';
import { isCiMockSupabaseMode, supabase } from '../supabase';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { logCompanyAuditEvent } from './audit-logger';
import { assertAccountingInvariant } from '../../shared/accounting-engine';
import { clearCompanyChildTables, restoreBackupChildTables } from './supabase-backup-mappers';
import { batchImportAccountsWithClient, type BatchImportAccountRow } from './supabase-backup-accounts';
import type { Company, CompanyBackupBundle } from '../../shared/types';
import { supabaseCompaniesAndAccounts } from './supabase-companies-accounts';
import { backupExporter } from './supabase-backup-export';

export { batchImportAccountsWithClient, type BatchImportAccountRow };

export const supabaseBackupRestore = {
  async batchImportAccounts(
    companyId: string,
    rows: BatchImportAccountRow[]
  ): Promise<{ importedCount: number; updatedCount: number }> {
    if (!supabase) throw new Error('Supabase no disponible');
    return batchImportAccountsWithClient(supabase, companyId, rows);
  },

  ...backupExporter,

  async restoreCompanyBackup(input: CompanyBackupBundle): Promise<Company> {
    if (isGuestDemoMode()) {
      throw new Error('DEMO_SANDBOX_UNSUPPORTED: La restauración de respaldos en la nube no está disponible en Modo Demo.');
    }
    const client = supabase;
    if (!client) throw new Error('Supabase no disponible');

    const bundle = parseCompanyBackup(input);
    assertAccountingInvariant(
      bundle !== null,
      'INVALID_BACKUP_BUNDLE',
      'El archivo de respaldo JSON no tiene una estructura válida de LibrePaq.'
    );

    const comp = bundle.company;
    const { data: authData } = await client.auth.getUser();
    const userId = authData?.user?.id || comp.userId || null;
    const organizationId = comp.organizationId ?? null;

    const enrichedBundle: CompanyBackupBundle = {
      ...bundle,
      company: {
        ...comp,
        userId,
        organizationId
      }
    };

    const { error: rpcErr } = await client.rpc('restore_company_backup_atomic', {
      p_payload: enrichedBundle
    });

    if (rpcErr) {
      const msg = rpcErr.message || '';
      const isMissingRpc =
        rpcErr.code === 'PGRST202' ||
        rpcErr.code === '42883' ||
        msg.toLowerCase().includes('could not find the function') ||
        msg.toLowerCase().includes('does not exist') ||
        /ENOTFOUND ci-mock\.supabase\.co/i.test(msg);
      if (!isCiMockSupabaseMode() || !isMissingRpc) {
        throw new Error(msg || 'Error al restaurar respaldo en Supabase.');
      }

      const { error: compErr } = await client.from('companies').upsert({
        id: comp.id,
        name: comp.name,
        rfc: comp.rfc,
        regimen_fiscal: comp.regimenFiscal,
        codigo_postal: comp.codigoPostal,
        mask_format: comp.maskFormat || 'XXX-XX-XXX',
        current_year: comp.currentYear || 2026,
        current_period: comp.currentPeriod || 10,
        created_at: comp.createdAt || new Date().toISOString(),
        user_id: userId,
        organization_id: organizationId
      });

      if (compErr) throw new Error(compErr.message);

      await clearCompanyChildTables(client, comp.id);
      await restoreBackupChildTables(
        client,
        comp.id,
        bundle,
        this.batchImportAccounts.bind(this)
      );
    }

    logCompanyAuditEvent({
      companyId: comp.id,
      action: 'COMPANY_UPDATE',
      entityType: 'company',
      entityId: comp.id,
      metadata: { event: 'BACKUP_RESTORE_ATOMIC', accounts: bundle.accounts?.length ?? 0, polizas: bundle.polizas?.length ?? 0 }
    });

    const companies = await supabaseCompaniesAndAccounts.getCompanies();
    const restored = companies.find((c) => c.id === comp.id);
    if (!restored) throw new Error('No se pudo encontrar la empresa restaurada.');
    return restored;
  }
};
