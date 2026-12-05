import type { Metadata } from 'next';
import './globals.css';
import './hud.css';

export const metadata: Metadata = {
  title: 'Mega Cruise',
  description: 'Isometric cruise-ship SimTower management game',
  icons: { icon: '/hud/logo.svg' },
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
