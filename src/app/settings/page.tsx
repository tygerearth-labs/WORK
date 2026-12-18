'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, jam, tanggalID, Badge, Button, Card, CardHeader, Icon, Input, Modal, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import { usePwa } from '@/components/pwa'
import { getDeviceId, getDeviceName, getDeviceShortId, setDeviceName } from '@/lib/offline/device'
import { clearOffline, exportOffline, importOffline, offlineStats, type OfflineStats } from '@/lib/offline/repo'
import type { SizeRow } from '@/lib/types'

export default function SettingsPage() {
  const [rows, setRows] = useState<SizeRow[]>([])
  const [meta, setMeta] = useState<{ importedAt?: string; filename?: string }>({})
  const [loading, setLoading] = useState(true)
  const [savingCode, setSavingCode] = useState<string | null>(null)
  const [edit, setEdit] = useState<{ code: string; label: string; active: boolean } | null>(null)
  const [resetScope, setResetScope] = useState<string | null>(null)
  const [resetText, setResetText] = useState('')
  const sizeFileRef = useRef<HTMLInputElement>(null)
  const offlineFileRef = useRef<HTMLInputElement>(null)
  const { toast } = useToast()
  const { canInstall, installed, promptInstall } = usePwa()

  // ---------- Perangkat & Data Offline (Fase 1) ----------
  const [devId, setDevId] = useState('')
  const [devName, setDevName] = useState('')
  const [devStats, setDevStats] = useState<OfflineStats | null>(null)

  const refreshOffline = useCallback(() => {
    void offlineStats().then(setDevStats).catch(() => setDevStats(null))
  }, [])

  useEffect(() => {
    setDevId(getDeviceId())
    setDevName(getDeviceName())
    refreshOffline()
  }, [refreshOffline])

  const saveDevName = () => {
    setDeviceName(devName)
    toast('Nama perangkat disimpan', 'ok')
  }

  const copyDevId = async () => {
    try {
      await navigator.clipboard.writeText(devId)
      toast('ID perangkat disalin', 'ok')
    } catch {
      toast('Tidak bisa menyalin — salin manual dari teks ID', 'err')
    }
  }

  const doExportOffline = async () => {
    try {
      const data = await exportOffline()
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `offline-popwork-${getDeviceShortId() || 'device'}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      toast(`Salinan offline diunduh (${data.entries.length} entri)`, 'ok')
      refreshOffline()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }

  const doImportOffline = async (file: File) => {
    try {
      const text = await file.text()
      const r = await importOffline(JSON.parse(text))
      toast(`Data offline dipulihkan: ${r.entries} salinan. Halaman dimuat ulang…`, 'ok')
      setTimeout(() => window.location.reload(), 900)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }

  const doClearOffline = () => {
    if (!window.confirm('Hapus semua salinan offline di perangkat ini? Identitas perangkat tetap ada. Data server tidak terpengaruh.')) return
    void clearOffline().then(() => {
      toast('Salinan offline dihapus', 'info')
      refreshOffline()
    })
  }

  const byteStr = (n?: number): string => {
    if (!n) return '-'
    return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
  }

  const load = useCallback(() => {
    setLoading(true)
    api<{ rows: SizeRow[]; importedAt?: string; filename?: string }>('/api/sizes')
      .then((r) => {
        setRows(r.rows)
        setMeta({ importedAt: r.importedAt, filename: r.filename })
      })
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [toast])

  useEffect(load, [load]) // eslint-disable-line react-hooks/exhaustive-deps

  const uploadSize = async (file: File) => {
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api<{ count: number; activeCount: number; filename: string }>('/api/sizes/upload', { method: 'POST', body: fd })
      toast(`MASTER SIZE tersimpan: ${r.activeCount} kode aktif dari ${r.count} baris (${r.filename}). Kode kembar otomatis dinonaktifkan.`, 'ok')
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }

  const saveRow = async () => {
    if (!edit) return
    setSavingCode(edit.code)
    try {
      await api('/api/sizes', { method: 'PUT', body: JSON.stringify({ code: edit.code, label: edit.label, active: edit.active }) })
      toast(`Mapping kode ${edit.code} disimpan`, 'ok')
      setEdit(null)
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setSavingCode(null)
    }
  }

  const doReset = async () => {
    if (!resetScope) return
    try {
      await api('/api/reset', { method: 'POST', body: JSON.stringify({ scope: resetScope, confirm: resetText }) })
      toast('Data direset', 'info')
      setResetScope(null)
      setResetText('')
      load()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg md:text-xl font-extrabold text-white">Pengaturan</h1>
        <p className="text-xs text-zinc-400 mt-0.5">Master size, format barcode, install aplikasi, perangkat offline, dan reset data</p>
      </div>

      {/* Install App (PWA) */}
      <Card>
        <CardHeader title="Aplikasi (PWA)" desc="install aplikasi di desktop & HP" />
        <div className="p-4 space-y-3">
          {/* Install PWA */}
          <div className="glass-tile rounded-xl p-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Icon name="install" className="w-4 h-4 text-sky-300" />
                Install Aplikasi (PWA)
              </div>
              <div className="text-xs text-zinc-400 mt-1">
                {installed
                  ? 'Aplikasi sudah terinstall — dibuka sebagai jendela sendiri tanpa address bar.'
                  : 'Windows/Mac: tombol “Install App” di sidebar atau di sini. Android: menu browser → “Install app”. iPhone/Safari: ikon Share → “Add to Home Screen”.'}
              </div>
            </div>
            <div className="shrink-0">
              {installed ? (
                <Badge tone="green">terinstall</Badge>
              ) : (
                <Button size="sm" variant="secondary" onClick={() => void promptInstall()} disabled={!canInstall}>
                  <Icon name="install" className="w-4 h-4" /> Install App
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* Perangkat & Data Offline (Fase 1) */}
      <Card>
        <CardHeader title="Perangkat & Data Offline" desc="Fase 1 — salinan baca offline di perangkat ini (IndexedDB)" />
        <div className="p-4 space-y-3">
          <div className="glass-tile rounded-xl p-3 text-xs space-y-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-400 shrink-0">Nama perangkat</span>
              <div className="flex items-center gap-2">
                <Input
                  value={devName}
                  onChange={(e) => setDevName(e.target.value)}
                  placeholder={`otomatis: Perangkat-${getDeviceShortId() || '????'}`}
                  className="w-44"
                />
                <Button size="sm" variant="secondary" onClick={saveDevName}>Simpan</Button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-400 shrink-0">ID perangkat</span>
              <button
                type="button"
                onClick={() => void copyDevId()}
                className="font-mono text-zinc-100 hover:text-rose-300 text-right break-all"
                title="Klik untuk salin ID"
              >
                {devId || '—'}
              </button>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-400">Salinan data</span>
              <span className="text-zinc-100">{devStats ? `${devStats.entries} endpoint` : '—'}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-400">Salinan terbaru</span>
              <span className="text-zinc-100">{devStats?.newest ? `${tanggalID(devStats.newest)} ${jam(devStats.newest)} WIB` : '—'}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-400">Pemakaian storage</span>
              <span className="text-zinc-100">{devStats ? `${byteStr(devStats.usage)} dari ±${byteStr(devStats.quota)}` : '—'}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-400">Proteksi hapus otomatis</span>
              <Badge tone={devStats?.persisted ? 'green' : 'zinc'}>{devStats?.persisted ? 'aktif' : 'izin diminta'}</Badge>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => void doExportOffline()}>
              <Icon name="download" className="w-4 h-4" /> Export Data Offline
            </Button>
            <Button size="sm" variant="secondary" onClick={() => offlineFileRef.current?.click()}>
              <Icon name="upload" className="w-4 h-4" /> Pulihkan dari File
            </Button>
            <Button size="sm" variant="ghost" onClick={doClearOffline}>Hapus Salinan</Button>
          </div>
          <input
            ref={offlineFileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void doImportOffline(f)
              if (offlineFileRef.current) offlineFileRef.current.value = ''
            }}
          />
          <div className="text-[11px] text-zinc-400">
            Saat online, setiap halaman yang dibuka otomatis menyalin datanya ke perangkat — saat internet putus halaman tetap terbaca dari salinan ini.
            Menulis data (scan, posting, dsb.) tetap butuh internet; antrean otomatis offline menyusul di Fase 2.
            ID perangkat dipakai nanti untuk alokasi stok per perangkat. File export berisi salinan data (tanpa identitas perangkat tujuan saat dipulihkan — ID perangkat ini tidak ditimpa).
          </div>
        </div>
      </Card>

      {/* Info format barcode */}
      <Card className="p-4">
        <div className="font-bold text-sm text-zinc-100 mb-2">Format Barcode</div>
        <div className="text-xs text-zinc-300 space-y-1.5">
          <div>Barcode = <b>Artikel (9 digit) + Kode Size (2 digit)</b>, total 11 digit.</div>
          <div className="rounded-xl bg-white/5 p-3 font-mono text-[13px] leading-6">
            <span className="text-rose-400 font-bold">120072612</span><span className="text-sky-300 font-bold">13</span>
            <span className="font-sans text-zinc-400 ml-3">→ Artikel <b>120072612</b>, Kode Size <b>13</b> = <b>L</b></span>
          </div>
          <div>Scanner laptop bekerja seperti keyboard — cukup klik kolom input di halaman Scan lalu scan. Handphone gunakan tombol <b>Kamera</b>.</div>
        </div>
      </Card>

      {/* Master size */}
      <Card>
        <CardHeader
          title="Master Size (Kode → Ukuran)"
          desc={meta.importedAt ? `${meta.filename} · ${tanggalID(meta.importedAt)}` : 'belum upload MASTER SIZE.xlsx'}
          right={
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => sizeFileRef.current?.click()}>
                <Icon name="upload" className="w-4 h-4" /> Upload Excel
              </Button>
              <Button size="sm" onClick={() => setEdit({ code: '', label: '', active: true })}>
                <Icon name="plus" className="w-4 h-4" /> Tambah
              </Button>
            </div>
          }
        />
        <input
          ref={sizeFileRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void uploadSize(f)
            if (sizeFileRef.current) sizeFileRef.current.value = ''
          }}
        />
        {loading ? (
          <LogoLoader label="Memuat pengaturan…" />
        ) : rows.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-zinc-400">
            Belum ada mapping size. Upload <b>MASTER SIZE.xlsx</b> (kolom KODE dan SIZE).
          </div>
        ) : (
          <div className="overflow-x-auto scrollbar-thin max-h-[420px]">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-white/8 z-10">
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold">Kode</th>
                  <th className="px-2 py-2 font-semibold">Ukuran</th>
                  <th className="px-2 py-2 font-semibold">Status</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {rows.map((r) => (
                  <tr key={`${r.code}-${r.label}`} className={r.active ? '' : 'opacity-50'}>
                    <td className="px-4 py-2 font-mono font-bold text-zinc-100">{r.code}</td>
                    <td className="px-2 py-2 font-semibold">{r.label}</td>
                    <td className="px-2 py-2">
                      {r.active ? <Badge tone="green">aktif</Badge> : <Badge tone="zinc">nonaktif</Badge>}
                    </td>
                    <td className="px-2 py-2 text-right">
                      <Button size="sm" variant="ghost" onClick={() => setEdit({ ...r })}>Edit</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="px-4 py-3 border-t border-white/8 text-[11px] text-zinc-400">
          Catatan: kode kembar (mis. 11 = S dan 11 = ukuran sepatu anak 6) — hanya satu yang aktif. Kode 11–14 dipakai huruf S/M/L/XL untuk pakaian; jika ada produk sepatu anak, ubah statusnya di sini sesuai kebutuhan.
        </div>
      </Card>

      {/* Backup */}
      <Card>
        <CardHeader title="Backup Data" desc="unduh salinan seluruh data aplikasi (JSON)" />
        <div className="p-4 flex flex-wrap items-center gap-3">
          <a
            href="/api/export?type=dbjson"
            className="inline-flex items-center gap-2 rounded-xl glass-tile text-zinc-100 text-sm font-bold px-4 py-2.5 hover:bg-white/12 border border-white/12 transition-colors"
          >
            <Icon name="download" className="w-4 h-4" /> Download Backup (JSON)
          </a>
          <div className="text-xs text-zinc-400">
            Berisi master stock, stock real, log scan, import penjualan, dan data daily.
            Simpan rutin — file ini bisa dipulihkan ke Neon dengan <b>npm run migrate</b>.
          </div>
        </div>
      </Card>

      {/* Danger zone */}
      <Card className="border-rose-400/30">
        <CardHeader title="Zona Berbahaya" desc="hapus data sesuai lingkup" />
        <div className="p-4 flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={() => { setResetScope('stock'); setResetText('') }}>Reset Stock Real & Scan</Button>
          <Button variant="secondary" size="sm" onClick={() => { setResetScope('sales'); setResetText('') }}>Hapus Semua Import Penjualan</Button>
          <Button variant="secondary" size="sm" onClick={() => { setResetScope('master'); setResetText('') }}>Hapus Master Stock</Button>
          <Button variant="secondary" size="sm" onClick={() => { setResetScope('sizes'); setResetText('') }}>Hapus Master Size</Button>
          <Button variant="danger" size="sm" onClick={() => { setResetScope('all'); setResetText('') }}>Reset Semua Data</Button>
        </div>
      </Card>

      {/* Modal edit size */}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.code ? `Edit Kode ${edit.code}` : 'Tambah Kode Size'}>
        {edit && (
          <div className="p-4 space-y-3">
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Kode (2 digit di barcode)</label>
              <Input value={edit.code} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase().slice(0, 2) })} placeholder="mis. 13" className="w-28 font-mono" />
            </div>
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Label ukuran</label>
              <Input value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value.toUpperCase() })} placeholder="mis. L" className="w-40" />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} className="w-4 h-4 accent-red-600" />
              Aktif (dipakai saat scan)
            </label>
            <div className="flex gap-2 pt-1">
              <Button onClick={() => void saveRow()} disabled={savingCode === edit.code || !edit.code || !edit.label}>Simpan</Button>
              <Button variant="secondary" onClick={() => setEdit(null)}>Batal</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal reset confirm */}
      <Modal open={!!resetScope} onClose={() => setResetScope(null)} title="Konfirmasi Reset">
        <div className="p-4 space-y-3 text-sm">
          <div className="text-zinc-200">
            Ketik <b>RESET</b> untuk menghapus data lingkup <b>{resetScope === 'all' ? 'SEMUA DATA' : resetScope}</b>. Tindakan ini tidak bisa dibatalkan.
          </div>
          <Input value={resetText} onChange={(e) => setResetText(e.target.value)} placeholder="RESET" className="font-mono" />
          <div className="flex gap-2">
            <Button variant="danger" disabled={resetText !== 'RESET'} onClick={() => void doReset()}>Hapus</Button>
            <Button variant="secondary" onClick={() => setResetScope(null)}>Batal</Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
