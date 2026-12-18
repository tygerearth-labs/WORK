'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, angka, jam, rupiah, tanggalID, Badge, Button, Card, CardHeader, Icon, StatCard, useToast } from '@/components/ui'
import type { SummaryResponse } from '@/lib/types'

export default function DashboardPage() {
  const [data, setData] = useState<SummaryResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const { toast } = useToast()

  const load = () => {
    setLoading(true)
    api<SummaryResponse>('/api/summary')
      .then(setData)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }

  useEffect(load, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg md:text-xl font-extrabold text-white">Dashboard</h1>
          <p className="text-xs text-zinc-400 mt-0.5">Ringkasan operasional pop up store</p>
        </div>
        <Button variant="secondary" size="sm" onClick={load}>
          <Icon name="refresh" className="w-4 h-4" /> Refresh
        </Button>
      </div>

      {/* Alert penjualan belum diterapkan */}
      {data && data.sales.pending > 0 && (
        <Card className="p-4 border-amber-400/40 bg-amber-500/10">
          <div className="flex items-start gap-3">
            <Icon name="warn" className="w-5 h-5 text-amber-300 mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="font-bold text-sm text-amber-200">
                {data.sales.pending} import penjualan belum diterapkan ke stock
              </div>
              {data.lastImport && data.lastImport.status === 'pending' && (
                <div className="text-xs text-amber-200 mt-1">
                  {data.lastImport.filename} ({tanggalID(data.lastImport.periodFrom)}
                  {data.lastImport.periodTo !== data.lastImport.periodFrom ? ` s/d ${tanggalID(data.lastImport.periodTo)}` : ''}) — omzet {rupiah(data.lastImport.omzet)}, {angka(data.lastImport.qty)} pcs.
                </div>
              )}
              <div className="mt-2">
                <Link href="/penjualan">
                  <Button size="sm" variant="primary">Buka halaman Penjualan</Button>
                </Link>
              </div>
            </div>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
        <StatCard label="Master Artikel" value={data ? angka(data.master.count) : '-'} sub={data?.master.filename || 'belum import'} />
        <StatCard label="Stock Global (Master)" value={data ? angka(data.master.qty) : '-'} sub="total qty MASTER STOCK" />
        <StatCard label="Stock Real Pop Up" value={data ? angka(data.stock.qty) : '-'} sub={`${data ? angka(data.stock.rows) : 0} baris artikel+size${data && data.stock.adjust ? ` · adjust ${data.stock.adjust > 0 ? '+' : ''}${angka(data.stock.adjust)}` : ''}`} tone="blue" />
        <StatCard label="Stock Keluar" value={data ? angka(data.stockOut.qty) : '-'} sub={`${angka(data?.stockOut.todayQty || 0)} pcs hari ini · scan SJ/retur`} tone="amber" />
        <StatCard
          label="Total Scan Masuk (patokan)"
          value={data ? angka(data.stock.masukTotal) : '-'}
          sub="total barang yang pernah masuk di Stock Real — patokan yang benar, tidak berubah walau catatan scan lama terpotong"
          tone="green"
        />
        <StatCard label="Scan Hari Ini" value={data ? angka(data.scan.todayQty) : '-'} sub={`${angka(data?.scan.todayCount || 0)} kali scan · total pcs hari ini`} />
        <StatCard label="Netto Produk" value={data ? rupiah(data.sales.omzetProduk) : '-'} sub={`${angka(data?.sales.qtyProduk || 0)} pcs di luar Shopping Bag`} tone="red" />
        <StatCard label="Netto Shopping Bag" value={data ? rupiah(data.sales.omzetBag) : '-'} sub={`${angka(data?.sales.qtyBag || 0)} pcs Shopping Bag`} tone="amber" />
        <StatCard label="Dikurangi dari Stock" value={data ? angka(data.sales.appliedQty) : '-'} sub="pcs penjualan yang sudah mengurangi stock" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Aksi cepat */}
        <Card>
          <CardHeader title="Aksi Cepat" desc="Alur harian pop up store" />
          <div className="p-4 grid grid-cols-2 gap-3">
            <Link href="/scan" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="scan" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Scan Stock Masuk</span>
              <span className="text-[11px] text-zinc-400">Barcode HP & scanner laptop</span>
            </Link>
            <Link href="/penjualan" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="cart" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Update Penjualan</span>
              <span className="text-[11px] text-zinc-400">Excel penjualan harian</span>
            </Link>
            <Link href="/stock" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="box" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Stock Real</span>
              <span className="text-[11px] text-zinc-400">Sisa per artikel & ukuran</span>
            </Link>
            <Link href="/report" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="chart" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Report</span>
              <span className="text-[11px] text-zinc-400">Penjualan & stock</span>
            </Link>
            <Link href="/panduan" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="book" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Panduan</span>
              <span className="text-[11px] text-zinc-400">Instruksi workflow WebApp</span>
            </Link>
            <Link href="/target" className="rounded-xl border border-white/12 hover:border-rose-400/40 hover:bg-rose-500/10 p-4 flex flex-col items-center gap-2 text-center transition-colors">
              <Icon name="target" className="w-7 h-7 text-rose-400" />
              <span className="text-sm font-bold text-zinc-100">Target Bulanan</span>
              <span className="text-[11px] text-zinc-400">Setting & achievement</span>
            </Link>
          </div>
        </Card>

        {/* Scan terakhir */}
        <Card>
          <CardHeader
            title="Scan Terakhir"
            desc={data?.scan.lastTs ? `terakhir ${jam(data.scan.lastTs)} WIB` : 'belum ada scan'}
            right={<Link href="/scan"><Button size="sm" variant="secondary">Buka Scan</Button></Link>}
          />
          {data && data.recentScans.length > 0 ? (
            <ul className="divide-y divide-white/8">
              {data.recentScans.map((s) => (
                <li key={s.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-zinc-100 truncate">
                      <span className="font-mono">{s.artikel}</span> <span className="text-zinc-400">·</span> <span className="text-rose-400">{s.sizeLabel}</span>
                      {s.kode && s.kode !== s.artikel && (
                        <>
                          <span className="text-zinc-500 font-normal mx-1.5">&rarr;</span>
                          <span className="font-mono text-emerald-300">{s.kode}</span> <span className="text-zinc-400">·</span> <span className="text-rose-400">{s.sizeLabel}</span>
                        </>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400 truncate">{s.deptDetail || s.modul || '-'} · {jam(s.ts)} WIB</div>
                  </div>
                  <Badge tone="green">+{s.qty}</Badge>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-6 text-center text-sm text-zinc-400">
              Belum ada aktivitas scan. Mulai dari <Link href="/scan" className="text-rose-400 font-semibold">halaman Scan</Link>.
            </div>
          )}
        </Card>
      </div>

      {/* Status file master */}
      <Card>
        <CardHeader title="Status File Master" desc="Sumber data aplikasi" />
        <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div className="rounded-xl bg-white/5 p-3">
            <div className="flex items-center gap-2">
              <Icon name="box" className="w-4 h-4 text-zinc-400" />
              <span className="font-semibold text-zinc-200">MASTER STOCK</span>
            </div>
            <div className="mt-2 text-xs text-zinc-400">
              {data?.master.importedAt ? (
                <>Tersimpan: {data.master.filename}<br />{angka(data.master.count)} baris · Q total {angka(data.master.qty)}</>
              ) : (
                <span className="text-rose-400 font-semibold">Belum diimport</span>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-white/5 p-3">
            <div className="flex items-center gap-2">
              <Icon name="scan" className="w-4 h-4 text-zinc-400" />
              <span className="font-semibold text-zinc-200">MASTER SIZE</span>
            </div>
            <div className="mt-2 text-xs text-zinc-400">
              {data?.sizes.importedAt ? (
                <>Tersimpan: {data.sizes.filename}<br />{data.sizes.count} kode ukuran aktif</>
              ) : (
                <span className="text-rose-400 font-semibold">Belum diimport</span>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-white/5 p-3">
            <div className="flex items-center gap-2">
              <Icon name="cart" className="w-4 h-4 text-zinc-400" />
              <span className="font-semibold text-zinc-200">Penjualan Harian</span>
            </div>
            <div className="mt-2 text-xs text-zinc-400">
              {data && data.sales.imports > 0 ? (
                <>{data.sales.imports} file diimport · {data.sales.pending} menunggu diterapkan</>
              ) : (
                <span className="text-zinc-400">Belum ada import</span>
              )}
            </div>
          </div>
        </div>
      </Card>

      {loading && <div className="text-center text-xs text-zinc-400 py-2">Memuat…</div>}
    </div>
  )
}
