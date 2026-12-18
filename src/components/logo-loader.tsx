/**
 * LOGO LOADER — layar loading dengan logo Warga Ngawi + motion "sensational":
 * - cincin conic-gradient rose berputar (trail kilau)
 * - cincin titik-titik dalam berputar berlawanan arah
 * - logo mengapung + glow merah bernapas + kilau menyapu di atasnya
 * - teks brand gradient bergerak + tiga titik melompat
 * Dipakai di app/loading.tsx (fallback navigasi Next.js, SERVER component) dan
 * menggantikan Spinner besar di semua halaman (loading data).
 *
 * PENTING: file ini TIDAK boleh meng-import module 'use client' (mis. ui.tsx)
 * karena app/loading.tsx dirender di server — className digabung manual.
 */
export default function LogoLoader({ label, className }: { label?: string; className?: string }) {
  return (
    <div
      className={['flex flex-col items-center justify-center gap-5 py-10 select-none', className].filter(Boolean).join(' ')}
      role="status"
      aria-label="Loading"
    >
      {/* logo + cincin */}
      <div className="relative w-28 h-28 md:w-32 md:h-32">
        <div className="wn-loader-ring absolute inset-0 rounded-full" />
        <div className="wn-loader-ring2 absolute inset-[10px] rounded-full" />
        {/* logo mengapung + glow + shimmer */}
        <div className="absolute inset-[18px] rounded-2xl overflow-hidden wn-loader-logo bg-white/10 border border-white/15">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.png" alt="Logo Warga Ngawi" className="w-full h-full object-cover" />
          <div className="wn-loader-shimmer absolute inset-0 pointer-events-none" />
        </div>
      </div>

      {/* brand + dots + label */}
      <div className="text-center">
        <div className="wn-brand-text text-base md:text-lg font-extrabold tracking-widest">WARGA NGAWI</div>
        <div className="flex items-center justify-center gap-1.5 mt-2.5">
          <span className="wn-dot w-2 h-2 rounded-full bg-rose-400" />
          <span className="wn-dot w-2 h-2 rounded-full bg-rose-400" style={{ animationDelay: '0.15s' }} />
          <span className="wn-dot w-2 h-2 rounded-full bg-rose-400" style={{ animationDelay: '0.3s' }} />
        </div>
        {label && <div className="text-[11px] text-zinc-400 mt-2">{label}</div>}
      </div>
    </div>
  )
}
