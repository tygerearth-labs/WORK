'use client'

import { useMemo, useState } from 'react'
import { angka, rupiah, tanggalID, Badge, Button, Card, CardHeader, Icon, Input, cx, useToast } from './ui'

/**
 * REQUEST BUILDER — MINIMAL (flow baru halaman Stock Real Pop Up):
 * isi daftar request datang dari QUICK REQUEST BY SIZE (klik chip ukuran di tabel → popover
 * Adjust QTY) & tombol +REQ. Panel ini CUKUP menampilkan:
 *   1. ADJUSTMENT UKURAN — stepper QTY per ukuran (dikelompokkan per artikel, TANPA tabel)
 *   2. CATATAN — opsional, ikut masuk report
 *   3. REPORT — teks format WhatsApp siap kirim (1 artikel banyak ukuran digabung 1 baris)
 * Tabel daftar request & pencarian artikel BMC dihilangkan dari form ini.
 *
 * variant 'bare' = form polos (di dalam Modal tombol Request melayang) ·
 * variant 'card' = panel utuh Card + header (panel di atas tabel Stock Real).
 */

/** Satu baris request yang dipilih user */
export interface RequestItem {
  id: string // `${artikel}|${ukuran}`
  artikel: string
  kode: string
  ukuran: string
  qty: number
  brand?: string // prinsipal (3SCO, GL, …)
  dept?: string // departemen saja (Kaos Pria, Kaos Wanita, …) — TANPA dept detail
  disc?: string // diskon artikel dari Master Stock (50%, HAPPY PRICE, …)
  hjp?: number
  stokBmc?: number // Stok Akhir KARTU STOCK BMC ukuran ini
  stokReal?: number // stock real fisik pop up ukuran ini
  sisa?: number // BMC − Real (bila artikel ada di KARTU STOCK BMC)
}

/** tanggal hari ini zona Asia/Bangkok (UTC+7) dalam YYYY-MM-DD */
function todayBkk(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)
}

/** Urutan ukuran standar (S M L XL …) — dipakai saat mengurutkan ukuran di tiap artikel */
const SIZE_RANK: Record<string, number> = { XXS: 1, XS: 2, S: 3, 'S-M': 3.5, M: 4, 'L-XL': 5.5, L: 6, XL: 7, XXL: 8, '3XL': 9, XXXL: 9, FR: 20 }
function sizeRank(u: string): number {
  const s = u.toUpperCase()
  if (SIZE_RANK[s] !== undefined) return SIZE_RANK[s]
  if (/^ONE|FREE|ALL|^OS$/.test(s)) return 19
  const n = parseInt(s, 10)
  if (Number.isFinite(n)) return 30 + n
  return 50
}

export default function RequestBuilder({ items, onChange, variant = 'card' }: { items: RequestItem[]; onChange: (items: RequestItem[]) => void; variant?: 'card' | 'bare' }) {
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState(false)
  const { toast } = useToast()

  const setQty = (id: string, qty: number) => {
    onChange(items.map((i) => (i.id === id ? { ...i, qty: Math.max(1, Math.min(999, qty || 1)) } : i)))
  }
  const removeItem = (id: string) => onChange(items.filter((i) => i.id !== id))

  // ---------- daftar dikelompokkan per ARTIKEL — urut stock paling sedikit duluan ----------
  const groups = useMemo(() => {
    const map = new Map<string, RequestItem[]>()
    for (const i of items) {
      const arr = map.get(i.artikel)
      if (arr) arr.push(i)
      else map.set(i.artikel, [i])
    }
    return [...map.entries()]
      // URUTAN: stock PALING SEDIKIT duluan — artikel dengan stok BMC terkecil di atas,
      // ukuran dalam 1 artikel diurut stok BMC naik (kritis di kiri), seri ikut urutan size
      .map(([artikel, list]) => ({
        artikel,
        list: [...list].sort(
          (a, b) =>
            (a.stokBmc ?? 9999) - (b.stokBmc ?? 9999) ||
            sizeRank(a.ukuran) - sizeRank(b.ukuran) ||
            a.ukuran.localeCompare(b.ukuran),
        ),
      }))
      .sort(
        (a, b) =>
          Math.min(...a.list.map((i) => i.stokBmc ?? 9999)) - Math.min(...b.list.map((i) => i.stokBmc ?? 9999)) ||
          (a.list[0]?.kode || a.artikel).localeCompare(b.list[0]?.kode || b.artikel) ||
          a.artikel.localeCompare(b.artikel),
      )
  }, [items])

  // ---------- teks report request (format WhatsApp) — DIPERSINGKAT ----------
  // 1 artikel dengan banyak ukuran digabung SATU BARIS per artikel dengan QTY per ukuran
  // (contoh: 1. *101012625HJ* — S:2 · M:1 · L:3). Urutan mengikuti panel Adjustment Ukuran.
  const totalPcs = items.reduce((s, i) => s + i.qty, 0)
  const nArtikel = new Set(items.map((i) => i.artikel)).size
  const text = useMemo(() => {
    const lines: string[] = []
    lines.push('*REQUEST PRODUK — WARGA NGAWI*')
    lines.push(`Tanggal: ${tanggalID(todayBkk())}`)
    lines.push('--------------------------------')
    groups.forEach((g, n) => {
      const first = g.list[0]
      lines.push(`${n + 1}. *${first.kode}* — ${g.list.map((i) => `${i.ukuran}:${i.qty}`).join(' · ')}`)
      const info: string[] = []
      if (first.dept) info.push(first.dept)
      if (first.disc) info.push(`disc ${first.disc}`)
      if (first.hjp) info.push(rupiah(first.hjp))
      // patokan request = SISA STOCK BMC − STOCK REAL (sama dgn hero popover Adjust QTY) —
      // fisik di pop up mengurangi kebutuhan request, jadi report ikut menampilkan patokan itu
      const patokanTxt = g.list
        .filter((i) => typeof i.stokBmc === 'number')
        .map((i) => `${i.ukuran}:${Math.max(0, (i.stokBmc || 0) - (i.stokReal || 0))}`)
        .join(' · ')
      if (patokanTxt) info.push(`patokan (BMC−real) ${patokanTxt}`)
      if (info.length) lines.push(`   ${info.join(' · ')}`)
    })
    lines.push('--------------------------------')
    lines.push(`TOTAL ${groups.length} artikel · ${angka(totalPcs)} pcs`)
    if (note.trim()) lines.push(`Catatan: ${note.trim()}`)
    return lines.join('\n')
  }, [groups, note, totalPcs])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      toast('Teks request dikopi — tinggal paste ke WhatsApp', 'ok')
    } catch {
      toast('Gagal mengopi — coba lagi', 'err')
    }
    setTimeout(() => setCopied(false), 2000)
  }

  const sendWa = () => {
    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank')
  }

  // form isi request — dipakai variant 'card' (dibungkus Card) & 'bare' (dibungkus Modal)
  const form = (
    <div className="p-4 space-y-4">
      {/* ---------- 1. ADJUSTMENT UKURAN (tanpa tabel — chip per ukuran + stepper QTY) ---------- */}
      {items.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-4 text-xs text-zinc-400 text-center">
          Belum ada barang di daftar request — <b className="text-zinc-200">klik chip ukuran</b> di tabel Stock Real (popover Adjust QTY muncul) atau tombol <b className="text-zinc-200">+REQ</b> untuk semua ukuran BMC sekaligus.
        </div>
      ) : (
        <div className="rounded-xl border border-white/10 overflow-hidden">
          <div className="px-3 py-2 bg-white/5 text-[11px] font-bold uppercase tracking-wide text-zinc-300 border-b divider-glass flex items-center justify-between gap-2 flex-wrap">
            <span>Adjustment Ukuran</span>
            <span className="text-[10px] font-semibold text-zinc-400 normal-case tabular-nums">{nArtikel} artikel · {items.length} ukuran · {angka(totalPcs)} pcs</span>
          </div>
          <div className="divide-y divide-white/8">
            {groups.map((g) => {
              const f = g.list[0]
              return (
                <div key={g.artikel} className="px-3 py-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="font-mono text-xs font-bold text-zinc-100">{f.kode}</div>
                    <div className="flex items-center gap-1 min-w-0">
                      <span className="text-[10px] text-zinc-500 truncate max-w-[180px]">{[f.brand, f.dept].filter(Boolean).join(' · ') || 'tidak ada di Master'}</span>
                      {f.disc ? (
                        <span title={`Diskon ${f.disc} diambil dari Master Stock`} className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-amber-200 whitespace-nowrap">
                          disc {f.disc}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {g.list.map((i) => (
                      <div key={i.id} className="flex items-center gap-1 rounded-lg border border-white/12 bg-white/5 pl-2 pr-1 py-1" title={`Patokan request = Sisa Stock BMC (${angka(i.stokBmc ?? 0)}) − Stock Real (${angka(i.stokReal ?? 0)}) = ${Math.max(0, i.sisa ?? 0)}`}>
                        <span className="text-[11px] font-bold text-zinc-100">{i.ukuran}</span>
                        {typeof i.sisa === 'number' && (
                          <span className="text-[9px] font-bold text-emerald-300 tabular-nums whitespace-nowrap" title="Patokan request = Sisa Stock BMC − Stock Real (fisik pop up mengurangi kebutuhan request)">
                            sisa {Math.max(0, i.sisa)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setQty(i.id, i.qty - 1)}
                          className="w-6 h-6 rounded-md bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10"
                          aria-label={`Kurangi QTY ${i.kode} ${i.ukuran}`}
                        >
                          <Icon name="minus" className="w-3 h-3" />
                        </button>
                        <Input
                          type="number"
                          value={i.qty}
                          min={1}
                          onChange={(e) => setQty(i.id, parseInt(e.target.value, 10))}
                          className="w-14 text-center qty-input tabular-nums"
                          aria-label={`QTY ${i.kode} ${i.ukuran}`}
                        />
                        <button
                          type="button"
                          onClick={() => setQty(i.id, i.qty + 1)}
                          className="w-6 h-6 rounded-md bg-white/5 border border-white/10 flex items-center justify-center text-zinc-300 hover:bg-white/10"
                          aria-label={`Tambah QTY ${i.kode} ${i.ukuran}`}
                        >
                          <Icon name="plus" className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeItem(i.id)}
                          className="w-6 h-6 rounded-md bg-rose-500/10 border border-rose-400/30 flex items-center justify-center text-rose-300 hover:bg-rose-500/20 ml-0.5"
                          aria-label={`Hapus ${i.kode} ukuran ${i.ukuran} dari daftar request`}
                        >
                          <Icon name="trash" className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ---------- 2. CATATAN ---------- */}
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        placeholder="Catatan (opsional) — contoh: tolong kirim sebelum event akhir bulan"
        className="glass-input px-3 py-2 text-sm w-full resize-y"
      />

      {/* ---------- 3. REPORT siap kirim ---------- */}
      <div className="min-w-0">
        <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-1.5">Report siap kirim (format WhatsApp — 1 artikel banyak ukuran digabung 1 baris)</div>
        <pre className={cx('whitespace-pre-wrap break-words rounded-xl border border-white/10 bg-black/30 p-3 text-[11px] leading-relaxed text-zinc-200 max-h-64 overflow-y-auto scrollbar-thin font-mono', items.length === 0 && 'opacity-50')}>{text}</pre>
      </div>

      {/* aksi */}
      <div className="flex flex-wrap gap-2">
        <Button variant="success" size="sm" onClick={sendWa} disabled={items.length === 0}>
          <Icon name="out" className="w-4 h-4" /> Kirim WhatsApp
        </Button>
        <Button variant="secondary" size="sm" onClick={copy} disabled={items.length === 0}>
          <Icon name={copied ? 'check' : 'out'} className="w-4 h-4" /> Copy Teks
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange([])
            setNote('')
          }}
          disabled={items.length === 0 && !note}
        >
          <Icon name="trash" className="w-4 h-4" /> Kosongkan
        </Button>
      </div>
    </div>
  )

  // bare = form polos (di dalam Modal); card = panel utuh dengan header + badge jumlah item
  if (variant === 'bare') return form
  return (
    <Card>
      <CardHeader
        title="Buat Request Produk"
        desc="Atur QTY per ukuran di panel Adjustment Ukuran, tulis catatan bila perlu, lalu kirim report via WhatsApp. Barang masuk daftar lewat chip ukuran di tabel Stock Real (popover Adjust QTY) atau tombol +REQ."
        right={
          items.length > 0 ? (
            <Badge tone="red">
              {nArtikel} artikel · {angka(totalPcs)} pcs
            </Badge>
          ) : undefined
        }
      />
      {form}
    </Card>
  )
}
