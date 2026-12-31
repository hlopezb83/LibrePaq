import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';

export type DeliverableTabId = 'DOSSIER' | 'BALANZA' | 'RESULTADOS' | 'BALANCE' | 'DIA17' | 'CONFIG';

const closedModals = {
  COMPANY_WIZARD: false,
  COMPANY_SWITCHER: false,
  SHORTCUTS: false,
  AUTH: false,
  DELIVERABLES: false,
  COMMAND_PALETTE: false,
  WHATSAPP_ONBOARDING: false
};

export type UIModalId = keyof typeof closedModals;

const UIModalContext = createContext<ReturnType<typeof useModalState> | null>(null);

function useModalState() {
  const [openModals, setOpenModals] = useState(closedModals);
  const [globalLedgerAccountId, setGlobalLedgerAccountId] = useState<string | null>(null);
  const [deliverablesTab, setDeliverablesTab] = useState<DeliverableTabId>('DOSSIER');

  const actions = useMemo(() => {
    const openModal = (id: UIModalId) => setOpenModals(prev => ({ ...prev, [id]: true }));
    return {
      openModal,
      closeModal: (id: UIModalId) => setOpenModals(prev => ({ ...prev, [id]: false })),
      closeAllModals: () => {
        setOpenModals({ ...closedModals });
        setGlobalLedgerAccountId(null);
        setDeliverablesTab('DOSSIER');
      },
      openCompanyWizard: () => openModal('COMPANY_WIZARD'),
      openCompanySwitcher: () => openModal('COMPANY_SWITCHER'),
      openShortcuts: () => openModal('SHORTCUTS'),
      openAuth: () => openModal('AUTH'),
      openCommandPalette: () => openModal('COMMAND_PALETTE'),
      openWhatsAppOnboarding: () => openModal('WHATSAPP_ONBOARDING'),
      openDeliverables: (tab: DeliverableTabId = 'DOSSIER') => {
        setDeliverablesTab(tab);
        openModal('DELIVERABLES');
      },
      openLedger: (accountId: string) => setGlobalLedgerAccountId(accountId),
      closeLedger: () => setGlobalLedgerAccountId(null)
    };
  }, []);

  const isModalOpen = useCallback((id: UIModalId) => Boolean(openModals[id]), [openModals]);
  return useMemo(
    () => ({ ...actions, isModalOpen, deliverablesTab, globalLedgerAccountId }),
    [actions, isModalOpen, deliverablesTab, globalLedgerAccountId]
  );
}

export function UIModalProvider({ children }: { children: React.ReactNode }) {
  const value = useModalState();
  return <UIModalContext.Provider value={value}>{children}</UIModalContext.Provider>;
}

export function useOptionalUIModal() {
  return useContext(UIModalContext);
}

export function useUIModal() {
  const ctx = useContext(UIModalContext);
  if (!ctx) {
    throw new Error('useUIModal must be used within a UIModalProvider');
  }
  return ctx;
}
