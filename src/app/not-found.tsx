import type { Metadata } from 'next';
import { Newsreader, IBM_Plex_Sans } from 'next/font/google';
import './globals.css';
import { RouteFallbackCard } from '@/components/RouteFallbackCard';

const newsreader = Newsreader({
  variable: '--font-newsreader',
  weight: ['500', '600'],
  subsets: ['latin'],
  display: 'swap',
});

const ibmPlexSans = IBM_Plex_Sans({
  variable: '--font-ibm-plex-sans',
  subsets: ['latin'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Page not found — Zenith',
  description: 'The page you requested could not be found.',
};

export default function NotFound() {
  return (
    <div className={`${newsreader.variable} ${ibmPlexSans.variable} font-sans antialiased`}>
      <RouteFallbackCard
        eyebrow="404"
        title="Page not found"
        description="The link you followed may be outdated or moved. Return to your habit ledger to pick up where you left off."
        primaryAction={{ label: 'Return home', href: '/' }}
      />
    </div>
  );
}
