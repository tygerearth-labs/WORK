import { NextRequest, NextResponse } from 'next/server'
import { barcodeCandidates } from '@/lib/barcode'
import {
  ensureDB, mutate, normLabel, findMasterByArtikel,
  soldMapOf, outMapOf, adjustMapsOf, upsertStockRow, addAdjust, dayBangkok,
} from '@/lib/store'
import type {
  ControlBelumRow, ControlDisplayRow, ControlEntry, ControlGetResponse, ControlHistoryItem,
  ControlOpnameRow, ControlResult, ControlResultDisplay, ControlResultOpname, ControlScanOk,
  ControlSession, DB, MasterBrief,
} from '@/lib/types'

export const dynamic = 'force-dynamic'

/**
 * CONTROLLING — dua sesi scan yang TIDAK mengubah stock real:
 *  - type=display (CEK DISPLAY): scan semua barang yang ada di display → perbandingan
 *    dgn stock real → artikel yang masih ada stok tapi TIDAK terdisplay.
 *  - type=opname (STOCK OPNAME): scan SEMUA barang fisik di pop up → perbandingan
 *    per artikel fisik vs stock real sistem → selisih MINUS (indikasi hilang) / PLUS (ekstra).
 * Sesi tersimpan di db.controlSessions (sesi aktif per tipe + riwayat sesi selesai).
 *
 * Perhitungan memakai SEMUA baris stock real — TANPA penyembunyian jenis produk —
 * supaya angka halaman ini selalu bisa direkonsiliasi dgn halaman Stock Real
 * (Masuk − Keluar − Terjual = Sisa).
 */

const MAX_ENTRIES = 5000 // batas aman entri per sesi
const MAX_HISTORY = 20 // jumlah sesi selesai yang diarsipkan per tipe

function briefOf(db: DB, artikel: string): MasterBrief | null {
  const m = findMasterByArtikel(db, artikel)
  if (!m) return null
  return { kode: m.kode, dept: m.dept, deptDetail: m.deptDetail, modul: m.modul, hjp: m.hjp, disc: m.disc, q: m.q }
}

// ---------- urutan ukuran (S M L XL …) ----------
const SIZE_ORDER: Record<string, number> = { XS: 0, XXS: 0, S: 1, 'S-M': 2, M: 3, 'M-L': 3.5, 'L-XL': 4, L: 5, XL: 6, XXL: 7, '3XL': 8, XXXL: 8, FR: 9 }
function sizeKey(u: string): number {
  const s = String(u).toUpperCase()
  if (SIZE_ORDER[s] !== undefined) return SIZE_ORDER[s]
  const n = parseFloat(s)
  return Number.isFinite(n) ? 100 + n : 1000
}
function sizeCmp(a: string, b: string): number {
  return sizeKey(a) - sizeKey(b) || a.localeCompare(b)
}

// ---------- stock real per artikel & per ukuran ----------
interface StockInfo {
  perArtikel: Map<string, number> // artikel -> Σ qty stock real
  perSize: Map<string, number> // artikel|UKURAN -> qty stock real
  masukArtikel: Map<string, number> // artikel -> Σ (qty + terjual + keluar) — patokan "pernah masuk"
}

function stockInfoOf(db: DB): StockInfo {
  const sold = soldMapOf(db)
  const outM = outMapOf(db)
  const { map: adjM } = adjustMapsOf(db)
  // baris bag bisa ber-kode penuh sementara map penjualan pakai artikel9 — coba keduanya
  const flowAt = (m: Map<string, number>, artikel: string, u: string): number => {
    const v = m.get(`${artikel}|${u}`)
    if (v !== undefined) return v
    if (/^SPBOND/.test(artikel)) return m.get(`${artikel.slice(0, 9)}|${u}`) || 0
    return 0
  }
  const perArtikel = new Map<string, number>()
  const perSize = new Map<string, number>()
  const masukArtikel = new Map<string, number>()
  for (const r of db.stockReal) {
    const u = normLabel(r.sizeLabel)
    const s = flowAt(sold, r.artikel, u)
    const o = flowAt(outM, r.artikel, u)
    const adj = flowAt(adjM, r.artikel, u)
    perArtikel.set(r.artikel, (perArtikel.get(r.artikel) || 0) + r.qty)
    perSize.set(`${r.artikel}|${u}`, (perSize.get(`${r.artikel}|${u}`) || 0) + r.qty)
    // stock awal = sisa + terjual + keluar - adjust (konsisten dgn stockViewRows di store.ts)
    masukArtikel.set(r.artikel, (masukArtikel.get(r.artikel) || 0) + Math.max(0, r.masukTotal ?? r.qty + s + o - adj))
  }
  return { perArtikel, perSize, masukArtikel }
}

// ---------- hasil scan per artikel ----------
interface ScanAgg {
  qty: number
  sizes: Map<string, number>
  lastTs: string
}

function scanAggOf(entries: ControlEntry[]): Map<string, ScanAgg> {
  const m = new Map<string, ScanAgg>()
  for (const e of entries) {
    const u = normLabel(e.sizeLabel)
    const cur = m.get(e.artikel)
    if (cur) {
      cur.qty += e.qty
      cur.sizes.set(u, (cur.sizes.get(u) || 0) + e.qty)
      if (e.ts > cur.lastTs) cur.lastTs = e.ts
    } else {
      m.set(e.artikel, { qty: e.qty, sizes: new Map([[u, e.qty]]), lastTs: e.ts })
    }
  }
  return m
}

// ============================== HITUNG HASIL: CEK DISPLAY ==============================

function computeDisplay(db: DB, entries: ControlEntry[]): ControlResultDisplay {
  const info = stockInfoOf(db)
  const agg = scanAggOf(entries)

  const displayed: ControlDisplayRow[] = []
  for (const [artikel, a] of agg) {
    const m = findMasterByArtikel(db, artikel)
    const sisa = info.perArtikel.get(artikel) || 0
    displayed.push({
      artikel,
      kode: m?.kode || artikel,
      dept: m?.dept || '',
      deptDetail: m?.deptDetail || '',
      qty: a.qty,
      sizes: [...a.sizes.entries()].map(([label, qty]) => ({ label, qty })).sort((x, y) => sizeCmp(x.label, y.label)),
      sisa,
      over: a.qty > sisa,
      lastTs: a.lastTs,
    })
  }
  displayed.sort((x, y) => x.kode.localeCompare(y.kode))

  // BELUM TERDISPLAY: artikel punya stock fisik (pernah masuk & sisa > 0) tapi tidak muncul
  // di hasil scan display. SEMUA jenis produk ikut dihitung — tanpa penyembunyian — supaya
  // Σ sisa daftar ini + barang yang terdisplay bisa direkonsiliasi dgn sisa stock real.
  const realSizes = new Map<string, { label: string; qty: number }[]>()
  for (const r of db.stockReal) {
    const u = normLabel(r.sizeLabel)
    const qty = info.perSize.get(`${r.artikel}|${u}`) || 0
    if (qty <= 0) continue
    const arr = realSizes.get(r.artikel) || []
    arr.push({ label: u, qty })
    realSizes.set(r.artikel, arr)
  }
  const belum: ControlBelumRow[] = []
  for (const [artikel, sisa] of info.perArtikel) {
    if (agg.has(artikel)) continue // artikel ini sudah discan di display
    if (sisa <= 0) continue
    if ((info.masukArtikel.get(artikel) || 0) <= 0) continue // ghost selisih import — bukan barang fisik
    const m = findMasterByArtikel(db, artikel)
    belum.push({
      artikel,
      kode: m?.kode || artikel,
      dept: m?.dept || '',
      deptDetail: m?.deptDetail || '',
      sisa,
      sizes: (realSizes.get(artikel) || []).sort((x, y) => sizeCmp(x.label, y.label)),
    })
  }
  belum.sort((x, y) => y.sisa - x.sisa || x.kode.localeCompare(y.kode))

  return {
    kind: 'display',
    displayed,
    belum,
    summary: {
      totalPcs: entries.reduce((s, e) => s + e.qty, 0),
      artikelCount: displayed.length,
      belumCount: belum.length,
      overCount: displayed.filter((d) => d.over).length,
      belumPcs: belum.reduce((s, b) => s + b.sisa, 0),
      // total sisa stock real (semua artikel) — patokan rekonsiliasi dgn halaman Stock Real
      stokSisa: [...info.perArtikel.values()].reduce((s, q) => s + q, 0),
    },
  }
}

// ============================== HITUNG HASIL: STOCK OPNAME ==============================

function computeOpname(db: DB, entries: ControlEntry[]): ControlResultOpname {
  const info = stockInfoOf(db)
  const agg = scanAggOf(entries)

  // real per ukuran — stok sistem MINUS (anomali buku: lebih banyak terjual dr yang pernah
  // masuk) dihitung 0 di opname, karena fisik tidak mungkin minus; anomali tetap terlihat
  // di halaman Stock Real (baris merah) dan tidak dianggap "barang ekstra" di sini.
  const realSizes = new Map<string, Map<string, number>>()
  for (const [key, qtyRaw] of info.perSize) {
    const sep = key.indexOf('|')
    const artikel = key.slice(0, sep)
    const u = key.slice(sep + 1)
    if (!realSizes.has(artikel)) realSizes.set(artikel, new Map())
    realSizes.get(artikel)!.set(u, Math.max(0, qtyRaw))
  }

  // artikel yang diharapkan ada fisiknya = pernah masuk (scan/input > 0) —
  // artikel ghost hasil selisih import penjualan tidak dihitung (konsisten dgn Stock Real)
  const expected = new Set([...info.perArtikel.keys()].filter((a) => (info.masukArtikel.get(a) || 0) > 0))

  const rows: ControlOpnameRow[] = []
  const semua = new Set([...expected, ...agg.keys()])
  for (const artikel of semua) {
    const m = findMasterByArtikel(db, artikel)
    const f = agg.get(artikel)
    const fisik = f?.qty || 0
    const real = [...(realSizes.get(artikel)?.values() || [])].reduce((s, q) => s + q, 0)
    const selisih = fisik - real
    const status: ControlOpnameRow['status'] = selisih < 0 ? 'minus' : selisih > 0 ? 'plus' : 'ok'
    const noStock = !realSizes.has(artikel)
    const labels = new Set<string>([...(f?.sizes.keys() || []), ...(realSizes.get(artikel)?.keys() || [])])
    rows.push({
      artikel,
      kode: m?.kode || artikel,
      dept: m?.dept || '',
      deptDetail: m?.deptDetail || '',
      fisik,
      real,
      selisih,
      status,
      sizes: [...labels]
        .map((label) => ({ label, fisik: f?.sizes.get(label) || 0, real: realSizes.get(artikel)?.get(label) || 0 }))
        .sort((x, y) => sizeCmp(x.label, y.label)),
      noStock,
    })
  }
  // MINUS dulu (paling parah di atas), lalu PLUS, lalu yang cocok (alfabetis)
  rows.sort((a, b) => {
    const rank = (s: ControlOpnameRow['status']) => (s === 'minus' ? 0 : s === 'plus' ? 1 : 2)
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status)
    if (a.status === 'minus') return a.selisih - b.selisih
    if (a.status === 'plus') return b.selisih - a.selisih
    return a.kode.localeCompare(b.kode)
  })

  const minusRows = rows.filter((r) => r.status === 'minus')
  const plusRows = rows.filter((r) => r.status === 'plus')
  return {
    kind: 'opname',
    rows,
    summary: {
      totalFisik: rows.reduce((s, r) => s + r.fisik, 0),
      totalReal: rows.reduce((s, r) => s + r.real, 0),
      totalSelisih: rows.reduce((s, r) => s + r.selisih, 0),
      minusCount: minusRows.length,
      plusCount: plusRows.length,
      okCount: rows.filter((r) => r.status === 'ok').length,
      minusPcs: minusRows.reduce((s, r) => s + Math.abs(r.selisih), 0),
      plusPcs: plusRows.reduce((s, r) => s + r.selisih, 0),
    },
  }
}

function computeResult(db: DB, type: 'display' | 'opname', entries: ControlEntry[]): ControlResult {
  return type === 'display' ? computeDisplay(db, entries) : computeOpname(db, entries)
}

/** teks ringkas hasil sesi (utk riwayat) */
function flagOf(result: ControlResult): string {
  if (result.kind === 'display') {
    return result.summary.belumCount === 0 ? 'semua artikel terdisplay' : `${result.summary.belumCount} artikel belum display`
  }
  const s = result.summary
  return `${s.minusCount} minus · ${s.plusCount} plus · ${s.okCount} cocok`
}

// ============================== GET ==============================

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const type = (sp.get('type') === 'opname' ? 'opname' : 'display') as 'display' | 'opname'
  const historyId = sp.get('historyId') || ''
  const db = await ensureDB()
  const sessions = db.controlSessions || []

  // lihat satu sesi riwayat (hasil dihitung ulang dari entri yang tersimpan)
  if (historyId) {
    const s = sessions.find((x) => x.id === historyId && x.finishedAt)
    if (!s) return NextResponse.json({ message: 'Sesi riwayat tidak ditemukan.' }, { status: 404 })
    const res: { session: ControlSession; result: ControlResult; history: ControlHistoryItem[] } = {
      session: s,
      result: computeResult(db, s.type, s.entries),
      history: [],
    }
    return NextResponse.json(res)
  }

  const session = sessions.find((x) => x.type === type && !x.finishedAt) || null
  const result = computeResult(db, type, session?.entries || [])
  const history: ControlHistoryItem[] = sessions
    .filter((s) => s.type === type && s.finishedAt)
    .sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || ''))
    .slice(0, 12)
    .map((s) => ({
      id: s.id,
      type,
      startedAt: s.startedAt,
      finishedAt: s.finishedAt!,
      totalPcs: s.entries.reduce((x, e) => x + e.qty, 0),
      artikelCount: new Set(s.entries.map((e) => e.artikel)).size,
      flag: flagOf(computeResult(db, type, s.entries)),
    }))
  const res: ControlGetResponse = { session, result, history }
  return NextResponse.json(res)
}

// ============================== POST (scan / aksi sesi) ==============================

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const db = await ensureDB()

  if (db.master.items.length === 0) {
    return NextResponse.json({
      ok: false,
      code: 'MASTER_KOSONG',
      message: 'Master Stock belum diimport. Upload MASTER STOCK.xlsx dulu di halaman Master.',
    } satisfies { ok: false; code: 'MASTER_KOSONG'; message: string }, { status: 400 })
  }

  const type = (body?.type === 'opname' ? 'opname' : 'display') as 'display' | 'opname'
  const action = String(body?.action || 'scan')

  // ---------- aksi sesi: undo / deleteEntry / reset / finish / adjust ----------
  if (action === 'adjust') {
    // ADJUST HASIL OPNAME: sinkronkan stock real ke fisik per ukuran — SELALU
    // tercatat di ledger adjustLog berikut keterangan. Acuan qty = SISA STOCK
    // AKTUAL (stock real sekarang), bukan stock awal.
    const artikel = String(body?.artikel ?? '').toUpperCase().trim()
    const note = String(body?.note ?? '').trim().slice(0, 200)
    const sizeDeltas = Array.isArray(body?.sizes) ? body.sizes : []
    if (!artikel || !note) {
      return NextResponse.json({ ok: false, code: 'DATA_KURANG', message: 'Artikel dan keterangan adjust wajib diisi.' }, { status: 400 })
    }
    if (!db.master.items.some((i) => i.kode.startsWith(artikel))) {
      return NextResponse.json({ ok: false, code: 'ARTIKEL_TIDAK_DITEMUKAN', message: `Artikel ${artikel} tidak ada di Master Stock.` }, { status: 404 })
    }
    const clean = sizeDeltas
      .map((x: { label?: unknown; delta?: unknown }) => ({
        label: String(x?.label ?? '').trim().toUpperCase(),
        delta: Math.round(Number(x?.delta) || 0),
      }))
      .filter((x: { label: string; delta: number }) => x.label && x.delta)
      .slice(0, 50)
    if (clean.length === 0) {
      return NextResponse.json({ ok: false, code: 'TIDAK_ADA_SELISIH', message: 'Tidak ada ukuran dengan selisih untuk di-adjust.' }, { status: 400 })
    }
    const out = await mutate((d) => {
      const date = dayBangkok(new Date().toISOString())
      const adjusted: { label: string; before: number; after: number; delta: number }[] = []
      for (const sd of clean) {
        const sizeRow = d.sizes.rows.find((r) => r.active && normLabel(r.label) === sd.label)
        const code = sizeRow?.code || ''
        const label = sizeRow?.label || sd.label
        const before = d.stockReal.find((r) => r.artikel === artikel && normLabel(r.sizeLabel) === sd.label)?.qty ?? 0
        const updated = upsertStockRow(d, artikel, code, label, sd.delta)
        addAdjust(d, {
          id: crypto.randomUUID(),
          ts: new Date().toISOString(),
          date,
          artikel,
          sizeCode: code,
          sizeLabel: label,
          before,
          after: updated.qty,
          delta: sd.delta,
          note,
          src: 'opname',
        })
        adjusted.push({ label, before, after: updated.qty, delta: sd.delta })
      }
      return { done: 'adjust' as const, adjusted }
    })
    return NextResponse.json({ ok: true, ...out })
  }

  if (action !== 'scan') {
    const entryId = String(body?.entryId || '')
    const out = await mutate((d) => {
      const sessions = d.controlSessions ??= []
      const idx = sessions.findIndex((x) => x.type === type && !x.finishedAt)
      const s = idx >= 0 ? sessions[idx] : null

      if (action === 'reset') {
        if (s) sessions.splice(idx, 1) // buang sesi aktif — scan berikutnya mulai sesi baru
        return { done: 'reset' as const }
      }

      if (action === 'finish') {
        if (!s) return { done: 'noop' as const }
        s.finishedAt = new Date().toISOString()
        const result = computeResult(d, type, s.entries)
        const totalPcs = s.entries.reduce((x, e) => x + e.qty, 0)
        const artikelCount = new Set(s.entries.map((e) => e.artikel)).size
        // arsip: simpan maks MAX_HISTORY sesi selesai per tipe (terbaru) — riwayat tipe LAIN tidak boleh ikut terbuang
        const keep = sessions
          .filter((x) => x.type === type && x.finishedAt)
          .sort((a, b) => (b.finishedAt || '').localeCompare(a.finishedAt || ''))
          .slice(0, MAX_HISTORY)
        const ids = new Set(keep.map((x) => x.id))
        d.controlSessions = sessions.filter((x) => (x.finishedAt ? (x.type === type ? ids.has(x.id) : true) : true))
        return { done: 'finish' as const, flag: flagOf(result), totalPcs, artikelCount }
      }

      if (action === 'undo') {
        if (!s || s.entries.length === 0) return { done: 'noop' as const }
        const removed = s.entries.pop()!
        return { done: 'undo' as const, removed }
      }

      if (action === 'deleteEntry') {
        if (!s) return { done: 'noop' as const }
        const i = s.entries.findIndex((x) => x.id === entryId)
        if (i >= 0) s.entries.splice(i, 1)
        return { done: 'deleteEntry' as const }
      }

      return { done: 'noop' as const }
    })
    return NextResponse.json({ ok: true, ...out })
  }

  // ---------- scan barcode (1 scan = 1 pcs fisik) ----------
  let barcode = String(body?.barcode ?? '').trim()
  let artikel = String(body?.artikel ?? '').toUpperCase().trim()
  let code = body?.sizeCode != null ? String(body.sizeCode).trim().toUpperCase() : undefined

  if (barcode && !artikel) {
    const cands = barcodeCandidates(barcode)
    for (const c of cands) {
      if (db.master.items.some((i) => i.kode.startsWith(c.artikel))) {
        artikel = c.artikel
        code = c.code
        break
      }
    }
    if (!artikel && cands.length) {
      artikel = cands[0].artikel
      code = cands[0].code
    }
  }

  if (!artikel) {
    return NextResponse.json({
      ok: false,
      code: 'BARCODE_TIDAK_VALID',
      message: `Barcode tidak dikenali: "${barcode}". Format: 11 digit (artikel 9 + size 2), contoh 12007261213.`,
    }, { status: 400 })
  }

  const masterItems = db.master.items.filter((i) => i.kode.startsWith(artikel))
  if (masterItems.length === 0) {
    return NextResponse.json({
      ok: false,
      code: 'ARTIKEL_TIDAK_DITEMUKAN',
      artikel,
      message: `Artikel ${artikel} tidak ada di Master Stock. Periksa barcode atau update MASTER STOCK.xlsx.`,
    }, { status: 404 })
  }

  if (code == null || code === '') {
    return NextResponse.json({
      ok: false,
      needSize: true,
      code: 'SIZE_PERLU_DIPILIH',
      artikel,
      master: briefOf(db, artikel),
      sizes: db.sizes.rows.filter((r) => r.active),
    })
  }

  const sizeRow = db.sizes.rows.find((r) => r.active && r.code === code)
  if (!sizeRow) {
    return NextResponse.json({
      ok: false,
      needSize: true,
      code: 'SIZE_TIDAK_DIKENAL',
      artikel,
      sizeCode: code,
      master: briefOf(db, artikel),
      sizes: db.sizes.rows.filter((r) => r.active),
    })
  }

  const info = briefOf(db, artikel)
  const sizeLabel = sizeRow.label
  const entry: ControlEntry = {
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    barcode: barcode || `${artikel}${code}`,
    artikel,
    sizeCode: code,
    sizeLabel,
    qty: 1,
    dept: info?.dept,
    deptDetail: info?.deptDetail,
    hjp: info?.hjp,
  }

  const counts = await mutate((d) => {
    const sessions = (d.controlSessions ??= [])
    let s = sessions.find((x) => x.type === type && !x.finishedAt)
    if (!s) {
      s = { id: crypto.randomUUID(), type, startedAt: new Date().toISOString(), entries: [] }
      sessions.push(s)
    }
    if (s.entries.length >= MAX_ENTRIES) return null
    s.entries.push(entry)
    let barcodePcs = 0
    let artikelPcs = 0
    for (const e of s.entries) {
      if (e.barcode === entry.barcode) barcodePcs++
      if (e.artikel === artikel) artikelPcs++
    }
    return { barcodePcs, artikelPcs, totalPcs: s.entries.length }
  })

  if (!counts) {
    return NextResponse.json({
      ok: false,
      code: 'SESI_PENUH',
      message: `Sesi sudah penuh (maks ${MAX_ENTRIES} scan) — selesaikan atau reset sesi dulu.`,
    }, { status: 400 })
  }

  const res: ControlScanOk = {
    ok: true,
    item: {
      barcode: entry.barcode,
      artikel,
      sizeCode: code,
      sizeLabel,
      kode: info?.kode || artikel,
      dept: info?.dept || '',
      deptDetail: info?.deptDetail || '',
      hjp: info?.hjp || 0,
    },
    ...counts,
  }
  return NextResponse.json(res)
}
