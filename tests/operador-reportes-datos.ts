import { mock, spyOn } from 'bun:test';
import { toast } from 'sonner';
import { reportData } from './reportes-escenarios';
import * as companies from '../src/context/CompanyContext';
import * as alerts from '../src/context/ToastContext';
import { localApiClient } from '../src/lib/api-client';
import { supabaseCloudApi } from '../src/lib/supabase/supabase-client-facade';
import * as protection from '../src/lib/rebuild-protection';
import * as ledger from '../src/lib/rebuild-year';
import * as formats from '../src/lib/formatters';
import * as excel from '../src/lib/excel-export';
import * as csv from '../src/views/reportes/deliverables/deliverableCsvExport';

export const { common, current, prev, fiscalData, client, agingData } = reportData();
export const company = { ...common.company, rfc: 'AAA010101AAA' };
export const simulation = { book: crypto.randomUUID(), generation: 1 };

function preparar() {
  const companyCtx = { activeCompany: company, activeCompanyId: company.id } as ReturnType<typeof companies.useCompany>;
  const messages = {
    error: mock((_: string) => ''), success: mock((_: string) => ''), warning: mock((_: string) => ''),
    info: () => '', showToast: () => '', dismissToast: () => {}, promise: toast.promise
  };
  const reports = mock<typeof localApiClient.getReports>().mockResolvedValue(current);
  const fiscal = mock<typeof localApiClient.getFiscalWorkpaper>().mockResolvedValue(fiscalData);
  const guards = {
    guard: spyOn(protection,'assertOperationalExercise').mockResolvedValue(undefined),
    pilot: spyOn(ledger,'canReadExerciseReports').mockReturnValue(true),
    save: spyOn(formats,'downloadBlobFile').mockImplementation(() => {}),
    xlsx: spyOn(excel,'exportDeliverablesXlsx').mockResolvedValue(true),
    exportCsv: spyOn(csv,'exportAllDeliverablesCsv').mockReturnValue(true),
  };
  const mocks = [
    ...Object.values(guards),
    spyOn(companies,'useOptionalCompany').mockReturnValue(companyCtx),
    spyOn(alerts,'useToast').mockReturnValue(messages),
    spyOn(supabaseCloudApi,'getReports').mockImplementation(reports),
    spyOn(localApiClient,'getReports').mockImplementation(reports),
    spyOn(supabaseCloudApi,'getFiscalWorkpaper').mockImplementation(fiscal),
    spyOn(localApiClient,'getFiscalWorkpaper').mockImplementation(fiscal)
  ];
  return { ...guards, reports, fiscal, messages, restore() { for (const m of mocks) m.mockRestore(); } };
}

export async function operador(run: (context: ReturnType<typeof preparar>) => Promise<void>) {
  const context = preparar();
  try { await run(context); }
  finally { context.restore(); }
}
