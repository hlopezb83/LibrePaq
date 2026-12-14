import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Presentacion } from './Presentacion';

const PREVIEW_TABS = [
  { id: 'polizas', label: 'Póliza Balanceada' },
  { id: 'boveda', label: 'Bóveda CFDI 4.0' },
  { id: 'balanza', label: 'Balanza SAT' },
  { id: 'fiscal', label: 'Día 17 Fiscal' }
] as const;

type HeroPreviewTab = (typeof PREVIEW_TABS)[number]['id'];

interface LandingHeroSectionProps {
  user?: User | null;
  isGuest?: boolean;
  onOpenAuth: () => void;
  onOpenDemo: () => void;
  isOpeningDemo?: boolean;
}

export function usePresentacion({
  user = null,
  isGuest = false,
  onOpenAuth,
  onOpenDemo,
  isOpeningDemo = false
}: LandingHeroSectionProps) {
  const [activePreviewTab, setActivePreviewTab] = useState<HeroPreviewTab>('polizas');
  const hasRealSession = Boolean(user && !isGuest);

  return {
    onOpenAuth, onOpenDemo, isOpeningDemo, activePreviewTab, setActivePreviewTab,
    hasRealSession, PREVIEW_TABS
  };
}

export function LandingHeroSection(props: LandingHeroSectionProps) {
  const estado = usePresentacion(props);
  return <Presentacion {...estado} />;
}
