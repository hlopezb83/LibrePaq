import { MEXICO_TIMEZONE } from '../../shared/date-utils';

const AUDIT_DATE_FMT = new Intl.DateTimeFormat('es-MX', {
  timeZone: MEXICO_TIMEZONE,
  dateStyle: 'short',
  timeStyle: 'short'
});

const ACTION_LABELS: Record<string, string> = {
  POLIZA_CREATE: 'Alta de póliza contable',
  POLIZA_UPDATE: 'Edición de póliza contable',
  POLIZA_DELETE: 'Eliminación de póliza',
  ACCOUNT_CREATE: 'Alta de cuenta contable',
  ACCOUNT_UPDATE: 'Edición de cuenta contable',
  ACCOUNT_DELETE: 'Eliminación de cuenta',
  CFDI_IMPORT: 'Importación de CFDI 4.0',
  CFDI_DELETE: 'Eliminación de CFDI',
  PERIOD_LOCK: 'Bloqueo de periodo fiscal',
  PERIOD_UNLOCK: 'Reapertura de periodo fiscal',
  COMPANY_UPDATE: 'Actualización de ficha fiscal',
  MEMBER_INVITE: 'Autorización de colaborador',
  MEMBER_ROLE_UPDATE: 'Cambio de rol en despacho',
  MEMBER_REVOKE: 'Revocación de acceso',
  MEMBER_ACCESS_UPDATE: 'Actualización de empresas visibles',
  FIEL_UPLOAD: 'Carga de e.firma SAT',
  TAX_PARAMS_SAVE: 'Guardado de parámetros Día 17',
  BANK_RECONCILE: 'Conciliación bancaria',
  RULE_UPSERT: 'Guardado de regla contable',
  RULE_DELETE: 'Eliminación de regla contable',
  YEAR_CLOSE: 'Cierre de ejercicio anual (P13)'
};

const ENTITY_TYPE_LABELS: Record<string, string> = {
  poliza: 'Póliza',
  polizas: 'Póliza',
  account: 'Cuenta Contable',
  accounts: 'Cuenta Contable',
  cfdi: 'CFDI 4.0',
  cfdi_document: 'CFDI 4.0',
  period_lock: 'Candado Fiscal',
  company: 'Empresa',
  workspace_member: 'Colaborador',
  accounting_rule: 'Regla Contable',
  fiel: 'e.firma SAT',
  tax_parameters: 'Parámetros Fiscales',
  bank_statement: 'Estado de Cuenta'
};

export function getActionLabel(action: string): string {
  const upper = action.trim().toUpperCase();
  if (ACTION_LABELS[upper]) return ACTION_LABELS[upper];
  return upper.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (ch) => ch.toUpperCase());
}

export function getEntityLabel(entityType: string): string {
  const lower = entityType.trim().toLowerCase();
  if (ENTITY_TYPE_LABELS[lower]) return ENTITY_TYPE_LABELS[lower];
  return entityType.replace(/_/g, ' ');
}

const METADATA_KEY_LABELS: Record<string, string> = {
  numero: 'Folio',
  tipo: 'Tipo',
  concepto: 'Concepto',
  period: 'Periodo',
  periodo: 'Periodo',
  year: 'Ejercicio',
  ejercicio: 'Ejercicio',
  email: 'Correo',
  role: 'Rol',
  name: 'Nombre',
  rfc: 'RFC',
  code: 'Cuenta',
  cuenta: 'Cuenta',
  status: 'Estado',
  estado: 'Estado',
  total: 'Total',
  locked: 'Bloqueado',
  count: 'Cantidad',
  uuid: 'UUID SAT'
};

function formatMetadataValue(val: unknown): string {
  if (typeof val === 'boolean') return val ? 'Sí' : 'No';
  if (Array.isArray(val)) {
    const items = val.map((item) => formatMetadataValue(item)).filter((s) => s !== '' && s !== '—');
    return items.length > 0 ? items.slice(0, 4).join(', ') : '—';
  }
  if (typeof val === 'object' && val !== null) {
    const nested = Object.entries(val as Record<string, unknown>)
      .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
      .slice(0, 3)
      .map(([k, v]) => {
        const kLabel =
          METADATA_KEY_LABELS[k] ||
          METADATA_KEY_LABELS[k.toLowerCase()] ||
          k.replace(/([A-Z])/g, ' $1').trim();
        const nestedVal = typeof v === 'object' && v !== null ? formatMetadataValue(v) : String(v);
        return `${kLabel}: ${nestedVal}`;
      });
    return nested.length > 0 ? nested.join(', ') : '—';
  }
  return String(val);
}

export function formatMetadataSummary(metadata: Record<string, unknown> | undefined): string {
  if (!metadata || typeof metadata !== 'object') return '';
  const entries = Object.entries(metadata).filter(
    ([key, val]) =>
      key !== 'companyId' &&
      key !== 'id' &&
      val !== null &&
      val !== undefined &&
      String(val).trim() !== ''
  );
  if (entries.length === 0) return '';
  return entries
    .slice(0, 4)
    .map(([key, val]) => {
      const label = METADATA_KEY_LABELS[key] || METADATA_KEY_LABELS[key.toLowerCase()] || key.replace(/([A-Z])/g, ' $1').trim();
      const formattedVal = formatMetadataValue(val);
      return `${label}: ${formattedVal}`;
    })
    .join(' · ');
}

export function formatAuditDate(raw: string | Date | null | undefined): string {
  if (!raw) return '—';
  const date = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(date.getTime())) return '—';
  return AUDIT_DATE_FMT.format(date);
}
