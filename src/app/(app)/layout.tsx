import { connection } from 'next/server';
import { headers } from 'next/headers';
import { Newsreader, IBM_Plex_Sans, IBM_Plex_Mono } from 'next/font/google';
import '../globals.css';
import { ThemeProvider } from '@/lib/theme';
import { LiveAnnouncerProvider } from '@/components/ui/LiveAnnouncer';
import { ServiceWorkerRegister } from '@/components/ServiceWorkerRegister';
import { themeInitScript } from '@/lib/theme-init';
import { sharedMetadata, sharedViewport } from '../layout-metadata';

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

const ibmPlexMono = IBM_Plex_Mono({
  variable: '--font-ibm-plex-mono',
  weight: ['400', '500'],
  subsets: ['latin'],
  display: 'swap',
  preload: false,
});

export const metadata = sharedMetadata;
export const viewport = sharedViewport;

export default async function AppRootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  await connection();
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  return (
    <html
      lang="en"
      className={`${newsreader.variable} ${ibmPlexSans.variable} ${ibmPlexMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-main text-main font-sans">
        <LiveAnnouncerProvider>
          <div id="app-shell" className="min-h-full flex flex-1 flex-col">
            <a href="#main-content" className="skip-link">
              Skip to main content
            </a>
            <ThemeProvider>
              <ServiceWorkerRegister />
              {children}
            </ThemeProvider>
          </div>
          <div id="modal-root" />
        </LiveAnnouncerProvider>
      </body>
    </html>
  );
}
