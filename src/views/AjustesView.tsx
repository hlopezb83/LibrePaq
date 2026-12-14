import { useAuth } from '../context/AuthContext';
import { useState } from 'react';
import { Building2, Coins, HardDrive, KeyRound, Keyboard, Plug, ShieldCheck, Users } from 'lucide-react';
import { type TabBarItem } from '../components/ui';
import { canManageLibreCarga } from '../lib/librecarga/acceso';
import { bridgeAvailable } from '../lib/librecarga/configuracion';
import { useAjustesState, type AjustesTab } from './ajustes/useAjustesState';
import { ConfiguracionDespacho } from './ConfiguracionDespacho';

export function useAjustesDelDespacho() {
  const s = useAjustesState();
  const { setActiveTab, activeCompany, companies, companiesLoading } = s;
  const { hasAdminAccess, loading: authLoading } = useAuth();
  const manageIntegrations = !hasAdminAccess && !authLoading && activeCompany && !companiesLoading && !s.isRoleResolving &&
    !s.isReadOnlyClient && !s.isReadOnlySupportMode && canManageLibreCarga(s.effectiveCompanyRole) &&
    bridgeAvailable(activeCompany);
  const activeTab = s.activeTab === 'integraciones' && !manageIntegrations ? 'directorio' : s.activeTab;
  const [pendingTab, setPendingTab] = useState<AjustesTab | null>(null);

  const handleTabSelect = (nextTab: AjustesTab) => {
    if (nextTab === activeTab) return;
    const isCurrentTabDirty =
      (activeTab === 'empresa' && s.isCompanyDirty) ||
      (activeTab === 'fiscal' && s.isFiscalDirty);
    if (isCurrentTabDirty) {
      setPendingTab(nextTab);
      return;
    }
    setPendingTab(null);
    setActiveTab(nextTab);
  };

  const ajustesTabs: Array<TabBarItem<AjustesTab>> = [
    { id: 'directorio', label: 'Directorio', icon: <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    { id: 'empresa', label: 'Empresa y Reglas', icon: <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    {
      id: 'efirma',
      label: 'e.Firma / SAT',
      icon: <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />,
      count: s.fielStatus?.hasCredentials ? 'Activa' : undefined
    },
    { id: 'fiscal', label: 'Cédula Día 17', icon: <Coins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    { id: 'respaldos', label: 'Respaldos', icon: <HardDrive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    { id: 'atajos', label: 'Atajos F1', icon: <Keyboard className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> },
    { id: 'equipo', label: 'Equipo y Bitácora', icon: <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> }
  ];

  if (manageIntegrations) {
    ajustesTabs.push({ id: 'integraciones', label: 'Integraciones', icon: <Plug className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> });
  }

  const needsActiveCompany =
    activeTab === 'empresa' ||
    activeTab === 'efirma' ||
    activeTab === 'fiscal' ||
    activeTab === 'respaldos';

  return {
    s, setActiveTab, activeCompany, companies, companiesLoading, manageIntegrations,
    activeTab, pendingTab, setPendingTab, handleTabSelect, ajustesTabs, needsActiveCompany
  };
}

export function AjustesView() {
  const estado = useAjustesDelDespacho();
  return <ConfiguracionDespacho {...estado} />;
}
