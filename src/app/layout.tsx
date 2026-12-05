import type { Metadata, Viewport } from 'next';
import './globals.css';
import './hud.css';

export const metadata: Metadata = {
  title: 'Mega Cruise',
  description: 'Isometric cruise-ship SimTower management game',
  icons: { icon: '/hud/logo.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#09131f',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
