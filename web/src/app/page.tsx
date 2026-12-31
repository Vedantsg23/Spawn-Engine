'use client';

import { AnimatePresence } from 'framer-motion';
import { useEffect } from 'react';
import { LandingHero } from '@/components/LandingHero';
import { StudioWorkspace } from '@/components/StudioWorkspace';
import { refreshAccount } from '@/lib/account';
import { useStudioStore } from '@/lib/store';

export default function Home() {
  const started = useStudioStore((state) => state.started);
  useEffect(() => {
    void refreshAccount();
  }, []);
  return <AnimatePresence mode="wait">{started ? <StudioWorkspace key="studio" /> : <LandingHero key="landing" />}</AnimatePresence>;
}
