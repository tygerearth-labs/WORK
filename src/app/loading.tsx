import LogoLoader from '@/components/logo-loader'

/**
 * LOADING PAGE (fallback navigasi Next.js) — logo Warga Ngawi dengan
 * motion sensational: cincin conic berputar, glow bernapas, shimmer,
 * brand gradient & dots. Berlaku untuk semua route tanpa loading.tsx sendiri.
 */
export default function Loading() {
  return (
    <div className="min-h-[55vh] flex items-center justify-center">
      <LogoLoader label="Menyiapkan halaman…" />
    </div>
  )
}
