'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { api, angka, beep, rupiah, sizeOrderFn, Badge, Button, Icon, Input, Modal, cx, useToast } from './ui'
import type { LookupResponse } from '@/lib/types'

type CameraState = 'closed' | 'opening' | 'open' | 'error'

/**
 * TOMBOL POP UP "LOOKING SIZE STOCK" — tersedia di semua halaman (floating, di atas tombol Visitor).
 * Scan barcode (kamera HP / scanner laptop / ketik manual) → tabel ukuran tersedia untuk artikel itu.
 * Contoh: barcode 50410261214 → artikel 504102612 (kode master 504102612HT) → tabel ukuran tersedia.
 */
export default function LookSizeFab() {
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [data, setData] = useState<LookupResponse | null>(null)
  const [notFound, setNotFound] = useState('')
  const [busy, setBusy] = useState(false)
  const [camera, setCamera] = useState<CameraState>('closed')
  const [cameraMsg, setCameraMsg] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null)
  const lastDecodeRef = useRef<{ text: string; ts: number }>({ text: '', ts: 0 })
  const { toast } = useToast()

  const lookup = useCallback(async (raw: string) => {
    const q = raw.trim()
    if (!q) return
    setBusy(true)
    setNotFound('')
    try {
      const r = await api<LookupResponse>(`/api/lookup?barcode=${encodeURIComponent(q)}`)
      setData(r)
      beep(true)
    } catch (e) {
      setData(null)
      setNotFound(e instanceof Error ? e.message : String(e))
      beep(false)
    } finally {
      setBusy(false)
    }
  }, [])

  // kamera html5-qrcode (sama seperti halaman Scan)
  const stopScanner = useCallback(() => {
    const s = scannerRef.current
    scannerRef.current = null
    if (s) s.stop().then(() => s.clear()).catch(() => { /* elemen mungkin sudah lepas */ })
  }, [])

  useEffect(() => {
    if (camera !== 'opening') return
    let cancelled = false
    ;(async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')
        const scanner = new Html5Qrcode('camera-reader-look', {
          verbose: false,
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.ITF,
          ],
        })
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 250, height: 150 } },
          (decodedText: string) => {
            const now = Date.now()
            if (decodedText === lastDecodeRef.current.text && now - lastDecodeRef.current.ts < 2500) return
            lastDecodeRef.current = { text: decodedText, ts: now }
            setInput(decodedText)
            void lookup(decodedText)
          },
          () => { /* frame tanpa barcode — abaikan */ },
        )
        if (cancelled) {
          await scanner.stop().catch(() => {})
          scanner.clear()
          return
        }
        scannerRef.current = scanner
        setCamera('open')
      } catch (e) {
        if (cancelled) return
        setCameraMsg(e instanceof Error ? e.message : String(e))
        setCamera('error')
      }
    })()
    return () => { cancelled = true }
  }, [camera, lookup])

  useEffect(() => {
    if (camera === 'closed') stopScanner()
  }, [camera, stopScanner])
  useEffect(() => () => stopScanner(), [stopScanner])

  const close = () => {
    setOpen(false)
    setCamera('closed')
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const sortedSizes = data
    ? [...data.sizes].sort((a, b) => sizeOrderFn(a.sizeLabel, b.sizeLabel))
    : []

  return (
    <>
      {/* floating button — semua halaman, di atas tombol Visitor */}
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-36 right-4 md:bottom-24 md:right-6 z-[60] w-14 h-14 rounded-full bg-sky-600 text-white shadow-lg hover:bg-sky-500 active:scale-95 transition flex items-center justify-center"
        title="Looking Size Stock — cek ukuran tersedia lewat scan barcode"
        aria-label="Looking Size Stock"
      >
        <Icon name="search" className="w-6 h-6" />
      </button>

      <Modal open={open} onClose={close} title="Looking Size Stock — Cek Ukuran Tersedia" wide>
        <div className="p-4 space-y-4">
          <p className="text-xs text-zinc-400 leading-5">
            Scan barcode barang (contoh <b className="text-zinc-200">50410261214</b> = artikel <b className="text-zinc-200">504102612</b> / kode <b className="text-zinc-200">504102612HT</b>) lalu tabel ukuran tersedia muncul otomatis.
          </p>

          {/* input + kamera */}
          <form
            onSubmit={(e) => { e.preventDefault(); void lookup(input) }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <Input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Scan barcode / ketik 11 digit / artikel 9 digit…"
              className="flex-1 font-mono tracking-wide py-3 min-w-0"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              autoFocus
            />
            <div className="flex gap-2">
              <Button type="submit" disabled={busy || !input.trim()} className="flex-1 sm:flex-none">
                <Icon name="search" className="w-4 h-4" /> Cek
              </Button>
              <Button type="button" variant="secondary" onClick={() => setCamera('opening')} title="Scan pakai kamera HP">
                <Icon name="camera" className="w-4 h-4" />
                <span className="hidden sm:inline">Kamera</span>
              </Button>
            </div>
          </form>

          {camera !== 'closed' && (
            <div className="rounded-xl overflow-hidden bg-zinc-900 border border-white/10 p-3 space-y-2">
              <div id="camera-reader-look" className="min-h-[200px] flex items-center justify-center" />
              {camera === 'opening' && <div className="text-sm text-zinc-400 text-center">Membuka kamera… izinkan akses kamera di browser.</div>}
              {camera === 'error' && (
                <div className="text-sm text-rose-400 text-center">
                  Gagal membuka kamera: {cameraMsg}
                  <div className="mt-2"><Button size="sm" onClick={() => { setCameraMsg(''); setCamera('opening') }}>Coba Lagi</Button></div>
                </div>
              )}
              {camera === 'open' && <div className="text-xs text-zinc-400 text-center">Arahkan barcode ke kamera — hasil tabel ukuran muncul otomatis.</div>}
              <div className="flex justify-center">
                <Button size="sm" variant="secondary" onClick={() => setCamera('closed')}>Tutup Kamera</Button>
              </div>
            </div>
          )}

          {/* hasil */}
          {busy && <div className="text-xs text-zinc-400 text-center py-2">Mencari artikel…</div>}
          {notFound && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-400/30 px-3 py-2.5 text-sm text-rose-200 flex items-start gap-2">
              <Icon name="warn" className="w-4 h-4 mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{notFound}</span>
            </div>
          )}

          {data && (
            <div className="space-y-3">
              <div className="rounded-xl bg-white/5 border border-white/10 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-extrabold text-lg text-white font-mono">{data.kode}</div>
                    <div className="text-xs text-zinc-400 mt-0.5">
                      {data.deptDetail || '-'} · {data.dept || '-'} {data.hjp ? `· ${rupiah(data.hjp)}` : ''}{data.disc ? ` · disc ${data.disc}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Badge tone="green">Tersedia: {angka(data.stockRealTotal)} pcs</Badge>
                    <Badge tone="zinc">Master Q: {angka(data.globalQ)}</Badge>
                    {data.colors.length > 1 && <Badge tone="amber">{data.colors.length} varian warna</Badge>}
                  </div>
                </div>
                {data.colors.length > 1 && (
                  <div className="mt-2 text-[11px] text-zinc-400 leading-5">
                    Varian: {data.colors.map((c) => `${c.kode} (${c.q})`).join(' · ')} — stock real dihitung per artikel (semua warna).
                  </div>
                )}
              </div>

              {/* TABLE UKURAN TERSEDIA */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-1.5">Table Ukuran Tersedia</div>
                <div className="rounded-xl border border-white/10 overflow-hidden">
                  <table className="w-full text-sm">
                    <thead className="bg-zinc-800 text-zinc-200">
                      <tr>
                        <th className="px-4 py-2 text-left font-semibold">Ukuran</th>
                        <th className="px-3 py-2 text-center font-semibold">Kode Size</th>
                        <th className="px-3 py-2 text-right font-semibold">Tersedia</th>
                        <th className="px-3 py-2 text-center font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/8">
                      {sortedSizes.map((s) => (
                        <tr key={s.sizeLabel} className={cx(s.real > 0 && 'bg-emerald-500/5')}>
                          <td className="px-4 py-2 font-bold text-zinc-100">{s.sizeLabel}</td>
                          <td className="px-3 py-2 text-center font-mono text-xs text-zinc-400">{s.sizeCode || '-'}</td>
                          <td className={cx('px-3 py-2 text-right font-extrabold', s.real > 0 ? 'text-emerald-300' : s.real < 0 ? 'text-rose-400' : 'text-zinc-400')}>
                            {angka(s.real)} pcs
                          </td>
                          <td className="px-3 py-2 text-center">
                            {s.real > 0 ? <Badge tone="green">TERSEDIA</Badge> : s.real < 0 ? <Badge tone="red">MINUS</Badge> : <Badge tone="zinc">HABIS</Badge>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-white/15 font-bold bg-white/5">
                        <td className="px-4 py-2" colSpan={2}>TOTAL</td>
                        <td className="px-3 py-2 text-right text-emerald-300">{angka(data.stockRealTotal)} pcs</td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          )}

          {!data && !notFound && !busy && (
            <div className="text-center text-sm text-zinc-500 py-6">
              Scan / ketik barcode untuk melihat ukuran yang tersedia.
            </div>
          )}
        </div>
      </Modal>
    </>
  )
}
