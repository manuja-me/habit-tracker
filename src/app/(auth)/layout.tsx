import { Newsreader, IBM_Plex_Sans } from 'next/font/google';
import '../globals.css';
import { ThemeProvider } from '@/lib/theme';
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

export const metadata = sharedMetadata;
export const viewport = sharedViewport;

export default function AuthRootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${newsreader.variable} ${ibmPlexSans.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-main text-main font-sans">
        <div id="app-shell" className="min-h-full flex flex-1 flex-col">
          <a href="#main-content" className="skip-link">
            Skip to main content
          </a>
          <ThemeProvider>{children}</ThemeProvider>
        </div>
        <div id="modal-root" />
      </body>
    </html>
  );
}
