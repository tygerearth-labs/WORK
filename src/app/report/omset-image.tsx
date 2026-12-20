'use client'

import { useCallback, useEffect, useRef } from 'react'
import { Button, Icon, useToast } from '@/components/ui'
import type { OmsetReportResponse } from '@/lib/types'

/**
 * PANEL REPORT OMSET versi GAMBAR (ala Excel) — preview + tombol Simpan Gambar (PNG).
 *
 * Digambar langsung di <canvas> (bukan html2canvas) supaya:
 *  - hasil PNG identik & tajam (dirender 2x, siap kirim WhatsApp/IG Story),
 *  - tanpa library eksternal, aman di smartphone.
 *
 * Layout persis contoh Excel user:
 *  [NAVY] EVENT POP UP ... / PERIODE (event) / 7-Dec-2026
 *  [BIRU]  QTY | BRUTTO | NETTO   (hari ini)
 *  [BIRU]  TARGET TODAY | ACHIEVMENT
 *  [NAVY]  SALES POP UP / GRAND TOTAL (PERIODE PER BULAN — rolling, ganti bulan mulai lagi dari 1)
 *  [BIRU]  QTY | BRUTTO | NETTO   (kumulatif bulan periode ini)
 *  [NAVY]  GRAND TOTAL (PERIODE EVENT — dari setting Mulai/Selesai Periode ala Excel di tab Validasi)
 *  [BIRU]  QTY | BRUTTO | NETTO | AVERAGE | TARGET EVENT POP UP | ACHIEVMENT | FORECAST | ACV FORECAST
 *
 * Tanpa setting periode → semua mengikuti bulan kalendar (perilaku lama).
 */

const BULAN_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']
const BULAN_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const fmtInt = (v: number): string => new Intl.NumberFormat('id-ID').format(Math.round(v))
const rp = (v: number): string => `Rp.${fmtInt(v)}`
const pct = (v: number | null | undefined): string => (v == null ? '#DIV/0!' : `${Math.round(v)}%`)
const rpOrDiv = (v: number | null | undefined): string => (v == null ? '#DIV/0!' : rp(v))

type Row =
  | { kind: 'header'; text: string }
  | { kind: 'gap' }
  | { kind: 'data'; label: string; value: string }

const tglLabel = (date: string): string => {
  const [y, m, d] = date.split('-')
  return `${Number(d)}-${BULAN_EN[Number(m) - 1] || m}-${y}`
}

function buildRows(r: OmsetReportResponse, eventName: string): Row[] {
  const y = r.month.slice(0, 4)
  const mi = Number(r.month.slice(5, 7))
  const bulan = BULAN_ID[mi - 1] || ''
  const dim = new Date(Number(y), mi, 0).getDate()
  // tanggal Indonesia utk label periode: "20 Des 2026"
  const tglID = (date: string): string => {
    const [yy, mm, dd] = date.split('-')
    return `${Number(dd)} ${BULAN_ID[Number(mm) - 1] || mm} ${yy}`
  }
  // SECTION TENGAH (di bawah SALES POP UP) = PERIODE PER BULAN — window bulan berjalan:
  // mulai awal bulan (atau Mulai Periode event bila event mulai di tengah bulan ini) → hari ini.
  // Bulan habis → window otomatis mulai lagi dari 1 bulan depan (setting ala Excel di tab Validasi).
  const mp = r.monthPeriod || r.period
  const periodeBulan = `GRAND TOTAL ${tglID(mp.fromDate)} - ${tglID(mp.toDate)}`
  // SECTION BAWAH + header PERIODE atas = PERIODE EVENT (Mulai–Selesai Periode);
  // tanpa setting → bulan kalendar (perilaku lama, identik dengan sebelumnya).
  const ep = r.eventPeriod
  const grand = ep ? `GRAND TOTAL ${tglID(ep.fromDate)} - ${tglID(ep.toDate)}` : `GRAND TOTAL 1 ${bulan} ${y} - ${r.date.slice(8, 10)} ${bulan} ${y}`
  const periodeHeader = ep ? `PERIODE ${tglID(ep.fromDate)} - ${tglID(ep.endDate || ep.toDate)}` : `PERIODE 1 ${bulan} - ${dim} ${bulan} ${y}`
  // nilai section bawah: periode event bila diset, else periode bulan kalendar
  const p = ep || r.period
  const targetEvent = ep ? ep.targetValue : r.period.eventTarget
  const acvEvent = targetEvent > 0 ? (p.netto / targetEvent) * 100 : null
  const acvForecast = ep ? ep.acvForecast : r.period.acvForecast

  return [
    { kind: 'header', text: eventName },
    { kind: 'header', text: periodeHeader },
    { kind: 'header', text: tglLabel(r.date) },
    { kind: 'data', label: 'QTY', value: `${fmtInt(r.day.qty)} Pcs` },
    { kind: 'data', label: 'BRUTTO', value: rp(r.day.bruto) },
    { kind: 'data', label: 'NETTO', value: rp(r.day.nettoTotal) },
    { kind: 'data', label: 'NETTO (DILUAR SPBOND)', value: rp(r.day.netto) },
    { kind: 'gap' },
    { kind: 'data', label: 'TARGET TODAY', value: rp(r.day.targetValue) },
    { kind: 'data', label: 'ACHIEVMENT', value: pct(r.day.acv) },
    { kind: 'gap' },
    { kind: 'header', text: 'SALES POP UP' },
    { kind: 'header', text: periodeBulan },
    { kind: 'data', label: 'QTY', value: `${fmtInt(mp.qty)} Pcs` },
    { kind: 'data', label: 'BRUTTO', value: rp(mp.bruto) },
    { kind: 'data', label: 'NETTO', value: rp(mp.nettoTotal) },
    { kind: 'data', label: 'NETTO (DILUAR SPBOND)', value: rp(mp.netto) },
    { kind: 'gap' },
    { kind: 'header', text: grand },
    { kind: 'data', label: 'QTY', value: `${fmtInt(p.qty)} Pcs` },
    { kind: 'data', label: 'BRUTTO', value: rp(p.bruto) },
    { kind: 'data', label: 'NETTO', value: rp(p.nettoTotal) },
    { kind: 'data', label: 'NETTO (DILUAR SPBOND)', value: rp(p.netto) },
    { kind: 'data', label: 'AVERAGE', value: rpOrDiv(p.average) },
    { kind: 'data', label: 'TARGET EVENT POP UP', value: rp(targetEvent) },
    { kind: 'data', label: 'ACHIEVMENT', value: pct(acvEvent) },
    { kind: 'data', label: 'FORECAST', value: rp(p.forecast) },
    { kind: 'data', label: 'ACV FORECAST', value: pct(acvForecast) },
  ]
}

// ---------- canvas renderer ----------

const W = 520
const ROW_H = 30
const GAP_H = 10
const SPLIT = 0.55 // posisi garis pemisah kolom label | nilai
const SCALE = 2

const NAVY = '#1f3864'
const NAVY_LINE = '#3d5a91'
const YELLOW = '#ffc000'
const LIGHT = '#b4c7e7'
const GRID = '#5474ad'
const TXT = '#1f3864'
const FONT = 'Arial, Helvetica, sans-serif'

function drawOmset(canvas: HTMLCanvasElement, rows: Row[]): void {
  const h = rows.reduce((s, r) => s + (r.kind === 'gap' ? GAP_H : ROW_H), 0)
  canvas.width = W * SCALE
  canvas.height = h * SCALE
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(SCALE, SCALE)

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, h)
  ctx.textBaseline = 'middle'

  let yPos = 0
  for (const row of rows) {
    if (row.kind === 'gap') {
      yPos += GAP_H
      continue
    }
    if (row.kind === 'header') {
      ctx.fillStyle = NAVY
      ctx.fillRect(0, yPos, W, ROW_H)
      // teks kuning bold di tengah — otomatis mengecil bila terlalu panjang
      let size = 14
      for (;;) {
        ctx.font = `bold ${size}px ${FONT}`
        if (ctx.measureText(row.text).width <= W - 20 || size <= 9) break
        size -= 1
      }
      ctx.fillStyle = YELLOW
      ctx.textAlign = 'center'
      ctx.fillText(row.text, W / 2, yPos + ROW_H / 2 + 1)
      ctx.strokeStyle = NAVY_LINE
      ctx.lineWidth = 1
      ctx.strokeRect(0.5, yPos + 0.5, W - 1, ROW_H - 1)
    } else {
      const splitX = Math.round(W * SPLIT)
      ctx.fillStyle = LIGHT
      ctx.fillRect(0, yPos, W, ROW_H)
      ctx.strokeStyle = GRID
      ctx.lineWidth = 1
      ctx.strokeRect(0.5, yPos + 0.5, W - 1, ROW_H - 1)
      ctx.beginPath()
      ctx.moveTo(splitX + 0.5, yPos)
      ctx.lineTo(splitX + 0.5, yPos + ROW_H)
      ctx.stroke()
      ctx.fillStyle = TXT
      ctx.font = `bold 13px ${FONT}`
      ctx.textAlign = 'left'
      // label: jika kepanjangan, kecilkan sampai muat di kolom label
      let size = 13
      for (;;) {
        ctx.font = `bold ${size}px ${FONT}`
        if (ctx.measureText(row.label).width <= splitX - 16 || size <= 8) break
        size -= 1
      }
      ctx.fillText(row.label, 10, yPos + ROW_H / 2 + 1)
      // nilai: kanan, jika kepanjangan kecilkan sampai muat di kolom nilai
      ctx.textAlign = 'right'
      size = 13
      for (;;) {
        ctx.font = `bold ${size}px ${FONT}`
        if (ctx.measureText(row.value).width <= W - splitX - 20 || size <= 8) break
        size -= 1
      }
      ctx.fillText(row.value, W - 10, yPos + ROW_H / 2 + 1)
    }
    yPos += ROW_H
  }

  // bingkai luar
  ctx.strokeStyle = NAVY
  ctx.lineWidth = 2
  ctx.strokeRect(1, 1, W - 2, h - 2)
}

// ---------- komponen ----------

export default function OmsetImagePanel({ data, eventName }: { data: OmsetReportResponse; eventName: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (canvasRef.current) drawOmset(canvasRef.current, buildRows(data, eventName.trim() || 'REPORT OMSET'))
  }, [data, eventName])

  const namaFile = `Report-Omset-${tglLabel(data.date)}.png`

  const simpan = useCallback(() => {
    const cv = canvasRef.current
    if (!cv) return
    cv.toBlob((blob) => {
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = namaFile
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    }, 'image/png')
  }, [namaFile])

  const copyGambar = useCallback(async () => {
    const cv = canvasRef.current
    if (!cv) return
    try {
      const blob = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'))
      if (!blob) throw new Error('blob')
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    } catch {
      // ClipboardItem belum didukung browser ini — fallback ke simpan file
      const a = document.createElement('a')
      a.href = cv.toDataURL('image/png')
      a.download = namaFile
      document.body.appendChild(a)
      a.click()
      a.remove()
    }
  }, [namaFile])

  return (
    <div className="space-y-3 min-w-0">
      <canvas
        ref={canvasRef}
        className="w-full max-w-[520px] h-auto rounded-lg border border-white/15 shadow-lg bg-white"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={simpan}>
          <Icon name="download" className="w-4 h-4" /> Simpan Gambar
        </Button>
        <Button size="sm" variant="secondary" onClick={copyGambar}>
          <Icon name="out" className="w-4 h-4" /> Copy Gambar
        </Button>
        <span className="text-[11px] text-zinc-400">PNG {namaFile} — siap kirim ke WhatsApp</span>
      </div>
    </div>
  )
}
