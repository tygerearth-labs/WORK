'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, tanggalID, Badge, Button, Card, CardHeader, Icon, Input, Modal, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import { useNotify } from '@/components/notify'
import { usePwa } from '@/components/pwa'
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
  const { toast } = useToast()
  const { permission, enabled, toggleEnabled, requestPermission } = useNotify()
  const { canInstall, installed, promptInstall } = usePwa()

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
        <p className="text-xs text-zinc-400 mt-0.5">Master size, format barcode, notifikasi, dan reset data</p>
      </div>

      {/* Notifikasi + Install App (PWA) */}
      <Card>
        <CardHeader title="Notifikasi & Aplikasi" desc="pembaruan penjualan / master + install di desktop & HP" />
        <div className="p-4 space-y-3">
          {/* Notifikasi */}
          <div className="glass-tile rounded-xl p-3 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                <Icon name="bell" className="w-4 h-4 text-rose-300" />
                Notifikasi Pembaruan
              </div>
              <div className="text-xs text-zinc-400 mt-1">
                {permission === 'unsupported'
                  ? 'Browser ini tidak mendukung Web Notification — update tetap muncul sebagai toast di aplikasi.'
                  : permission === 'granted'
                    ? enabled
                      ? 'AKTIF — update penjualan & master dari perangkat lain muncul sebagai notifikasi OS.'
                      : 'Izin diberikan, tetapi notifikasi dimatikan.'
                    : 'Belum aktif — izinkan notifikasi agar update penjualan & master muncul walaupun aplikasi tidak sedang dibuka.'}
              </div>
            </div>
            <div className="shrink-0">
              {permission === 'unsupported' ? null : permission !== 'granted' ? (
                <Button size="sm" onClick={() => void requestPermission()}>Aktifkan Notifikasi</Button>
              ) : (
                <button
                  type="button"
                  onClick={toggleEnabled}
                  className={
                    'relative w-11 h-6 rounded-full transition-colors shrink-0 ' + (enabled ? 'bg-rose-500' : 'bg-white/15')
                  }
                  aria-label="Hidup/matikan notifikasi"
                >
                  <span className={'absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ' + (enabled ? 'left-[22px]' : 'left-0.5')} />
                </button>
              )}
            </div>
          </div>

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
