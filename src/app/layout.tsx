import type { Metadata, Viewport } from 'next'
import './globals.css'
import { ToastProvider } from '@/components/ui'
import { NotifyProvider } from '@/components/notify'
import { PwaProvider } from '@/components/pwa'
import AppShell from '@/components/shell'

export const metadata: Metadata = {
  title: 'Warga Ngawi — Stock, Penjualan & Report',
  description: 'Aplikasi manajemen stock, penjualan & laporan Warga Ngawi: scan barcode, import penjualan harian, target bulanan, dan laporan.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.png', sizes: '64x64', type: 'image/png' },
      { url: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Warga Ngawi',
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0a0d1a',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <body>
        <div className="app-bg" aria-hidden="true" />
        <ToastProvider>
          <PwaProvider>
            <NotifyProvider>
              <AppShell>{children}</AppShell>
            </NotifyProvider>
          </PwaProvider>
        </ToastProvider>
      </body>
    </html>
  )
}
