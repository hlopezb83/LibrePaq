import { isCloudBackendActive, supabase } from '../supabase';
import { isGuestDemoMode } from '../sandbox/guest-demo-mode';
import { loadGuestDemoApi } from '../sandbox/guest-demo-proxy';
import type { Company } from '../../shared/types';
import { localApiClient } from '../api/local-client-facade';
import {
  buildDespachoMonitorRowsFromSource,
  computeFielTrafficLight,
  computeOverallClientTrafficLight,
  type DespachoClientHealthRow,
  type FielTrafficLightStatus,
  type MonitorOverallStatus
} from '../despacho-monitor-light';
import { fetchDespachoMonitorCloud } from './supabase-despacho-monitor-cloud';

export {
  computeFielTrafficLight,
  computeOverallClientTrafficLight,
  type DespachoClientHealthRow,
  type FielTrafficLightStatus,
  type MonitorOverallStatus
};

function shouldUseCloudMonitor(): boolean {
  return isCloudBackendActive() && Boolean(supabase) && !isGuestDemoMode();
}

export async function fetchDespachoMonitorRows(
  companies: readonly Company[]
): Promise<DespachoClientHealthRow[]> {
  if (companies.length === 0) return [];
  if (shouldUseCloudMonitor()) {
    return fetchDespachoMonitorCloud(companies);
  }
  if (isGuestDemoMode()) {
    const { guestDemoApi } = await loadGuestDemoApi();
    return buildDespachoMonitorRowsFromSource(companies, guestDemoApi);
  }
  return buildDespachoMonitorRowsFromSource(companies, localApiClient);
}
