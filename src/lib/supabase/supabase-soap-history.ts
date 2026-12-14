import { readRows } from './validated-rows';
import type { SatDownloadRequestRecord } from '../../shared/types';
import { supabase } from '../supabase';
import { mapDbSatRequest, readSoapRequestsFromStorage } from './supabase-soap-mappers';

export const requestHistory = {
  async getSatDownloadRequests(companyId: string): Promise<SatDownloadRequestRecord[]> {
    if (supabase) {
      try {
        const { data, error } = await supabase
          .from('sat_download_requests')
          .select('*')
          .eq('company_id', companyId)
          .order('created_at', { ascending: false })
          .limit(30);
        if (!error && data && data.length > 0) {
          return readRows(data, companyId).map(mapDbSatRequest);
        }
      } catch {
        // Fallback
      }
    }

    return readSoapRequestsFromStorage(companyId);
  },
};
