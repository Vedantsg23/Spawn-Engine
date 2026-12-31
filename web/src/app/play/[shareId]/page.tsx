import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { SharedGame } from '@/components/SharedGame';
import { getSharedTitle } from '@/lib/saved-games';

interface Props {
  params: Promise<{ shareId: string }>;
}

const findTitle = cache(getSharedTitle);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const title = await findTitle((await params).shareId);
  const description = 'A 3D browser game made with SpawnEngine. No account or download needed.';
  return {
    title: title ? `Play ${title}` : 'Game not found',
    description,
    openGraph: { title: title ? `Play ${title}` : undefined, description, images: ['/og.jpg'] },
    // Only for people who were given the link.
    robots: { index: false },
  };
}

/** A shared game. Needs no account, and offers no way to change the game or to build. */
export default async function PlayPage({ params }: Props) {
  const { shareId } = await params;
  const title = await findTitle(shareId);
  if (title === null) notFound();
  return <SharedGame shareId={shareId} title={title} />;
}
