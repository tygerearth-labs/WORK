import * as XLSX from 'xlsx'
import type { BmcRow, MasterItem, SalesLine, SizeRow } from './types'

function normKey(k: string): string {
  return String(k ?? '').toLowerCase().replace(/[^a-z0-9%]/g, '')
}

function pick(row: Record<string, unknown>, key: string): unknown {
  return row[key]
}

function str(v: unknown): string {
  return String(v ?? '').trim()
}

/** Angka: terima 169000, "169,000", "379,000.00", "5,000" */
export function num(v: unknown): number {
  if (typeof v === 'number') return isFinite(v) ? v : 0
  const s = String(v ?? '').replace(/[^0-9.,\-]/g, '').replace(/,/g, '')
  const n = parseFloat(s)
  return isNaN(n) ? 0 : n
}

/** Normalisasi tanggal penjualan: dukung "YYYY-MM-DD HH:mm" dan "DD/MM/YYYY HH:mm" */
export function normTanggal(v: unknown): string {
  const s = str(v)
  if (!s) return ''
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/)
  if (m) {
    return `${m[1]}-${m[2]}-${m[3]} ${(m[4] || '00').padStart(2, '0')}:${m[5] || '00'}`
  }
  m = s.match(/^(\d{1,2})[/\\-](\d{1,2})[/\\-](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/)
  if (m) {
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')} ${(m[4] || '00').padStart(2, '0')}:${m[5] || '00'}`
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]} 00:00`
  return s
}

// ============================ UTIL SHEET ============================

/** json sheet → baris dengan key ternormalisasi (lowercase, tanpa spasi/simbol kecuali %) */
function normRows(ws: XLSX.WorkSheet): Record<string, unknown>[] {
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '', raw: false })
  return rows.map((r) => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(r)) out[normKey(k)] = v
    return out
  })
}

/**
 * ANTI-FORMAT-BERUBAH: pilih sheet terbaik dari workbook.
 * Sheet dicoba satu per satu (kalau ada regex, sheet yang cocok diprioritaskan),
 * lalu dipakai sheet yang menghasilkan baris TERBANYAK. Jadi kalau nanti file
 * upload ditambah sheet rekap/ringkasan di depan, atau sheet data dihapus/dipindah,
 * parser tetap membaca sheet data yang benar.
 */
function bestSheetRows(buf: ArrayBuffer, sheetName?: RegExp): { rows: Record<string, unknown>[]; sheet: string } {
  const wb = XLSX.read(buf, { type: 'array' })
  const preferred = sheetName ? wb.SheetNames.filter((n) => sheetName.test(n)) : []
  const candidates = preferred.length ? preferred : wb.SheetNames
  let best: { rows: Record<string, unknown>[]; sheet: string } = { rows: [], sheet: '' }
  for (const name of candidates) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    const rows = normRows(ws)
    if (rows.length > best.rows.length) best = { rows, sheet: name }
  }
  return best
}

// ============================ ALIAS KOLOM ============================

/**
 * Kolom QTY master: file user kadang pakai header berbeda (Q, QTY, STOCK GLOBAL, dst).
 * Coba beberapa kemungkinan supaya Stock Global tidak tiba-tiba 0 — dan kalau format
 * berubah (kolom ganti nama / posisi), dicari kolom apapun yang mirip qty/stok/global.
 */
function qtyOf(r: Record<string, unknown>): number {
  const keys = ['q', 'qty', 'qtystock', 'qtyglobal', 'stock', 'stockglobal', 'globalstock', 'stok', 'stokglobal', 'globalq', 'qglobal', 'quantity']
  for (const k of keys) {
    const v = r[k]
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      const n = num(v)
      if (n !== 0) return n
    }
  }
  // fallback anti-format-berubah: kolom apapun yang namanya mengandung qty/stok/stock/saldo/global
  for (const [k, v] of Object.entries(r)) {
    if (!/qty|stok|stock|saldo|global/.test(k)) continue
    if (v === undefined || v === null || String(v).trim() === '') continue
    const n = num(v)
    if (n !== 0) return n
  }
  return 0
}

/**
 * Normalisasi nilai diskon dari MASTER STOCK.xlsx:
 * - 0.5 / "0.5" → "50%"  ·  0.7 → "70%"  ·  0.25 → "25%"  (sel desimal)
 * - 50 / "50" → "50%" (angka bulat ≤ 100 dianggap persen)
 * - "50%" / "70%" tetap · "HAPPY PRICE" / "NORMAL" / "SP 369.000" tetap
 * - "0" / kosong → "" (tanpa diskon)
 */
export function normDisc(v: unknown): string {
  const s = str(v)
  if (!s) return ''
  if (/%/.test(s)) return s.trim() // sudah berformat persen
  if (/^[\d.]+$/.test(s)) {
    const n = parseFloat(s)
    if (isNaN(n)) return s
    if (n <= 0) return '' // 0 = tanpa diskon
    if (n < 1) return `${Math.round(n * 100)}%` // desimal 0–1
    if (n <= 100 && Number.isInteger(n)) return `${n}%` // 1–100 dianggap persen
  }
  return s
}

/** Kolom diskon master: dukung header diskon / disc / % / "% Diskon" / "Disc (%)" / apapun berbau disc */
function discOf(r: Record<string, unknown>): string {
  const exact = ['diskon', 'disc', 'diskon%', 'disc%', 'discount', '%', '%diskon', 'discount%', 'diskon2', 'disc2']
  for (const k of exact) {
    const v = r[k]
    if (v !== undefined && v !== null && String(v).trim() !== '') return normDisc(v)
  }
  // fallback anti-format-berubah: kolom apapun yang namanya mengandung diskon/disc/discount
  for (const [k, v] of Object.entries(r)) {
    if (!/diskon|disc|discount/.test(k)) continue
    if (v === undefined || v === null || String(v).trim() === '') continue
    return normDisc(v)
  }
  return ''
}

// ============================ MASTER STOCK ============================

/** mapping baris ternormalisasi → MasterItem (baris tanpa kode dilewati) */
function rowsToMaster(rows: Record<string, unknown>[]): MasterItem[] {
  const items: MasterItem[] = []
  for (const r of rows) {
    const kodeRaw = pick(r, 'kodeextend') ?? pick(r, 'kodeextend2') ?? pick(r, 'kode') ?? pick(r, 'artikel')
    const kode = str(kodeRaw)
    if (!kode) continue
    const artikel = kode.slice(0, 9).toUpperCase()
    items.push({
      kode: kode.toUpperCase(),
      artikel,
      prinsipal: str(pick(r, 'prinsipal')),
      d: str(pick(r, 'd')) || str(pick(r, 'kodedept')), // header lama "d", file baru "kode_dept"
      dept: str(pick(r, 'dept')),
      deptDetail: str(pick(r, 'deptdetail')),
      q: qtyOf(r),
      hjp: num(pick(r, 'hjp')),
      konv: num(pick(r, 'konv')),
      modul: str(pick(r, 'modul')),
      disc: discOf(r), // dukung header diskon / disc / % — nilai desimal 0.5 → "50%"
    })
  }
  return items
}

/**
 * Parse MASTER STOCK.xlsx → baris master.
 * Sheet otomatis dipilih: sheet yang menghasilkan baris master VALID TERBANYAK —
 * aman kalau file ditambah sheet rekap/log di depan, urutan sheet berubah,
 * atau ada sheet kosong.
 */
export function parseMasterStock(buf: ArrayBuffer): MasterItem[] {
  const wb = XLSX.read(buf, { type: 'array' })
  let best: MasterItem[] = []
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    const items = rowsToMaster(normRows(ws))
    if (items.length > best.length) best = items
  }
  return best
}

// ============================ MASTER SIZE ============================

/** mapping baris ternormalisasi → SizeRow (baris tanpa kode/size dilewati) */
function rowsToSize(rows: Record<string, unknown>[]): SizeRow[] {
  const out: SizeRow[] = []
  const seen = new Set<string>()
  for (const r of rows) {
    const code = str(pick(r, 'kode'))
    const label = str(pick(r, 'size'))
    if (!code || !label) continue
    const c = code.toUpperCase()
    const active = !seen.has(c) // kembar (mis. 11=S dan 11=6): yang pertama aktif
    seen.add(c)
    if (!out.some((o) => o.code === c && o.label.toUpperCase() === label.toUpperCase() && o.active === active)) {
      out.push({ code: c, label, active })
    }
  }
  return out
}

/**
 * Parse MASTER SIZE.xlsx → mapping kode size. Sama seperti master: sheet yang
 * menghasilkan baris size valid terbanyak otomatis dipilih.
 */
export function parseMasterSize(buf: ArrayBuffer): SizeRow[] {
  const wb = XLSX.read(buf, { type: 'array' })
  let best: SizeRow[] = []
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    const items = rowsToSize(normRows(ws))
    if (items.length > best.length) best = items
  }
  return best
}

export function periodFromFilename(filename: string): { from: string; to: string } | null {
  const m = filename.match(/(\d{4}-\d{2}-\d{2})\D*sd\D*(\d{4}-\d{2}-\d{2})/i)
  if (m) return { from: m[1], to: m[2] }
  return null
}

// ============================ KARTU STOCK BMC ============================

interface BmcColMap {
  kode: number
  barcode: number
  ukuran: number
  stok: number
}

/**
 * Deteksi baris header kartu stock + posisi kolomnya.
 * Syarat longgar (anti-format-berubah): wajib ada kolom stok (…akhir / stok / stock /
 * qty / saldo / sisa) + minimal 2 dari 3 penanda (kode extend / barcode / ukuran).
 * Jadi kalau satu kolom dihapus (mis. Barcode) atau bergeser, header tetap terbaca.
 */
function bmcHeaderMap(cells: string[]): BmcColMap | null {
  const stokAkhir = cells.findIndex((c) => /akhir/.test(c))
  const stok =
    stokAkhir >= 0
      ? stokAkhir
      : cells.findIndex((c) => /^(stok|stock|qty|saldo|sisa|stokakhir|stockakhir|tokakhir|sisastok)/.test(c))
  if (stok < 0) return null
  const kode = cells.findIndex((c) => c.includes('kodeextend') || c === 'kode' || c === 'artikel')
  const barcode = cells.findIndex((c) => c.includes('barcode'))
  const ukuran = cells.findIndex((c) => c.includes('ukuran') || c === 'size')
  const markers = [kode >= 0, barcode >= 0, ukuran >= 0].filter(Boolean).length
  if (markers < 2) return null
  return { kode, barcode, ukuran, stok }
}

/**
 * Parse KARTU STOCK BMC.XLSX — kolom Kode Extend, Barcode, Ukuran, Stok Akhir.
 *
 * ANTI-FORMAT-BERUBAH:
 * - SEMUA sheet dibaca — sheet tambahan berisi barang ikut terbaca, sheet rekap
 *   tanpa header barang diabaikan otomatis.
 * - Header dicari di SEMUA baris (bukan hanya 30 baris pertama) — judul blok boleh
 *   bertambah/berkurang di atas data.
 * - Header berulang per blok produk didukung, BAHKAN kalau urutan kolom di blok
   berbeda: setiap header baru memetakan ulang posisi kolom blok di bawahnya.
 */
export function parseBmcStock(buf: ArrayBuffer): BmcRow[] {
  const wb = XLSX.read(buf, { type: 'array' })
  const out: BmcRow[] = []
  const cell = (v: unknown): string => String(v ?? '').trim()
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: false })

    let map: BmcColMap | null = null
    for (let i = 0; i < aoa.length; i++) {
      const row = aoa[i]
      if (!Array.isArray(row)) continue
      const cells = row.map((v) => normKey(cell(v)))
      const hd = bmcHeaderMap(cells)
      if (hd) {
        map = hd // (re)set pemetaan kolom — dukung header berulang / blok baru dgn urutan kolom berbeda
        continue
      }
      if (!map) continue // belum ketemu header pertama di sheet ini
      const kode = cell(row[map.kode >= 0 ? map.kode : 0]).toUpperCase()
      const barcode = map.barcode >= 0 ? cell(row[map.barcode]) : ''
      if (!kode && !barcode) continue
      // baris header kedua / judul blok — lewati
      const kodeNorm = normKey(kode)
      if (kodeNorm.includes('kodeextend') || kodeNorm.includes('barcode')) continue
      out.push({
        kodeExtend: kode,
        barcode,
        ukuran: map.ukuran >= 0 ? cell(row[map.ukuran]).toUpperCase() : '',
        stokAkhir: num(row[map.stok]),
      })
    }
  }
  return out
}

// ============================ LPH / PENJUALAN HARIAN ============================

/** mapping baris ternormalisasi → SalesLine (baris tanpa artikel & lineitemid dilewati) */
function rowsToLines(rows: Record<string, unknown>[]): SalesLine[] {
  const lines: SalesLine[] = []
  for (const r of rows) {
    const artikel = str(pick(r, 'artikel')).toUpperCase()
    if (!artikel && !str(pick(r, 'lineitemid'))) continue
    const idEdp = str(pick(r, 'idpenjualanedp'))
    const tanggal = normTanggal(pick(r, 'tanggal'))
    lines.push({
      tanggal,
      lineItemId: str(pick(r, 'lineitemid')),
      idPenjualanEdp: idEdp,
      idPenjualan: str(pick(r, 'idpenjualan')),
      kasir: str(pick(r, 'kasir')),
      status: str(pick(r, 'status')),
      payment: str(pick(r, 'payment')) || 'NONE',
      promo: str(pick(r, 'promo')) || 'NONE',
      artikel,
      artikel9: artikel.slice(0, 9),
      ukuran: str(pick(r, 'ukuran')).toUpperCase(),
      dept: str(pick(r, 'dept')),
      brand: str(pick(r, 'brand')),
      hjpSystem: num(pick(r, 'hjpsystem')),
      hjpPenjualan: num(pick(r, 'hjppenjualan')),
      nettoOmset: num(pick(r, 'nettoomset')),
      qty: num(pick(r, 'qty')) || 1,
      discRp: num(pick(r, 'discrp')),
      totalPotongan: num(pick(r, 'totalpotongan')),
      nonMaster: /BUKAN\s+PRODUK\s+MASTER/i.test(idEdp),
    })
  }
  return lines
}

/**
 * Parse penjualan-harian*.xlsx (LPH — Laporan Penjualan Harian, sheet Detail).
 *
 * ANTI-FORMAT-BERUBAH:
 * - Sheet "Detail" dicari by name (kalau ada beberapa, diambil yang barisnya terbanyak).
 * - Kalau sheet Detail hilang/diganti nama → SEMUA sheet dicoba, dipakai yang baris
 *   penjualannya terbanyak (sheet rekap/ringkasan yang tidak punya kolom artikel
 *   otomatis kalah).
 * - Kolom tambahan diabaikan; kolom hilang (mis. Kasir) → field kosong, baris tetap sah
 *   selama ada Artikel / LineItemID.
 */
export function parsePenjualan(
  buf: ArrayBuffer,
  filename: string,
): { lines: SalesLine[]; periodFrom: string; periodTo: string } {
  const wb = XLSX.read(buf, { type: 'array' })
  const detailNames = wb.SheetNames.filter((n) => /detail/i.test(n))
  const candidates = detailNames.length ? detailNames : wb.SheetNames

  let lines: SalesLine[] = []
  for (const name of candidates) {
    const ws = wb.Sheets[name]
    if (!ws) continue
    const l = rowsToLines(normRows(ws))
    if (l.length > lines.length) lines = l
  }

  let periodFrom = ''
  let periodTo = ''
  const fromFn = periodFromFilename(filename)
  if (fromFn) {
    periodFrom = fromFn.from
    periodTo = fromFn.to
  } else {
    const days = lines.map((l) => l.tanggal.slice(0, 10)).filter(Boolean).sort()
    if (days.length) {
      periodFrom = days[0]
      periodTo = days[days.length - 1]
    }
  }
  return { lines, periodFrom, periodTo }
}
