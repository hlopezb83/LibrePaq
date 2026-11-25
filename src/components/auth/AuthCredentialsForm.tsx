import React from 'react';
import { ArrowRight, Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import { Button, FormField, IconButton, Input } from '../ui';

export type AuthErrorTarget = 'fullname' | 'email' | 'password' | 'credentials' | null;

export function inferAuthErrorTarget(translatedText: string): AuthErrorTarget {
  const lower = translatedText.toLowerCase();
  if (lower.includes('correo o contraseña')) return 'credentials';
  if (lower.includes('contraseña') || lower.includes('caracteres')) return 'password';
  if (lower.includes('correo')) return 'email';
  return 'credentials';
}

interface AuthCredentialsFormProps {
  mode: 'signin' | 'signup' | 'forgot';
  fullName: string;
  email: string;
  password: string;
  showPassword: boolean;
  loading: boolean;
  hasError: boolean;
  errorTarget: AuthErrorTarget;
  onFullNameChange: (val: string) => void;
  onEmailChange: (val: string) => void;
  onPasswordChange: (val: string) => void;
  onClearErrorTarget: () => void;
  onToggleShowPassword: () => void;
  onForgotClick: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function AuthCredentialsForm({
  mode,
  fullName,
  email,
  password,
  showPassword,
  loading,
  hasError,
  errorTarget,
  onFullNameChange,
  onEmailChange,
  onPasswordChange,
  onClearErrorTarget,
  onToggleShowPassword,
  onForgotClick,
  onSubmit
}: AuthCredentialsFormProps) {
  const isNameInvalid = hasError && errorTarget === 'fullname';
  const isEmailInvalid = hasError && (errorTarget === 'email' || errorTarget === 'credentials');
  const isPasswordInvalid = hasError && (errorTarget === 'password' || errorTarget === 'credentials');

  return (
    <form
      id={mode === 'signup' ? 'signup-form' : mode === 'signin' ? 'signin-form' : 'recovery-form'}
      method="post"
      onSubmit={onSubmit}
      className="space-y-3"
    >
      {mode === 'signup' && (
        <FormField
          label={<span className="text-slate-200">Tu Nombre o Despacho Contable</span>}
          htmlFor="auth-fullname"
        >
          <Input
            id="auth-fullname"
            name="name"
            type="text"
            autoComplete="name"
            enterKeyHint="next"
            required
            aria-invalid={isNameInvalid}
            aria-describedby={isNameInvalid ? 'auth-alert-msg' : undefined}
            value={fullName}
            onChange={(e) => {
              onFullNameChange(e.target.value);
              if (isNameInvalid) onClearErrorTarget();
            }}
            leftAddon={<User className="w-4 h-4 text-slate-300" aria-hidden="true" />}
            placeholder="Ej. C.P. Héctor López o Despacho Fiscal"
            className="min-h-[40px] pl-9 bg-[#111C35]! border-slate-700/80! text-white! placeholder:text-slate-400!"
          />
        </FormField>
      )}

      <FormField
        label={
          <span className="text-slate-200">
            {mode === 'forgot' ? 'Correo Electrónico Registrado' : 'Correo Electrónico'}
          </span>
        }
        htmlFor="auth-email"
      >
        <Input
          id="auth-email"
          name={mode === 'signin' ? 'username' : 'email'}
          type="email"
          autoComplete={mode === 'signin' ? 'username' : 'email'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={mode === 'forgot' ? 'done' : 'next'}
          required
          aria-invalid={isEmailInvalid}
          aria-describedby={isEmailInvalid ? 'auth-alert-msg' : undefined}
          value={email}
          onChange={(e) => {
            onEmailChange(e.target.value);
            if (isEmailInvalid) onClearErrorTarget();
          }}
          leftAddon={<Mail className="w-4 h-4 text-slate-300" aria-hidden="true" />}
          placeholder="contador@despacho.mx"
          className="min-h-[40px] pl-9 bg-[#111C35]! border-slate-700/80! text-white! placeholder:text-slate-400!"
        />
      </FormField>

      {mode !== 'forgot' && (
        <FormField
          label={<span className="text-slate-200">Contraseña</span>}
          htmlFor="auth-password"
          labelExtra={
            mode === 'signin' ? (
              <button
                type="button"
                onClick={onForgotClick}
                className="text-[11px] font-semibold text-blue-300 hover:text-blue-200 cursor-pointer"
              >
                ¿Olvidaste tu contraseña?
              </button>
            ) : undefined
          }
        >
          <div className="relative">
            <Input
              id="auth-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              enterKeyHint="done"
              required
              minLength={6}
              aria-invalid={isPasswordInvalid}
              aria-describedby={isPasswordInvalid ? 'auth-alert-msg' : undefined}
              value={password}
              onChange={(e) => {
                onPasswordChange(e.target.value);
                if (isPasswordInvalid) onClearErrorTarget();
              }}
              leftAddon={<Lock className="w-4 h-4 text-slate-300" aria-hidden="true" />}
              placeholder={mode === 'signup' ? 'Mínimo 6 caracteres' : 'Tu contraseña de acceso'}
              className="min-h-[40px] pl-9 pr-11 bg-[#111C35]! border-slate-700/80! text-white! placeholder:text-slate-400!"
            />
            <IconButton
              surface="dark"
              size="sm"
              variant="ghost"
              ariaLabel={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              aria-pressed={showPassword}
              onClick={onToggleShowPassword}
              icon={showPassword ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
              className="absolute right-1.5 top-1/2 -translate-y-1/2"
            />
          </div>
        </FormField>
      )}

      <Button
        type="submit"
        variant="primary"
        size="lg"
        loading={loading}
        rightIcon={!loading ? <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" /> : undefined}
        className="w-full dark-focus-ring"
      >
        {loading
          ? 'Procesando...'
          : mode === 'signin'
          ? 'Ingresar a Mi Despacho'
          : mode === 'signup'
          ? 'Crear Mi Cuenta Gratis ($0 MXN)'
          : 'Enviar Enlace de Recuperación'}
      </Button>
    </form>
  );
}
