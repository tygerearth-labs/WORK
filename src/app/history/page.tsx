'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, angka, tanggalID, Button, Card, CardHeader, EmptyState, Icon, Input, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { HistoryResponse } from '@/lib/types'

/**
 * HISTORY STOCK — SIMPLE: satu tabel ringkasan PER ARTIKEL per hari.
 * Kolom: Masuk Real | Keluar (SJ/retur) | Penjualan | Net — 3 kategori digabung jadi kolom,
 * bukan daftar panjang per kejadian. (Seksi "Menunggu Diterima" & flow shipment
 * "Barang Dikirim/Tandai Diterima" DIHAPUS — barang masuk cukup discan / upload Excel masuk.)
 */

export default function HistoryPage() {
  const [date, setDate] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date()))
  const [q, setQ] = useState('')
  const [data, setData] = useState<HistoryResponse | null>(null)
  const [loading, setLoading] = useState(true)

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

  const rows = data?.perArtikel || []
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

      {/* menunggu diterima — DIHAPUS: panel & flow shipment tidak dipakai lagi;
          barang masuk cukup lewat Scan / upload Excel masuk (langsung masuk Stock Real) */}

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
    </div>
  )
}
