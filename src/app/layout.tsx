import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import { headers } from 'next/headers';
import { Newsreader, IBM_Plex_Sans, IBM_Plex_Mono } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '../lib/theme';
import { ServiceWorkerRegister } from '../components/ServiceWorkerRegister';

const newsreader = Newsreader({
  variable: '--font-newsreader',
  subsets: ['latin'],
  display: 'swap',
  axes: ['opsz'],
});

const ibmPlexSans = IBM_Plex_Sans({
  variable: '--font-ibm-plex-sans',
  subsets: ['latin'],
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  variable: '--font-ibm-plex-mono',
  weight: ['400', '500', '600'],
  subsets: ['latin'],
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Zenith: Daily Habit Ledger',
  description: 'Quiet personal habit tracker, daily planner, and project ledger.',
  applicationName: 'Zenith',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Zenith',
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon.png', type: 'image/png', sizes: '512x512' },
      { url: '/favicon.svg', type: 'image/svg+xml' },
    ],
    apple: [{ url: '/apple-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F5F2EB' },
    { media: '(prefers-color-scheme: dark)', color: '#161513' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

const themeInitScript = `
(function() {
  try {
    var t = localStorage.getItem('zenith_theme_v2') || localStorage.getItem('zenith_theme_v1');
    var theme;
    if (t === 'light' || t === 'gruvbox-light') theme = 'light';
    else if (t === 'dark' || t === 'gruvbox-dark' || t === 'oled') theme = 'dark';
    else theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);

    var a = localStorage.getItem('zenith_accent_v1');
    var map = {
      terracotta: 'terracotta', orange: 'terracotta',
      forest: 'forest', green: 'forest', aqua: 'forest',
      ochre: 'ochre', yellow: 'ochre',
      slate: 'slate', blue: 'slate',
      plum: 'plum'
    };
    document.documentElement.setAttribute('data-accent', map[a] || 'terracotta');
  } catch (e) {}
})();
`;

export default async function RootLayout({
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
      </body>
    </html>
  );
}
