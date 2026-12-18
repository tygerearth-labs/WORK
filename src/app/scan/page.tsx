'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, angka, beep, jam, primeAudio, rupiah, tanggalID, Badge, Button, Card, CardHeader, EmptyState, Icon, Input, Modal, StatCard, cx, useToast } from '@/components/ui'
import UploadStockButton from '@/components/upload-stock'
import type { ScanEntry, ScanOk, ScanResponse, SizeRow } from '@/lib/types'

const PAGE_SIZE = 50 // pagination tabel — 50 baris per halaman biar halaman tetap ringan

interface SessionData {
  recent: ScanEntry[]
  /** riwayat scan terpaginasi (terbaru duluan) */
  log: {
    rows: ScanEntry[]
    total: number
    qty: number
    page: number
    pageSize: number
  }
  /** PATOKAN total barang masuk = Σ masuk di Stock Real (bukan Σ log — log dibatasi entri terakhir) */
  totalMasuk: number
  today: {
    date: string
    scanCount: number
    qty: number
    uniqueArtikel: number
    groups: {
      artikel: string
      kode?: string
      sizeLabel: string
      sizeCode: string
      qty: number
      lastTs: string
      deptDetail?: string
      modul?: string
      hjp?: number
    }[]
  }
}

interface SizePickCtx {
  artikel: string
  sizeCode?: string
  master: { kode: string; dept: string; deptDetail: string; modul: string; hjp: number; disc: string; q: number } | null
  sizes: SizeRow[]
  code: 'SIZE_PERLU_DIPILIH' | 'SIZE_TIDAK_DIKENAL'
}

type CameraState = 'closed' | 'opening' | 'open' | 'error'

type ScannerLike = { stop: () => Promise<void>; clear: () => void }

/** Pesan error kamera yang mudah dipahami (indah: kenapa + cara memperbaiki) */
function friendlyCameraError(e: unknown): string {
  const err = e as { name?: string; code?: number; message?: string }
  const name = err?.name || ''
  const msg = err?.message || String(e)
  const s = `${name} ${msg}`
  if (/NotAllowed|Permission|denied/i.test(s)) return 'Izin kamera ditolak. Buka pengaturan izin kamera di browser (ikon gembok di address bar), izinkan kamera, lalu coba lagi.'
  if (/NotFound|DevicesNotFound|no camera/i.test(s)) return 'Kamera tidak ditemukan di perangkat ini.'
  if (/NotReadable|TrackStart|CouldNotStartVideo|in use/i.test(s)) return 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi kamera lain lalu coba lagi.'
  if (/secure|https/i.test(s)) return 'Kamera hanya bisa dipakai lewat HTTPS (atau localhost). Buka aplikasi dengan alamat https://…'
  return msg || 'Kamera gagal dibuka.'
}

export default function ScanPage() {
  const [input, setInput] = useState('')
  const [lastOk, setLastOk] = useState<ScanOk | null>(null)
  const [lastErr, setLastErr] = useState<{ message: string } | null>(null)
  const [flash, setFlash] = useState<'ok' | 'err' | null>(null)
  const [session, setSession] = useState<SessionData | null>(null)
  /** halaman tabel riwayat scan (server-side) & tabel sesi hari ini (client-side) */
  const [logPage, setLogPage] = useState(1)
  const [groupPage, setGroupPage] = useState(1)
  const [sizePick, setSizePick] = useState<SizePickCtx | null>(null)
  const [camera, setCamera] = useState<CameraState>('closed')
  const [cameraMsg, setCameraMsg] = useState('')
  const [camLabel, setCamLabel] = useState('')
  const [camCount, setCamCount] = useState(0)
  /** feedback sesi kamera: jumlah scan sukses + kode terakhir (biar kelihatan tiap tambahan QTY) */
  const [camScans, setCamScans] = useState(0)
  const [camLast, setCamLast] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const cameraRef = useRef<ScannerLike | null>(null)
  const camIdRef = useRef<string | null>(null)
  const devicesRef = useRef<{ id: string; label: string }[]>([])
  /** anti "scan terus menerus": barcode yang MASIH terlihat di kamera tidak diterima ulang.
   *  Kode yang sama hanya diterima lagi setelah sempat HILANG dari frame ≥ 1,2 detik
   *  (berarti pengguna benar-benar mengarahkan ulang / scan fisik berikutnya). */
  const camSeenRef = useRef<{ text: string; lastSeen: number; lastAccept: number }>({ text: '', lastSeen: 0, lastAccept: 0 })
  const { toast } = useToast()

  const refreshSession = useCallback(() => {
    api<SessionData>(`/api/scan?page=${logPage}&pageSize=${PAGE_SIZE}`)
      .then(setSession)
      .catch((e) => toast(e.message, 'err'))
  }, [toast, logPage])

  useEffect(() => {
    refreshSession()
    inputRef.current?.focus()
  }, [refreshSession])

  const applyOk = useCallback((r: ScanOk) => {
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
      const r = await api<ScanResponse>('/api/scan', { method: 'POST', body: JSON.stringify({ barcode }) })
      if (r.ok) {
        applyOk(r)
        if (r.warning) toast(r.warning, 'warn')
      } else if ('needSize' in r && r.needSize) {
        setLastOk(null)
        setSizePick(r)
        beep(false)
      } else {
        setLastOk(null)
        handleError(r.message)
      }
    } catch (e) {
      handleError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }, [input, applyOk, handleError, toast])

  const pickSize = useCallback(async (size: SizeRow) => {
    if (!sizePick) return
    const ctx = sizePick
    setSizePick(null)
    setBusy(true)
    try {
      const r = await api<ScanResponse>('/api/scan', {
        method: 'POST',
        body: JSON.stringify({ artikel: ctx.artikel, sizeCode: size.code }),
      })
      if (r.ok) applyOk(r)
      else if ('message' in r) handleError(r.message)
    } catch (e) {
      handleError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }, [sizePick, applyOk, handleError])

  const undo = useCallback(async (id: string) => {
    try {
      const r = await api<{ ok?: boolean }>('/api/scan/undo', { method: 'POST', body: JSON.stringify({ id }) })
      if (r.ok) {
        toast('Scan dibatalkan', 'info')
        setLastOk(null)
        refreshSession()
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }, [toast, refreshSession])

  // ---- kamera (html5-qrcode) ----
  // submit disimpan di ref supaya effect kamera TIDAK ikut jalan saat state input berubah
  // (dulu: submit berubah identitas -> cleanup jalan -> scanner di-stop tepat setelah start -> kamera error)
  const submitRef = useRef(submit)
  useEffect(() => { submitRef.current = submit }, [submit])

  const stopScanner = useCallback(() => {
    const s = cameraRef.current
    cameraRef.current = null
    if (s) {
      s.stop().then(() => s.clear()).catch(() => { /* elemen mungkin sudah lepas dari DOM */ })
    }
  }, [])

  // buka kamera: hanya bergantung pada state `camera` (bukan submit)
  useEffect(() => {
    if (camera !== 'opening') return
    let cancelled = false
    ;(async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')

        // pilih kamera: pakai kamera belakang (paling pas untuk scan barcode)
        let camId = camIdRef.current
        if (!camId) {
          try {
            const cams = await Html5Qrcode.getCameras()
            if (cancelled) return
            devicesRef.current = cams.map((c) => ({ id: c.id, label: c.label }))
            setCamCount(cams.length)
            const idx = cams.findIndex((c) => /back|rear|belakang|environment|world/i.test(c.label))
            const pick = idx >= 0 ? cams[idx] : cams.length >= 2 ? cams[cams.length - 1] : cams[0]
            if (pick) {
              camId = pick.id
              camIdRef.current = camId
            }
          } catch {
            // getCameras gagal (mis. izin belum diberikan di beberapa browser) — fallback facingMode
          }
        }

        const scanner = new Html5Qrcode('camera-reader', {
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
        if (cancelled) return
        await scanner.start(
          camId ? { deviceId: { exact: camId } } : { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 250, height: 150 } },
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
            submitRef.current(decodedText)
          },
          () => { /* frame tanpa barcode, abaikan */ },
        )
        // bila komponen sudah dibongkar saat menunggu start — matikan lagi
        if (cancelled) {
          await scanner.stop().catch(() => {})
          scanner.clear()
          return
        }
        const label = devicesRef.current.find((d) => d.id === camId)?.label || ''
        setCamLabel(/back|rear|belakang|environment/i.test(label) ? 'Kamera belakang' : label ? 'Kamera depan' : camId ? 'Kamera perangkat' : 'Kamera bawaan')
        cameraRef.current = scanner
        setCamera('open')
      } catch (e) {
        if (cancelled) return
        setCameraMsg(friendlyCameraError(e))
        setCamera('error')
      }
    })()
    return () => { cancelled = true }
  }, [camera])

  // matikan scanner saat modal ditutup & saat komponen unmount
  useEffect(() => {
    if (camera === 'closed') stopScanner()
  }, [camera, stopScanner])
  useEffect(() => () => stopScanner(), [stopScanner])

  const closeCamera = () => {
    setCamera('closed')
    camIdRef.current = null
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const groupsToday = session?.today.groups || []
  const sortedGroups = useMemo(
    () => [...groupsToday].sort((a, b) => (a.kode || a.artikel).localeCompare(b.kode || b.artikel)),
    [groupsToday],
  )
  // pagination sesi hari ini — 50 grup per halaman (client-side, data sudah di memori)
  const groupPages = Math.max(1, Math.ceil(sortedGroups.length / PAGE_SIZE))
  const curGroupPage = Math.min(groupPage, groupPages)
  const groupRows = useMemo(
    () => sortedGroups.slice((curGroupPage - 1) * PAGE_SIZE, curGroupPage * PAGE_SIZE),
    [sortedGroups, curGroupPage],
  )

  // ---- report teks barang masuk (copy-paste, format WA, satu baris per artikel) ----
  const textReport = useMemo(() => {
    const lines: string[] = []
    lines.push('*STOCK MASUK — WARGA NGAWI*')
    lines.push(`Tanggal: ${session ? tanggalID(session.today.date) : '-'}`)
    lines.push('--------------------------------')
    sortedGroups.forEach((g, i) => {
      lines.push(`${i + 1}. ${g.kode || g.artikel} | ${g.sizeLabel} | ${g.qty} pcs | @${rupiah(g.hjp || 0)} | ${rupiah((g.hjp || 0) * g.qty)}`)
    })
    if (sortedGroups.length === 0) lines.push('(belum ada barang masuk)')
    lines.push('--------------------------------')
    const nilai = sortedGroups.reduce((s, g) => s + (g.hjp || 0) * g.qty, 0)
    lines.push(`TOTAL: ${session?.today.qty || 0} pcs | ${rupiah(nilai)}`)
    return lines.join('\n')
  }, [sortedGroups, session])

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

  const openCamera = () => {
    primeAudio() // AudioContext siap di gesture klik — supaya beep kamera tidak dibisukan browser
    camSeenRef.current = { text: '', lastSeen: 0, lastAccept: 0 }
    setCamScans(0)
    setCamLast('')
    setCamera('opening')
  }

  const switchCamera = () => {
    const cams = devicesRef.current
    if (cams.length < 2) return
    const idx = cams.findIndex((c) => c.id === camIdRef.current)
    const next = cams[(idx + 1) % cams.length]
    camIdRef.current = next.id
    stopScanner()
    setCamera('closed')
    setTimeout(() => setCamera('opening'), 350)
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg md:text-xl font-extrabold text-white">Scan Stock Masuk</h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Scanner laptop: klik kolom di bawah lalu scan (Enter otomatis). Handphone: gunakan Scan Kamera.
          Bisa juga <b>Upload Excel</b> dengan template (tombol Template + Upload Excel di kartu sesi).
          Format barcode: <b>Artikel 9 digit + Kode Size 2 digit</b> — contoh <b>12007261213</b> = artikel <b>120072612</b> size <b>13 (L)</b>.
        </p>
      </div>

      {/* patokan & ringkasan */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        <StatCard
          label="Total Scan Masuk (patokan)"
          value={session ? angka(session.totalMasuk) : '-'}
          sub="Σ barang masuk di Stock Real — patokan sejati, cocok dgn kolom Masuk (Scan) halaman Stock Real"
          tone="green"
        />
        <StatCard
          label="Sesi Hari Ini"
          value={session ? `${angka(session.today.qty)} pcs` : '-'}
          sub={session ? `${angka(session.today.scanCount)}x scan · ${session.today.uniqueArtikel} artikel unik` : 'memuat…'}
          tone="blue"
        />
        <StatCard
          label="Log Scan Tersimpan"
          value={session ? `${angka(session.log.total)} entri` : '-'}
          sub={session ? `${angka(session.log.qty)} pcs pada log — log menyimpan entri terbaru saja, patokan tetap dihitung dari Stock Real` : 'memuat…'}
        />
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
            placeholder="Scan barcode di sini / ketik manual (11 digit)…"
            className="flex-1 text-base md:text-lg font-mono tracking-wide py-3 min-w-0"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
          />
          <div className="flex gap-2">
            <Button type="submit" size="lg" disabled={busy || !input.trim()} className="flex-1 sm:flex-none">
              <Icon name="plus" className="w-5 h-5" /> Masukkan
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
        <Card className="p-4 border-emerald-400/40 bg-emerald-500/10 animate-pop">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Icon name="check" className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-bold text-emerald-900 text-base">
                {lastOk.item.info?.kode || lastOk.item.artikel} · Size {lastOk.item.sizeLabel}
                <span className="text-emerald-700/70 text-sm font-semibold"> (kode {lastOk.item.sizeCode})</span>
              </div>
              <div className="text-xs text-emerald-200 mt-1">
                {lastOk.item.info?.deptDetail || '-'} · {lastOk.item.info?.modul || '-'}
                {lastOk.item.info?.hjp ? ` · ${rupiah(lastOk.item.info.hjp)}` : ''}
                {lastOk.item.info?.disc ? ` · ${lastOk.item.info.disc}` : ''}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
                <Badge tone="green">Stock real: {lastOk.item.qty} pcs</Badge>
                <Badge tone="zinc">Stock global master: {lastOk.item.masterQ} pcs</Badge>
                {lastOk.item.colorCount > 1 && <Badge tone="amber">{lastOk.item.colorCount} varian warna</Badge>}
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
          title={`Sesi Scan Hari Ini${session ? ` (${session.today.date})` : ''}`}
          desc={session ? `${session.today.qty} pcs · ${session.today.scanCount}x scan · ${session.today.uniqueArtikel} artikel unik` : ''}
          right={
            <div className="flex flex-wrap gap-2 justify-end">
              <UploadStockButton jenis="masuk" onDone={refreshSession} />
            </div>
          }
        />
        {session && session.today.groups.length > 0 ? (
          <>
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                    <th className="px-4 py-2 font-semibold">Artikel</th>
                    <th className="px-2 py-2 font-semibold">Size</th>
                    <th className="px-2 py-2 font-semibold hidden sm:table-cell">Produk</th>
                    <th className="px-2 py-2 font-semibold text-right">Qty</th>
                    <th className="px-2 py-2 font-semibold hidden md:table-cell">Terakhir</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {groupRows.map((g) => (
                    <tr key={`${g.artikel}-${g.sizeLabel}`}>
                      <td className="px-4 py-2 font-mono font-semibold text-zinc-100">
                        {g.kode || g.artikel}
                      </td>
                      <td className="px-2 py-2"><Badge tone="red">{g.sizeLabel}</Badge></td>
                      <td className="px-2 py-2 text-xs text-zinc-300 hidden sm:table-cell max-w-[220px] truncate">{g.deptDetail || g.modul || '-'}</td>
                      <td className="px-2 py-2 text-right font-bold">{g.qty}</td>
                      <td className="px-2 py-2 text-xs text-zinc-400 hidden md:table-cell">{jam(g.lastTs)} WIB</td>
                      <td className="px-2 py-2 text-right">
                        <button
                          className="text-zinc-400 hover:text-rose-400 p-1"
                          title="Batalkan entri scan terakhir grup ini"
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
              </table>
            </div>
            {/* pager sesi hari ini — 50 grup per halaman */}
            {groupPages > 1 && (
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-white/8">
                <span className="text-xs text-zinc-400">
                  Halaman {curGroupPage} dari {groupPages} — {angka(sortedGroups.length)} grup (50/halaman)
                </span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={curGroupPage <= 1} onClick={() => setGroupPage(curGroupPage - 1)}>
                    <Icon name="left" className="w-4 h-4" /> Sebelumnya
                  </Button>
                  <Button variant="secondary" size="sm" disabled={curGroupPage >= groupPages} onClick={() => setGroupPage(curGroupPage + 1)}>
                    Berikutnya <Icon name="right" className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : (
          <EmptyState
            title="Belum ada scan hari ini"
            desc="Scan barcode barang masuk dengan scanner laptop atau kamera HP, atau upload Excel dengan template. Setiap masukan langsung menambah Stock Real Pop Up."
          />
        )}
      </Card>

      {/* Riwayat scan (log) — terpaginasi server-side, 50 baris per halaman */}
      <Card>
        <CardHeader
          title={`Riwayat Scan${session ? ` — ${angka(session.log.total)} entri · ${angka(session.log.qty)} pcs` : ''}`}
          desc="Log entri scan terbaru (terbaru duluan). Batas log 2.000 entri — total patokan tetap benar karena dihitung dari Stock Real."
        />
        {session && session.log.rows.length > 0 ? (
          <>
            <div className="overflow-x-auto scrollbar-thin">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8">
                    <th className="px-4 py-2 font-semibold">Barcode</th>
                    <th className="px-2 py-2 font-semibold">Artikel</th>
                    <th className="px-2 py-2 font-semibold">Size</th>
                    <th className="px-2 py-2 font-semibold hidden sm:table-cell">Produk</th>
                    <th className="px-2 py-2 font-semibold text-right">Qty</th>
                    <th className="px-2 py-2 font-semibold hidden md:table-cell">Waktu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {session.log.rows.map((e) => (
                    <tr key={e.id} className="hover:bg-white/5">
                      <td className="px-4 py-2 font-mono text-xs text-zinc-300">{e.barcode}</td>
                      <td className="px-2 py-2 font-mono font-semibold text-zinc-100">{e.artikel}</td>
                      <td className="px-2 py-2"><Badge tone="red">{e.sizeLabel}</Badge></td>
                      <td className="px-2 py-2 text-xs text-zinc-300 hidden sm:table-cell max-w-[220px] truncate">{e.deptDetail || e.modul || '-'}</td>
                      <td className="px-2 py-2 text-right font-bold">+{e.qty}</td>
                      <td className="px-2 py-2 text-xs text-zinc-400 hidden md:table-cell whitespace-nowrap">{tanggalID(e.ts.slice(0, 10))} · {jam(e.ts)} WIB</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {session.log.total > session.log.pageSize && (
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-white/8">
                <span className="text-xs text-zinc-400">
                  Halaman {session.log.page} dari {Math.ceil(session.log.total / session.log.pageSize)} — {angka(session.log.total)} entri (50/halaman)
                </span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={session.log.page <= 1} onClick={() => setLogPage((p) => Math.max(1, p - 1))}>
                    <Icon name="left" className="w-4 h-4" /> Sebelumnya
                  </Button>
                  <Button variant="secondary" size="sm" disabled={session.log.page >= Math.ceil(session.log.total / session.log.pageSize)} onClick={() => setLogPage((p) => p + 1)}>
                    Berikutnya <Icon name="right" className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : (
          <EmptyState title="Log scan kosong" desc="Belum ada entri scan tersimpan — scan barcode atau upload Excel stock masuk." />
        )}
      </Card>

      {/* Report teks barang masuk (copy-paste WA) */}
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
            className="w-full rounded-xl border border-white/12 bg-white/5 p-3 font-mono text-xs text-zinc-100 outline-none focus:border-rose-400/40 focus:ring-2 focus:ring-rose-400/20 resize-y"
          />
        </div>
      </Card>

      {/* Modal pilih size manual */}
      <Modal open={!!sizePick} onClose={() => setSizePick(null)} title={sizePick?.code === 'SIZE_TIDAK_DIKENAL' ? 'Kode size tidak dikenal — pilih ukuran' : 'Barcode tanpa kode size — pilih ukuran'}>
        {sizePick && (
          <div className="p-4 space-y-4">
            <div className="rounded-xl bg-white/5 p-3 text-sm">
              <div className="font-bold text-zinc-100">{sizePick.artikel}</div>
              {sizePick.master && (
                <div className="text-xs text-zinc-400 mt-1">
                  {sizePick.master.deptDetail || '-'} · {sizePick.master.modul || '-'} · {rupiah(sizePick.master.hjp)}
                  {sizePick.sizeCode ? <span className="block mt-1 text-amber-200">Kode size &quot;{sizePick.sizeCode}&quot; tidak ada di MASTER SIZE — pilih manual:</span> : <span className="block mt-1 text-zinc-400">Barcode hanya berisi artikel (9 digit), tanpa kode size.</span>}
                </div>
              )}
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-5 gap-2">
              {sizePick.sizes.map((s) => (
                <button
                  key={s.code}
                  onClick={() => void pickSize(s)}
                  className="rounded-xl border border-white/20 bg-white/8 hover:bg-red-600 hover:text-white hover:border-red-600 px-2 py-2.5 text-sm font-bold transition-colors"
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
          <div id="camera-reader" className="rounded-xl overflow-hidden bg-zinc-900 min-h-[240px] flex items-center justify-center" />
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
              {/* feedback scan: counter QTY besar — tiap barcode terbaca QTY bertambah + beep */}
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 px-4 py-3 text-center">
                <div key={camScans} className="text-3xl font-extrabold text-emerald-300 animate-pop">{camScans}</div>
                <div className="text-[11px] text-zinc-300 mt-0.5">
                  QTY berhasil discan sesi kamera ini — otomatis masuk tabel <b>Sesi Hari Ini</b> (beep + getar tiap berhasil)
                </div>
              </div>
              {camLast && (
                <div className="text-center font-mono text-xs text-zinc-300 break-all">
                  Terakhir: <b className="text-zinc-100">{camLast}</b>
                </div>
              )}
              <div className="text-xs text-zinc-400 text-center">{camLabel} — arahkan barcode ke kamera, scan berlanjut otomatis.</div>
            </>
          )}
          <div className="flex justify-center gap-2">
            {camCount > 1 && (
              <Button variant="secondary" onClick={switchCamera}>
                <Icon name="camera" className="w-4 h-4" /> Ganti Kamera
              </Button>
            )}
            <Button variant="secondary" onClick={closeCamera}>Tutup Kamera</Button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
