import { useMemo } from 'react';
import { type BadgeTone, type KpiTone } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { downloadCsvFile } from '../../lib/formatters';
import { getTodayLocalIso } from '../../shared/date-utils';
import type { AdminCompanySummary, AdminUserSummary } from '../../shared/admin-types';
import { AtribucionCampanas } from './AtribucionCampanas';

interface SuperAdminAdsAttributionTableProps {
  users: AdminUserSummary[];
  companies: AdminCompanySummary[];
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}

type ChannelKey = 'google_ads' | 'utm' | 'organic';

interface CampaignRow {
  key: string;
  campaign: string;
  term: string;
  channel: ChannelKey;
  usersCount: number;
  gclidCount: number;
  activatedCount: number;
  activationPct: number;
}

const CHANNEL_META: Record<ChannelKey, { label: string; tone: BadgeTone; iconTone: KpiTone; barClass: string }> = {
  google_ads: { label: 'Google Ads', tone: 'blue', iconTone: 'blue', barClass: 'bg-blue-600' },
  utm: { label: 'Campañas UTM', tone: 'purple', iconTone: 'default', barClass: 'bg-purple-600' },
  organic: { label: 'Orgánico / Directo', tone: 'slate', iconTone: 'default', barClass: 'bg-slate-600' }
};

function classifyChannel(user: AdminUserSummary): ChannelKey {
  if (user.acquisitionSource === 'google_ads' || Boolean(user.gclid?.trim())) return 'google_ads';
  if (user.acquisitionSource === 'utm' || Boolean(user.utmCampaign?.trim() || user.utmTerm?.trim())) return 'utm';
  return 'organic';
}

export function useAtribucion({
  users,
  companies,
  isLoading = false,
  isError = false,
  onRetry
}: SuperAdminAdsAttributionTableProps) {
  const toast = useToast();
  const { funnelStats, campaignRows, gclidLeads, totalLeads } = useMemo(() => {
    const activeCompanyUserIds = new Set(
      companies.filter((c) => c.ownerType !== 'demo' && Boolean(c.userId)).map((c) => c.userId as string)
    );
    const leads = users.filter((u) => !u.isSuperAdmin);
    const channelTotals: Record<ChannelKey, { count: number; activated: number }> = {
      google_ads: { count: 0, activated: 0 },
      utm: { count: 0, activated: 0 },
      organic: { count: 0, activated: 0 }
    };
    const groups = new Map<string, Omit<CampaignRow, 'activationPct'>>();
    const withGclid: AdminUserSummary[] = [];

    for (const u of leads) {
      const channel = classifyChannel(u);
      const isActivated = u.companiesCount > 0 || activeCompanyUserIds.has(u.id);
      const hasGclid = Boolean(u.gclid?.trim());
      if (hasGclid) withGclid.push(u);

      channelTotals[channel].count += 1;
      if (isActivated) channelTotals[channel].activated += 1;

      const campaign =
        u.utmCampaign?.trim() ||
        (channel === 'google_ads'
          ? 'Google Ads (Sin utm_campaign)'
          : channel === 'utm'
          ? 'Campaña UTM (Sin nombre)'
          : 'Orgánico / Directo');
      const term = u.utmTerm?.trim() || '—';
      const key = `${channel}:::${campaign}:::${term}`;
      const existing = groups.get(key);
      if (existing) {
        existing.usersCount += 1;
        if (hasGclid) existing.gclidCount += 1;
        if (isActivated) existing.activatedCount += 1;
      } else {
        groups.set(key, {
          key,
          campaign,
          term,
          channel,
          usersCount: 1,
          gclidCount: hasGclid ? 1 : 0,
          activatedCount: isActivated ? 1 : 0
        });
      }
    }

    const total = leads.length;
    const funnel = (['google_ads', 'utm', 'organic'] as const).map((channel) => {
      const item = channelTotals[channel];
      return {
        channel,
        ...CHANNEL_META[channel],
        count: item.count,
        activated: item.activated,
        sharePct: total > 0 ? Math.round((item.count / total) * 100) : 0,
        activationPct: item.count > 0 ? Math.round((item.activated / item.count) * 100) : 0
      };
    });

    const rows: CampaignRow[] = Array.from(groups.values())
      .map((g) => ({
        ...g,
        activationPct: g.usersCount > 0 ? Math.round((g.activatedCount / g.usersCount) * 100) : 0
      }))
      .sort((a, b) => b.usersCount - a.usersCount || b.activatedCount - a.activatedCount);

    return { funnelStats: funnel, campaignRows: rows, gclidLeads: withGclid, totalLeads: total };
  }, [users, companies]);

  const handleExportOfflineCsv = () => {
    if (gclidLeads.length === 0) return;
    downloadCsvFile(
      `librepaq-conversiones-offline-${getTodayLocalIso()}.csv`,
      ['gclid', 'email', 'createdAt'],
      gclidLeads.map((u) => [u.gclid?.trim() || '', u.email, u.createdAt])
    );
    toast.success(
      'CSV de conversiones exportado',
      `${gclidLeads.length} ${gclidLeads.length === 1 ? 'registro' : 'registros'} GCLID.`
    );
  };

  return {
    isLoading, isError, onRetry, funnelStats, campaignRows, gclidLeads, totalLeads,
    handleExportOfflineCsv, CHANNEL_META
  };
}

export function SuperAdminAdsAttributionTable(props: SuperAdminAdsAttributionTableProps) {
  const estado = useAtribucion(props);
  return <AtribucionCampanas {...estado} />;
}
