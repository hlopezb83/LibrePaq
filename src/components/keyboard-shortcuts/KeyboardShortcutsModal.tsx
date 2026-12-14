import React, { useMemo, useState } from 'react';
import { Command, FileCode2, FolderTree, Keyboard, ReceiptText } from 'lucide-react';
import { SHORTCUT_DATABASE, type ShortcutItem } from './shortcutDatabase';
import { useCompany } from '../../context/CompanyContext';
import { checkIsSuperAdmin, useAuth } from '../../context/AuthContext';
import { type TabBarItem } from '../ui';
import { CentroAtajos } from './CentroAtajos';

export type { ShortcutItem };

const OWNER_BLOCKED_SHORTCUT_IDS = new Set(['g-empresa', 'g-prev-period', 'g-next-period']);

const OPERATIONAL_CATEGORIES = new Set<ShortcutItem['category']>(['cuentas', 'polizas', 'cfdi']);

export function filterShortcutsForRole(
  shortcuts: ReadonlyArray<ShortcutItem>,
  options?: { isReadOnlyClient?: boolean; isOwner?: boolean }
): ShortcutItem[] {
  const isReadOnlyClient = Boolean(options?.isReadOnlyClient);
  const isOwner = Boolean(options?.isOwner);
  if (!isReadOnlyClient && !isOwner) return [...shortcuts];

  return shortcuts.filter((item) => {
    if (isOwner && OWNER_BLOCKED_SHORTCUT_IDS.has(item.id)) return false;
    if ((isOwner || isReadOnlyClient) && OPERATIONAL_CATEGORIES.has(item.category)) return false;
    return true;
  });
}

export interface KeyboardShortcutsModalProps {
  dialogRef: React.RefObject<HTMLDialogElement | null>;
  isOpen: boolean;
  onClose?: () => void;
  onNavigate?: (to: string) => void;
  isReadOnlyClient?: boolean;
  isOwner?: boolean;
}

type ShortcutTabId = 'all' | 'global' | 'cuentas' | 'polizas' | 'cfdi';

function useOptionalRoleFlags(
  propReadOnly?: boolean,
  propOwner?: boolean
): { isReadOnlyClient: boolean; isOwner: boolean } {
  let ctxReadOnly = false;
  let ctxSupport = false;
  let ctxHasAdmin = false;
  try {
    const companyCtx = useCompany();
    ctxReadOnly = companyCtx.isReadOnlyClient;
    ctxSupport = companyCtx.isReadOnlySupportMode;
  } catch {
    // Renderizado fuera de CompanyProvider (e.g., pruebas unitarias aisladas)
  }
  try {
    const authCtx = useAuth();
    ctxHasAdmin = authCtx.hasAdminAccess || checkIsSuperAdmin(authCtx.user);
  } catch {
    // Renderizado fuera de AuthProvider
  }
  return {
    isReadOnlyClient: propReadOnly ?? ctxReadOnly,
    isOwner: propOwner ?? (ctxHasAdmin && !ctxSupport)
  };
}

export function useCentroAtajos({
  dialogRef,
  isOpen,
  onClose,
  onNavigate,
  isReadOnlyClient: propReadOnly,
  isOwner: propOwner
}: KeyboardShortcutsModalProps) {
  const { isReadOnlyClient, isOwner } = useOptionalRoleFlags(propReadOnly, propOwner);
  const [activeTab, setActiveTab] = useState<ShortcutTabId>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const roleScopedShortcuts = useMemo(
    () => filterShortcutsForRole(SHORTCUT_DATABASE, { isReadOnlyClient, isOwner }),
    [isReadOnlyClient, isOwner]
  );

  const filteredShortcuts = useMemo(() => {
    let list = roleScopedShortcuts;
    if (activeTab !== 'all') {
      list = list.filter((item) => item.category === activeTab);
    }
    if (!searchQuery.trim()) return list;

    const q = searchQuery.toLowerCase().trim();
    return list.filter(
      (item) =>
        item.action.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keys.some((k) => k.toLowerCase().includes(q)) ||
        item.scope.toLowerCase().includes(q)
    );
  }, [roleScopedShortcuts, activeTab, searchQuery]);

  const categories: ReadonlyArray<TabBarItem<ShortcutTabId>> = useMemo(() => {
    const allTabs: ReadonlyArray<TabBarItem<ShortcutTabId>> = [
      { id: 'all', label: 'Todos', count: roleScopedShortcuts.length, icon: <Keyboard className="w-3.5 h-3.5" aria-hidden="true" /> },
      { id: 'global', label: 'Globales', count: roleScopedShortcuts.filter((i) => i.category === 'global').length, icon: <Command className="w-3.5 h-3.5" aria-hidden="true" /> },
      { id: 'cuentas', label: 'Catálogo de Cuentas', count: roleScopedShortcuts.filter((i) => i.category === 'cuentas').length, icon: <FolderTree className="w-3.5 h-3.5" aria-hidden="true" /> },
      { id: 'polizas', label: 'Pólizas Contables', count: roleScopedShortcuts.filter((i) => i.category === 'polizas').length, icon: <ReceiptText className="w-3.5 h-3.5" aria-hidden="true" /> },
      { id: 'cfdi', label: 'CFDI y Bóveda ADD', count: roleScopedShortcuts.filter((i) => i.category === 'cfdi').length, icon: <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" /> }
    ];
    return allTabs.filter((tab) => tab.id === 'all' || tab.id === 'global' || Number(tab.count ?? 0) > 0);
  }, [roleScopedShortcuts]);

  const handleClose = () => {
    setSearchQuery('');
    setActiveTab('all');
    if (dialogRef.current?.open) dialogRef.current.close();
    onClose?.();
  };

  const handleNavigateToModule = (route?: string) => {
    if (!route) return;
    handleClose();
    onNavigate?.(route);
  };

  return {
    dialogRef, isOpen, activeTab, setActiveTab, searchQuery, setSearchQuery,
    filteredShortcuts, categories, handleClose, handleNavigateToModule
  };
}

export function KeyboardShortcutsModal(props: KeyboardShortcutsModalProps) {
  const estado = useCentroAtajos(props);
  return <CentroAtajos {...estado} />;
}
