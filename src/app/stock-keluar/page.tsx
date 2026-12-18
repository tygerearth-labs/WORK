'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, angka, beep, jam, primeAudio, rupiah, tanggalID, Badge, Button, Card, CardHeader, EmptyState, Icon, Input, Modal, cx, useToast } from '@/components/ui'
import UploadStockButton from '@/components/upload-stock'
import type { OutEntry, SizeRow } from '@/lib/types'

interface OutGroup {
  artikel: string
  kode?: string
  dept?: string
  deptDetail?: string
  sizeLabel: string
  sizeCode: string
  qty: number
  hjp?: number
  lastTs: string
}

interface SessionData {
  recent: OutEntry[]
  today: {
    date: string
    count: number
    qty: number
    jenis: number
    nilai: number
    groups: OutGroup[]
  }
}

interface SizePickCtx {
  artikel: string
  sizeCode?: string
  master: { kode: string; dept: string; deptDetail: string; modul: string; hjp: number; disc: string; q: number } | null
  sizes: SizeRow[]
  code: 'SIZE_PERLU_DIPILIH' | 'SIZE_TIDAK_DIKENAL'
}

interface OutOk {
  ok: true
  jenis?: 'SJ' | 'RETUR'
  item: {
    kode: string
    artikel: string
    sizeCode: string
    sizeLabel: string
    qtyOut: number
    sisa: number
    hjp: number
    dept: string
    deptDetail: string
  }
}

type CameraState = 'closed' | 'opening' | 'open' | 'error'

export default function StockKeluarPage() {
  const [input, setInput] = useState('')
  const [lastOk, setLastOk] = useState<OutOk | null>(null)
  const [lastErr, setLastErr] = useState<{ message: string } | null>(null)
  const [flash, setFlash] = useState<'ok' | 'err' | null>(null)
  const [session, setSession] = useState<SessionData | null>(null)
  const [sizePick, setSizePick] = useState<SizePickCtx | null>(null)
  const [camera, setCamera] = useState<CameraState>('closed')
  const [cameraMsg, setCameraMsg] = useState('')
  /** feedback sesi kamera: jumlah scan sukses + kode terakhir */
  const [camScans, setCamScans] = useState(0)
  const [camLast, setCamLast] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const scannerRef = useRef<{ stop: () => Promise<void>; clear: () => void } | null>(null)
  /** anti "scan terus menerus": barcode yang MASIH terlihat di kamera tidak diterima ulang.
   *  Kode yang sama hanya diterima lagi setelah sempat HILANG dari frame ≥ 1,2 detik. */
  const camSeenRef = useRef<{ text: string; lastSeen: number; lastAccept: number }>({ text: '', lastSeen: 0, lastAccept: 0 })
  const { toast } = useToast()

  const refreshSession = useCallback(() => {
    api<SessionData>('/api/stock-out')
      .then(setSession)
      .catch((e) => toast(e.message, 'err'))
  }, [toast])

  useEffect(() => {
    refreshSession()
    inputRef.current?.focus()
  }, [refreshSession])

  const applyOk = useCallback((r: OutOk) => {
    setLastOk(r)
    setLastErr(null)
    setFlash('ok')
    beep(true)
    try { navigator.vibrate?.(120) } catch { /* tidak semua browser punya vibrate */ }
    refreshSession()
  }, [refreshSession])

  const handleError = useCallback((msg: string) => {
    setLastErr({ message: msg })
    setFlash('err')
    beep(false)
  }, [])

  const submit = useCallback(async (raw?: string) => {
    const barcode = (raw ?? input).trim()
    if (!barcode) return
    if (!raw) setInput('')
    setBusy(true)
    try {
      // SJ + Retur ke prinsipal digabung jadi SATU jenis "Barang Keluar" — tidak dibedakan lagi
      const r = await api<OutOk & { ok?: boolean; needSize?: boolean; message?: string }>('/api/stock-out', {
        method: 'POST',
        body: JSON.stringify({ barcode }),
      })
      if (r.ok) {
        applyOk(r as OutOk)
      } else if ('needSize' in r && r.needSize) {
        setLastOk(null)
        const ctx = r as unknown as SizePickCtx
        setSizePick(ctx)
        beep(false)
      } else {
        setLastOk(null)
        handleError(r.message || 'Scan gagal')
      }
    } catch (e) {
      handleError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }, [input, applyOk, handleError])

  const pickSize = useCallback(async (size: SizeRow) => {
    if (!sizePick) return
    const ctx = sizePick
    setSizePick(null)
    setBusy(true)
    try {
      const r = await api<OutOk & { ok?: boolean; message?: string }>('/api/stock-out', {
        method: 'POST',
        body: JSON.stringify({ artikel: ctx.artikel, sizeCode: size.code }),
      })
      if (r.ok) applyOk(r as OutOk)
      else handleError(r.message || 'Gagal')
    } catch (e) {
      handleError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }, [sizePick, applyOk, handleError])

  const undo = useCallback(async (id: string) => {
    try {
      const r = await api<{ ok?: boolean }>('/api/stock-out/undo', { method: 'POST', body: JSON.stringify({ id }) })
      if (r.ok) {
        toast('Entri stock keluar dibatalkan, qty dikembalikan', 'info')
        setLastOk(null)
        refreshSession()
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }, [toast, refreshSession])

  // ---- kamera (html5-qrcode) ----
  useEffect(() => {
    if (camera !== 'opening') return
    let disposed = false
    ;(async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')
        const scanner = new Html5Qrcode('camera-reader-out', {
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
          { fps: 10, qrbox: { width: 260, height: 150 } },
          (decodedText: string) => {
            const now = Date.now()
            const s = camSeenRef.current
            if (decodedText === s.text) {
              const gone = now - s.lastSeen // berapa lama barcode sempat hilang dari kamera
              s.lastSeen = now
              if (gone < 1200) return // masih terus terlihat di frame → JANGAN dihitung ulang
              if (now - s.lastAccept < 1500) return
              s.lastAccept = now
            } else {
              if (now - s.lastAccept < 700) return
              s.text = decodedText
              s.lastSeen = now
              s.lastAccept = now
            }
            setCamScans((c) => c + 1)
            setCamLast(decodedText)
            void submit(decodedText)
          },
          () => { /* frame tanpa barcode, abaikan */ },
        )
        if (disposed) {
          void scanner.stop()
          return
        }
        scannerRef.current = scanner
        setCamera('open')
      } catch (e) {
        if (disposed) return
        setCameraMsg(e instanceof Error ? e.message : String(e))
        setCamera('error')
      }
    })()
    return () => {
      disposed = true
      const s = scannerRef.current
      scannerRef.current = null
      if (s) {
        s.stop().then(() => s.clear()).catch(() => {})
      }
    }
  }, [camera, submit])

  const closeCamera = () => {
    setCamera('closed')
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const openCamera = () => {
    primeAudio() // AudioContext siap di gesture klik — supaya beep kamera tidak dibisukan browser
    camSeenRef.current = { text: '', lastSeen: 0, lastAccept: 0 }
    setCamScans(0)
    setCamLast('')
    setCamera('opening')
  }

  const groups = session?.today.groups || []
  const sortedForDoc = useMemo(() => [...groups].sort((a, b) => (a.kode || a.artikel).localeCompare(b.kode || b.artikel)), [groups])

  const docNo = session ? `SJ-${session.today.date.replaceAll('-', '')}` : 'SJ'
  const docDate = session ? session.today.date : ''

  // ---- report teks (copy-paste, format WA) ----
  const textReport = useMemo(() => {
    const lines: string[] = []
    lines.push('*STOCK KELUAR — WARGA NGAWI*')
    lines.push(`No: ${docNo}`)
    lines.push(`Tanggal: ${docDate ? tanggalID(docDate) : '-'}`)
    lines.push('--------------------------------')
    sortedForDoc.forEach((g, i) => {
      lines.push(`${i + 1}. ${g.kode || g.artikel} | ${g.dept || '-'} | ${g.sizeLabel} | ${g.qty} pcs | @${rupiah(g.hjp || 0)} | ${rupiah((g.hjp || 0) * g.qty)}`)
    })
    if (sortedForDoc.length === 0) lines.push('(belum ada barang keluar)')
    lines.push('--------------------------------')
    lines.push(`TOTAL: ${session?.today.qty || 0} pcs | ${rupiah(session?.today.nilai || 0)}`)
    return lines.join('\n')
  }, [sortedForDoc, docNo, docDate, session])

  const copyReport = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(textReport)
      setCopied(true)
      toast('Report teks dikopi ke clipboard', 'ok')
    } catch {
      const ta = taRef.current
      if (ta) {
        ta.focus()
        ta.select()
        const ok = document.execCommand('copy')
        setCopied(ok)
        toast(ok ? 'Report teks dikopi ke clipboard' : 'Gagal mengopi — salin manual dari kotak teks', ok ? 'ok' : 'err')
      }
    }
    setTimeout(() => setCopied(false), 2000)
  }, [textReport, toast])

  const printSJ = useCallback(() => {
    if (!session || session.today.groups.length === 0) {
      toast('Belum ada barang keluar hari ini', 'warn')
      return
    }
    document.body.classList.add('print-surat')
    const cleanup = () => {
      document.body.classList.remove('print-surat')
      window.removeEventListener('afterprint', cleanup)
    }
    window.addEventListener('afterprint', cleanup)
    setTimeout(cleanup, 60000)
    window.print()
  }, [session, toast])

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg md:text-xl font-extrabold text-white">Stock Keluar</h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Mengeluarkan stock real yang sudah ada (scan barang keluar). Setiap scan langsung <b>mengurangi</b> Stock Real Pop Up.
          <b>Surat Jalan (SJ)</b> dan <b>Retur ke Prinsipal</b> digabung jadi SATU jenis <b>Barang Keluar</b> — satu baris <b>Barang Keluar</b> di Report Omset.
          Bisa juga <b>Upload Excel</b> dengan template (tombol Template + Upload Excel di kartu sesi).
          Format barcode: <b>Artikel 9 digit + Kode Size 2 digit</b> — contoh <b>12007261213</b> = <b>120072612HT</b> size <b>L</b>.
        </p>
      </div>

      {/* Input scan */}
      <Card className={cx('p-4', flash === 'ok' && 'animate-flash-ok', flash === 'err' && 'ring-2 ring-red-400')}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="flex flex-col sm:flex-row gap-2"
        >
          <Input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Scan barcode keluar di sini / ketik manual (11 digit)…"
            className="flex-1 text-base md:text-lg font-mono tracking-wide py-3 min-w-0"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
          />
          <div className="flex gap-2">
            <Button type="submit" size="lg" disabled={busy || !input.trim()} className="flex-1 sm:flex-none">
              <Icon name="minus" className="w-5 h-5" /> Keluarkan
            </Button>
            <Button type="button" variant="secondary" size="lg" onClick={openCamera} title="Scan pakai kamera HP">
              <Icon name="camera" className="w-5 h-5" />
              <span className="hidden sm:inline">Kamera</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* Hasil scan terakhir */}
      {lastOk && (
        <Card className="p-4 border-amber-400/40 bg-amber-500/10 animate-pop">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-amber-500 text-white flex items-center justify-center shrink-0">
              <Icon name="out" className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-bold text-amber-900 text-base">
                {lastOk.item.kode} · Size {lastOk.item.sizeLabel}
                <span className="text-amber-700/70 text-sm font-semibold"> (kode {lastOk.item.sizeCode})</span>
              </div>
              <div className="text-xs text-amber-200 mt-1">
                {lastOk.item.dept || '-'} · {lastOk.item.deptDetail || '-'}{lastOk.item.hjp ? ` · ${rupiah(lastOk.item.hjp)}` : ''}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
                <Badge tone="amber">Keluar: {lastOk.item.qtyOut} pcs</Badge>
                <Badge tone="green">Sisa stock real: {lastOk.item.sisa} pcs</Badge>
              </div>
            </div>
          </div>
        </Card>
      )}

      {lastErr && (
        <Card className="p-4 border-rose-400/40 bg-rose-500/10 animate-pop">
          <div className="flex items-start gap-3">
            <Icon name="warn" className="w-6 h-6 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-bold text-rose-200 text-sm">Scan gagal</div>
              <div className="text-xs text-rose-200 mt-1 break-words">{lastErr.message}</div>
            </div>
          </div>
        </Card>
      )}

      {/* Sesi hari ini */}
      <Card>
        <CardHeader
          title={`Stock Keluar Hari Ini${session ? ` (${session.today.date})` : ''}`}
          desc={session ? `${session.today.qty} pcs · ${session.today.jenis} jenis · nilai ${rupiah(session.today.nilai)}` : ''}
          right={
            <div className="flex flex-wrap gap-2 justify-end">
              <Button variant="secondary" size="sm" onClick={refreshSession}>
                <Icon name="refresh" className="w-4 h-4" /> <span className="hidden sm:inline">Refresh</span>
              </Button>
              <UploadStockButton jenis="keluar" onDone={refreshSession} />
              <Button variant="primary" size="sm" onClick={printSJ}>
                <Icon name="download" className="w-4 h-4" /> Print Surat Jalan
              </Button>
              <Button variant="secondary" size="sm" onClick={copyReport}>
                <Icon name={copied ? 'check' : 'out'} className="w-4 h-4" /> {copied ? 'Terkopi!' : 'Copy Report'}
              </Button>
            </div>
          }
        />
        {session && groups.length > 0 ? (
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-sm min-w-[560px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                  <th className="px-4 py-2 font-semibold">Artikel</th>
                  <th className="px-2 py-2 font-semibold">Dept</th>
                  <th className="px-2 py-2 font-semibold text-center">Size</th>
                  <th className="px-2 py-2 font-semibold text-right">QTY</th>
                  <th className="px-2 py-2 font-semibold text-right">HJP</th>
                  <th className="px-2 py-2 font-semibold hidden md:table-cell">Terakhir</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {groups.map((g) => (
                  <tr key={`${g.artikel}-${g.sizeLabel}`}>
                    <td className="px-4 py-2">
                      <div className="font-mono font-semibold text-zinc-100 whitespace-nowrap">{g.kode || g.artikel}</div>
                      <div className="text-[10px] text-zinc-400 max-w-[220px] truncate" title={g.deptDetail}>{g.deptDetail || '-'}</div>
                    </td>
                    <td className="px-2 py-2 text-xs text-zinc-300 whitespace-nowrap">{g.dept || '-'}</td>
                    <td className="px-2 py-2 text-center">
                      <Badge tone="red">{g.sizeLabel}</Badge>
                    </td>
                    <td className="px-2 py-2 text-right font-bold text-amber-300">{g.qty}</td>
                    <td className="px-2 py-2 text-right whitespace-nowrap">{rupiah(g.hjp || 0)}</td>
                    <td className="px-2 py-2 text-xs text-zinc-400 hidden md:table-cell whitespace-nowrap">{jam(g.lastTs)} WIB</td>
                    <td className="px-2 py-2 text-right">
                      <button
                        className="text-zinc-400 hover:text-rose-400 p-1"
                        title="Batalkan entri keluar terakhir grup ini (qty dikembalikan)"
                        onClick={() => {
                          const entry = session.recent.find((e) => e.artikel === g.artikel && e.sizeLabel === g.sizeLabel)
                          if (entry) void undo(entry.id)
                        }}
                      >
                        <Icon name="x" className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-white/12 font-bold">
                  <td className="px-4 py-2" colSpan={3}>Total</td>
                  <td className="px-2 py-2 text-right text-amber-300">{session.today.qty}</td>
                  <td className="px-2 py-2 text-right">{rupiah(session.today.nilai)}</td>
                  <td className="px-2 py-2 hidden md:table-cell" />
                  <td className="px-2 py-2" />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <EmptyState
            title="Belum ada barang keluar hari ini"
            desc="Scan barcode barang yang keluar dengan scanner laptop atau kamera HP. Stock real akan langsung berkurang, lalu cetak Surat Jalan."
          />
        )}
      </Card>

      {/* Report teks copy-paste */}
      <Card>
        <CardHeader
          title="Report Teks (Copy-Paste)"
          desc="Klik Copy lalu tempel ke WhatsApp / teks laporan. Format sudah rapi satu baris per artikel."
          right={
            <Button variant={copied ? 'primary' : 'secondary'} size="sm" onClick={copyReport}>
              <Icon name={copied ? 'check' : 'out'} className="w-4 h-4" /> {copied ? 'Terkopi!' : 'Copy'}
            </Button>
          }
        />
        <div className="px-4 pb-4">
          <textarea
            ref={taRef}
            readOnly
            value={textReport}
            rows={Math.min(16, textReport.split('\n').length + 1)}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full rounded-xl border border-white/12 bg-white/5 p-3 font-mono text-xs text-zinc-100 outline-none focus:border-rose-400/40 focus:ring-2 focus:ring-red-100 resize-y"
          />
        </div>
      </Card>

      {/* Modal pilih size manual */}
      <Modal open={!!sizePick} onClose={() => setSizePick(null)} title={sizePick?.code === 'SIZE_TIDAK_DIKENAL' ? 'Kode size tidak dikenal — pilih ukuran' : 'Barcode tanpa kode size — pilih ukuran'}>
        {sizePick && (
          <div className="p-4 space-y-4">
            <div className="rounded-xl bg-white/5 p-3 text-sm">
              <div className="font-bold text-zinc-100">{sizePick.master?.kode || sizePick.artikel}</div>
              {sizePick.master && (
                <div className="text-xs text-zinc-400 mt-1">
                  {sizePick.master.deptDetail || '-'} · {rupiah(sizePick.master.hjp)}
                  {sizePick.sizeCode ? <span className="block mt-1 text-amber-200">Kode size &quot;{sizePick.sizeCode}&quot; tidak ada di MASTER SIZE — pilih manual:</span> : <span className="block mt-1 text-zinc-400">Barcode hanya berisi artikel (9 digit), tanpa kode size.</span>}
                </div>
              )}
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
              {sizePick.sizes.map((s) => (
                <button
                  key={s.code}
                  onClick={() => void pickSize(s)}
                  className="rounded-xl border border-white/20 bg-white/8 hover:bg-amber-500 hover:text-white hover:border-amber-500 px-2 py-2.5 text-sm font-bold transition-colors"
                >
                  {s.label}
                  <span className="block text-[10px] font-normal opacity-60">kode {s.code}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* Modal kamera */}
      <Modal open={camera !== 'closed'} onClose={closeCamera} title="Scan Kamera (Handphone)">
        <div className="p-4 space-y-3">
          <div id="camera-reader-out" className="rounded-xl overflow-hidden bg-zinc-900 min-h-[240px] flex items-center justify-center" />
          {camera === 'opening' && <div className="text-sm text-zinc-400 text-center">Membuka kamera… izinkan akses kamera di browser.</div>}
          {camera === 'error' && (
            <div className="text-sm text-rose-400 text-center">
              Gagal membuka kamera: {cameraMsg}
              <div className="mt-2 flex justify-center">
                <Button size="sm" onClick={() => { setCameraMsg(''); openCamera() }}>Coba Lagi</Button>
              </div>
            </div>
          )}
          {camera === 'open' && (
            <>
              {/* feedback scan: counter QTY besar — tiap barcode terbaca QTY berkurang + beep */}
              <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 px-4 py-3 text-center">
                <div key={camScans} className="text-3xl font-extrabold text-amber-300 animate-pop">{camScans}</div>
                <div className="text-[11px] text-zinc-300 mt-0.5">
                  QTY berhasil discan sesi kamera ini — stock real berkurang otomatis (beep + getar tiap berhasil)
                </div>
              </div>
              {camLast && (
                <div className="text-center font-mono text-xs text-zinc-300 break-all">
                  Terakhir: <b className="text-zinc-100">{camLast}</b>
                </div>
              )}
              <div className="text-xs text-zinc-400 text-center">Arahkan barcode ke kamera — scan berlanjut otomatis.</div>
            </>
          )}
          <div className="flex justify-center">
            <Button variant="secondary" onClick={closeCamera}>Tutup Kamera</Button>
          </div>
        </div>
      </Modal>

      {/* Area cetak Surat Jalan (hanya muncul saat print) */}
      <div id="surat-jalan-area" className="hidden text-black">
        <div style={{ fontFamily: 'ui-sans-serif, system-ui, sans-serif', color: '#000' }}>
          <div className="flex items-start justify-between border-b-2 border-black pb-3">
            <div>
              <div className="text-2xl font-extrabold tracking-tight">SURAT JALAN</div>
              <div className="text-sm font-bold">Warga Ngawi</div>
              <div className="text-[11px] text-black/70 mt-0.5">Pengeluaran stock / barang keluar</div>
            </div>
            <div className="text-xs text-right leading-5">
              <div>No: <b>{docNo}</b></div>
              <div>Tanggal: <b>{docDate ? tanggalID(docDate) : '-'}</b></div>
              <div suppressHydrationWarning>Dicetak: {new Date().toLocaleString('id-ID')}</div>
            </div>
          </div>

          <table className="w-full mt-4 text-xs border-collapse">
            <thead>
              <tr>
                <th className="border border-black px-2 py-1.5 w-8">No</th>
                <th className="border border-black px-2 py-1.5 text-left">Kode</th>
                <th className="border border-black px-2 py-1.5 text-left">Dept</th>
                <th className="border border-black px-2 py-1.5 text-left">Produk</th>
                <th className="border border-black px-2 py-1.5 text-center w-16">Ukuran</th>
                <th className="border border-black px-2 py-1.5 text-right w-12">Qty</th>
                <th className="border border-black px-2 py-1.5 text-right w-24">HJP</th>
                <th className="border border-black px-2 py-1.5 text-right w-28">Jumlah</th>
              </tr>
            </thead>
            <tbody>
              {sortedForDoc.map((g, i) => (
                <tr key={`${g.artikel}-${g.sizeLabel}`}>
                  <td className="border border-black px-2 py-1.5 text-center">{i + 1}</td>
                  <td className="border border-black px-2 py-1.5 font-semibold">{g.kode || g.artikel}</td>
                  <td className="border border-black px-2 py-1.5">{g.dept || '-'}</td>
                  <td className="border border-black px-2 py-1.5">{g.deptDetail || '-'}</td>
                  <td className="border border-black px-2 py-1.5 text-center font-semibold">{g.sizeLabel}</td>
                  <td className="border border-black px-2 py-1.5 text-right font-bold">{g.qty}</td>
                  <td className="border border-black px-2 py-1.5 text-right">{rupiah(g.hjp || 0)}</td>
                  <td className="border border-black px-2 py-1.5 text-right">{rupiah((g.hjp || 0) * g.qty)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-bold">
                <td className="border border-black px-2 py-1.5 text-right" colSpan={5}>TOTAL</td>
                <td className="border border-black px-2 py-1.5 text-right">{session?.today.qty || 0}</td>
                <td className="border border-black px-2 py-1.5" />
                <td className="border border-black px-2 py-1.5 text-right">{rupiah(session?.today.nilai || 0)}</td>
              </tr>
            </tfoot>
          </table>

          <div className="mt-3 text-[11px]">
            Jumlah jenis: <b>{sortedForDoc.length}</b> artikel/ukuran · Total qty: <b>{session?.today.qty || 0} pcs</b> · Total nilai: <b>{rupiah(session?.today.nilai || 0)}</b>
          </div>

          <div className="mt-10 flex justify-between text-xs">
            <div className="text-center">
              Diserahkan oleh,
              <div className="mt-16 border-t border-black w-48 mx-auto pt-1">(………………)</div>
            </div>
            <div className="text-center">
              Diterima oleh,
              <div className="mt-16 border-t border-black w-48 mx-auto pt-1">(………………)</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
