import { useState } from 'react';
import { ComparativoCostos } from './ComparativoCostos';

interface LandingRoiCalculatorProps {
  onOpenAuth?: () => void;
}

export function useCostoEstimado({ onOpenAuth }: LandingRoiCalculatorProps) {
  const [numRfcs, setNumRfcs] = useState(12);
  const [numUsers, setNumUsers] = useState(3);

  // CONTPAQi anual estimado: ~$9,500 base + ~$4,200 por usuario adicional + servidor/respaldos ~$6,000 + timbres/actualizaciones
  const costContpaqi = Math.round(9500 + (numUsers - 1) * 4500 + numRfcs * 350 + 6000);
  // LibrePaq Pro: $0 MXN por tiempo limitado (Promoción de Lanzamiento)
  const costLibrePaq = 0;
  const annualSavings = Math.max(0, costContpaqi - costLibrePaq);
  const monthlySavings = Math.round(annualSavings / 12);
  const savingsPercent = 100;

  return {
    onOpenAuth, numRfcs, setNumRfcs, numUsers, setNumUsers, costContpaqi, costLibrePaq,
    annualSavings, monthlySavings, savingsPercent
  };
}

export function LandingRoiCalculator(props: LandingRoiCalculatorProps) {
  const estado = useCostoEstimado(props);
  return <ComparativoCostos {...estado} />;
}
