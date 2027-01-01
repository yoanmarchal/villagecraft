import { useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { createQualityGovernor } from '../render/qualityBudget';

/**
 * Mesure le temps d'image et annonce le niveau de qualité à tenir
 * (qualityBudget.ts). Le rendu est à la demande : l'écart entre deux rendus ne
 * dit rien (l'utilisateur peut faire une pause). On mesure donc du rendu au
 * rafraîchissement suivant, que le navigateur retarde quand le GPU est en retard.
 */
export function QualityGovernor({ startLevel, onLevel }: { startLevel: number; onLevel: (level: number) => void }) {
  const [sample] = useState(() => createQualityGovernor(startLevel));
  useFrame(() => {
    const start = performance.now();
    requestAnimationFrame(() => onLevel(sample(performance.now() - start)));
  });
  return null;
}
