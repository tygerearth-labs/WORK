'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, angka, rupiah, tanggalID, Badge, Button, Card, CardHeader, EmptyState, Icon, Modal, StatCard, cx, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { AggRow, SalesDetailResponse, SalesImportSummary } from '@/lib/types'

function AggTable({ title, rows }: { title: string; rows: AggRow[] }) {
  const max = Math.max(1, ...rows.map((r) => r.netto))
  return (
    <div className="rounded-xl border border-white/12 p-3">
      <div className="text-xs font-bold text-zinc-200 mb-2">{title}</div>
      {rows.length === 0 ? (
        <div className="text-xs text-zinc-400">tidak ada data</div>
      ) : (
        <div className="space-y-1.5">
          {rows.map((r) => (
            <div key={r.label} className="text-xs">
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-zinc-200 truncate">{r.label}</span>
                <span className="text-zinc-400 whitespace-nowrap">{r.qty} pcs · {rupiah(r.netto)}</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 mt-1">
                <div className="h-full rounded-full bg-red-500" style={{ width: `${Math.round((r.netto / max) * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export default function PenjualanPage() {
  const [imports, setImports] = useState<SalesImportSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [detail, setDetail] = useState<SalesDetailResponse | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [applying, setApplying] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()

  const load = useCallback(() => {
    setLoading(true)
    api<{ imports: SalesImportSummary[] }>('/api/sales')
      .then((r) => setImports(r.imports))
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [toast])

  useEffect(load, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (file: File) => {
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api<{ import: SalesImportSummary; deducted: number; createdCount: number }>('/api/sales', { method: 'POST', body: fd })
      const imp = r.import
      toast(
        `Diposting: ${angka(imp.lineCount)} baris baru${imp.dupCount ? ` · ${angka(imp.dupCount)} baris duplikat dilewati` : ''} · ${angka(imp.qty)} pcs · ${rupiah(imp.omzet)}${imp.bagQty ? ` (termasuk shopping bag ${angka(imp.bagQty)} pcs · ${rupiah(imp.bagNetto)})` : ''}. Stock real dikurangi ${angka(r.deducted)} pcs.`,
        'ok',
      )
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const openDetail = async (id: string) => {
    try {
      const d = await api<SalesDetailResponse>(`/api/sales/${id}`)
      setDetail(d)
      setDetailOpen(true)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }

  const apply = async (imp: SalesImportSummary) => {
    if (!window.confirm(
      `Terapkan penjualan ${imp.filename} ke stock?\n\nStock real akan dikurangi ${angka(imp.qty - imp.nonMasterCount)} pcs berdasarkan Artikel + Ukuran.\nItem yang tidak pernah discan masuk akan tercatat sebagai selisih (minus).`,
    )) return
    setApplying(imp.id)
    try {
      const r = await api<{ deducted: number; createdCount: number; groups: number }>(`/api/sales/${imp.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({ action: 'apply' }),
      })
      toast(`Stock dikurangi ${angka(r.deducted)} pcs (${r.groups} kombinasi artikel+size)${r.createdCount ? ` · ${r.createdCount} item otomatis tercatat karena tidak pernah discan` : ''}`, 'ok')
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setApplying(null)
    }
  }

  const revert = async (imp: SalesImportSummary) => {
    if (!window.confirm(`Batalkan penerapan "${imp.filename}"? Stock yang sudah dikurangi akan dikembalikan.`)) return
    setApplying(imp.id)
    try {
      const r = await api<{ restored: number }>(`/api/sales/${imp.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({ action: 'revert' }),
      })
      toast(`Stock dikembalikan ${angka(r.restored)} pcs`, 'info')
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setApplying(null)
    }
  }

  const remove = async (imp: SalesImportSummary) => {
    if (!window.confirm(`Hapus import "${imp.filename}"? Bila sudah diterapkan, stock dikembalikan dulu.`)) return
    try {
      await api(`/api/sales/${imp.id}`, { method: 'DELETE' })
      toast('Import dihapus', 'info')
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg md:text-xl font-extrabold text-white">Laporan Penjualan Harian</h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Upload Excel <b>penjualan-harian_…xlsx</b> (sheet Detail). Saat diterapkan, stock real dikurangi per <b>Artikel + Ukuran</b> sesuai kolom Artikel dan Ukuran.
        </p>
      </div>

      {/* Upload */}
      <Card className="p-4">
        <div
          className="border-2 border-dashed border-white/20 hover:border-rose-400/70 rounded-xl p-6 text-center cursor-pointer transition-colors bg-white/5"
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const f = e.dataTransfer.files?.[0]
            if (f) void upload(f)
          }}
        >
          <Icon name="upload" className="w-8 h-8 mx-auto text-zinc-400" />
          <div className="mt-2 text-sm font-semibold text-zinc-200">
            {uploading ? 'Membaca & posting Excel penjualan…' : 'Klik atau seret file penjualan-harian ke sini'}
          </div>
          <div className="text-xs text-zinc-400 mt-1">Langsung diposting (stock dikurangi otomatis) · file / baris duplikat dideteksi &amp; dilewati</div>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void upload(f)
            }}
          />
        </div>
      </Card>

      {/* Daftar import */}
      {loading ? (
        <LogoLoader label="Memuat data penjualan…" />
      ) : imports.length === 0 ? (
        <Card>
          <EmptyState
            title="Belum ada import penjualan"
            desc="Upload file penjualan-harian dari sistem EDP. Ringkasan omzet per kasir, pembayaran, brand, dept, dan promo akan tersedia otomatis."
            action={<Button onClick={() => fileRef.current?.click()}>Upload Excel Penjualan</Button>}
          />
        </Card>
      ) : (
        <div className="space-y-3">
          {imports.map((imp) => (
            <Card key={imp.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-sm text-zinc-100 break-all">{imp.filename}</span>
                    {imp.status === 'applied' ? <Badge tone="green">SUDAH DIPOSTING</Badge> : <Badge tone="amber">BELUM DIPOSTING</Badge>}
                  </div>
                  <div className="text-xs text-zinc-400 mt-1">
                    Periode {tanggalID(imp.periodFrom)}{imp.periodTo !== imp.periodFrom ? ` s/d ${tanggalID(imp.periodTo)}` : ''}
                    {imp.status === 'applied' && imp.appliedAt ? ` · diposting ${tanggalID(imp.appliedAt)}` : ''}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
                    <Badge tone="zinc">{angka(imp.lineCount)} baris diposting</Badge>
                    {imp.dupCount > 0 && <Badge tone="amber">{angka(imp.dupCount)} duplikat dilewati</Badge>}
                    <Badge tone="blue">{angka(imp.qty)} pcs</Badge>
                    <Badge tone="red">{rupiah(imp.omzet)}</Badge>
                    {imp.nonMasterCount > 0 && <Badge tone="zinc">{imp.nonMasterCount} non-master (shopping bag)</Badge>}
                    {imp.status === 'pending' && imp.shortagePreview > 0 && (
                      <Badge tone="amber">{angka(imp.shortagePreview)} pcs belum discan masuk</Badge>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => void openDetail(imp.id)}>
                    <Icon name="eye" className="w-4 h-4" /> Detail
                  </Button>
                  {imp.status === 'pending' ? (
                    <Button size="sm" disabled={applying === imp.id} onClick={() => void apply(imp)}>
                      <Icon name="check" className="w-4 h-4" /> Posting ke Stock
                    </Button>
                  ) : (
                    <Button variant="secondary" size="sm" disabled={applying === imp.id} onClick={() => void revert(imp)}>
                      <Icon name="refresh" className="w-4 h-4" /> Batalkan Posting
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => void remove(imp)} title="Hapus import">
                    <Icon name="trash" className="w-4 h-4 text-rose-400" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Detail modal */}
      <Modal open={detailOpen} onClose={() => setDetailOpen(false)} title="Detail Import Penjualan" wide>
        {detail && (
          <div className="p-4 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <StatCard label="Omzet (Netto)" value={rupiah(detail.import.omzet)} tone="red" />
              <StatCard label="Qty" value={angka(detail.import.qty)} />
              <StatCard label="Baris Diposting" value={angka(detail.import.lineCount)} sub={detail.import.dupCount > 0 ? `${angka(detail.import.dupCount)} duplikat dilewati` : undefined} />
              <StatCard label="Non-Master" value={angka(detail.import.nonMasterCount)} sub="shopping bag / aksesoris" />
            </div>

            <div className={cx('rounded-xl p-3 text-xs border', detail.import.status === 'pending' ? 'bg-amber-500/10 border-amber-400/30' : 'bg-emerald-500/10 border-emerald-400/30')}>
              <div className="font-bold">
                {detail.import.status === 'pending'
                  ? `Belum diposting — bila diposting, stock dikurangi ${angka(detail.deduction.totalDeduced)} pcs dari ${detail.deduction.groups.length} kombinasi artikel+size.`
                  : `Sudah diposting ${detail.import.appliedAt ? tanggalID(detail.import.appliedAt) : ''} — stock sudah dikurangi.`}
              </div>
              {detail.import.status === 'pending' && detail.deduction.notScanned > 0 && (
                <div className="text-amber-200 mt-1">
                  Perhatian: {angka(detail.deduction.notScanned)} pcs belum pernah discan masuk — akan tercatat minus di stock real.
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <AggTable title="Per Kasir" rows={detail.agg.perKasir} />
              <AggTable title="Per Pembayaran" rows={detail.agg.perPayment} />
              <AggTable title="Per Brand" rows={detail.agg.perBrand} />
              <AggTable title="Per Dept" rows={detail.agg.perDept} />
              <AggTable title="Per Promo" rows={detail.agg.perPromo} />
              <div className="rounded-xl border border-white/12 p-3">
                <div className="text-xs font-bold text-zinc-200 mb-2">Pengurangan Stock (Artikel + Ukuran)</div>
                <div className="max-h-56 overflow-y-auto scrollbar-thin">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left text-zinc-400">
                        <th className="py-1">Artikel</th>
                        <th className="py-1">Size</th>
                        <th className="py-1 text-right">Qty</th>
                        <th className="py-1 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.deduction.groups.map((g) => (
                        <tr key={`${g.artikel}-${g.ukuran}`}>
                          <td className="py-1 font-mono">{g.artikel}</td>
                          <td className="py-1 font-semibold">{g.ukuran}</td>
                          <td className="py-1 text-right font-bold">-{g.qty}</td>
                          <td className="py-1 text-right">
                            {g.exists ? <Badge tone="green">ada di real</Badge> : <Badge tone="red">tidak discan</Badge>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="text-[11px] text-zinc-400">
              Catatan: detail per transaksi tidak disimpan di aplikasi (hanya dibaca &amp; diposting dari file Excel). Gunakan file asli untuk rincian transaksi.
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
