import { NextRequest, NextResponse } from 'next/server'
import { barcodeCandidates } from '@/lib/barcode'
import {
  ensureDB, mutate, todayBangkok, dayBangkok, normLabel,
  upsertStockRow, flowMapsOf, globalQOf, findMasterByArtikel, addHist, totalMasukOf,
} from '@/lib/store'
import type { DB, MasterBrief, ScanEntry } from '@/lib/types'

export const dynamic = 'force-dynamic'

/** Batas simpan log scan (entri terakhir). Total patokan TIDAK terpengaruh —
 *  dihitung dari counter masuk di stockReal (lihat GET). */
const SCAN_LOG_MAX = 2000

function briefOf(db: DB, artikel: string): MasterBrief | null {
  const m = findMasterByArtikel(db, artikel)
  if (!m) return null
  return { kode: m.kode, dept: m.dept, deptDetail: m.deptDetail, modul: m.modul, hjp: m.hjp, disc: m.disc, q: m.q }
}

/** POST: scan barcode masuk -> tambah stock real */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}))
  const qty = Math.max(1, Math.min(50, Number(body?.qty) || 1))
  const db = await ensureDB()

  if (db.master.items.length === 0) {
    return NextResponse.json({
      ok: false,
      code: 'MASTER_KOSONG',
      message: 'Master Stock belum diimport. Upload MASTER STOCK.xlsx dulu di halaman Master.',
    } satisfies { ok: false; code: 'MASTER_KOSONG'; message: string }, { status: 400 })
  }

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

  const sizeLabel = sizeRow.label
  const info = briefOf(db, artikel)
  const gq = globalQOf(db, artikel)

  const entry: ScanEntry = {
    id: crypto.randomUUID(),
    ts: new Date().toISOString(),
    barcode: barcode || `${artikel}${code}`,
    artikel,
    sizeCode: code,
    sizeLabel,
    qty,
    dept: info?.dept,
    deptDetail: info?.deptDetail,
    hjp: info?.hjp,
    modul: info?.modul,
    masterQ: gq.q,
  }

  const result = await mutate((d) => {
    const row = upsertStockRow(d, artikel, code, sizeLabel, qty, { kind: 'masuk', maps: flowMapsOf(d) })
    d.scanLog.push(entry)
    if (d.scanLog.length > SCAN_LOG_MAX) d.scanLog = d.scanLog.slice(-SCAN_LOG_MAX)
    // HISTORY: barang discan di toko = sudah DITERIMA (langsung masuk stock real)
    addHist(d, {
      id: crypto.randomUUID(),
      ts: entry.ts,
      date: dayBangkok(entry.ts),
      type: 'MASUK',
      reason: 'SCAN',
      barcode: entry.barcode,
      artikel,
      sizeCode: code,
      sizeLabel,
      qty,
      status: 'DITERIMA',
      receivedAt: entry.ts,
      receivedDate: dayBangkok(entry.ts),
      srcId: entry.id,
      ref: 'SCAN MASUK',
      dept: info?.dept,
      deptDetail: info?.deptDetail,
      hjp: info?.hjp,
      modul: info?.modul,
    })
    return row.qty
  })

  const warning = gq.q > 0 && result > gq.q
    ? `Stock real (${result}) melebihi stock global master (${gq.q}) untuk artikel ${artikel}`
    : masterItems.length > 1
      ? `Artikel punya ${masterItems.length} varian warna di master (kode: ${masterItems.map((m) => m.kode).join(', ')})`
      : undefined

  return NextResponse.json({
    ok: true,
    item: {
      artikel,
      sizeCode: code,
      sizeLabel,
      qty: result,
      masterQ: gq.q,
      colorCount: masterItems.length,
      info,
    },
    warning,
  })
}

/** GET: log scan TERPAGINASI (terbaru duluan) + ringkasan sesi hari ini + patokan total masuk */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const page = Math.max(1, Number(sp.get('page')) || 1)
  const pageSize = Math.min(50, Math.max(10, Number(sp.get('pageSize')) || 50))
  const db = await ensureDB()
  const today = todayBangkok()
  const todayEntries = db.scanLog.filter((e) => dayBangkok(e.ts) === today)
  const recent = [...db.scanLog].slice(-60).reverse()

  // riwayat scan terpaginasi — terbaru duluan, 50 baris per halaman (halaman tetap ringan)
  const logAll = [...db.scanLog].reverse()
  const logRows = logAll.slice((page - 1) * pageSize, page * pageSize)

  // PATOKAN total barang masuk = counter masuk di stock real (Σ masukTotal / rekonstruksi
  // qty + terjual + keluar − adjust). TIDAK terpengaruh batas log — selalu cocok dgn
  // kolom "Masuk (Scan)" halaman Stock Real walau entri log lama sudah terpotong.
  const totalMasuk = totalMasukOf(db)

  const groups = new Map<string, {
    artikel: string
    kode?: string
    sizeLabel: string
    sizeCode: string
    qty: number
    lastTs: string
    deptDetail?: string
    modul?: string
    hjp?: number
  }>()
  for (const e of todayEntries) {
    const key = `${e.artikel}|${normLabel(e.sizeLabel)}`
    const cur = groups.get(key)
    if (cur) {
      cur.qty += e.qty
      if (e.ts > cur.lastTs) cur.lastTs = e.ts
    } else {
      groups.set(key, {
        artikel: e.artikel,
        kode: findMasterByArtikel(db, e.artikel)?.kode,
        sizeLabel: e.sizeLabel,
        sizeCode: e.sizeCode,
        qty: e.qty,
        lastTs: e.ts,
        deptDetail: e.deptDetail,
        modul: e.modul,
        hjp: e.hjp,
      })
    }
  }

  return NextResponse.json({
    recent,
    log: {
      rows: logRows,
      total: logAll.length,
      qty: logAll.reduce((s, e) => s + e.qty, 0),
      page,
      pageSize,
    },
    totalMasuk,
    today: {
      date: today,
      scanCount: todayEntries.length,
      qty: todayEntries.reduce((s, e) => s + e.qty, 0),
      uniqueArtikel: new Set(todayEntries.map((e) => e.artikel)).size,
      groups: [...groups.values()].sort((a, b) => b.lastTs.localeCompare(a.lastTs)),
    },
  })
}
