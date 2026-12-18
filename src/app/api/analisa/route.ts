import { NextRequest, NextResponse } from 'next/server'
import { ensureDB, todayBangkok, dayBangkok, normLabel, globalQOf } from '@/lib/store'
import type { AnalisaResponse, AnalisaRow, AnalisaSizeCell } from '@/lib/types'

export const dynamic = 'force-dynamic'

const TOP_N = 15

/** Urutan ukuran standar: XS S M L XL XXL 3XL, FR, lalu angka (27,28,...41...) */
const SIZE_RANK: Record<string, number> = { XXS: 1, XS: 2, S: 3, 'S-M': 3.5, M: 4, 'L-XL': 5.5, L: 6, XL: 7, XXL: 8, '3XL': 9, 'XXXL': 9, FR: 20 }
function sizeRank(u: string): number {
  const s = u.toUpperCase()
  if (SIZE_RANK[s] !== undefined) return SIZE_RANK[s]
  if (/^ONE|FREE|ALL|^OS$/.test(s)) return 19
  const n = parseInt(s, 10)
  if (Number.isFinite(n)) return 30 + n
  return 50
}

/**
 * GET /api/analisa?days=7 — ANALISA STOCK berdasarkan RETENSI PENJUALAN dalam window
 * (default 7 HARI TERAKHIR, zona Asia/Bangkok, bisa 7/14/30 hari):
 *
 * - PALING LARIS   : artikel+ukuran dengan penjualan terbesar dalam window
 * - TIDAK LAKU     : STOCK REAL POP UP masih ada isi tapi TIDAK ADA penjualan dalam window
 *                    → kandidat RETUR ke prinsipal (diproses via halaman Stock Keluar)
 *
 * Tiap baris membawa Stock Real (fisik pop up) & Stock Global (total Q Master Stock artikel,
 * semua warna/size) — dipakai panel Analisa utk filter & urutan stock paling rendah +
 * quick request by size. Request Produk sendiri sekarang langsung dari chip ukuran di tabel
 * (panel Request Builder muncul di atas tabel begitu ada isinya) — bukan tab terpisah lagi.
 *
 * Stok per ukuran = Stok Akhir KARTU STOCK BMC.XLSX − Stock Real Pop Up.
 * "Kapan stock masuk" diambil dari HISTORY STOCK (entri MASUK berstatus DITERIMA,
 * termasuk shipment yang sudah diterima) → masukTerakhir + masukQty7.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const days = Math.min(30, Math.max(1, Number(sp.get('days')) || 7))
  const db = await ensureDB()

  const today = todayBangkok()
  const from = dayBangkok(new Date(Date.now() - (days - 1) * 86400000).toISOString())
  const inWindow = (d: string) => d >= from && d <= today

  // ---------- penjualan per artikel9|UKURAN (window & all-time) ----------
  const sold7 = new Map<string, number>()
  const soldAll = new Map<string, number>()
  const salesDaysSet = new Set<string>()
  let omzet7 = 0
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [d, a] of Object.entries(imp.agg || {})) {
      const merchandise = (a.netto || 0) - (a.bagNetto || 0)
      if (inWindow(d)) {
        salesDaysSet.add(d)
        omzet7 += merchandise
        for (const [key, qty] of Object.entries(a.size || {})) {
          const k = key.toUpperCase()
          sold7.set(k, (sold7.get(k) || 0) + qty)
        }
      }
      for (const [key, qty] of Object.entries(a.size || {})) {
        const k = key.toUpperCase()
        soldAll.set(k, (soldAll.get(k) || 0) + qty)
      }
    }
  }

  // ---------- stock BMC per artikel9|UKURAN (KARTU STOCK BMC.XLSX) ----------
  interface BmcCell { stok: number; kode: string; barcode: string }
  const bmcBySize = new Map<string, BmcCell>()
  const bmcByArtikel = new Map<string, Map<string, { stokBmc: number }>>()
  for (const r of db.bmc?.rows || []) {
    const a9 = (r.barcode || r.kodeExtend || '').toUpperCase().slice(0, 9)
    if (!a9 || /^0+$/.test(a9)) continue // baris non-produk (mis. SHOPING BAG 00000010213)
    if (/^SPBOND/.test(r.kodeExtend.toUpperCase())) continue
    const u = normLabel(r.ukuran)
    const key = `${a9}|${u}`
    const cur = bmcBySize.get(key) || { stok: 0, kode: r.kodeExtend.toUpperCase(), barcode: r.barcode || '' }
    cur.stok += r.stokAkhir || 0
    if (!cur.barcode && r.barcode) cur.barcode = r.barcode
    bmcBySize.set(key, cur)
    let byArt = bmcByArtikel.get(a9)
    if (!byArt) {
      byArt = new Map()
      bmcByArtikel.set(a9, byArt)
    }
    byArt.set(u, { stokBmc: (byArt.get(u)?.stokBmc || 0) + (r.stokAkhir || 0) })
  }

  // ---------- stock real per artikel9|UKURAN ----------
  const realBySize = new Map<string, number>()
  const realByArtikel = new Map<string, Map<string, number>>()
  for (const r of db.stockReal) {
    const u = normLabel(r.sizeLabel)
    const key = `${r.artikel.toUpperCase()}|${u}`
    realBySize.set(key, (realBySize.get(key) || 0) + (r.qty || 0))
    let byArt = realByArtikel.get(r.artikel.toUpperCase())
    if (!byArt) {
      byArt = new Map()
      realByArtikel.set(r.artikel.toUpperCase(), byArt)
    }
    byArt.set(u, (byArt.get(u) || 0) + (r.qty || 0))
  }

  // ---------- history: kapan barang masuk real stock ----------
  const masukLast = new Map<string, string>()
  const masukQty7 = new Map<string, number>()
  for (const h of db.histLog || []) {
    if (h.type !== 'MASUK' || h.status !== 'DITERIMA') continue
    const key = `${h.artikel.toUpperCase()}|${normLabel(h.sizeLabel)}`
    const rd = h.receivedDate || dayBangkok(h.receivedAt || h.ts)
    const last = masukLast.get(key)
    if (!last || rd > last) masukLast.set(key, rd)
    if (inWindow(rd)) masukQty7.set(key, (masukQty7.get(key) || 0) + h.qty)
  }

  // ---------- master info ----------
  interface MInfo { kode: string; dept: string; deptDetail: string; hjp: number; brand: string; disc: string }
  const mByArtikel = new Map<string, MInfo>()
  for (const i of db.master.items) {
    if (!mByArtikel.has(i.artikel)) {
      mByArtikel.set(i.artikel, { kode: i.kode, dept: i.dept, deptDetail: i.deptDetail, hjp: i.hjp, brand: i.modul || '', disc: i.disc || '' })
    }
  }

  // ---------- stock global (Master Stock Q) per artikel — cache biar gak scan berulang ----------
  const gqCache = new Map<string, number>()
  const globalQFor = (a9: string): number => {
    let v = gqCache.get(a9)
    if (v === undefined) {
      v = globalQOf(db, a9).q
      gqCache.set(a9, v)
    }
    return v
  }

  // ---------- label ukuran -> kode size 2 digit (MASTER SIZE) — utk retur /api/stock-out ----------
  const codeByLabel = new Map<string, string>()
  for (const s of db.sizes.rows) {
    if (!s.active) continue
    const k = normLabel(s.label).toUpperCase()
    if (k && !codeByLabel.has(k)) codeByLabel.set(k, String(s.code).padStart(2, '0'))
  }

  // ---------- kandidat keys ----------
  const keySet = new Set<string>([...bmcBySize.keys(), ...realBySize.keys(), ...sold7.keys(), ...soldAll.keys()])
  const rows: AnalisaRow[] = []
  for (const raw of keySet) {
    const sep = raw.lastIndexOf('|')
    const a9 = raw.slice(0, sep)
    const u = raw.slice(sep + 1)
    if (!a9 || /^0+$/.test(a9)) continue
    if (/^SPBOND/.test(a9)) continue

    const bmc = bmcBySize.get(raw)
    const real = realBySize.get(raw) || 0
    const stokBmc = bmc?.stok || 0
    const sisa = stokBmc - real
    const m = mByArtikel.get(a9)

    // breakdown per ukuran untuk artikel ini (BMC + real)
    const cells: AnalisaSizeCell[] = []
    const byArtBmc = bmcByArtikel.get(a9)
    const byArtReal = realByArtikel.get(a9)
    const ukSet = new Set<string>([...(byArtBmc?.keys() || []), ...(byArtReal?.keys() || [])])
    for (const uk of ukSet) {
      const sb = byArtBmc?.get(uk)?.stokBmc || 0
      const sr = byArtReal?.get(uk) || 0
      cells.push({ ukuran: uk || '-', stokBmc: sb, stokReal: sr, sisa: sb - sr })
    }
    cells.sort((a, b) => sizeRank(a.ukuran) - sizeRank(b.ukuran) || a.ukuran.localeCompare(b.ukuran))

    const masukKey = `${a9}|${u}`
    rows.push({
      key: raw,
      artikel: a9,
      kode: bmc?.kode || m?.kode || a9,
      ukuran: u || '-',
      sizeCode: codeByLabel.get(u) || (bmc?.barcode || '').slice(-2) || '',
      dept: m?.dept || '',
      deptDetail: m?.deptDetail || '',
      brand: m?.brand || '',
      disc: m?.disc || '',
      hjp: m?.hjp || 0,
      sold7: sold7.get(raw) || 0,
      soldAll: soldAll.get(raw) || 0,
      stokBmc,
      stokReal: real,
      sisa,
      globalQ: globalQFor(a9),
      masukTerakhir: masukLast.get(masukKey),
      masukQty7: masukQty7.get(masukKey) || 0,
      sizes: cells,
    })
  }

  const laris = rows
    .filter((r) => r.sold7 > 0)
    .sort((a, b) => b.sold7 - a.sold7 || b.soldAll - a.soldAll)
    .slice(0, TOP_N)

  const tidakLaku = rows
    .filter((r) => r.stokReal > 0 && r.sold7 === 0) // analisa dari STOCK REAL: fisik masih ada, penjualan kosong dalam window
    .sort((a, b) => b.stokReal - a.stokReal || b.sisa - a.sisa)
    .slice(0, TOP_N)

  const res: AnalisaResponse = {
    kpi: {
      soldQty7: rows.reduce((s, r) => s + r.sold7, 0),
      omzet7: Math.round(omzet7),
      skuTerjual7: rows.filter((r) => r.sold7 > 0).length,
      skuTidakLaku: rows.filter((r) => r.stokReal > 0 && r.sold7 === 0).length,
      totalSisa: rows.reduce((s, r) => s + Math.max(0, r.sisa), 0),
      skuStok: rows.filter((r) => r.sisa > 0).length,
      // PATOKAN fisik pop up = Σ stock real (semua baris, tanpa penyembunyian) —
      // selalu cocok dgn kartu "Sisa Stock Real" halaman Stock Real
      stokRealTotal: [...realBySize.values()].reduce((s, q) => s + q, 0),
      bmcRows: db.bmc?.rows.length || 0,
      bmcImportedAt: db.bmc?.importedAt,
    },
    window: { from, to: today, days },
    salesDays: [...salesDaysSet].sort(),
    laris,
    tidakLaku,
  }
  return NextResponse.json(res)
}
