'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, angka, rupiah, tanggalID, Badge, Button, Card, CardHeader, EmptyState, Icon, Input, Select, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { BmcResponse, MasterItem } from '@/lib/types'

interface MasterResponse {
  items: MasterItem[]
  total: number
  page: number
  pageSize: number
  depts: string[]
  importedAt?: string
  filename?: string
  totalQty: number
}

type Tab = 'master' | 'bmc' | 'analisa'

function UploadZone({ label, hint, uploading, onFile }: { label: string; hint: string; uploading: boolean; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <Card className="p-4">
      <div
        className="border-2 border-dashed border-white/20 hover:border-rose-400/70 rounded-xl p-6 text-center cursor-pointer transition-colors bg-white/5"
        onClick={() => ref.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const f = e.dataTransfer.files?.[0]
          if (f) onFile(f)
        }}
      >
        <Icon name="upload" className="w-8 h-8 mx-auto text-zinc-400" />
        <div className="mt-2 text-sm font-semibold text-zinc-200">
          {uploading ? 'Mengunggah & membaca Excel…' : label}
        </div>
        <div className="text-xs text-zinc-400 mt-1">{hint}</div>
        <input
          ref={ref}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) onFile(f)
          }}
        />
      </div>
    </Card>
  )
}

export default function MasterPage() {
  const [tab, setTab] = useState<Tab>('master')

  // ---------- MASTER STOCK ----------
  const [data, setData] = useState<MasterResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [q, setQ] = useState('')
  const [dept, setDept] = useState('')
  const [page, setPage] = useState(1)
  const [uploading, setUploading] = useState(false)
  const { toast } = useToast()

  const load = useCallback(() => {
    setLoading(true)
    const sp = new URLSearchParams({ q, dept, page: String(page), pageSize: '25' })
    api<MasterResponse>(`/api/master?${sp}`)
      .then(setData)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [q, dept, page, toast])

  useEffect(() => { if (tab === 'master') load() }, [tab, load]) // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (file: File) => {
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api<{ count: number; filename: string; updated: number; added: number; fileRows: number; fileQty?: number }>('/api/master/upload', { method: 'POST', body: fd })
      toast(`Master Stock tersimpan: QTY di-replace ${angka(r.updated)} kode, ${angka(r.added)} kode baru — total ${angka(r.count)} baris`, 'ok')
      if ((r.fileQty ?? 1) === 0) {
        toast('Peringatan: kolom Q/QTY tidak terbaca dari file (Stock Global jadi 0). Pastikan Excel punya kolom Q / QTY / STOCK berisi angka.', 'warn')
      }
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setUploading(false)
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  // ---------- STOCK BMC ----------
  const [bmc, setBmc] = useState<BmcResponse | null>(null)
  const [bmcLoading, setBmcLoading] = useState(false)
  const [bmcQ, setBmcQ] = useState('')
  const [bmcPage, setBmcPage] = useState(1)
  const [bmcUploading, setBmcUploading] = useState(false)

  const loadBmc = useCallback(() => {
    setBmcLoading(true)
    const sp = new URLSearchParams({ q: bmcQ, page: String(bmcPage), pageSize: '25' })
    api<BmcResponse>(`/api/bmc?${sp}`)
      .then(setBmc)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setBmcLoading(false))
  }, [bmcQ, bmcPage, toast])

  useEffect(() => { if (tab === 'bmc') loadBmc() }, [tab, loadBmc]) // eslint-disable-line react-hooks/exhaustive-deps

  const uploadBmc = async (file: File) => {
    setBmcUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api<{ count: number; sku: number; stok: number; filename: string }>('/api/bmc', { method: 'POST', body: fd })
      toast(`Stock BMC tersimpan: ${angka(r.count)} baris · ${angka(r.sku)} kode extend · stok akhir ${angka(r.stok)} pcs`, 'ok')
      setBmcPage(1)
      loadBmc()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setBmcUploading(false)
    }
  }

  const bmcTotalPages = bmc ? Math.max(1, Math.ceil(bmc.total / bmc.pageSize)) : 1


  const tabBtn = (id: Tab, label: string, icon: string) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={cx(
        'flex-1 sm:flex-none px-4 py-2 text-xs font-bold transition-colors',
        tab === id ? 'bg-rose-600 text-white' : 'bg-white/5 text-zinc-300 hover:bg-white/10',
      )}
    >
      <Icon name={icon} className="w-4 h-4 inline mr-1 -mt-0.5" /> {label}
    </button>
  )

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg md:text-xl font-extrabold text-white">Master Stock</h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Stock global dari <b>MASTER STOCK.xlsx</b> · Stock BMC dari <b>KARTU STOCK BMC.XLSX</b> · Analisa laris/kurang laku/request produk
        </p>
      </div>

      {/* Tabs */}
      <div className="inline-flex rounded-xl overflow-hidden border border-white/12 w-full sm:w-auto">
        {tabBtn('master', 'Master Stock', 'box')}
        {tabBtn('bmc', 'Stock BMC', 'scan')}
        {tabBtn('analisa', 'Analisa Stock', 'chart')}
      </div>

      {/* ================= TAB: MASTER STOCK ================= */}
      {tab === 'master' && (
        <>
          <UploadZone
            label="Klik atau seret file MASTER STOCK.xlsx ke sini"
            hint="File akan menggantikan master yang tersimpan (QTY di-replace per kode)"
            uploading={uploading}
            onFile={upload}
          />
          {data?.importedAt && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 -mt-1">
              <Badge tone="green">Tersimpan</Badge>
              <span className="font-semibold text-zinc-200">{data.filename}</span>
              <span>· {tanggalID(data.importedAt)}</span>
              <span>· {angka(data.totalQty)} pcs total Q</span>
              {data.totalQty === 0 && (
                <Badge tone="amber">Stock Global 0 — kolom Q/QTY tidak terbaca, upload ulang file yang benar</Badge>
              )}
            </div>
          )}

          <Card>
            <CardHeader
              title={`Daftar Master (${data ? angka(data.total) : 0} baris)`}
              right={
                <div className="flex flex-wrap gap-2">
                  <Input
                    placeholder="Cari artikel / produk / modul…"
                    value={q}
                    onChange={(e) => {
                      setQ(e.target.value)
                      setPage(1)
                    }}
                    className="w-full sm:w-44 md:w-64"
                  />
                  <Select
                    value={dept}
                    onChange={(e) => {
                      setDept(e.target.value)
                      setPage(1)
                    }}
                    className="w-full sm:w-40"
                  >
                    <option value="">Semua Dept</option>
                    {data?.depts.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </Select>
                </div>
              }
            />
            {loading ? (
              <LogoLoader label="Memuat master stock…" />
            ) : data && data.items.length > 0 ? (
              <div className="overflow-x-auto scrollbar-thin">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                      <th className="px-3 py-2 font-semibold">Kode</th>
                      <th className="px-2 py-2 font-semibold hidden sm:table-cell">Dept</th>
                      <th className="px-2 py-2 font-semibold">Produk</th>
                      <th className="px-2 py-2 font-semibold hidden lg:table-cell">Modul</th>
                      <th className="px-2 py-2 font-semibold text-right">Q</th>
                      <th className="px-2 py-2 font-semibold text-right hidden sm:table-cell">HJP</th>
                      <th className="px-2 py-2 font-semibold">Diskon</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {data.items.map((it) => (
                      <tr key={it.kode} className="hover:bg-white/5">
                        <td className="px-3 py-2 font-mono font-semibold text-zinc-100 whitespace-nowrap">{it.kode}</td>
                        <td className="px-2 py-2 text-xs text-zinc-300 whitespace-nowrap hidden sm:table-cell">{it.dept}</td>
                        <td className="px-2 py-2 text-xs text-zinc-300 max-w-[140px] sm:max-w-[240px] truncate" title={it.deptDetail}>{it.deptDetail || '-'}</td>
                        <td className="px-2 py-2 text-xs text-zinc-300 hidden lg:table-cell max-w-[160px] truncate" title={it.modul}>{it.modul}</td>
                        <td className={cx('px-2 py-2 text-right font-bold', it.q === 0 && 'text-amber-300')}>{angka(it.q)}</td>
                        <td className="px-2 py-2 text-right text-xs whitespace-nowrap hidden sm:table-cell">{rupiah(it.hjp)}</td>
                        <td className="px-2 py-2 whitespace-nowrap">
                          {it.disc ? (
                            <span
                              title={`Diskon ${it.disc} dari Master Stock (artikel ${it.artikel})`}
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-amber-200 whitespace-nowrap"
                            >
                              {it.disc}
                            </span>
                          ) : (
                            <span className="text-xs text-zinc-500">-</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="Master Stock kosong"
                desc="Upload file MASTER STOCK.xlsx terlebih dahulu agar scan barcode dan laporan bisa bekerja."
              />
            )}
            {data && data.total > data.pageSize && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-white/8 text-sm">
                <span className="text-xs text-zinc-400">Halaman {data.page} dari {totalPages}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Sebelumnya</Button>
                  <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>Berikutnya</Button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}

      {/* ================= TAB: STOCK BMC ================= */}
      {tab === 'bmc' && (
        <>
          <UploadZone
            label="Klik atau seret file KARTU STOCK BMC.XLSX ke sini"
            hint="Kolom dibaca fleksibel: Kode Extend, Barcode, Ukuran, Stok Akhir (boleh header berulang / multi-sheet)"
            uploading={bmcUploading}
            onFile={uploadBmc}
          />

          {/* Summary hasil excel */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Card className="p-4">
              <div className="text-[10px] uppercase font-bold text-zinc-400">Kode Extend Unik</div>
              <div className="text-xl font-extrabold text-white mt-1">{bmc ? angka(bmc.summary.sku) : '-'}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[10px] uppercase font-bold text-zinc-400">Barcode Unik</div>
              <div className="text-xl font-extrabold text-sky-300 mt-1">{bmc ? angka(bmc.summary.barcode) : '-'}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[10px] uppercase font-bold text-zinc-400">Total Stok Akhir</div>
              <div className="text-xl font-extrabold text-emerald-300 mt-1">{bmc ? `${angka(bmc.summary.stokAkhir)} pcs` : '-'}</div>
            </Card>
            <Card className="p-4">
              <div className="text-[10px] uppercase font-bold text-zinc-400">File Terakhir</div>
              <div className="text-xs font-bold text-zinc-100 truncate mt-1" title={bmc?.summary.filename}>{bmc?.summary.filename || '-'}</div>
              <div className="text-[10px] text-zinc-400">{bmc?.summary.importedAt ? tanggalID(bmc.summary.importedAt) : 'belum ada upload'}</div>
            </Card>
          </div>

          <Card>
            <CardHeader
              title={`Daftar Stock BMC (${bmc ? angka(bmc.total) : 0} baris)`}
              right={
                <Input
                  placeholder="Cari kode extend / barcode / ukuran…"
                  value={bmcQ}
                  onChange={(e) => {
                    setBmcQ(e.target.value)
                    setBmcPage(1)
                  }}
                  className="w-full sm:w-56 md:w-72"
                />
              }
            />
            {bmcLoading ? (
              <LogoLoader label="Memuat stock BMC…" />
            ) : bmc && bmc.items.length > 0 ? (
              <div className="overflow-x-auto scrollbar-thin">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                      <th className="px-4 py-2 font-semibold">Kode Extend</th>
                      <th className="px-2 py-2 font-semibold">Barcode</th>
                      <th className="px-2 py-2 font-semibold text-center">Ukuran</th>
                      <th className="px-2 py-2 font-semibold text-right">Stok Akhir</th>
                      <th className="px-2 py-2 font-semibold hidden sm:table-cell">Produk (Master)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {bmc.items.map((r, i) => (
                      <tr key={`${r.kodeExtend}-${r.barcode}-${i}`} className="hover:bg-white/5">
                        <td className="px-4 py-2 font-mono font-semibold text-zinc-100 whitespace-nowrap">{r.kodeExtend || '-'}</td>
                        <td className="px-2 py-2 font-mono text-xs text-zinc-300 whitespace-nowrap">{r.barcode || '-'}</td>
                        <td className="px-2 py-2 text-center"><Badge tone="red">{r.ukuran || '-'}</Badge></td>
                        <td className={cx('px-2 py-2 text-right font-bold', r.stokAkhir <= 0 && 'text-rose-400')}>{angka(r.stokAkhir)}</td>
                        <td className="px-2 py-2 text-xs text-zinc-300 hidden sm:table-cell max-w-[220px] truncate" title={r.deptDetail}>{r.deptDetail || r.dept || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="Stock BMC belum ada"
                desc="Upload file KARTU STOCK BMC.XLSX di atas. Data dipakai untuk analisa produk laris, kurang laku dan daftar Request Produk."
              />
            )}
            {bmc && bmc.total > bmc.pageSize && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-white/8 text-sm">
                <span className="text-xs text-zinc-400">Halaman {bmc.page} dari {bmcTotalPages}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={bmcPage <= 1} onClick={() => setBmcPage((p) => p - 1)}>Sebelumnya</Button>
                  <Button size="sm" variant="secondary" disabled={bmcPage >= bmcTotalPages} onClick={() => setBmcPage((p) => p + 1)}>Berikutnya</Button>
                </div>
              </div>
            )}
          </Card>
        </>
      )}

      {/* ================= TAB: ANALISA STOCK — pindah ke halaman khusus ================= */}
      {tab === 'analisa' && (
        <Card className="p-6">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-400/30 flex items-center justify-center shrink-0">
              <Icon name="chart" className="w-6 h-6 text-rose-400" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-extrabold text-white">Analisa Stock pindah ke halaman sendiri</div>
              <div className="text-xs text-zinc-400 mt-1 leading-5">
                Produk <b>terlaris</b> &amp; <b>tidak laku</b> berdasarkan retensi penjualan <b>7 hari terakhir</b>, stok &amp; ukuran dari{" "}
                <b>KARTU STOCK BMC.XLSX dikurangi Stock Real Pop Up</b>, lengkap dengan <b>kapan stock masuk</b> (History Stock) dan{" "}
                <b>Request Produk</b> — plus tombol copy daftar untuk WhatsApp.
              </div>
            </div>
            <Link href="/analisa">
              <Button>
                <Icon name="chart" className="w-4 h-4" /> Buka Analisa Stock
              </Button>
            </Link>
          </div>
        </Card>
      )}
    </div>
  )
}
