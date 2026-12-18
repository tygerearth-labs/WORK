'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, angka, beep, jam, primeAudio, rupiah, tanggalID, Badge, Button, Card, CardHeader, Icon, Input, Modal, Select, Spinner, StatCard, cx, useToast } from '@/components/ui'
import type {
  ControlBelumRow, ControlDisplayRow, ControlGetResponse, ControlOpnameRow, ControlResult,
  ControlScanOk, ControlScanResponse, ControlSession, SizeRow,
} from '@/lib/types'

type Tab = 'display' | 'opname'
type CameraState = 'closed' | 'opening' | 'open' | 'error'
type ScannerLike = { stop: () => Promise<void>; clear: () => void }
type OpnameFilter = 'all' | 'minus' | 'plus' | 'ok'

const PAGE_SIZE = 50 // pagination tabel display & belum-display — 50 baris per halaman

interface SizePickCtx {
  artikel: string
  sizeCode?: string
  master: { kode: string; dept: string; deptDetail: string; modul: string; hjp: number; disc: string; q: number } | null
  sizes: SizeRow[]
  code: 'SIZE_PERLU_DIPILIH' | 'SIZE_TIDAK_DIKENAL'
}

interface HistView {
  id: string
  label: string
  session: ControlSession
  result: ControlResult
}

/** Pesan error kamera yang mudah dipahami (kenapa + cara memperbaiki) */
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

/** chip kecil "M×2 · L×1" utk breakdown ukuran */
function SizeChips({ sizes }: { sizes: { label: string; qty: number }[] }) {
  if (sizes.length === 0) return <span className="text-zinc-400">-</span>
  return (
    <span className="font-mono text-[10px] text-zinc-300 whitespace-nowrap">
      {sizes.map((s) => `${s.label}×${s.qty}`).join(' · ')}
    </span>
  )
}

/** breakdown fisik/real per ukuran utk opname — yang selisih di-highlight */
function OpnameSizeChips({ sizes }: { sizes: { label: string; fisik: number; real: number }[] }) {
  if (sizes.length === 0) return <span className="text-zinc-400">-</span>
  return (
    <span className="font-mono text-[10px] whitespace-nowrap">
      {sizes.map((s) => (
        <span
          key={s.label}
          title={`${s.label}: fisik ${s.fisik} · sistem ${s.real}`}
          className={cx(
            'mr-1.5',
            s.fisik < s.real ? 'text-rose-300 font-bold' : s.fisik > s.real ? 'text-amber-300 font-bold' : 'text-zinc-400',
          )}
        >
          {s.label} {s.fisik}/{s.real}
        </span>
      ))}
    </span>
  )
}

/** badge selisih opname per artikel */
function SelisihBadge({ selisih, status }: { selisih: number; status: ControlOpnameRow['status'] }) {
  if (status === 'ok') return <Badge tone="green">cocok</Badge>
  if (status === 'minus') return <Badge tone="red">{selisih} hilang</Badge>
  return <Badge tone="amber">+{selisih} ekstra</Badge>
}

export default function ControllingPage() {
  const [tab, setTab] = useState<Tab>('display')
  const [data, setData] = useState<ControlGetResponse | null>(null)
  const [input, setInput] = useState('')
  const [lastOk, setLastOk] = useState<ControlScanOk | null>(null)
  const [lastErr, setLastErr] = useState<{ message: string } | null>(null)
  const [flash, setFlash] = useState<'ok' | 'err' | null>(null)
  const [busy, setBusy] = useState(false)
  const [sizePick, setSizePick] = useState<SizePickCtx | null>(null)
  const [opnameFilter, setOpnameFilter] = useState<OpnameFilter>('all')
  const [histView, setHistView] = useState<HistView | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirmDlg, setConfirmDlg] = useState<{ kind: 'reset' | 'finish' } | null>(null)
  const [adjRow, setAdjRow] = useState<ControlOpnameRow | null>(null)
  const [adjNote, setAdjNote] = useState('')
  const [adjBusy, setAdjBusy] = useState(false)
  /** halaman tabel "yang display" & "belum display" (client-side, 50 baris/halaman) */
  const [dispPage, setDispPage] = useState(1)
  const [belumPage, setBelumPage] = useState(1)

  // ---- kamera (html5-qrcode) — pola sama dgn halaman Scan ----
  const [camera, setCamera] = useState<CameraState>('closed')
  const [cameraMsg, setCameraMsg] = useState('')
  const [camLabel, setCamLabel] = useState('')
  const [camCount, setCamCount] = useState(0)
  const [camScans, setCamScans] = useState(0)
  const [camLast, setCamLast] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const taRef = useRef<HTMLTextAreaElement>(null)
  const cameraRef = useRef<ScannerLike | null>(null)
  const camIdRef = useRef<string | null>(null)
  const devicesRef = useRef<{ id: string; label: string }[]>([])
  /** anti "scan terus menerus": kode sama hanya diterima lagi setelah hilang dari frame ≥ 1,2 detik */
  const camSeenRef = useRef<{ text: string; lastSeen: number; lastAccept: number }>({ text: '', lastSeen: 0, lastAccept: 0 })
  const { toast } = useToast()

  const load = useCallback((t: Tab) => {
    api<ControlGetResponse>(`/api/controlling?type=${t}`)
      .then(setData)
      .catch((e) => toast(e.message, 'err'))
  }, [toast])

  useEffect(() => {
    load(tab)
    inputRef.current?.focus()
  }, [tab, load])

  const applyOk = useCallback((r: ControlScanOk) => {
    setLastOk(r)
    setLastErr(null)
    setFlash('ok')
    beep(true)
    try { navigator.vibrate?.(120) } catch { /* tidak semua browser punya vibrate */ }
    load(tab)
  }, [load, tab])

  /** ADJUST HASIL OPNAME: sinkronkan stock real ke fisik per ukuran — ber-keterangan wajib */
  const openAdjust = (x: ControlOpnameRow) => {
    setAdjRow(x)
    setAdjNote(`Opname ${tanggalID(new Date().toISOString())}: fisik ${x.fisik} pcs, sisa sistem ${x.real} pcs`)
  }

  const submitAdjust = async () => {
    const x = adjRow
    if (!x) return
    const sizes = x.sizes
      .filter((s) => s.fisik !== s.real)
      .map((s) => ({ label: s.label, delta: s.fisik - s.real }))
    if (sizes.length === 0) {
      toast('Tidak ada ukuran berselisih pada artikel ini', 'warn')
      return
    }
    setAdjBusy(true)
    try {
      const r = await api<{ ok: boolean; done: string; adjusted: { label: string; before: number; after: number }[] }>('/api/controlling', {
        method: 'POST',
        body: JSON.stringify({ type: 'opname', action: 'adjust', artikel: x.artikel, sizes, note: adjNote.trim() }),
      })
      if (r.ok) {
        toast(`Stock disesuaikan ke fisik: ${r.adjusted.map((a) => `${a.label} ${a.before}→${a.after}`).join(', ')} — tercatat ber-keterangan`, 'ok')
        setAdjRow(null)
        load('opname')
      } else {
        toast('Adjust gagal', 'err')
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setAdjBusy(false)
    }
  }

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
      const r = await api<ControlScanResponse>('/api/controlling', { method: 'POST', body: JSON.stringify({ type: tab, barcode }) })
      if (r.ok) {
        applyOk(r)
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
  }, [input, tab, applyOk, handleError, toast])

  const pickSize = useCallback(async (size: SizeRow) => {
    if (!sizePick) return
    const ctx = sizePick
    setSizePick(null)
    setBusy(true)
    try {
      const r = await api<ControlScanResponse>('/api/controlling', {
        method: 'POST',
        body: JSON.stringify({ type: tab, artikel: ctx.artikel, sizeCode: size.code }),
      })
      if (r.ok) applyOk(r)
      else if ('message' in r) handleError(r.message)
    } catch (e) {
      handleError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      inputRef.current?.focus()
    }
  }, [sizePick, tab, applyOk, handleError])

  // submit di ref supaya effect kamera tidak ikut jalan saat state input berubah
  const submitRef = useRef(submit)
  useEffect(() => { submitRef.current = submit }, [submit])

  const stopScanner = useCallback(() => {
    const s = cameraRef.current
    cameraRef.current = null
    if (s) {
      s.stop().then(() => s.clear()).catch(() => { /* elemen mungkin sudah lepas dari DOM */ })
    }
  }, [])

  useEffect(() => {
    if (camera !== 'opening') return
    let cancelled = false
    ;(async () => {
      try {
        const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode')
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
            // getCameras gagal (mis. izin belum diberikan) — fallback facingMode
          }
        }
        const scanner = new Html5Qrcode('control-camera-reader', {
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
              const gone = now - s.lastSeen
              s.lastSeen = now
              if (gone < 1200) return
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

  useEffect(() => {
    if (camera === 'closed') stopScanner()
  }, [camera, stopScanner])
  useEffect(() => () => stopScanner(), [stopScanner])

  const closeCamera = () => {
    setCamera('closed')
    camIdRef.current = null
    setTimeout(() => inputRef.current?.focus(), 100)
  }

  const openCamera = () => {
    primeAudio()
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

  // ---------- aksi sesi ----------
  const doAction = useCallback(async (action: 'undo' | 'reset' | 'finish' | 'deleteEntry', entryId?: string) => {
    setBusy(true)
    try {
      const r = await api<{ ok: boolean; done?: string; removed?: unknown; flag?: string; totalPcs?: number; artikelCount?: number }>(
        '/api/controlling',
        { method: 'POST', body: JSON.stringify({ type: tab, action, entryId }) },
      )
      if (action === 'undo' && r.done === 'undo') toast('Scan terakhir dibatalkan', 'info')
      if (action === 'reset') {
        toast('Sesi direset — mulai sesi baru', 'info')
        setLastOk(null)
        setLastErr(null)
      }
      if (action === 'finish' && r.done === 'finish') {
        toast(`Sesi disimpan: ${r.totalPcs} pcs · ${r.artikelCount} artikel — ${r.flag}`, 'ok')
        setLastOk(null)
        setLastErr(null)
      }
      load(tab)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setBusy(false)
      setConfirmDlg(null)
      inputRef.current?.focus()
    }
  }, [tab, toast, load])

  const openHistory = async (id: string, label: string) => {
    try {
      const r = await api<{ session: ControlSession; result: ControlResult }>(`/api/controlling?type=${tab}&historyId=${id}`)
      setHistView({ id, label, session: r.session, result: r.result })
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    }
  }

  // ---------- report teks (copy-paste WA) ----------
  const textReport = useMemo(() => {
    const lines: string[] = []
    const r = data?.result
    if (!r) return ''
    if (r.kind === 'display') {
      lines.push('*CEK DISPLAY — WARGA NGAWI*')
      lines.push(`Tanggal: ${tanggalID(new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10))}`)
      lines.push(`Display: ${r.summary.artikelCount} artikel · ${angka(r.summary.totalPcs)} pcs`)
      lines.push('--------------------------------')
      if (r.belum.length === 0) {
        lines.push('SEMUA ARTIKEL SUDAH TERDISPLAY')
      } else {
        lines.push(`BELUM TERDISPLAY (${r.belum.length} artikel · ${angka(r.summary.belumPcs)} pcs):`)
        r.belum.forEach((b, i) => {
          lines.push(`${i + 1}. ${b.kode} — sisa ${b.sisa} (${b.sizes.map((s) => `${s.label}:${s.qty}`).join(' · ')})`)
        })
      }
    } else {
      const s = r.summary
      lines.push('*STOCK OPNAME — WARGA NGAWI*')
      lines.push(`Tanggal: ${tanggalID(new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10))}`)
      lines.push(`Fisik ${angka(s.totalFisik)} pcs · Sistem ${angka(s.totalReal)} pcs · Selisih ${angka(s.totalSelisih)}`)
      lines.push('--------------------------------')
      const minus = r.rows.filter((x) => x.status === 'minus')
      const plus = r.rows.filter((x) => x.status === 'plus')
      if (minus.length === 0 && plus.length === 0) {
        lines.push(`SEMUA COCOK (${s.okCount} artikel)`)
      } else {
        if (minus.length) {
          lines.push(`MINUS — INDIKASI HILANG (${minus.length} artikel · ${angka(s.minusPcs)} pcs):`)
          minus.forEach((x, i) => {
            lines.push(`${i + 1}. ${x.kode} — fisik ${x.fisik} · sistem ${x.real} (${x.selisih})`)
          })
        }
        if (plus.length) {
          lines.push(`PLUS — EKSTRA DARI CATATAN (${plus.length} artikel · ${angka(s.plusPcs)} pcs):`)
          plus.forEach((x, i) => {
            lines.push(`${i + 1}. ${x.kode} — fisik ${x.fisik} · sistem ${x.real} (+${x.selisih})`)
          })
        }
        lines.push(`Cocok: ${s.okCount} artikel`)
      }
    }
    return lines.join('\n')
  }, [data])

  const copyReport = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(textReport)
      setCopied(true)
      toast('Report dikopi — tinggal paste ke WhatsApp', 'ok')
    } catch {
      const ta = taRef.current
      if (ta) {
        ta.focus()
        ta.select()
        const ok = document.execCommand('copy')
        setCopied(ok)
        toast(ok ? 'Report dikopi' : 'Gagal mengopi — salin manual dari kotak teks', ok ? 'ok' : 'err')
      }
    }
    setTimeout(() => setCopied(false), 2000)
  }, [textReport, toast])

  // ---------- render hasil ----------
  const session = data?.session || null
  const result = data?.result || null

  const paginated = <T,>(rows: T[], page: number): { rows: T[]; pages: number; cur: number } => {
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
    const cur = Math.min(page, pages)
    return { rows: rows.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE), pages, cur }
  }

  const renderResultTables = (r: ControlResult, isHist = false) => {
    if (r.kind === 'display') {
      const disp = paginated(r.displayed, dispPage)
      const belum = paginated(r.belum, belumPage)
      return (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-4 pb-0">
            <StatCard label="Pcs Display" value={angka(r.summary.totalPcs)} sub="hasil scan display" tone="blue" />
            <StatCard label="Artikel Display" value={angka(r.summary.artikelCount)} sub="artikel unik terdisplay" tone="green" />
            <StatCard
              label="Belum Display"
              value={angka(r.summary.belumCount)}
              sub={`${angka(r.summary.belumPcs)} pcs stok tidak terdisplay — dari total sisa stock real ${angka(r.summary.stokSisa)} pcs`}
              tone="red"
            />
            <StatCard label="Display > Stok" value={angka(r.summary.overCount)} sub="qty display lebih dari stock real" tone="amber" />
          </div>
          {/* tabel artikel yang display */}
          <div className="px-4 pt-4">
            <div className="text-[11px] font-bold uppercase tracking-wide text-zinc-400 mb-2">Artikel yang display ({r.displayed.length})</div>
            {r.displayed.length === 0 ? (
              <div className="text-xs text-zinc-400 py-2">Belum ada scan — scan barcode barang di display.</div>
            ) : (
              <div className="overflow-x-auto scrollbar-thin rounded-xl border border-white/10" role="region" aria-label="Tabel artikel yang terdisplay" tabIndex={0}>
                <table className="w-full text-sm min-w-[560px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8 bg-white/5">
                      <th scope="col" className="px-3 py-2 font-semibold">Kode</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Produk</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Ukuran</th>
                      <th scope="col" className="px-2 py-2 font-semibold text-right">Display</th>
                      <th scope="col" className="px-2 py-2 font-semibold text-right">Stok Real</th>
                      <th scope="col" className="px-2 py-2 hidden md:table-cell">Terakhir</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {disp.rows.map((d: ControlDisplayRow) => (
                      <tr key={d.artikel} className={cx('hover:bg-white/5', d.over && 'bg-amber-500/10')}>
                        <td className="px-3 py-2 font-mono font-semibold text-zinc-100 whitespace-nowrap">
                          {d.kode}
                          {d.over && <Badge tone="amber" className="ml-1.5">display &gt; stok</Badge>}
                        </td>
                        <td className="px-2 py-2 text-xs text-zinc-300 max-w-[200px] truncate">{d.deptDetail || d.dept || '-'}</td>
                        <td className="px-2 py-2"><SizeChips sizes={d.sizes} /></td>
                        <td className="px-2 py-2 text-right font-bold text-sky-200 tabular-nums">{d.qty}</td>
                        <td className="px-2 py-2 text-right tabular-nums text-zinc-400">{d.sisa}</td>
                        <td className="px-2 py-2 text-xs text-zinc-400 hidden md:table-cell">{jam(d.lastTs)} WIB</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {disp.pages > 1 && (
              <div className="flex items-center justify-between gap-2 py-2">
                <span className="text-[11px] text-zinc-400">Halaman {disp.cur} dari {disp.pages} — {angka(r.displayed.length)} artikel (50/halaman)</span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={disp.cur <= 1} onClick={() => setDispPage(disp.cur - 1)}>
                    <Icon name="left" className="w-3.5 h-3.5" /> Sebelumnya
                  </Button>
                  <Button variant="secondary" size="sm" disabled={disp.cur >= disp.pages} onClick={() => setDispPage(disp.cur + 1)}>
                    Berikutnya <Icon name="right" className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
          {/* tabel belum terdisplay */}
          <div className="px-4 pt-4 pb-4">
            <div className="text-[11px] font-bold uppercase tracking-wide text-zinc-400 mb-2">
              Belum terdisplay ({r.belum.length}) — ada stok tapi tidak ada di hasil scan display
            </div>
            {r.belum.length === 0 ? (
              <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-3 text-xs text-emerald-200 flex items-center gap-2">
                <Icon name="check" className="w-4 h-4 shrink-0" /> Semua artikel ber-stok sudah terdisplay — tidak ada yang terlewat.
              </div>
            ) : (
              <div className="overflow-x-auto scrollbar-thin rounded-xl border border-amber-400/20" role="region" aria-label="Tabel artikel belum terdisplay" tabIndex={0}>
                <table className="w-full text-sm min-w-[560px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8 bg-amber-500/10">
                      <th scope="col" className="px-3 py-2 font-semibold">Kode</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Produk</th>
                      <th scope="col" className="px-2 py-2 font-semibold">Ukuran (stok)</th>
                      <th scope="col" className="px-2 py-2 font-semibold text-right">Sisa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/8">
                    {belum.rows.map((b: ControlBelumRow) => (
                      <tr key={b.artikel} className="hover:bg-white/5 bg-amber-500/[0.04]">
                        <td className="px-3 py-2 font-mono font-semibold text-amber-200 whitespace-nowrap">{b.kode}</td>
                        <td className="px-2 py-2 text-xs text-zinc-300 max-w-[200px] truncate">{b.deptDetail || b.dept || '-'}</td>
                        <td className="px-2 py-2"><SizeChips sizes={b.sizes} /></td>
                        <td className="px-2 py-2 text-right font-bold text-amber-200 tabular-nums">{b.sisa}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {belum.pages > 1 && (
              <div className="flex items-center justify-between gap-2 py-2">
                <span className="text-[11px] text-zinc-400">Halaman {belum.cur} dari {belum.pages} — {angka(r.belum.length)} artikel (50/halaman)</span>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" disabled={belum.cur <= 1} onClick={() => setBelumPage(belum.cur - 1)}>
                    <Icon name="left" className="w-3.5 h-3.5" /> Sebelumnya
                  </Button>
                  <Button variant="secondary" size="sm" disabled={belum.cur >= belum.pages} onClick={() => setBelumPage(belum.cur + 1)}>
                    Berikutnya <Icon name="right" className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </>
      )
    }
    const filtered = r.rows.filter((x) => opnameFilter === 'all' || x.status === opnameFilter)
    return (
      <>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 p-4 pb-0">
          <StatCard label="Fisik (scan)" value={angka(r.summary.totalFisik)} sub="hasil hitung fisik" tone="blue" />
          <StatCard label="Sisa Sistem (aktual)" value={angka(r.summary.totalReal)} sub="sisa stock real sekarang — acuan opname" />
          <StatCard label="Selisih" value={angka(r.summary.totalSelisih)} sub="fisik - sisa sistem" tone={r.summary.totalSelisih < 0 ? 'red' : r.summary.totalSelisih > 0 ? 'amber' : 'green'} />
          <StatCard label="Minus" value={angka(r.summary.minusCount)} sub={`${angka(r.summary.minusPcs)} pcs indikasi hilang`} tone="red" />
          <StatCard label="Plus" value={angka(r.summary.plusCount)} sub={`${angka(r.summary.plusPcs)} pcs ekstra`} tone="amber" />
        </div>
        <div className="px-4 pt-4 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div className="text-[11px] font-bold uppercase tracking-wide text-zinc-400">
              Per artikel: fisik vs sistem ({filtered.length} baris{opnameFilter !== 'all' ? ` · filter ${opnameFilter}` : ''})
            </div>
            {!isHist && (
              <Select value={opnameFilter} onChange={(e) => setOpnameFilter(e.target.value as OpnameFilter)} className="text-xs py-1.5 w-auto" aria-label="Filter status opname">
                <option value="all">Semua status</option>
                <option value="minus">Minus saja (hilang)</option>
                <option value="plus">Plus saja (ekstra)</option>
                <option value="ok">Cocok saja</option>
              </Select>
            )}
          </div>
          <div className="overflow-x-auto scrollbar-thin rounded-xl border border-white/10" role="region" aria-label="Tabel perbandingan fisik vs sistem per artikel" tabIndex={0}>
            <table className="w-full text-sm min-w-[640px]">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wide text-zinc-400 border-b border-white/8 bg-white/5">
                  <th scope="col" className="px-3 py-2 font-semibold">Kode</th>
                  <th scope="col" className="px-2 py-2 font-semibold">Produk</th>
                  <th scope="col" className="px-2 py-2 font-semibold">Ukuran (fisik/sisa aktual)</th>
                  <th scope="col" className="px-2 py-2 font-semibold text-right">Fisik</th>
                  <th scope="col" className="px-2 py-2 font-semibold text-right">Sisa Aktual</th>
                  <th scope="col" className="px-2 py-2 font-semibold text-right">Selisih</th>
                  {!isHist && <th scope="col" className="px-2 py-2 font-semibold text-center">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {filtered.map((x: ControlOpnameRow) => (
                  <tr
                    key={x.artikel}
                    className={cx('hover:bg-white/5', x.status === 'minus' && 'bg-rose-500/[0.07]', x.status === 'plus' && 'bg-amber-500/[0.06]')}
                  >
                    <td className="px-3 py-2 font-mono font-semibold text-zinc-100 whitespace-nowrap">
                      {x.kode}
                      {x.noStock && <span title="Artikel ini tidak ada di stock real sama sekali" className="ml-1.5 text-[10px] text-amber-300">tanpa stok</span>}
                    </td>
                    <td className="px-2 py-2 text-xs text-zinc-300 max-w-[190px] truncate">{x.deptDetail || x.dept || '-'}</td>
                    <td className="px-2 py-2"><OpnameSizeChips sizes={x.sizes} /></td>
                    <td className="px-2 py-2 text-right font-bold text-sky-200 tabular-nums">{x.fisik}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-zinc-400">{x.real}</td>
                    <td className="px-2 py-2 text-right"><SelisihBadge selisih={x.selisih} status={x.status} /></td>
                    {!isHist && (
                      <td className="px-2 py-2 text-center">
                        {x.selisih !== 0 ? (
                          <Button size="sm" variant="secondary" onClick={() => openAdjust(x)} title="Sinkronkan sisa stock real ke jumlah fisik per ukuran — tercatat ber-keterangan di ledger adjust">
                            Adjust
                          </Button>
                        ) : (
                          <span className="text-[10px] text-zinc-500">cocok</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr><td colSpan={isHist ? 6 : 7} className="px-3 py-4 text-center text-xs text-zinc-400">Tidak ada baris untuk filter ini.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="mt-2 text-[10px] text-zinc-400">
            Minus = fisik lebih sedikit dari SISA STOCK AKTUAL sistem (indikasi hilang/salah catat) · Plus = fisik lebih banyak (ekstra / masuk belum tercatat) · angka ukuran = fisik/sisa aktual.
            Tombol <b>Adjust</b> menyamakan sisa stock real dengan fisik per ukuran — WAJIB keterangan, tercatat di ledger adjust &amp; terlihat sebagai komponen Adjust di halaman Stock Real (angka Masuk/stock awal tidak berubah).
          </div>
        </div>
      </>
    )
  }

  const tabBtn = (id: Tab, label: string, icon: string) => (
    <Button
      type="button"
      id={`tab-${id}`}
      role="tab"
      aria-selected={tab === id}
      aria-controls="panel-controlling"
      tabIndex={tab === id ? 0 : -1}
      variant={tab === id ? 'primary' : 'secondary'}
      size="sm"
      className="flex-1 sm:flex-none px-4 py-2"
      onClick={() => setTab(id)}
      onKeyDown={(e) => {
        // pola tabs: panah kiri/kanan pindah tab (WCAG 2.1.1 Keyboard)
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        const next: Tab = tab === 'display' ? 'opname' : 'display'
        setTab(next)
        requestAnimationFrame(() => document.getElementById(`tab-${next}`)?.focus())
      }}
    >
      <Icon name={icon} className="w-4 h-4" /> {label}
    </Button>
  )

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg md:text-xl font-extrabold text-white">Controlling</h1>
        <p className="text-xs text-zinc-400 mt-0.5">
          Scan fisik untuk kontrol pop up: <b>Cek Display</b> = semua barang di display (cek artikel yang belum terdisplay) ·
          <b> Stock Opname</b> = semua barang fisik (selisih minus/plus vs stock real — kontrol kehilangan).
          Scan di sini <b>tidak mengubah stock real</b>.
        </p>
      </div>

      {/* Tabs — tablist/tab/tabpanel (WCAG 4.1.2 Name, Role, Value) */}
      <div role="tablist" aria-label="Mode controlling" className="flex flex-wrap gap-2">
        {tabBtn('display', 'Cek Display', 'eye')}
        {tabBtn('opname', 'Stock Opname', 'scan')}
      </div>

      <div id="panel-controlling" role="tabpanel" aria-labelledby={tab === 'display' ? 'tab-display' : 'tab-opname'} className="space-y-4">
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
            aria-label={tab === 'display' ? 'Scan barcode barang di display' : 'Scan barcode semua barang fisik di pop up'}
            placeholder={tab === 'display' ? 'Scan barcode barang di display…' : 'Scan SEMUA barang fisik di pop up…'}
            className="flex-1 text-base md:text-lg font-mono tracking-wide py-3 min-w-0"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            inputMode="text"
          />
          <div className="flex gap-2">
            <Button type="submit" size="lg" disabled={busy || !input.trim()} className="flex-1 sm:flex-none">
              <Icon name="plus" className="w-5 h-5" /> Catat
            </Button>
            <Button type="button" variant="secondary" size="lg" onClick={openCamera} title="Scan pakai kamera HP" aria-label="Buka kamera untuk scan barcode" className="px-4">
              <Icon name="camera" className="w-5 h-5" />
              <span className="hidden sm:inline">Kamera</span>
            </Button>
          </div>
        </form>
      </Card>

      {/* Hasil scan terakhir — diumumkan ke screen reader (WCAG 4.1.3 Status Messages) */}
      {lastOk && (
        <div role="status" aria-live="polite">
        <Card className="p-4 border-emerald-400/40 bg-emerald-500/10 animate-pop">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <Icon name="check" className="w-6 h-6" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-bold text-emerald-200 text-base">
                {lastOk.item.kode} · Size {lastOk.item.sizeLabel}
              </div>
              <div className="text-xs text-emerald-200/80 mt-0.5">
                {lastOk.item.deptDetail || lastOk.item.dept || '-'}{lastOk.item.hjp ? ` · ${rupiah(lastOk.item.hjp)}` : ''}
              </div>
              <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
                <Badge tone="green">barcode ini: {lastOk.barcodePcs} pcs</Badge>
                <Badge tone="blue">artikel ini: {lastOk.artikelPcs} pcs</Badge>
                <Badge tone="zinc">total sesi: {lastOk.totalPcs} pcs</Badge>
              </div>
            </div>
          </div>
        </Card>
        </div>
      )}

      {lastErr && (
        <div role="alert" aria-live="assertive">
        <Card className="p-4 border-rose-400/40 bg-rose-500/10 animate-pop">
          <div className="flex items-start gap-3">
            <Icon name="warn" className="w-6 h-6 text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="font-bold text-rose-200 text-sm">Scan gagal</div>
              <div className="text-xs text-rose-200 mt-1 break-words">{lastErr.message}</div>
            </div>
          </div>
        </Card>
        </div>
      )}

      {/* Sesi aktif */}
      <Card>
        <CardHeader
          title={tab === 'display' ? 'Sesi Cek Display' : 'Sesi Stock Opname'}
          desc={
            session
              ? `Mulai ${tanggalID(session.startedAt)} ${jam(session.startedAt)} WIB · ${session.entries.length}x scan · ${new Set(session.entries.map((e) => e.artikel)).size} artikel`
              : 'Belum ada sesi — scan pertama otomatis membuka sesi baru'
          }
          right={
            session ? (
              <div className="flex flex-wrap gap-2 justify-end">
                <Button variant="secondary" size="sm" disabled={busy || session.entries.length === 0} onClick={() => void doAction('undo')} title="Batalkan scan terakhir">
                  <Icon name="x" className="w-4 h-4" /> Undo Terakhir
                </Button>
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmDlg({ kind: 'reset' })} title="Buang sesi ini dan mulai dari nol">
                  <Icon name="refresh" className="w-4 h-4" /> Reset
                </Button>
                <Button variant="success" size="sm" disabled={busy || session.entries.length === 0} onClick={() => setConfirmDlg({ kind: 'finish' })} title="Selesaikan sesi — hasil diarsipkan ke riwayat">
                  <Icon name="check" className="w-4 h-4" /> Selesai &amp; Simpan
                </Button>
              </div>
            ) : undefined
          }
        />
        {/* scan terakhir sesi (terbaru di atas) — bisa hapus per entri */}
        {session && session.entries.length > 0 ? (
          <div className="px-4 py-3 border-b divider-glass">
            <div className="text-[10px] font-bold uppercase tracking-wide text-zinc-400 mb-2">Scan terakhir (maks 8)</div>
            <div className="flex flex-wrap gap-1.5">
              {[...session.entries].slice(-8).reverse().map((e) => (
                <span key={e.id} className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/5 pl-2 pr-0.5 py-0.5 text-[11px]">
                  <span className="font-mono font-bold text-zinc-100">{e.artikel}</span>
                  <Badge tone="zinc">{e.sizeLabel}</Badge>
                  <span className="text-zinc-400">{jam(e.ts)}</span>
                  <button
                    type="button"
                    className="w-7 h-7 rounded-md bg-rose-500/10 border border-rose-400/30 text-rose-300 hover:bg-rose-500/20 flex items-center justify-center"
                    aria-label={`Hapus scan ${e.artikel} ${e.sizeLabel}`}
                    title="Hapus entri ini"
                    onClick={() => void doAction('deleteEntry', e.id)}
                  >
                    <Icon name="x" className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        ) : null}
        {/* hasil perbandingan — spinner saat fetch pertama, bukan empty state menyesatkan */}
        {data && result ? renderResultTables(result) : (
          <div className="flex flex-col items-center justify-center py-10 gap-2" role="status" aria-live="polite">
            <Spinner />
            <div className="text-xs text-zinc-400">Memuat hasil…</div>
          </div>
        )}
      </Card>

      {/* Report teks */}
      {result && (
        <Card>
          <CardHeader
            title="Report Teks (Copy-Paste)"
            desc={tab === 'display' ? 'Ringkasan cek display: yang terdisplay + yang belum.' : 'Ringkasan opname: minus (indikasi hilang) & plus (ekstra).'}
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
              aria-label="Report teks siap kopi — tempel ke WhatsApp"
              value={textReport}
              rows={Math.min(16, textReport.split('\n').length + 1)}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-xl border border-white/12 bg-white/5 p-3 font-mono text-xs text-zinc-100 outline-none focus:border-rose-400/40 focus:ring-2 focus:ring-rose-400/20 resize-y"
            />
          </div>
        </Card>
      )}

      {/* Riwayat sesi selesai */}
      {data && data.history.length > 0 && (
        <Card>
          <CardHeader title="Riwayat Sesi" desc="Sesi yang sudah diselesaikan & disimpan (maks 12 terakhir per tab). Klik untuk melihat hasil lengkapnya." />
          <ul className="divide-y divide-white/8">
            {data.history.map((h) => (
              <li key={h.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-zinc-100">
                    {tanggalID(h.finishedAt)} · {jam(h.finishedAt)} WIB
                  </div>
                  <div className="text-[11px] text-zinc-400 truncate">
                    {angka(h.totalPcs)} pcs · {h.artikelCount} artikel · mulai {jam(h.startedAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Badge tone={h.flag.startsWith('semua') || h.flag.includes('0 minus · 0 plus') ? 'green' : 'amber'}>{h.flag}</Badge>
                  <Button variant="secondary" size="sm" onClick={() => void openHistory(h.id, `${tanggalID(h.finishedAt)} ${jam(h.finishedAt)} WIB`)}>
                    <Icon name="eye" className="w-4 h-4" /> Lihat
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      </div>{/* /tabpanel-controlling */}

      {/* Modal konfirmasi reset/finish */}
      <Modal open={!!confirmDlg} onClose={() => setConfirmDlg(null)} title={confirmDlg?.kind === 'reset' ? 'Reset sesi?' : 'Selesaikan & simpan sesi?'}>
        <div className="p-4 space-y-4 text-sm text-zinc-300">
          {confirmDlg?.kind === 'reset' ? (
            <>
              <p>Seluruh hasil scan di sesi <b>{tab === 'display' ? 'Cek Display' : 'Stock Opname'}</b> ini akan <b className="text-rose-300">dibuang</b> dan sesi mulai dari nol. Stock real <b>tidak terpengaruh</b>.</p>
              <div className="flex gap-2 justify-end">
                <Button variant="ghost" onClick={() => setConfirmDlg(null)}>Batal</Button>
                <Button variant="danger" onClick={() => void doAction('reset')} disabled={busy}>Ya, Reset</Button>
              </div>
            </>
          ) : (
            <>
              <p>Sesi akan <b>ditutup &amp; disimpan</b> ke riwayat (bisa dilihat lagi kapan saja). Scan berikutnya membuka sesi baru. Stock real <b>tidak terpengaruh</b> — sesi ini hanya catatan kontrol.</p>
              <div className="flex gap-2 justify-end">
                <Button variant="ghost" onClick={() => setConfirmDlg(null)}>Batal</Button>
                <Button variant="success" onClick={() => void doAction('finish')} disabled={busy}>Selesaikan</Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {/* Modal riwayat */}
      {/* Modal ADJUST hasil opname — sinkron sisa stock real ke fisik, wajib keterangan */}
      <Modal open={!!adjRow} onClose={() => setAdjRow(null)} title={`Adjust ${adjRow?.kode || ''} ke jumlah fisik`} wide>
        {adjRow && (
          <div className="p-4 space-y-3">
            <div className="text-xs text-zinc-300">
              QTY acuan = <b>sisa stock aktual</b> (bukan stock awal). Setiap ukuran berselisih akan disesuaikan:
            </div>
            <div className="rounded-xl border border-white/10 overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-wide text-zinc-400 bg-white/5 border-b border-white/8">
                    <th className="px-3 py-2">Ukuran</th>
                    <th className="px-2 py-2 text-right">Sisa Sistem</th>
                    <th className="px-2 py-2 text-right">Fisik</th>
                    <th className="px-2 py-2 text-right">Adjust</th>
                    <th className="px-2 py-2 text-right">Setelah</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/8">
                  {adjRow.sizes.filter((s) => s.fisik !== s.real).map((s) => (
                    <tr key={s.label}>
                      <td className="px-3 py-2 font-bold text-zinc-100">{s.label}</td>
                      <td className="px-2 py-2 text-right text-zinc-400 tabular-nums">{s.real}</td>
                      <td className="px-2 py-2 text-right text-sky-200 font-bold tabular-nums">{s.fisik}</td>
                      <td className={cx('px-2 py-2 text-right font-bold tabular-nums', s.fisik - s.real > 0 ? 'text-amber-300' : 'text-rose-300')}>
                        {s.fisik - s.real > 0 ? `+${s.fisik - s.real}` : s.fisik - s.real}
                      </td>
                      <td className="px-2 py-2 text-right text-emerald-200 font-bold tabular-nums">{s.fisik}</td>
                    </tr>
                  ))}
                  {adjRow.sizes.filter((s) => s.fisik !== s.real).length === 0 && (
                    <tr><td colSpan={5} className="px-3 py-3 text-center text-xs text-zinc-400">Semua ukuran sudah cocok.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Keterangan (wajib — tercatat di riwayat adjust & halaman Stock Real)</label>
              <textarea
                value={adjNote}
                onChange={(e) => setAdjNote(e.target.value.slice(0, 200))}
                rows={2}
                className="w-full rounded-xl bg-white/5 border border-white/12 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-rose-400/50 outline-none resize-none"
                placeholder="mis. Opname 18/12: 1 pcs rusak display, 1 pcs tidak ketemu"
              />
            </div>
            <div className="flex gap-2 pt-1">
              <Button
                onClick={() => void submitAdjust()}
                disabled={adjBusy || !adjNote.trim() || adjRow.sizes.every((s) => s.fisik === s.real)}
              >
                {adjBusy ? <Spinner className="w-4 h-4" /> : <Icon name="check" className="w-4 h-4" />} Simpan Adjust
              </Button>
              <Button variant="secondary" onClick={() => setAdjRow(null)}>Batal</Button>
            </div>
            <div className="text-[11px] text-zinc-400">
              Stock real langsung berubah sesuai fisik. Angka Masuk (stock awal) di halaman Stock Real TIDAK berubah —
              selisih muncul sebagai komponen <b>Adjust</b> dalam persamaan sisa = masuk − keluar − terjual + adjust.
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!histView} onClose={() => setHistView(null)} wide title={`Riwayat ${histView?.result.kind === 'display' ? 'Cek Display' : 'Stock Opname'} — ${histView?.label || ''}`}>
        {histView && (
          <div className="max-h-[70vh] overflow-y-auto scrollbar-thin">
            {renderResultTables(histView.result, true)}
          </div>
        )}
      </Modal>

      {/* Modal pilih size manual */}
      <Modal open={!!sizePick} onClose={() => setSizePick(null)} title={sizePick?.code === 'SIZE_TIDAK_DIKENAL' ? 'Kode size tidak dikenal — pilih ukuran' : 'Barcode tanpa kode size — pilih ukuran'}>
        {sizePick && (
          <div className="p-4 space-y-4">
            <div className="rounded-xl bg-white/5 p-3 text-sm">
              <div className="font-bold text-zinc-100">{sizePick.artikel}</div>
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
          <div id="control-camera-reader" className="rounded-xl overflow-hidden bg-zinc-900 min-h-[240px] flex items-center justify-center" />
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
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/30 px-4 py-3 text-center">
                <div key={camScans} className="text-3xl font-extrabold text-emerald-300 animate-pop">{camScans}</div>
                <div className="text-[11px] text-zinc-300 mt-0.5">
                  pcs berhasil discan sesi kamera ini — langsung masuk tabel <b>{tab === 'display' ? 'Cek Display' : 'Stock Opname'}</b>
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
