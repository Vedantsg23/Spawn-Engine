import { GeistMono } from 'geist/font/mono';
import { GeistPixelSquare } from 'geist/font/pixel';
import { GeistSans } from 'geist/font/sans';
import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { appUrl } from '@/lib/settings';
import './globals.css';

export async function generateMetadata(): Promise<Metadata> {
  // The public address is known when the server runs, not when it is built.
  await connection();
  return {
    metadataBase: new URL(appUrl()),
    title: 'SpawnEngine: describe a game, watch it spawn',
    description:
      'Describe a 3D browser game in chat. An AI agent writes it on a small Three.js engine and serves it as a live, playable preview.',
    openGraph: { images: ['/og.jpg'] },
  };
}

export const viewport: Viewport = { themeColor: '#0B0D10', colorScheme: 'dark' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable} ${GeistPixelSquare.variable}`}>
      <body>{children}</body>
    </html>
  );
}
