import type { Metadata, Viewport } from 'next';
import { MotionProvider } from '@/components/motion';
import { Opening } from '@/components/Opening';
import launch from '@/lib/launch-screens.json';
import './globals.css';

// ?v= makes phones and browsers fetch the icon again after it changes.
const ICON_V = '2';

export const metadata: Metadata = {
  title: { default: 'Rohit Kumar SEO Outreach', template: '%s · Rohit Kumar SEO Outreach' },
  description: 'Private outreach tracking dashboard for Rohit Kumar SEO.',
  robots: { index: false, follow: false, nocache: true },
  icons: { icon: `/favicon.svg?v=${ICON_V}`, apple: `/apple-touch-icon.png?v=${ICON_V}` },
  manifest: `/manifest.webmanifest?v=${ICON_V}`,
  appleWebApp: {
    capable: true,
    title: 'Outreach',
    statusBarStyle: 'black-translucent', // the midnight top bar runs up behind the clock
    startupImage: launch.phones.map(([w, h, dpr]) => ({
      url: `/splash/${w}x${h}@${dpr}.png?v=${ICON_V}`,
      media: `(device-width: ${w}px) and (device-height: ${h}px) and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)`,
    })),
  },
  // iPhones only show the launch pictures above with this older name, which Next.js no longer writes itself.
  other: { 'apple-mobile-web-app-capable': 'yes' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#0b1020', viewportFit: 'cover' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen">
        <Opening />
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
