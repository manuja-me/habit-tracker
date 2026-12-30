import type { Metadata, Viewport } from 'next';

export const sharedMetadata: Metadata = {
  title: {
    default: 'Zenith: Daily Habit Ledger',
    template: '%s | Zenith',
  },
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

export const sharedViewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F5F2EB' },
    { media: '(prefers-color-scheme: dark)', color: '#161513' },
  ],
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};
