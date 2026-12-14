import { AlertTriangle, Info, ShieldAlert } from 'lucide-react';
import { type BadgeTone } from '../../components/ui';
import type { PlatformAlertCategory, PlatformAlertSeverity } from '../../shared/admin-types';
import { formatAdminDateTime } from './adminFormatters';

export const SEVERITY_META: Record<
  PlatformAlertSeverity,
  { label: string; tone: BadgeTone; icon: typeof ShieldAlert }
> = {
  critical: {
    label: 'Crítica',
    tone: 'red',
    icon: ShieldAlert
  },
  warning: {
    label: 'Preventiva',
    tone: 'amber',
    icon: AlertTriangle
  },
  info: {
    label: 'Info',
    tone: 'blue',
    icon: Info
  }
};

export const CATEGORY_LABELS: Record<PlatformAlertCategory, string> = {
  fiel_expiry: 'Vigencia e.firma (FIEL)',
  sat_error_spike: 'Errores WebService SAT',
  quota_limit: 'Límite de Cuota',
  system: 'Sistema'
};

export function formatDateTimeEsMx(iso?: string | null): string {
  return formatAdminDateTime(iso);
}
