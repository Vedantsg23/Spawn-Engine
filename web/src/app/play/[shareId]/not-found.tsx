import Link from 'next/link';
import { Wordmark } from '@/components/Logo';

export default function NotShared() {
  return (
    <main className="grid h-dvh place-items-center p-6 text-center">
      <div className="flex max-w-sm flex-col items-center gap-4">
        <Wordmark />
        <h1 className="text-2xl font-medium">This game is not shared</h1>
        <p className="text-[15px] leading-relaxed text-soft">The link is wrong, or its owner stopped sharing it.</p>
        <Link href="/" className="rounded-lg border border-line px-4 py-2 text-sm font-medium transition-colors hover:bg-white/[0.08]">
          Go to SpawnEngine
        </Link>
      </div>
    </main>
  );
}
