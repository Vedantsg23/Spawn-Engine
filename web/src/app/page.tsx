'use client';

import { AnimatePresence } from 'framer-motion';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { LandingHero } from '@/components/LandingHero';
import { StudioWorkspace } from '@/components/StudioWorkspace';
import { refreshAccount } from '@/lib/account';
import { useStudioStore } from '@/lib/store';
import { openGame } from '@/lib/studio-client';

export default function Page() {
  return (
    <Suspense>
      <Home />
    </Suspense>
  );
}

function Home() {
  const started = useStudioStore((state) => state.started);
  // Only read when the page opens. After that the address follows the studio.
  const [gameId] = useState(useSearchParams().get('game'));
  const [ready, setReady] = useState(gameId === null);
  useEffect(() => {
    void refreshAccount();
    if (gameId) void openGame(gameId);
    setReady(true);
  }, [gameId]);
  if (!ready) return null;
  return <AnimatePresence mode="wait">{started ? <StudioWorkspace key="studio" /> : <LandingHero key="landing" />}</AnimatePresence>;
}
