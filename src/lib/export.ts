import * as XLSX from 'xlsx'
import { getDB, normLabel, soldMapOf, outMapOf } from './store'
import { findMasterByArtikel, globalQOf } from './store'
import { accumAddDay, accumToReport, newAccum } from './sales-agg'
import { buildTargetMonth, dayNameOf } from './target'
import type { TargetDay } from './types'

function aoa(wb: XLSX.WorkBook, name: string, rows: (string | number)[][]) {
  const ws = XLSX.utils.aoa_to_sheet(rows)
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31))
}

export function buildStockWorkbook(): Buffer {
  const db = getDB()
  const sold = soldMapOf(db)
  const outM = outMapOf(db)
  const wb = XLSX.utils.book_new()

  const header = ['Kode', 'Artikel', 'Dept', 'Dept Detail', 'Modul', 'HJP', 'Disc', 'Ukuran', 'Kode Size', 'Masuk (Scan)', 'Keluar (Surat Jalan)', 'Terjual', 'Sisa (Stock Real)', 'Stock Global Master', 'Selisih Masuk vs Global']
  const rows: (string | number)[][] = [header]
  let totMasuk = 0
  let totKeluar = 0
  let totSold = 0
  let totSisa = 0
  for (const r of [...db.stockReal].sort((a, b) => a.artikel.localeCompare(b.artikel) || a.sizeLabel.localeCompare(b.sizeLabel))) {
    const master = findMasterByArtikel(db, r.artikel)
    const gq = globalQOf(db, r.artikel)
    const s = sold.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0
    const o = outM.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0
    const masuk = r.qty + s + o
    totMasuk += masuk
    totKeluar += o
    totSold += s
    totSisa += r.qty
    rows.push([
      master?.kode || r.artikel,
      r.artikel,
      master?.dept || '',
      master?.deptDetail || '',
      master?.modul || '',
      master?.hjp || 0,
      master?.disc || '',
      r.sizeLabel,
      r.sizeCode,
      masuk,
      o,
      s,
      r.qty,
      gq.q,
      gq.q > 0 ? masuk - gq.q : '',
    ])
  }
  rows.push(['', '', '', '', '', '', '', 'TOTAL', '', totMasuk, totKeluar, totSold, totSisa, '', ''])
  aoa(wb, 'Stock Real', rows)

  // agregat per dept
  const deptMap = new Map<string, { qty: number; sisa: number; sold: number }>()
  for (const r of db.stockReal) {
    const master = findMasterByArtikel(db, r.artikel)
    const dept = master?.dept || 'TANPA DEPT'
    const s = sold.get(`${r.artikel}|${normLabel(r.sizeLabel)}`) || 0
    const cur = deptMap.get(dept) || { qty: 0, sisa: 0, sold: 0 }
    cur.qty += r.qty + s
    cur.sold += s
    cur.sisa += r.qty
    deptMap.set(dept, cur)
  }
  const deptRows: (string | number)[][] = [['Dept', 'Masuk (Scan)', 'Terjual', 'Sisa']]
  for (const [k, v] of deptMap) deptRows.push([k, v.qty, v.sold, v.sisa])
  aoa(wb, 'Per Dept', deptRows)

  return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer
}

/** baris sheet "Target Achievement" utk satu bulan (dipakai export penjualan & harian) */
function targetMonthRows(month: string): (string | number)[][] {
  const db = getDB()
  const r = buildTargetMonth(db, month)
  const rows: (string | number)[][] = []
  rows.push([`BREAKDOWN TARGET BULANAN — ${month}`])
  rows.push(['TARGET VALUE', Math.round(r.config.value), 'PRICE POINT', Math.round(r.totals.pricePoint * 100) / 100, 'TARGET QTY', Math.round(r.totals.qty)])
  rows.push([])
  rows.push(['TGL', 'HARI', 'DISCOUNT', '% HARIAN', 'TARGET VALUE', 'PAGI', 'SIANG', 'TARGET QTY', 'SALES QTY', 'SALES NETTO', 'O/U HARIAN (NETTO)', 'ACV HARIAN (%)', 'O/U AKUMULASI', 'KUMULATIF SALES'])
  for (const d of r.days) {
    rows.push([
      d.date,
      dayNameOf(d.date),
      d.discount,
      Math.round(d.pct * 10) / 10,
      Math.round(d.value),
      Math.round(d.pagi),
      Math.round(d.siang),
      Math.round(d.qty),
      d.salesQty,
      Math.round(d.salesNetto),
      Math.round(d.ouNetto),
      Math.round(d.acvNetto * 10) / 10,
      Math.round(d.kumOu),
      Math.round(d.kumSales),
    ])
  }
  rows.push([
    'TOTAL', '', '', '', Math.round(r.totals.value), '', '', Math.round(r.totals.qty),
    r.totals.salesQty, Math.round(r.totals.salesNetto), Math.round(r.totals.ou), Math.round(r.totals.acv * 10) / 10, '', '',
  ])
  rows.push([])
  rows.push(['RINGKASAN PER WEEK'])
  rows.push(['WEEK', 'TARGET VALUE', 'TARGET QTY', 'SALES QTY', 'SALES NETTO', '+/- PER WEEK', 'ACV WEEK (%)'])
  for (const w of r.weeks) {
    rows.push([
      `WEEK ${w.week}`,
      Math.round(w.value),
      Math.round(w.qty),
      w.salesQty,
      Math.round(w.salesNetto),
      Math.round(w.ou),
      Math.round(w.acv * 10) / 10,
    ])
  }
  rows.push([])
  return rows
}

/** report penjualan dari agregat import yang sudah diposting */
function salesReportFromAgg(from?: string, to?: string) {
  const db = getDB()
  const acc = newAccum()
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [date, day] of Object.entries(imp.agg || {})) {
      if (from && date < from) continue
      if (to && date > to) continue
      accumAddDay(acc, day, date)
    }
  }
  const days = Object.keys(acc.perDay).sort()
  return accumToReport(acc, from || days[0] || '', to || days[days.length - 1] || '')
}

export function buildSalesWorkbook(from?: string, to?: string): Buffer {
  const report = salesReportFromAgg(from, to)
  const kpi = report.kpi
  const wb = XLSX.utils.book_new()

  const ringkasan: (string | number)[][] = [
    ['LAPORAN PENJUALAN WARGA NGAWI'],
    ['Periode', from || report.periodFrom || 'semua', 's/d', to || report.periodTo || 'semua'],
    [],
    ['Total Omzet (Netto)', kpi.omzet],
    ['Total Qty', kpi.qty],
    ['Jumlah Transaksi', kpi.trx],
    ['Rata-rata / Transaksi', kpi.avg],
    ['Total Potongan', kpi.discRp],
  ]

  // === TARGET & ACHIEVEMENT per bulan (dari setting halaman Target) ===
  const db = getDB()
  const monthsInPeriod = new Set<string>()
  for (const row of report.perDay) monthsInPeriod.add(row.label.slice(0, 7))
  const cfgMonths = Object.keys(db.target || {}).filter((m) => {
    if (from && m < from.slice(0, 7)) return false
    if (to && m > to.slice(0, 7)) return false
    return true
  })
  const allMonths = [...new Set([...monthsInPeriod, ...cfgMonths])].sort()
  if (allMonths.length > 0) {
    ringkasan.push([], ['=== TARGET & ACHIEVEMENT (per bulan) ==='])
    ringkasan.push(['Bulan', 'Target VALUE', 'Target QTY', 'Price Point', 'Sales QTY', 'Sales Netto', 'O/U (Netto)', 'ACV (%)', 'Sisa Target'])
    for (const m of allMonths) {
      const r = buildTargetMonth(db, m)
      if (r.config.value <= 0 && r.totals.salesQty === 0) continue
      ringkasan.push([
        m,
        Math.round(r.totals.value),
        Math.round(r.totals.qty),
        Math.round(r.totals.pricePoint * 100) / 100,
        r.totals.salesQty,
        Math.round(r.totals.salesNetto),
        Math.round(r.totals.ou),
        Math.round(r.totals.acv * 10) / 10,
        Math.round(Math.max(0, r.totals.sisa)),
      ])
    }
  }
  aoa(wb, 'Ringkasan', ringkasan)

  const simple = (name: string, rows: { label: string; qty: number; netto: number }[]) => {
    const r: (string | number)[][] = [['Label', 'Qty', 'Netto']]
    for (const x of rows) r.push([x.label, x.qty, x.netto])
    aoa(wb, name, r)
  }
  simple('Per Kasir', report.perKasir)
  simple('Per Pembayaran', report.perPayment)
  simple('Per Brand', report.perBrand)
  simple('Per Dept', report.perDept)
  simple('Per Promo', report.perPromo)
  simple('Per Hari', report.perDay)

  const tRows: (string | number)[][] = [['Artikel', 'Dept', 'Brand', 'Qty', 'Omzet']]
  for (const t of report.topItems) tRows.push([t.artikel, t.dept, t.brand, t.qty, t.omzet])
  aoa(wb, 'Top Artikel', tRows)

  // sheet daily achievement target utk tiap bulan pada periode
  {
    const sheetRows: (string | number)[][] = [['DAILY ACHIEVEMENT vs TARGET — WARGA NGAWI'], []]
    let added = 0
    for (const m of allMonths) {
      const r = buildTargetMonth(db, m)
      if (r.config.value <= 0 && r.totals.salesQty === 0) continue
      sheetRows.push(...targetMonthRows(m))
      added++
    }
    if (added > 0) aoa(wb, 'Target Achievement', sheetRows)
  }

  return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer
}

/** jumlahkan angka penjualan per tanggal langsung dari agregat import yang sudah diposting */
function daySum(db: ReturnType<typeof getDB>, date: string): { qty: number; bruto: number; netto: number; tunai: number; qris: number; debit: number } {
  const out = { qty: 0, bruto: 0, netto: 0, tunai: 0, qris: 0, debit: 0 }
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    const day = imp.agg?.[date]
    if (!day) continue
    out.qty += day.qty
    out.bruto += day.bruto
    out.netto += day.netto
    out.tunai += day.tunai
    out.qris += day.qris
    out.debit += day.debit
  }
  return out
}

/** export harian per bulan: penjualan LIPPO per tanggal + achievement target */
export function buildHarianWorkbook(month: string): Buffer {
  const db = getDB()
  const wb = XLSX.utils.book_new()

  const target = buildTargetMonth(db, month)
  const targetByDate = new Map<string, TargetDay>(target.days.map((d) => [d.date, d]))

  const dates = new Set<string>()
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const d of Object.keys(imp.agg || {})) if (d.startsWith(month)) dates.add(d)
  }

  const perDayRows: (string | number)[][] = [
    ['Tanggal', 'Hari', 'Qty', 'Bruto LIPPO', 'Netto LIPPO', 'Tunai (LPH)', 'QRIS (LPH)', 'Debit (LPH)', 'Target VALUE', 'Target QTY', 'O/U (Netto)', 'ACV (%)', 'O/U AKUMULASI'],
  ]
  let tq = 0
  let tn = 0
  let tTarget = 0
  const listed = [...new Set([...dates, ...target.days.filter((d) => d.value > 0).map((d) => d.date)])].sort()
  for (const d of listed) {
    const s = daySum(db, d)
    const td = targetByDate.get(d)
    const tVal = td?.value || 0
    const tQty = td?.qty || 0
    const ou = s.netto - tVal
    const acv = tVal > 0 ? (s.netto / tVal) * 100 : 0
    perDayRows.push([
      d,
      dayNameOf(d),
      s.qty,
      s.bruto,
      s.netto,
      s.tunai,
      s.qris,
      s.debit,
      Math.round(tVal),
      Math.round(tQty),
      Math.round(ou),
      Math.round(acv * 10) / 10,
      Math.round(td?.kumOu || 0),
    ])
    tq += s.qty
    tn += s.netto
    tTarget += tVal
  }
  perDayRows.push([
    'TOTAL', '', tq, '', tn, '', '', '', Math.round(tTarget), Math.round(target.totals.qty),
    Math.round(tn - tTarget), Math.round(target.totals.acv * 10) / 10, '',
  ])
  aoa(wb, 'Penjualan Harian', perDayRows)

  // sheet ringkasan achievement per week
  const weekRows: (string | number)[][] = [
    [`ACHIEVEMENT TARGET PER WEEK — ${month}`],
    ['WEEK', 'TARGET VALUE', 'TARGET QTY', 'SALES QTY', 'SALES NETTO', '+/- PER WEEK', 'ACV WEEK (%)'],
  ]
  for (const w of target.weeks) {
    weekRows.push([
      `WEEK ${w.week}`,
      Math.round(w.value),
      Math.round(w.qty),
      w.salesQty,
      Math.round(w.salesNetto),
      Math.round(w.ou),
      Math.round(w.acv * 10) / 10,
    ])
  }
  weekRows.push([
    'TOTAL', Math.round(target.totals.value), Math.round(target.totals.qty), target.totals.salesQty,
    Math.round(target.totals.salesNetto), Math.round(target.totals.ou), Math.round(target.totals.acv * 10) / 10,
  ])
  aoa(wb, 'Target Week', weekRows)

  // sheet lengkap breakdown target per hari (bila target sudah di-set)
  if (target.config.value > 0) aoa(wb, 'Target Achievement', targetMonthRows(month))

  return XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }) as Buffer
}

/** Backup lengkap seluruh DB (JSON) — untuk backup data Neon / pemulihan via migrate-to-neon.mjs */
export function buildFullBackup(): Buffer {
  const db = getDB()
  const payload = {
    exportedAt: new Date().toISOString(),
    master: db.master,
    sizes: db.sizes,
    bmc: db.bmc || { rows: [] },
    stockReal: db.stockReal,
    scanLog: db.scanLog,
    outLog: db.outLog,
    controlSessions: db.controlSessions || [],
    histLog: db.histLog || [],
    adjustLog: db.adjustLog || [],
    salesImports: db.salesImports,
    daily: db.daily,
    target: db.target || {},
  }
  return Buffer.from(JSON.stringify(payload, null, 2), 'utf8')
}
