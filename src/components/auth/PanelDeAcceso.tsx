import { LibrePaqLogo } from '../LibrePaqLogo';
import { ModalShell } from '../ui';
import { AuthActiveSessionPanel, AuthAlertBanner, AuthGoogleButton, AuthModeTabs, AuthForgotHeader, AuthFooterTrust, getAuthModalTitle } from './AuthModalSubcomponents';
import { AuthCredentialsForm } from './AuthCredentialsForm';
import type { useInicioSesion } from './AuthModal';

export function PanelDeAcceso(estado: ReturnType<typeof useInicioSesion>) {
  const {
    dialogRef, isOpen, user, navigate, currentPath, hasActiveAccountSession, mode, setMode,
    email, setEmail, password, setPassword, fullName, setFullName, showPassword,
    setShowPassword, loading, message, setMessage, errorTarget, setErrorTarget, handleClose,
    handleSubmit, handleGoogleSignIn, handleSignOut
  } = estado;

  return (
    <ModalShell
      dialogRef={dialogRef}
      isOpen={isOpen}
      onClose={handleClose}
      surface="dark"
      maxWidth="md"
      busy={loading}
      titleId="auth-modal-title"
      closeLabel="Cerrar ventana de autenticación"
      title={
        <span className="flex items-center gap-2">
          <LibrePaqLogo variant="horizontal" size="sm" theme="dark" badge="PRO" />
          <span className="sr-only">{getAuthModalTitle(hasActiveAccountSession, mode)}</span>
        </span>
      }
      bodyClassName="p-4 sm:p-6 space-y-3.5 sm:space-y-4"
    >
      {hasActiveAccountSession && user ? (
        <AuthActiveSessionPanel
          user={user}
          loading={loading}
          onNavigateToDashboard={() => {
            handleClose();
            if (currentPath === '/landing') void navigate({ to: '/' });
          }}
          onSignOut={handleSignOut}
        />
      ) : (
        <div className="space-y-3 sm:space-y-3.5">
          {mode === 'forgot' ? (
            <AuthForgotHeader
              onBackToSignIn={() => {
                setMode('signin');
                setMessage(null);
                setErrorTarget(null);
              }}
            />
          ) : (
            <>
              <AuthModeTabs
                mode={mode}
                onSelectMode={(next) => {
                  setMode(next);
                  setMessage(null);
                  setErrorTarget(null);
                }}
              />
              <AuthGoogleButton loading={loading} mode={mode} onClick={handleGoogleSignIn} />
              <div className="flex items-center gap-2 text-slate-300 text-[11px]">
                <div className="flex-1 h-px bg-slate-800" />
                <span>o con correo electrónico</span>
                <div className="flex-1 h-px bg-slate-800" />
              </div>
            </>
          )}

          {message && <AuthAlertBanner message={message} />}

          <AuthCredentialsForm
            mode={mode}
            fullName={fullName}
            email={email}
            password={password}
            showPassword={showPassword}
            loading={loading}
            hasError={message?.type === 'error'}
            errorTarget={errorTarget}
            onFullNameChange={setFullName}
            onEmailChange={setEmail}
            onPasswordChange={setPassword}
            onClearErrorTarget={() => setErrorTarget(null)}
            onToggleShowPassword={() => setShowPassword((prev) => !prev)}
            onForgotClick={() => {
              setMode('forgot');
              setMessage(null);
              setErrorTarget(null);
            }}
            onSubmit={handleSubmit}
          />

          <AuthFooterTrust mode={mode} onNavigateLegal={handleClose} />
        </div>
      )}
    </ModalShell>
  );
}
