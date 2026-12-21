import { AppShellTopHeader } from './shell/AppShellTopHeader';
import { AppShellFooter } from './shell/AppShellFooter';
import { AppShellCompanyAlert } from './shell/AppShellCompanyAlert';
import { BroadcastBanner } from './shell/BroadcastBanner';
import { PeriodLockConfirmDialog } from './shell/PeriodLockConfirmDialog';
import { PeriodLockedBanner } from './shell/PeriodLockedBanner';
import { ReadOnlyRoleBanner } from './shell/ReadOnlyRoleBanner';
import { SupportModeBanner } from './shell/SupportModeBanner';
import { ExecutiveTopHeader } from './shell/ExecutiveTopHeader';
import { WorkspaceEmptyView } from './workspace/WorkspaceEmptyView';
import { SandboxDemoBanner } from './workspace/SandboxDemoBanner';
import { isSandboxDemoCompany } from '../lib/sandbox-demo-constants';
import { GuestDemoBanner } from './shell/GuestDemoBanner';
import { AppErrorBoundary } from './AppErrorBoundary';
import type { useNavegacion } from './AppShell';

export function EspacioDeTrabajo(estado: ReturnType<typeof useNavegacion>) {
  const {
    children, workspace, renameWorkspace, activeCompany, setActiveCompanyId, updatePeriod,
    isReadOnlySupportMode, isReadOnlyClient, effectiveCompanyRole, currentPath,
    reopenDialogRef, isReopenConfirmOpen, setIsReopenConfirmOpen, user, supportSession,
    lastSwitchedCompany, setLastSwitchedCompany, isSigningOut, currentTheme,
    openCompanySwitcherModal, openShortcutsModal, openNewCompanyModal, openAuthModal,
    accounts, periodLock, pendingCfdisCount, unreconciledBankLinesCount, preLockCheck,
    togglePeriodLockMutation, togglePeriodLock, isOwner, isWorkspaceEmpty,
    canTogglePeriodLock, isExitingSupport, handleExitSupportMode, stepPeriod, handleSignOut
  } = estado;
  return (
    <>
      <div className="flex-1 flex flex-col min-w-0">
        <GuestDemoBanner
          isGuest={Boolean(user?.user_metadata?.is_guest)}
          onOpenAuth={openAuthModal}
          onSignOut={() => void handleSignOut()}
          isSigningOut={isSigningOut}
        />
        <div id="workspace-sticky-header" className="sticky top-0 z-30 no-print">
          {isReadOnlySupportMode && supportSession && (
            <SupportModeBanner session={supportSession} onExit={() => void handleExitSupportMode()} isExiting={isExitingSupport} />
          )}
          {isOwner ? (
            <ExecutiveTopHeader user={user} onSignOut={() => void handleSignOut()} isSigningOut={isSigningOut} />
          ) : (
            <AppShellTopHeader
              workspaceName={workspace?.name}
              activeCompany={activeCompany}
              currentTheme={currentTheme}
              onOpenCompanySwitcher={openCompanySwitcherModal}
              onOpenNewCompany={openNewCompanyModal}
              onOpenAuth={openAuthModal}
              stepPeriod={stepPeriod}
              updatePeriod={updatePeriod}
              isPeriodLocked={Boolean(periodLock?.isLocked)}
              isTogglingLock={togglePeriodLockMutation.isPending}
              preLockCheck={preLockCheck}
              pendingCfdisCount={pendingCfdisCount}
              unreconciledBankLinesCount={unreconciledBankLinesCount}
              onTogglePeriodLock={async (next) => {
                if (canTogglePeriodLock) await togglePeriodLock(next);
              }}
              isReadOnlyClient={isReadOnlyClient || isReadOnlySupportMode}
              effectiveCompanyRole={effectiveCompanyRole}
              user={user}
              onSignOut={() => void handleSignOut()}
              isSigningOut={isSigningOut}
            />
          )}
        </div>
        {isReadOnlyClient && !supportSession && effectiveCompanyRole === 'CLIENTE_LECTURA' && (
          <ReadOnlyRoleBanner />
        )}
        {!isOwner && activeCompany && periodLock?.isLocked && (
          <PeriodLockedBanner
            period={activeCompany.currentPeriod}
            year={activeCompany.currentYear}
            canReopen={canTogglePeriodLock}
            isReopening={togglePeriodLockMutation.isPending}
            onReopen={() => setIsReopenConfirmOpen(true)}
          />
        )}
        {!isOwner && activeCompany && canTogglePeriodLock && (
          <PeriodLockConfirmDialog
            dialogRef={reopenDialogRef}
            isOpen={isReopenConfirmOpen}
            isPeriodLocked={true}
            companyName={activeCompany.name}
            companyRfc={activeCompany.rfc}
            period={activeCompany.currentPeriod}
            year={activeCompany.currentYear}
            isPending={togglePeriodLockMutation.isPending}
            onCancel={() => setIsReopenConfirmOpen(false)}
            onConfirm={async () => {
              try {
                const res = await togglePeriodLock(false);
                if (res !== undefined) setIsReopenConfirmOpen(false);
              } catch { /* Error toast handled by mutation */ }
            }}
          />
        )}
        <BroadcastBanner />

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 min-w-0 p-3 sm:p-4 lg:p-5 pb-20 lg:pb-16 max-w-[1800px] w-full mx-auto focus:outline-none"
        >
          {activeCompany && !isOwner && !isReadOnlyClient && !isReadOnlySupportMode && !user?.user_metadata?.is_guest && isSandboxDemoCompany(activeCompany) && (
            <SandboxDemoBanner
              company={activeCompany}
              onOpenNewCompanyWizard={openNewCompanyModal}
              onDemoDeleted={() => setLastSwitchedCompany(null)}
            />
          )}

          {lastSwitchedCompany && !isOwner && (
            <AppShellCompanyAlert
              company={lastSwitchedCompany}
              currentTheme={currentTheme}
              onDismiss={() => setLastSwitchedCompany(null)}
            />
          )}

          {isWorkspaceEmpty ? (
            <WorkspaceEmptyView
              workspace={workspace}
              isReadOnly={isReadOnlyClient || isReadOnlySupportMode}
              onRenameWorkspace={renameWorkspace}
              onOpenNewCompanyWizard={openNewCompanyModal}
              onCompanyRestored={(id, comp) => setActiveCompanyId(id, comp)}
            />
          ) : (
            <AppErrorBoundary key={currentPath}>
              <div className="w-full min-w-0">
                {children}
              </div>
            </AppErrorBoundary>
          )}
        </main>

        {activeCompany && !isOwner && (
          <AppShellFooter
            activeCompany={activeCompany}
            currentTheme={currentTheme}
            onOpenShortcuts={openShortcutsModal}
            accounts={accounts}
          />
        )}
      </div>
    </>
  );
}
