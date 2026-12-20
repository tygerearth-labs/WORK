import type { DB, TargetConfig, TargetDay, TargetMonthResponse, TargetPeriodResponse, TargetPeriodSetting, TargetWeek } from './types'

/**
 * Engine Target Bulanan — mengikuti template "BREAKDOWN TARGET BULANAN POP UP":
 *
 *  - TARGET VALUE  : di-set manual
 *  - TARGET QTY    : VALUE ÷ PRICE POINT
 *  - Rasio hari    : share bulanan per hari (SENIN..MINGGU, total 100%)
 *  - PAGI/SIANG    : pembagian target harian (default 40%/60%, MINGGU 60%/40%)
 *  - Nilai harian  : VALUE × (rasio/100) ÷ jumlah hari itu dalam bulan
 *                    → total seluruh hari tepat = TARGET VALUE
 *  - SALES         : otomatis dari import penjualan yang sudah diposting
 *  - O/U HARIAN    : SALES − TARGET (qty & netto)
 *  - ACV           : SALES ÷ TARGET × 100% (harian & per week)
 *  - O/U AKUMULASI : kumulatif (SALES − TARGET) netto dalam bulan
 *  - +/- PER WEEK  : SALES minggu − TARGET minggu
 */

export const DAY_ORDER = ['SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU', 'MINGGU'] as const

export const DEFAULT_RATIOS: Record<string, number> = {
  SENIN: 7.5,
  SELASA: 7.5,
  RABU: 7.5,
  KAMIS: 9.5,
  JUMAT: 16,
  SABTU: 29,
  MINGGU: 23,
}

export function defaultTargetConfig(): TargetConfig {
  return {
    value: 0,
    pricePoint: 0,
    ratios: { ...DEFAULT_RATIOS },
    pagi: 40,
    siang: 60,
    mingguPagi: 60,
    mingguSiang: 40,
    discounts: {},
  }
}

/** Nama hari (SENIN..MINGGU) dari tanggal YYYY-MM-DD */
export function dayNameOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const names = ['MINGGU', 'SENIN', 'SELASA', 'RABU', 'KAMIS', 'JUMAT', 'SABTU']
  return names[d.getUTCDay()] || ''
}

/** Nomor week (Monday-start) dalam bulan: WEEK 1 = Senin pertama (ikut hari tanggal 1) */
export function weekOfMonth(date: string): number {
  const d = new Date(`${date}T00:00:00Z`)
  const day = Number(date.slice(8, 10))
  const dow = d.getUTCDay() // 0=Min
  const offset = (dow + 6) % 7 // Senin=0 .. Minggu=6
  const firstDow = (new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).getUTCDay() + 6) % 7
  return 1 + Math.floor((firstDow + day - 1) / 7)
}

export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  if (!y || !m || m < 1 || m > 12) return 30
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

function clampN(v: unknown, def = 0): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : def
}

/** Validasi & normalisasi config dari client (POST) */
export function normalizeConfig(raw: Partial<TargetConfig> | undefined, cur: TargetConfig): TargetConfig {
  const cfg: TargetConfig = { ...cur, ratios: { ...cur.ratios }, discounts: { ...cur.discounts } }
  if (!cfg.ratios || Object.keys(cfg.ratios).length === 0) cfg.ratios = { ...DEFAULT_RATIOS }
  if (raw?.value !== undefined) cfg.value = Math.max(0, Math.round(clampN(raw.value)))
  if (raw?.pricePoint !== undefined) cfg.pricePoint = Math.max(0, clampN(raw.pricePoint))
  if (raw?.pagi !== undefined) cfg.pagi = Math.min(100, Math.max(0, clampN(raw.pagi)))
  if (raw?.siang !== undefined) cfg.siang = Math.min(100, Math.max(0, clampN(raw.siang)))
  if (raw?.mingguPagi !== undefined) cfg.mingguPagi = Math.min(100, Math.max(0, clampN(raw.mingguPagi)))
  if (raw?.mingguSiang !== undefined) cfg.mingguSiang = Math.min(100, Math.max(0, clampN(raw.mingguSiang)))
  if (raw?.ratios) {
    for (const d of DAY_ORDER) {
      if (raw.ratios[d] !== undefined) cfg.ratios[d] = Math.min(100, Math.max(0, clampN(raw.ratios[d])))
    }
  }
  if (raw?.discounts && typeof raw.discounts === 'object') {
    // REPLACE penuh: client selalu mengirim map discounts lengkap dari state halaman Target
    const clean: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw.discounts)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue
      const s = String(v ?? '').slice(0, 40).trim()
      if (s) clean[k] = s
    }
    cfg.discounts = clean
  }
  cfg.updatedAt = new Date().toISOString()
  return cfg
}

/**
 * Hitung target + achievement satu bulan.
 * db dibaca sinkron (pemanggil sudah ensureDB()).
 */
export function buildTargetMonth(db: DB, month: string, cfgOverride?: TargetConfig): TargetMonthResponse {
  const saved = db.target?.[month]
  const cfg: TargetConfig = saved
    ? { ...defaultTargetConfig(), ...saved, ratios: { ...DEFAULT_RATIOS, ...(saved.ratios || {}) }, discounts: saved.discounts || {} }
    : { ...(cfgOverride || defaultTargetConfig()), ratios: { ...DEFAULT_RATIOS, ...((cfgOverride || defaultTargetConfig()).ratios || {}) } }

  const n = daysInMonth(month)

  // jumlah kemunculan tiap hari dalam bulan (utk membagi share rasio)
  const occ: Record<string, number> = {}
  for (let i = 1; i <= n; i++) {
    const dn = dayNameOf(`${month}-${String(i).padStart(2, '0')}`)
    occ[dn] = (occ[dn] || 0) + 1
  }

  // sales per tanggal dari agregat import yang sudah diposting
  const salesByDate = new Map<string, { qty: number; netto: number }>()
  let monthQty = 0
  let monthNetto = 0
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [d, a] of Object.entries(imp.agg || {})) {
      if (!d.startsWith(month)) continue
      const cur = salesByDate.get(d) || { qty: 0, netto: 0 }
      cur.qty += a.qty
      cur.netto += a.netto
      salesByDate.set(d, cur)
    }
  }

  const days: TargetDay[] = []
  const weeks = new Map<number, TargetWeek>()
  let kumOu = 0
  let kumSales = 0

  for (let i = 1; i <= n; i++) {
    const date = `${month}-${String(i).padStart(2, '0')}`
    const dn = dayNameOf(date)
    const ratio = clampN(cfg.ratios[dn])
    const occN = occ[dn] || 1
    const share = ratio / 100 / occN
    const value = cfg.value > 0 ? cfg.value * share : 0

    const isSunday = dn === 'MINGGU'
    const pagiPct = isSunday ? cfg.mingguPagi : cfg.pagi
    const siangPct = isSunday ? cfg.mingguSiang : cfg.siang
    const pagi = value * (pagiPct / 100)
    const siang = value * (siangPct / 100)
    const qty = cfg.pricePoint > 0 ? value / cfg.pricePoint : 0

    const sales = salesByDate.get(date) || { qty: 0, netto: 0 }
    const ouQty = sales.qty - qty
    const ouNetto = sales.netto - value
    const acvQty = qty > 0 ? (sales.qty / qty) * 100 : 0
    const acvNetto = value > 0 ? (sales.netto / value) * 100 : 0

    kumSales += sales.netto
    kumOu += ouNetto
    monthQty += sales.qty
    monthNetto += sales.netto

    const week = weekOfMonth(date)
    const w = weeks.get(week) || { week, value: 0, qty: 0, salesQty: 0, salesNetto: 0, ou: 0, acv: 0, days: 0 }
    w.value += value
    w.qty += qty
    w.salesQty += sales.qty
    w.salesNetto += sales.netto
    w.ou += ouNetto
    w.days += 1
    weeks.set(week, w)

    days.push({
      date,
      day: i,
      hari: dn,
      week,
      discount: cfg.discounts[date] || '',
      ratio,
      pct: cfg.value > 0 ? share * 100 : 0,
      value,
      pagi,
      siang,
      qty,
      salesQty: sales.qty,
      salesNetto: sales.netto,
      ouQty,
      ouNetto,
      acvQty,
      acvNetto,
      kumOu,
      kumSales,
    })
  }

  const weekList = [...weeks.values()].map((w) => ({
    ...w,
    acv: w.value > 0 ? (w.salesNetto / w.value) * 100 : 0,
  }))

  const totalValue = days.reduce((s, d) => s + d.value, 0)
  const totalQty = days.reduce((s, d) => s + d.qty, 0)
  const pp = cfg.pricePoint > 0
    ? cfg.pricePoint
    : monthQty > 0
      ? monthNetto / monthQty
      : 0

  return {
    month,
    config: cfg,
    days,
    weeks: weekList,
    autoPricePoint: monthQty > 0 ? monthNetto / monthQty : 0,
    totals: {
      value: totalValue,
      qty: totalQty,
      salesQty: monthQty,
      salesNetto: monthNetto,
      ou: monthNetto - totalValue,
      acv: totalValue > 0 ? (monthNetto / totalValue) * 100 : 0,
      sisa: totalValue > 0 ? totalValue - monthNetto : cfg.value - monthNetto,
      pricePoint: pp,
      daysData: days.filter((d) => d.salesQty > 0 || d.salesNetto > 0).length,
    },
  }
}

/** Config target tergabung satu bulan (default + tersimpan) — distribusi periode lintas bulan
 *  mengambil rasio hari/pagi-siang/discount dari config bulan KALENDAR tiap tanggal. */
function configOfMonth(db: DB, month: string): TargetConfig {
  const saved = db.target?.[month]
  if (!saved) return defaultTargetConfig()
  return {
    ...defaultTargetConfig(),
    ...saved,
    ratios: { ...DEFAULT_RATIOS, ...(saved.ratios || {}) },
    discounts: saved.discounts || {},
  }
}

/** Senin pekan tanggal tsb (YYYY-MM-DD) — utk pengelompokan WEEK lintas bulan dalam periode */
function mondayOf(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const off = (d.getUTCDay() + 6) % 7 // Senin=0 .. Minggu=6
  return new Date(d.getTime() - off * 86400000).toISOString().slice(0, 10)
}

/**
 * Engine TARGET PERIODE EVENT — breakdown target utk window event (setting periode di DB):
 *
 *  - TARGET VALUE    : setting.targetValue (0 = fallback Σ target harian BULANAN dalam window —
 *                      nilai harian diambil dari engine bulanan bulan kalendar tiap tanggal)
 *  - Distribusi      : value = TARGET × (rasio hari ÷ 100) ÷ jumlah kemunculan hari itu
 *                      DALAM PERIODE → Σ seluruh hari periode tepat = TARGET PERIODE
 *                      (algoritma IDENTIK dgn TARGET TODAY di API report omset)
 *  - Rasio/Pagi/Siang: dari config bulan kalendar tiap tanggal (bisa beda antar bulan disinggungi)
 *  - QTY             : value ÷ price point — config bulan MULAI; kosong → otomatis dari penjualan
 *  - SALES/O/U/ACV   : otomatis dari import penjualan yang sudah diposting (qty/netto mentah,
 *                      sama dgn breakdown bulanan — termasuk shopping bag)
 *  - WEEK            : minggu Monday-start, dinomori urut 1..N dari awal periode
 *  - O/U AKUMULASI   : kumulatif (SALES − TARGET) netto dalam periode
 *
 * Selesai Periode kosong → otomatis s/d akhir bulan Mulai Periode.
 */
export function buildTargetPeriod(db: DB, setting: TargetPeriodSetting): TargetPeriodResponse {
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
  const from = DATE_RE.test(setting.startDate) ? setting.startDate : ''
  let to = DATE_RE.test(setting.endDate) ? setting.endDate : ''
  if (from && to && to < from) to = '' // Selesai lebih awal dari Mulai → diabaikan
  if (from && !to) {
    const sm = from.slice(0, 7)
    to = `${sm}-${String(daysInMonth(sm)).padStart(2, '0')}`
  }

  // window kosong (mulai tidak valid) — balikan kosong dgn setting apa adanya
  if (!from || !to || to < from) {
    return {
      setting,
      from: from || to || '',
      to: to || from || '',
      days: [],
      weeks: [],
      targetValue: 0,
      targetSource: 'periode',
      pricePoint: 0,
      autoPricePoint: 0,
      totals: { value: 0, qty: 0, salesQty: 0, salesNetto: 0, ou: 0, acv: 0, sisa: 0, pricePoint: 0, daysData: 0 },
    }
  }

  const tv = Math.max(0, Math.round(Number(setting.targetValue) || 0))

  // jumlah kemunculan tiap nama hari DALAM PERIODE (penyebut distribusi)
  const occ: Record<string, number> = {}
  const [ay, am, ad] = from.split('-').map(Number)
  const [by, bm, bd] = to.split('-').map(Number)
  const curUtc = Date.UTC(ay, am - 1, ad)
  const endUtc = Date.UTC(by, bm - 1, bd)
  for (let t = curUtc; t <= endUtc; t += 86400000) {
    const dn = dayNameOf(new Date(t).toISOString().slice(0, 10))
    occ[dn] = (occ[dn] || 0) + 1
  }

  // sales per tanggal dalam periode dari agregat import yang sudah diposting
  const salesByDate = new Map<string, { qty: number; netto: number }>()
  let winQty = 0
  let winNetto = 0
  for (const imp of db.salesImports) {
    if (imp.status !== 'applied') continue
    for (const [d, a] of Object.entries(imp.agg || {})) {
      if (d < from || d > to) continue
      const cur = salesByDate.get(d) || { qty: 0, netto: 0 }
      cur.qty += a.qty
      cur.netto += a.netto
      salesByDate.set(d, cur)
    }
  }
  for (const s of salesByDate.values()) {
    winQty += s.qty
    winNetto += s.netto
  }

  // price point efektif: config bulan MULAI; kosong → otomatis dari penjualan dalam periode
  const cfgStart = configOfMonth(db, from.slice(0, 7))
  const autoPricePoint = winQty > 0 ? winNetto / winQty : 0
  const pp = cfgStart.pricePoint > 0 ? cfgStart.pricePoint : autoPricePoint

  // fallback target bulanan: nilai harian per tanggal dari engine bulanan (cache per bulan)
  const monthCache = new Map<string, TargetMonthResponse>()
  const monthOfDay = (m: string) => {
    let t = monthCache.get(m)
    if (!t) {
      t = buildTargetMonth(db, m)
      monthCache.set(m, t)
    }
    return t
  }

  const days: TargetDay[] = []
  const weeks = new Map<string, { n: number; w: TargetWeek }>()
  let kumOu = 0
  let kumSales = 0

  for (let t = curUtc, i = 1; t <= endUtc; t += 86400000, i++) {
    const date = new Date(t).toISOString().slice(0, 10)
    const dn = dayNameOf(date)
    const cfg = configOfMonth(db, date.slice(0, 7))
    const ratio = clampN(cfg.ratios[dn])
    const occN = occ[dn] || 1

    let value = 0
    let pct = 0
    let pagi = 0
    let siang = 0
    let qty = 0
    if (tv > 0) {
      const share = ratio / 100 / occN
      value = tv * share
      pct = share * 100
      const isSunday = dn === 'MINGGU'
      pagi = value * ((isSunday ? cfg.mingguPagi : cfg.pagi) / 100)
      siang = value * ((isSunday ? cfg.mingguSiang : cfg.siang) / 100)
      qty = pp > 0 ? value / pp : 0
    } else {
      // fallback: nilai harian bulanan (value/pct/pagi/siang/qty) dari bulan kalendar tanggal tsb
      const md = monthOfDay(date.slice(0, 7)).days.find((x) => x.date === date)
      if (md) {
        value = md.value
        pct = md.pct
        pagi = md.pagi
        siang = md.siang
        qty = md.qty
      }
    }

    const sales = salesByDate.get(date) || { qty: 0, netto: 0 }
    const ouQty = sales.qty - qty
    const ouNetto = sales.netto - value
    const acvQty = qty > 0 ? (sales.qty / qty) * 100 : 0
    const acvNetto = value > 0 ? (sales.netto / value) * 100 : 0

    kumSales += sales.netto
    kumOu += ouNetto

    // WEEK: Monday-start, dinomori urut dari awal periode (lintas bulan)
    const mk = mondayOf(date)
    if (!weeks.has(mk)) weeks.set(mk, { n: weeks.size + 1, w: { week: 0, value: 0, qty: 0, salesQty: 0, salesNetto: 0, ou: 0, acv: 0, days: 0 } })
    const wk = weeks.get(mk)!
    wk.w.week = wk.n
    wk.w.value += value
    wk.w.qty += qty
    wk.w.salesQty += sales.qty
    wk.w.salesNetto += sales.netto
    wk.w.ou += ouNetto
    wk.w.days += 1

    days.push({
      date,
      day: i,
      hari: dn,
      week: wk.n,
      discount: cfg.discounts[date] || '',
      ratio,
      pct,
      value,
      pagi,
      siang,
      qty,
      salesQty: sales.qty,
      salesNetto: sales.netto,
      ouQty,
      ouNetto,
      acvQty,
      acvNetto,
      kumOu,
      kumSales,
    })
  }

  const totalValue = days.reduce((s, d) => s + d.value, 0)
  const totalQty = days.reduce((s, d) => s + d.qty, 0)
  const salesQty = days.reduce((s, d) => s + d.salesQty, 0)
  const salesNetto = days.reduce((s, d) => s + d.salesNetto, 0)
  // target efektif utk ACV/SISA: TARGET PERIODE bila diset (sama dgn pembanding di report),
  // else Σ nilai harian fallback
  const effTarget = tv > 0 ? tv : totalValue
  const weekList = [...weeks.values()]
    .sort((a, b) => a.n - b.n)
    .map((x) => ({ ...x.w, acv: x.w.value > 0 ? (x.w.salesNetto / x.w.value) * 100 : 0 }))

  return {
    setting,
    from,
    to,
    days,
    weeks: weekList,
    targetValue: effTarget,
    targetSource: tv > 0 ? 'periode' : 'bulanan',
    pricePoint: pp,
    autoPricePoint,
    totals: {
      value: totalValue,
      qty: totalQty,
      salesQty,
      salesNetto,
      ou: salesNetto - totalValue,
      acv: effTarget > 0 ? (salesNetto / effTarget) * 100 : 0,
      sisa: effTarget > 0 ? effTarget - salesNetto : 0,
      pricePoint: pp,
      daysData: days.filter((d) => d.salesQty > 0 || d.salesNetto > 0).length,
    },
  }
}
