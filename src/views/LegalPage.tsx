import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { LibrePaqLogo } from '../components/LibrePaqLogo';
import { SectionCard, StatusBadge } from '../components/ui';
import type { SectionCardProps } from '../components/ui/SectionCard';
import { c192, c41, c67 } from '../components/ui/cls';

export function LegalPage({ current, children }: { current: 'privacy' | 'terms'; children: ReactNode }) {
  const other = current === 'privacy'
    ? { to: '/terms', short: 'Términos', title: 'Términos y Condiciones' } as const
    : { to: '/privacy', short: 'Privacidad', title: 'Aviso de Privacidad' } as const;
  return (
    <div className="min-h-screen bg-slate-50 text-slate-800">
      <a href="#main-content" className={c41}>Saltar al contenido principal</a>
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs">
        <div className="max-w-5xl mx-auto px-3 sm:px-6 min-h-16 py-2 flex flex-wrap items-center justify-between gap-2">
          <Link to="/" aria-label="Ir al inicio de LibrePaq Pro" className={c67}>
            <span className="sm:hidden">
              <LibrePaqLogo variant="horizontal" size="xs" theme="light" showSubtitle={false} />
            </span>
            <span className={c192}>
              <LibrePaqLogo variant="horizontal" size="sm" theme="light" badge="PRO" />
            </span>
          </Link>
          <nav aria-label="Navegación legal" className="flex items-center gap-2.5 sm:gap-4">
            <Link
              to={other.to}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 transition whitespace-nowrap"
            >
              {other.short}
            </Link>
            <Link
              to="/"
              className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:text-blue-900 transition whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Inicio</span>
            </Link>
          </nav>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="max-w-4xl mx-auto px-4 sm:px-6 py-8 sm:py-12 outline-none space-y-5">
        {children}
      </main>

      <footer className="max-w-4xl mx-auto px-4 sm:px-6 pt-2 pb-24 sm:pb-20 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-600">
        <p>© {new Date().getFullYear()} LibrePaq Pro • librepaq.com</p>
        <div className="flex items-center gap-4">
          <Link to={other.to} className="hover:text-blue-700 transition font-medium">{other.title}</Link>
          <Link to="/" className="hover:text-blue-700 transition">Volver al Inicio</Link>
        </div>
      </footer>
    </div>
  );
}

type HeaderProps = { icon: LucideIcon; badge: string; title: string; children: ReactNode };

export function LegalHeader({ icon: Icon, badge, title, children }: HeaderProps) {
  return (
    <SectionCard as="div" className="p-6 sm:p-8">
      <StatusBadge tone="blue" icon={<Icon className="w-3.5 h-3.5" aria-hidden="true" />} className="mb-3">
        {badge}
      </StatusBadge>
      <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">{title}</h1>
      <p className="mt-2 text-xs text-slate-600">{children}</p>
    </SectionCard>
  );
}

type SectionProps = Pick<SectionCardProps, 'iconTone' | 'bodyClassName' | 'children'> & {
  number: number;
  title: string;
  badge?: string;
};

export function LegalSection({ number, badge, iconTone = 'blue', ...props }: SectionProps) {
  return (
    <SectionCard
      headingLevel="h2"
      iconTone={iconTone}
      badge={badge && <StatusBadge tone={iconTone} shape="tag">{badge}</StatusBadge>}
      icon={<span className="text-xs font-black">{number}</span>}
      className="sm:p-6"
      {...props}
    />
  );
}
