import {
  Activity,
  ClipboardList,
  FileCode2,
  FileSpreadsheet,
  FolderTree,
  Landmark,
  LayoutDashboard,
  ReceiptText,
  Settings,
  Users,
  Building2,
  Target,
  Megaphone,
  Plug
} from 'lucide-react';
import type { PlatformRole } from '../../shared/admin-types';
import { canMonitorIntegration } from '../../lib/librecarga/admin';
import type { CommandPaletteNavItem } from '../command-palette/CommandPaletteModal';

function numberedNavItems(items: Omit<CommandPaletteNavItem, 'shortcut'>[]): CommandPaletteNavItem[] {
  return items.map((item, index) => ({ ...item, shortcut: `Alt+${index + 1}` }));
}

export const SUPERADMIN_NAV_ITEMS = numberedNavItems([
  { to: '/admin', label: 'Métricas & Negocio', sublabel: 'Indicadores y Salud del Sistema', icon: LayoutDashboard },
  { to: '/admin?tab=users', label: 'Despachos y Clientes', sublabel: 'Cuentas Registradas en Nube', icon: Users },
  { to: '/admin?tab=companies', label: 'Empresas Fiscales', sublabel: 'Directorio Global de Empresas', icon: Building2 },
  { to: '/admin?tab=ads', label: 'Google Ads & Conversión', sublabel: 'Tráfico, Tags y WhatsApp', icon: Target },
  { to: '/admin?tab=sat', label: 'Salud SAT & Alertas', sublabel: 'Descargas XML, FIEL y Alertas', icon: Activity },
  { to: '/admin?tab=broadcast', label: 'Comunicados Globales', sublabel: 'Avisos en Vivo a Usuarios', icon: Megaphone },
  { to: '/admin?tab=audit', label: 'Bitácora de Auditoría', sublabel: 'Permisos, Cuotas y Soporte', icon: ClipboardList }
]);

const SUPERADMIN_WITH_INTEGRATIONS: CommandPaletteNavItem[] = [
  ...SUPERADMIN_NAV_ITEMS,
  { to: '/admin?tab=integrations', label: 'Integraciones', sublabel: 'Supervisión de LibreCarga', icon: Plug, shortcut: '' }
];

export function platformNavItems(role: PlatformRole, support: boolean) {
  return canMonitorIntegration(role, support) ? SUPERADMIN_WITH_INTEGRATIONS : SUPERADMIN_NAV_ITEMS;
}

export const APP_SHELL_NAV_ITEMS = numberedNavItems([
  { to: '/', label: 'Tablero Fiscal', sublabel: 'Posición del Mes y Cierre', icon: LayoutDashboard },
  { to: '/add', label: 'Bóveda Digital (ADD)', sublabel: 'CFDI 4.0, Pagos y Nómina', icon: FileCode2 },
  { to: '/polizas', label: 'Pólizas Contables', sublabel: 'Ingresos, Egresos, Diario y M13', icon: ReceiptText },
  { to: '/cuentas', label: 'Catálogo de Cuentas', sublabel: 'Árbol SAT y Libro Mayor', icon: FolderTree },
  { to: '/fiscal-bancos', label: 'Bancos, DIOT y Fiscal', sublabel: 'Conciliación, Activos y Día 17', icon: Landmark },
  { to: '/reportes', label: 'Estados Financieros', sublabel: 'Balanza Anexo 24 y Resultados', icon: FileSpreadsheet },
  { to: '/ajustes', label: 'Configuración y Empresa', sublabel: 'Datos Fiscales, e.firma y Respaldo', icon: Settings },
  { to: '/despacho', label: 'Monitor Despacho', sublabel: 'Semáforo Multi-Cliente y 69-B', icon: Activity }
]);

const LIBRECARGA_NAV_ITEM: CommandPaletteNavItem = {
  to: '/integraciones', label: 'Integraciones', sublabel: 'LibreCarga y asistentes MCP', icon: Plug, shortcut: ''
};

export function companyNavItems(showLibreCarga: boolean) {
  return showLibreCarga ? [...APP_SHELL_NAV_ITEMS, LIBRECARGA_NAV_ITEM] : APP_SHELL_NAV_ITEMS;
}

export const PERSONAL_605_NAV_ITEMS = numberedNavItems([
  { to: '/', label: 'Mi Resumen Fiscal', sublabel: 'Nómina, Deducciones y Saldo Anual', icon: LayoutDashboard },
  { to: '/add', label: 'Mis Comprobantes SAT', sublabel: 'Recibos de Nómina y Deducciones', icon: FileCode2 },
  { to: '/reportes', label: 'Declaración Anual', sublabel: 'Papel de Trabajo Art. 151 y 152', icon: FileSpreadsheet },
  { to: '/ajustes', label: 'Mi Perfil y e.firma', sublabel: 'Datos Fiscales, e.firma y Modo', icon: Settings }
]);
