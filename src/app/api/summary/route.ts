import { NextResponse } from 'next/server'
import { ensureDB, todayBangkok, dayBangkok, stockViewRows } from '@/lib/store'

export const dynamic = 'force-dynamic'

export async function GET() {
  const db = await ensureDB()
  const today = todayBangkok()
  const todayScans = db.scanLog.filter((e) => dayBangkok(e.ts) === today)
  const lastScan = db.scanLog.length ? db.scanLog[db.scanLog.length - 1] : undefined

  let salesQty = 0
  let salesOmzet = 0
  let salesOmzetBag = 0
  let salesQtyBag = 0
  let appliedQty = 0
  let pending = 0
  let lastImportSummary = undefined
  for (const imp of db.salesImports) {
    salesQty += imp.qty
    salesOmzet += imp.omzet
    for (const a of Object.values(imp.agg || {})) {
      salesOmzetBag += a.bagNetto || 0
      salesQtyBag += a.bagQty || 0
    }
    if (imp.status === 'applied') {
      appliedQty += imp.groups.reduce((s, g) => s + g.qty, 0)
    } else {
      pending++
    }
  }
  const sortedImports = [...db.salesImports].sort((a, b) => b.importedAt.localeCompare(a.importedAt))
  const lastImp = sortedImports[0]
  if (lastImp) {
    lastImportSummary = {
      id: lastImp.id,
      filename: lastImp.filename,
      importedAt: lastImp.importedAt,
      periodFrom: lastImp.periodFrom,
      periodTo: lastImp.periodTo,
      status: lastImp.status,
      appliedAt: lastImp.appliedAt,
      lineCount: lastImp.lineCount,
      dupCount: lastImp.dupCount || 0,
      qty: lastImp.qty,
      omzet: lastImp.omzet,
      nonMasterCount: lastImp.nonMasterCount || 0,
      shortagePreview: 0,
    }
  }

  // ---------- kartu "Stock Real Pop Up" (dashboard) ----------
  // DEFINISI TUNGGAL dengan halaman Stock Real (stockViewRows di store.ts):
  // SEMUA baris stock real tanpa penyembunyian — supaya total dashboard = total
  // StatCards Stock Real = kenyataan DB.
  const vis = stockViewRows(db)
  const stockQty = vis.reduce((s, v) => s + v.r.qty, 0)
  const stockNegative = vis.filter((v) => v.r.qty < 0).length
  const stockAdjust = vis.reduce((s, v) => s + v.adj, 0)
  // PATOKAN total barang masuk (scan/upload) — sumber sejati angka "Total Scan",
  // tidak terpengaruh batas log scan (log menyimpan entri terakhir saja)
  const stockMasukTotal = vis.reduce((s, v) => s + v.masuk, 0)

  // ---------- ARTIKEL STOCK MENIPIS (main panel dashboard → popover detail artikel) ----------
  // DIHITUNG PER ARTIKEL, bukan per ukuran: 1 artikel dihitung SEKALI walau banyak ukurannya
  // menipis. Artikel menipis = punya ≥1 ukuran dgn sisa ≤ 3 (patokan SAMA dgn halaman Stock
  // Real: kuning = sisa ≤ 3, merah = 0/minus). Popover menampilkan breakdown ukuran menipisnya.
  const LOW_STOCK_THRESHOLD = 3
  const LOW_STOCK_MAX_ARTIKELS = 300
  const LOW_STOCK_MAX_SIZES = 12
  const lowByArtikel = new Map<string, { totalQty: number; sizesTotal: number; low: { sizeLabel: string; qty: number }[] }>()
  for (const v of vis) {
    let e = lowByArtikel.get(v.r.artikel)
    if (!e) {
      e = { totalQty: 0, sizesTotal: 0, low: [] }
      lowByArtikel.set(v.r.artikel, e)
    }
    e.totalQty += v.r.qty
    e.sizesTotal += 1
    if (v.r.qty <= LOW_STOCK_THRESHOLD) e.low.push({ sizeLabel: v.r.sizeLabel, qty: v.r.qty })
  }
  for (const e of lowByArtikel.values()) {
    e.low.sort((a, b) => a.qty - b.qty || a.sizeLabel.localeCompare(b.sizeLabel))
  }
  const lowArtikels = [...lowByArtikel.entries()]
    .filter(([, e]) => e.low.length > 0)
    .sort((a, b) => a[1].totalQty - b[1].totalQty || a[0].localeCompare(b[0]))
  const lowStock = {
    threshold: LOW_STOCK_THRESHOLD,
    artikels: lowArtikels.length,
    sizes: lowArtikels.reduce((s, [, e]) => s + e.low.length, 0),
    habisSizes: lowArtikels.reduce((s, [, e]) => s + e.low.filter((l) => l.qty <= 0).length, 0),
    habisArtikels: lowArtikels.filter(([, e]) => e.totalQty <= 0).length,
    items: lowArtikels.slice(0, LOW_STOCK_MAX_ARTIKELS).map(([artikel, e]) => ({
      artikel,
      totalQty: e.totalQty,
      sizesTotal: e.sizesTotal,
      low: e.low.slice(0, LOW_STOCK_MAX_SIZES),
      lowMore: Math.max(0, e.low.length - LOW_STOCK_MAX_SIZES),
    })),
    truncated: lowArtikels.length > LOW_STOCK_MAX_ARTIKELS,
  }

  // kode master per artikel — utk panel Scan Terakhir: "137012712 · XL → 137012712HT · XL"
  const kodeByArtikel = new Map<string, string>()
  for (const i of db.master.items) {
    if (i.artikel && i.kode && !kodeByArtikel.has(i.artikel)) kodeByArtikel.set(i.artikel, i.kode)
  }

  // ---------- STOCK KELUAR (scan barang keluar / surat jalan di halaman Stock Keluar) ----------
  const outToday = db.outLog.filter((e) => dayBangkok(e.ts) === today)
  const stockOut = {
    qty: db.outLog.reduce((s, e) => s + e.qty, 0),
    count: db.outLog.length,
    todayQty: outToday.reduce((s, e) => s + e.qty, 0),
    lastTs: db.outLog.length ? db.outLog[db.outLog.length - 1].ts : undefined,
  }

  return NextResponse.json({
    master: {
      count: db.master.items.length,
      qty: db.master.items.reduce((s, i) => s + (i.q || 0), 0),
      importedAt: db.master.importedAt,
      filename: db.master.filename,
    },
    sizes: { count: db.sizes.rows.filter((r) => r.active).length, importedAt: db.sizes.importedAt, filename: db.sizes.filename },
    stock: { rows: vis.length, qty: stockQty, negative: stockNegative, adjust: stockAdjust, masukTotal: stockMasukTotal },
    stockOut,
    scan: {
      todayQty: todayScans.reduce((s, e) => s + e.qty, 0),
      todayCount: todayScans.length,
      lastTs: lastScan?.ts,
    },
    sales: {
      imports: db.salesImports.length,
      qty: salesQty,
      omzet: salesOmzet,
      pending,
      appliedQty,
      // pemisahan SPBOND: Netto Produk (diluar SPBOND) & Netto Spbond (shopping bag SPBOND*)
      omzetProduk: salesOmzet - salesOmzetBag,
      omzetBag: salesOmzetBag,
      qtyProduk: salesQty - salesQtyBag,
      qtyBag: salesQtyBag,
    },
    lowStock,
    lastImport: lastImportSummary,
    recentScans: [...db.scanLog].slice(-8).reverse().map((e) => ({ ...e, kode: kodeByArtikel.get(e.artikel) })),
  })
}
