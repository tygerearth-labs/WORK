'use client'

import { useRef, useState } from 'react'
import { api, angka, rupiah, Badge, Button, Icon, Modal, useToast } from './ui'
import type { StockUploadResponse } from '@/lib/types'

/**
 * Upload Excel Stock Masuk / Stock Keluar dengan template.
 * Dipakai di halaman Scan (masuk) dan Stock Keluar (keluar):
 *  - Tombol "Template"  → download template .xlsx (/api/template?type=…)
 *  - Tombol "Upload Excel" → POST file ke /api/stock/upload atau /api/stock-out/upload
 *  - Modal hasil: ringkasan, daftar artikel yang terproses + daftar baris ditolak.
 */
export default function UploadStockButton({ jenis, onDone }: { jenis: 'masuk' | 'keluar'; onDone?: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<StockUploadResponse | null>(null)
  const { toast } = useToast()

  const pick = () => inputRef.current?.click()

  const upload = async (file: File) => {
    setBusy(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const r = await api<StockUploadResponse>(jenis === 'masuk' ? '/api/stock/upload' : '/api/stock-out/upload', {
        method: 'POST',
        body: fd,
      })
      setResult(r)
      toast(
        r.errRows > 0
          ? `Upload ${file.name}: ${r.totalQty} pcs masuk, ${r.errRows} baris ditolak`
          : `Upload ${file.name}: ${r.totalQty} pcs terproses`,
        r.errRows > 0 ? 'warn' : 'ok',
      )
      onDone?.()
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void upload(f)
        }}
      />
      <Button variant="secondary" onClick={() => window.open(`/api/template?type=${jenis}`, '_blank')} title={`Download template Excel stock ${jenis}`}>
        <Icon name="download" className="w-4 h-4" /> <span className="hidden sm:inline">Template</span>
      </Button>
      <Button variant="secondary" onClick={pick} disabled={busy} title={`Upload Excel stock ${jenis} (pakai template)`}>
        <Icon name="upload" className="w-4 h-4" /> {busy ? 'Mengunggah…' : 'Upload Excel'}
      </Button>

      <Modal open={!!result} onClose={() => setResult(null)} title={`Hasil Upload Excel ${jenis === 'masuk' ? 'Stock Masuk' : 'Stock Keluar'}`} wide>
        {result && (
          <div className="p-4 space-y-4">
            {/* ringkasan */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                <div className="text-[10px] uppercase font-bold text-zinc-400">File</div>
                <div className="text-sm font-bold text-zinc-100 truncate" title={result.filename}>{result.filename}</div>
              </div>
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 p-3">
                <div className="text-[10px] uppercase font-bold text-emerald-200/80">Qty Terproses</div>
                <div className="text-lg font-extrabold text-emerald-300">{angka(result.totalQty)} pcs</div>
              </div>
              <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                <div className="text-[10px] uppercase font-bold text-zinc-400">Baris Ditolak</div>
                <div className={result.errRows > 0 ? 'text-lg font-extrabold text-rose-400' : 'text-lg font-extrabold text-zinc-300'}>{angka(result.errRows)}</div>
              </div>
              <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 p-3">
                <div className="text-[10px] uppercase font-bold text-sky-200/80">Stock Real Total</div>
                <div className="text-lg font-extrabold text-sky-300">{angka(result.stockTotal)} pcs</div>
              </div>
            </div>
            {jenis === 'keluar' && !!result.nilai && (
              <div className="text-xs text-amber-300">Nilai barang keluar (HJP × qty): <b>{rupiah(result.nilai)}</b>{result.jenis ? ` · jenis ${result.jenis}` : ''}</div>
            )}

            {/* daftar artikel terproses */}
            {result.groups.length > 0 && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-1.5">Baris OK — satu baris per artikel &amp; ukuran</div>
                <div className="overflow-x-auto scrollbar-thin rounded-xl border border-white/10 max-h-60 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-zinc-800 text-zinc-200">
                      <tr>
                        <th className="px-3 py-2 text-left">Kode</th>
                        <th className="px-2 py-2 text-center">Size</th>
                        <th className="px-2 py-2 text-right">Qty</th>
                        <th className="px-2 py-2 text-right">Sisa Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8">
                      {result.groups.map((g, i) => (
                        <tr key={`${g.artikel}-${g.sizeLabel}-${i}`}>
                          <td className="px-3 py-2 font-mono font-semibold text-zinc-100">{g.kode || g.artikel}</td>
                          <td className="px-2 py-2 text-center"><Badge tone="red">{g.sizeLabel}</Badge></td>
                          <td className="px-2 py-2 text-right font-bold text-emerald-300">{g.qty}</td>
                          <td className="px-2 py-2 text-right text-zinc-300">{g.sisa}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* daftar error */}
            {result.errors.length > 0 && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wide text-rose-300 mb-1.5">Baris ditolak ({result.errors.length})</div>
                <ul className="space-y-1.5 max-h-52 overflow-y-auto scrollbar-thin">
                  {result.errors.map((e, i) => (
                    <li key={i} className="rounded-xl bg-rose-500/10 border border-rose-400/30 px-3 py-2 text-xs text-rose-100">
                      <span className="font-mono font-bold">{e.input}</span> — {e.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end">
              <Button onClick={() => setResult(null)}>Tutup</Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}
