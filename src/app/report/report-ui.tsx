'use client'

import { angka, cx, fitValueCls, rupiah, Badge } from '@/components/ui'

export const BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']

export function todayBangkokClient(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

export function num(s: string): number {
  const v = Number(String(s).replace(/[^\d]/g, ''))
  return isNaN(v) || v < 0 ? 0 : Math.round(v)
}

/** seperti num tapi boleh minus (untuk total modal manual). Minus hanya di depan; titik/koma pemisah ribuan diabaikan. */
export function numSigned(s: string): number {
  const t = String(s ?? '').trim()
  const neg = t.startsWith('-')
  const v = Number(t.replace(/[^\d]/g, ''))
  if (isNaN(v)) return 0
  return neg ? -Math.round(v) : Math.round(v)
}

/** sel kecil: abu-abu saat 0, tebal saat ada nilai */
export function Money({ v, bold }: { v: number; bold?: boolean }) {
  return <span className={cx('whitespace-nowrap', v === 0 ? 'text-zinc-300' : cx('text-zinc-100', bold && 'font-bold'))}>{rupiah(v)}</span>
}
export function Qty({ v, bold }: { v: number; bold?: boolean }) {
  return <span className={cx('whitespace-nowrap', v === 0 ? 'text-zinc-300' : cx('text-zinc-100', bold && 'font-bold'))}>{angka(v)}</span>
}

/** kolom KET: CLOP (hijau) / MINUS (merah) / LEBIH (amber) / MANUAL (abu) */
export function KetBadge({ diff, manual }: { diff: number; manual?: boolean }) {
  if (manual) return <Badge tone="zinc">MANUAL</Badge>
  if (diff === 0) return <Badge tone="green">CLOP</Badge>
  if (diff < 0) return <Badge tone="red">MINUS</Badge>
  return <Badge tone="amber">LEBIH</Badge>
}

export function StatCardMini({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'red' | 'green' | 'amber' | 'blue' }) {
  return (
    <div className="bg-white/8 rounded-2xl border border-white/12 shadow-sm p-4 min-w-0">
      <div className="text-xs font-medium text-zinc-400">{label}</div>
      <div className={cx(
        'mt-1 font-extrabold tracking-tight leading-tight break-words',
        fitValueCls(value),
        tone === 'red' && 'text-rose-400',
        tone === 'green' && 'text-emerald-400',
        tone === 'amber' && 'text-amber-300',
        tone === 'blue' && 'text-sky-300',
        !tone && 'text-white',
      )}>
        {value}
      </div>
      {sub && <div className="text-[11px] text-zinc-400 mt-1">{sub}</div>}
    </div>
  )
}
