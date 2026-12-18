'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, angka, jam, tanggalID, Badge, Button, Card, CardHeader, EmptyState, Icon, Input, Modal, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { HistEntry, HistoryResponse, SizeRow } from '@/lib/types'

/**
 * HISTORY STOCK — SIMPLE: satu tabel ringkasan PER ARTIKEL per hari.
 * Kolom: Masuk Real | Keluar (SJ/retur) | Penjualan | Net — 3 kategori digabung jadi kolom,
 * bukan daftar panjang per kejadian. Shipment/SJ yang masih DIKIRIM tampil ringkas
 * di seksi "Menunggu Diterima" (tombol Tandai Diterima tetap ada).
 */

interface SizePickCtx {
  artikel: string
  sizeCode?: string
  sizes: SizeRow[]
}

export default function HistoryPage() {
  const [date, setDate] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date()))
  const [q, setQ] = useState('')
  const [data, setData] = useState<HistoryResponse | null>(null)
  const [loading, setLoading] = useState(true)

  // form shipment
  const [formOpen, setFormOpen] = useState(false)
  const [fBarcode, setFBarcode] = useState('')
  const [fQty, setFQty] = useState('1')
  const [fNote, setFNote] = useState('')
  const [sizePick, setSizePick] = useState<SizePickCtx | null>(null)
  const [saving, setSaving] = useState(false)
  const fBarcodeRef = useRef<HTMLInputElement>(null)

  const { toast } = useToast()

  const load = useCallback((silent = false) => {
    if (!silent) setLoading(true)
    const sp = new URLSearchParams({ date, q })
    api<HistoryResponse>(`/api/history?${sp}`)
      .then(setData)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [date, q, toast])

  useEffect(load, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  const markReceived = useCallback(async (id: string) => {
    try {
      await api('/api/history', { method: 'PATCH', body: JSON.stringify({ id, status: 'DITERIMA' }) })
      toast('Barang ditandai DITERIMA — masuk ke Stock Real Pop Up', 'ok')
      load(true)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }, [toast, load])

  const removeEntry = useCallback(async (id: string) => {
    try {
      await api(`/api/history?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
      toast('Entri dihapus', 'ok')
      load(true)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }, [toast, load])

  const submitShipment = useCallback(async (sizeCode?: string) => {
    setSaving(true)
    try {
      const body: Record<string, unknown> = { barcode: fBarcode.trim(), qty: Math.max(1, Number(fQty) || 1), note: fNote.trim() }
      if (sizeCode) body.sizeCode = sizeCode
      await api('/api/history', { method: 'POST', body: JSON.stringify(body) })
      toast('Barang dicatat DIKIRIM — belum masuk stock real. Klik "Tandai Diterima" saat barang tiba.', 'ok')
      setFormOpen(false)
      setFBarcode('')
      setFQty('1')
      setFNote('')
      setSizePick(null)
      load(true)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const parsed = (e as { payload?: { needSize?: boolean; artikel?: string; sizeCode?: string; sizes?: SizeRow[]; message?: string } }).payload
      if (parsed?.needSize && parsed.sizes) {
        setSizePick({ artikel: parsed.artikel || fBarcode.slice(0, 9), sizeCode: parsed.sizeCode, sizes: parsed.sizes })
      } else {
        toast(msg, 'err')
      }
    } finally {
      setSaving(false)
    }
  }, [fBarcode, fQty, fNote, load, toast])

  const rows = data?.perArtikel || []
  const pending = data?.pending || []
  const s = data?.summary
  const p = data?.patokan
  const tot = rows.reduce((a, r) => ({ masuk: a.masuk + r.masuk, keluar: a.keluar + r.keluar, jual: a.jual + r.jual, net: a.net + r.net }), { masuk: 0, keluar: 0, jual: 0, net: 0 })
  const netCls = !s ? 'text-zinc-300' : s.netQty > 0 ? 'text-emerald-300' : s.netQty < 0 ? 'text-rose-300' : 'text-zinc-300'

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg md:text-xl font-extrabold text-white">History Stock</h1>
          <p className="text-xs text-zinc-400 mt-0.5">
            Riwayat pergerakan barang: apa yang <b className="text-emerald-300">masuk</b>, <b className="text-amber-300">keluar</b> (surat jalan/retur — bukan penjualan), dan <b className="text-rose-300">terjual</b> — per hari &amp; per artikel.
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="secondary" size="sm" onClick={() => load(true)}>
            <Icon name="refresh" className="w-4 h-4" /> <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button size="sm" onClick={() => { setFormOpen(true); setTimeout(() => fBarcodeRef.current?.focus(), 100) }}>
            <Icon name="plus" className="w-4 h-4" /> Barang Dikirim
          </Button>
        </div>
      </div>

      {/* filter — cuma tanggal + cari */}
      <Card className="p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs font-semibold text-zinc-300 block mb-1">Tanggal</label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="flex-1 min-w-[160px]">
          <label className="text-xs font-semibold text-zinc-300 block mb-1">Cari artikel</label>
          <Input placeholder="artikel / keterangan…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </Card>

      {/* total hari itu */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Barang Masuk</div>
          <div className="text-xl font-extrabold text-emerald-300 mt-1">{s ? `${angka(s.masukQty)} pcs` : '-'}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">pada tanggal terpilih</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Barang Keluar (SJ &amp; Retur)</div>
          <div className="text-xl font-extrabold text-amber-300 mt-1">{s ? `${angka(s.keluarQty)} pcs` : '-'}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">bukan penjualan</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Terjual</div>
          <div className="text-xl font-extrabold text-rose-300 mt-1">{s ? `${angka(s.jualQty)} pcs` : '-'}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">dari import Excel penjualan</div>
        </Card>
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400">Perubahan Stock</div>
          <div className={cx('text-xl font-extrabold mt-1', netCls)}>{s ? `${s.netQty >= 0 ? '+' : '−'}${angka(Math.abs(s.netQty))} pcs` : '-'}</div>
          <div className="text-[10px] text-zinc-500 mt-0.5">masuk − keluar − terjual</div>
        </Card>
      </div>

      {/* PATOKAN stock real sejak awal — angka total yang sama dengan halaman Stock Real */}
      {p && (
        <Card className="p-4">
          <div className="text-[10px] uppercase font-bold text-zinc-400 mb-2">Total Sejak Awal — patokan (angka yang sama dengan halaman Stock Real)</div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm font-semibold">
            <div><span className="text-zinc-400">Total Masuk:</span> <span className="text-emerald-300 font-extrabold">{angka(p.masuk)} pcs</span></div>
            <div><span className="text-zinc-400">Total Keluar:</span> <span className="text-amber-300 font-extrabold">{angka(p.keluar)} pcs</span></div>
            <div><span className="text-zinc-400">Total Terjual:</span> <span className="text-rose-300 font-extrabold">{angka(p.terjual)} pcs</span></div>
            <div><span className="text-zinc-400">Sisa Sekarang:</span> <span className="text-sky-300 font-extrabold">{angka(p.sisa)} pcs</span></div>
          </div>
          <p className="text-[11px] text-zinc-500 mt-2">
            Selalu cocok: <b>Total Masuk − Total Keluar − Total Terjual = Sisa Sekarang</b> ({angka(p.masuk)} − {angka(p.keluar)} − {angka(p.terjual)} = {angka(p.sisa)}).
            Kartu &amp; tabel di bawah hanya pergerakan PADA TANGGAL TERPILIH — bukan total.
          </p>
        </Card>
      )}

      {/* timeline 14 hari terakhir — klik baris untuk membuka tanggal itu */}
      {data && data.recent.length > 0 && (
        <Card>
          <CardHeader title="Riwayat 14 Hari Terakhir" desc="klik baris untuk melihat rincian tanggal itu" />
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-[560px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold">Tanggal</th>
                  <th className="px-2 py-2 font-semibold text-right">Masuk</th>
                  <th className="px-2 py-2 font-semibold text-right">Keluar</th>
                  <th className="px-2 py-2 font-semibold text-right">Terjual</th>
                  <th className="px-2 py-2 font-semibold text-right">Perubahan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {data.recent.map((d) => (
                  <tr
                    key={d.date}
                    onClick={() => setDate(d.date)}
                    className={cx('cursor-pointer transition-colors hover:bg-white/8', d.date === date && 'bg-rose-500/10')}
                  >
                    <td className="px-4 py-2 font-semibold text-zinc-100 whitespace-nowrap">
                      {tanggalID(d.date)}
                      {d.date === date && <span className="ml-2 text-[10px] font-bold text-rose-300">← sedang dilihat</span>}
                    </td>
                    <td className={cx('px-2 py-2 text-right font-bold tabular-nums', d.masuk > 0 ? 'text-emerald-300' : 'text-zinc-600')}>{d.masuk > 0 ? `+${angka(d.masuk)}` : '0'}</td>
                    <td className={cx('px-2 py-2 text-right font-bold tabular-nums', d.keluar > 0 ? 'text-amber-300' : 'text-zinc-600')}>{d.keluar > 0 ? `−${angka(d.keluar)}` : '0'}</td>
                    <td className={cx('px-2 py-2 text-right font-bold tabular-nums', d.jual > 0 ? 'text-rose-300' : 'text-zinc-600')}>{d.jual > 0 ? `−${angka(d.jual)}` : '0'}</td>
                    <td className={cx('px-2 py-2 text-right font-extrabold tabular-nums', d.net > 0 ? 'text-emerald-300' : d.net < 0 ? 'text-rose-300' : 'text-zinc-600')}>
                      {d.net > 0 ? `+${angka(d.net)}` : d.net < 0 ? `−${angka(-d.net)}` : '0'}
                    </td>
                  </tr>
                ))}
                {data.unrecordedMasuk && (
                  <tr className="text-[11px] text-zinc-400">
                    <td colSpan={5} className="px-4 py-2 leading-relaxed">
                      ± <b className="text-emerald-300">{angka(data.unrecordedMasuk.qty)} pcs</b> masuk sebelum{' '}
                      <b className="text-zinc-200">{tanggalID(data.unrecordedMasuk.beforeDate)}</b> — tidak tersimpan per
                      tanggal (log scan hanya menyimpan entri terbaru), sudah termasuk dalam <b>Total Masuk</b> di strip
                      patokan.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* menunggu diterima — ringkas, hanya kalau ada */}
      {pending.length > 0 && (
        <Card>
          <CardHeader title={`Menunggu Diterima (${pending.length})`} desc="masih dalam perjalanan — klik Diterima saat barang tiba" />
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-[560px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold">Jenis</th>
                  <th className="px-2 py-2 font-semibold">Artikel</th>
                  <th className="px-2 py-2 font-semibold text-center">Size</th>
                  <th className="px-2 py-2 font-semibold text-right">Qty</th>
                  <th className="px-2 py-2 font-semibold hidden sm:table-cell">Dikirim</th>
                  <th className="px-2 py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {pending.map((h: HistEntry) => (
                  <tr key={h.id} className="hover:bg-white/5 bg-amber-500/[0.04]">
                    <td className="px-4 py-2"><Badge tone={h.type === 'MASUK' ? 'green' : 'amber'}>{h.type === 'MASUK' ? 'MASUK' : 'KELUAR'}</Badge></td>
                    <td className="px-2 py-2 font-mono font-semibold text-zinc-100 whitespace-nowrap" title={h.ref || ''}>{h.artikel}</td>
                    <td className="px-2 py-2 text-center"><Badge tone="red">{h.sizeLabel || '-'}</Badge></td>
                    <td className="px-2 py-2 text-right font-extrabold text-zinc-100">{angka(h.qty)}</td>
                    <td className="px-2 py-2 text-[11px] text-zinc-400 whitespace-nowrap hidden sm:table-cell">{tanggalID(h.date)} · {jam(h.ts)}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">
                      <Button size="sm" variant="primary" onClick={() => markReceived(h.id)}>
                        <Icon name="check" className="w-3.5 h-3.5" /> Diterima
                      </Button>
                      {(h.reason === 'SHIPMENT' || h.reason === 'MANUAL') && (
                        <button
                          className="text-zinc-400 hover:text-rose-400 p-1.5 ml-1"
                          title="Hapus entri (belum masuk stock real)"
                          onClick={() => removeEntry(h.id)}
                        >
                          <Icon name="x" className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* tabel ringkasan per artikel */}
      <Card>
        <CardHeader
          title={`Rincian Per Artikel — ${tanggalID(date)}`}
          desc="pergerakan pada tanggal ini saja · Perubahan = masuk − keluar − terjual"
        />
        {loading ? (
          <LogoLoader label="Memuat history…" />
        ) : rows.length === 0 ? (
          <EmptyState
            title="Belum ada pergerakan pada tanggal ini"
            desc="Scan barang (masuk), catat retur di halaman Stock Keluar, atau upload Excel penjualan — semua otomatis masuk ringkasan ini."
          />
        ) : (
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold">Artikel</th>
                  <th className="px-2 py-2 font-semibold text-right">Masuk</th>
                  <th className="px-2 py-2 font-semibold text-right">Keluar</th>
                  <th className="px-2 py-2 font-semibold text-right">Terjual</th>
                  <th className="px-2 py-2 font-semibold text-right">Perubahan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {rows.map((r) => (
                  <tr key={r.artikel} className="hover:bg-white/5">
                    <td className="px-4 py-2">
                      <span className="font-mono font-bold text-zinc-100">{r.artikel}</span>
                      {r.deptDetail && <span className="block text-[10px] text-zinc-500 max-w-[260px] truncate" title={r.deptDetail}>{r.deptDetail}</span>}
                    </td>
                    <td className={cx('px-2 py-2 text-right font-bold tabular-nums', r.masuk > 0 ? 'text-emerald-300' : 'text-zinc-600')}>{r.masuk > 0 ? `+${angka(r.masuk)}` : '0'}</td>
                    <td className={cx('px-2 py-2 text-right font-bold tabular-nums', r.keluar > 0 ? 'text-amber-300' : 'text-zinc-600')}>{r.keluar > 0 ? `−${angka(r.keluar)}` : '0'}</td>
                    <td className={cx('px-2 py-2 text-right font-bold tabular-nums', r.jual > 0 ? 'text-rose-300' : 'text-zinc-600')}>{r.jual > 0 ? `−${angka(r.jual)}` : '0'}</td>
                    <td className={cx('px-2 py-2 text-right font-extrabold tabular-nums', r.net > 0 ? 'text-emerald-300' : r.net < 0 ? 'text-rose-300' : 'text-zinc-600')}>
                      {r.net > 0 ? `+${angka(r.net)}` : r.net < 0 ? `−${angka(-r.net)}` : '0'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-white/15 bg-white/5 font-extrabold">
                  <td className="px-4 py-2.5 text-xs uppercase tracking-wide text-zinc-300">Total ({rows.length} artikel)</td>
                  <td className="px-2 py-2.5 text-right text-emerald-300 tabular-nums">+{angka(tot.masuk)}</td>
                  <td className="px-2 py-2.5 text-right text-amber-300 tabular-nums">−{angka(tot.keluar)}</td>
                  <td className="px-2 py-2.5 text-right text-rose-300 tabular-nums">−{angka(tot.jual)}</td>
                  <td className={cx('px-2 py-2.5 text-right tabular-nums', tot.net > 0 ? 'text-emerald-300' : tot.net < 0 ? 'text-rose-300' : 'text-zinc-300')}>
                    {tot.net > 0 ? `+${angka(tot.net)}` : tot.net < 0 ? `−${angka(-tot.net)}` : '0'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      {/* modal form shipment */}
      <Modal open={formOpen} onClose={() => { setFormOpen(false); setSizePick(null) }} title="Catat Barang Dikirim dari Prinsipal">
        <div className="p-4 space-y-3">
          <p className="text-xs text-zinc-400 leading-5">
            Catat barang yang <b>baru dikirim dari prinsipal/DC</b> supaya kelihatan di daftar <b>Menunggu Diterima</b>.
            Barang belum dihitung di Stock Real. Saat barang tiba di toko, klik <b>Diterima</b> — barulah barang
            masuk ke <b>Stock Real Pop Up</b> dan tercatat sebagai barang masuk pada tanggal itu.
          </p>
          {!sizePick ? (
            <>
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Barcode (11 digit) / Artikel (9 digit)</label>
                <Input ref={fBarcodeRef} value={fBarcode} onChange={(e) => setFBarcode(e.target.value)} placeholder="contoh 12007261213" className="font-mono" autoComplete="off" />
              </div>
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Qty (pcs)</label>
                <Input type="number" min={1} value={fQty} onChange={(e) => setFQty(e.target.value)} />
              </div>
              <div>
                <label className="text-xs font-semibold text-zinc-300 block mb-1">Catatan / No. Resi (opsional)</label>
                <Input value={fNote} onChange={(e) => setFNote(e.target.value)} placeholder="mis. SJ-20261208-001" />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setFormOpen(false)}>Batal</Button>
                <Button onClick={() => submitShipment()} disabled={saving || !fBarcode.trim()}>
                  <Icon name="plus" className="w-4 h-4" /> {saving ? 'Menyimpan…' : 'Catat Dikirim'}
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-xl bg-white/5 p-3 text-sm">
                <div className="font-bold text-zinc-100">{sizePick.artikel}</div>
                <div className="text-xs text-zinc-400 mt-1">
                  {sizePick.sizeCode ? `Kode size "${sizePick.sizeCode}" tidak dikenal — pilih ukuran:` : 'Barcode hanya berisi artikel — pilih ukuran:'}
                </div>
              </div>
              <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
                {sizePick.sizes.map((sz) => (
                  <button
                    key={sz.code}
                    onClick={() => submitShipment(sz.code)}
                    disabled={saving}
                    className="rounded-xl border border-white/20 bg-white/8 hover:bg-red-600 hover:text-white hover:border-red-600 px-2 py-2.5 text-sm font-bold transition-colors"
                  >
                    {sz.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </Modal>
    </div>
  )
}
