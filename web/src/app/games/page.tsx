import type { Metadata } from 'next';
import { MyGames } from '@/components/MyGames';

export const metadata: Metadata = { title: 'My Games: SpawnEngine' };

export default function GamesPage() {
  return <MyGames />;
}
