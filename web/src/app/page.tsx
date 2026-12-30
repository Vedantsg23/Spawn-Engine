'use client';

import { AnimatePresence } from 'framer-motion';
import { LandingHero } from '@/components/LandingHero';
import { StudioWorkspace } from '@/components/StudioWorkspace';
import { useStudioStore } from '@/lib/store';

export default function Home() {
  const started = useStudioStore((state) => state.started);
  return <AnimatePresence mode="wait">{started ? <StudioWorkspace key="studio" /> : <LandingHero key="landing" />}</AnimatePresence>;
}
