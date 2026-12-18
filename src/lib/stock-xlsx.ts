import * as XLSX from 'xlsx'

/**
 * TEMPLATE & PARSER Excel untuk STOCK MASUK / STOCK KELUAR.
 *
 * Template (sheet DATA):  BARCODE | ARTIKEL | KODE SIZE | QTY
 *  - Cukup isi BARCODE (11 digit: artikel 9 + kode size 2), ATAU
 *  - isi ARTIKEL (9 digit) + KODE SIZE (2 digit dari MASTER SIZE).
 *  - QTY boleh kosong (default 1).
 */

export interface StockXlsxRow {
  barcode: string
  artikel: string
  sizeCode: string
  sizeLabel: string
  qty: number
}

export interface StockXlsxError {
  row: number
  input: string
  message: string
}

function normKey(k: string): string {
  return String(k ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

function str(v: unknown): string {
  return String(v ?? '').trim()
}

function numQty(v: unknown): number {
  if (typeof v === 'number') return isFinite(v) && v > 0 ? Math.round(v) : 0
  const n = parseInt(String(v ?? '').replace(/[^\d]/g, ''), 10)
  return isNaN(n) || n <= 0 ? 0 : Math.min(999, n)
}

/** Pisahkan barcode 11 digit menjadi [artikel 9, kode size 2] */
export function splitBarcode(raw: string): { artikel: string; code?: string } {
  const s = String(raw || '').toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (s.length >= 11) return { artikel: s.slice(0, 9), code: s.slice(9, 11) }
  if (s.length === 9) return { artikel: s }
  if (s.length > 9) return { artikel: s.slice(0, 9), code: s.slice(9) }
  return { artikel: s }
}

function sheetRows(buf: ArrayBuffer): Record<string, unknown>[] {
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  if (!ws) return []
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '', raw: false })
  return rows.map((r) => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(r)) out[normKey(k)] = v
    return out
  })
}

/** Parse upload Excel stock masuk/keluar menjadi baris siap proses */
export function parseStockRows(buf: ArrayBuffer): { rows: StockXlsxRow[]; errors: StockXlsxError[] } {
  const rows = sheetRows(buf)
  const out: StockXlsxRow[] = []
  const errors: StockXlsxError[] = []
  rows.forEach((r, i) => {
    const rowNo = i + 2 // +1 header, +1 base-1
    const barcode = str(r['barcode'] || r['kodebarcode'] || r['barcode11'])
    const artikelCol = str(r['artikel'] || r['kodeartikel'] || r['kode'])
    const codeCol = str(r['kodesize'] || r['sizecode'] || r['codesize'] || r['kodeukuran'])
    const labelCol = str(r['ukuran'] || r['size'] || r['labelsize'])
    const qty = numQty(r['qty'] || r['jumlah'] || r['pcs']) || 1

    const input = [barcode, artikelCol, codeCol, labelCol].filter(Boolean).join(' / ') || `(baris ${rowNo})`
    if (!barcode && !artikelCol) {
      if (!codeCol && !labelCol) return // baris kosong — lewati diam-diam
      errors.push({ row: rowNo, input, message: 'Kolom BARCODE / ARTIKEL kosong.' })
      return
    }

    let artikel = ''
    let code = ''
    let label = ''
    if (barcode) {
      const s = splitBarcode(barcode)
      artikel = s.artikel
      code = s.code || ''
    }
    if (artikelCol) {
      // dukung kode lengkap 11 digit (artikel+warna, mis. 504102612HT) — ambil 9 pertama
      artikel = artikelCol.toUpperCase().slice(0, 9)
    }
    if (codeCol) code = codeCol.toUpperCase()
    if (labelCol) label = labelCol.toUpperCase()

    if (!artikel || artikel.length < 6) {
      errors.push({ row: rowNo, input, message: `Artikel tidak valid: "${artikel}".` })
      return
    }
    if (!code && !label) {
      errors.push({ row: rowNo, input, message: 'Kode size / ukuran kosong (isi BARCODE 11 digit atau ARTIKEL + KODE SIZE).' })
      return
    }
    out.push({ barcode: barcode || `${artikel}${code}`, artikel: artikel.toUpperCase(), sizeCode: code, sizeLabel: label, qty })
  })
  return { rows: out, errors }
}

/** Workbook template stock masuk / keluar */
export function buildTemplateStock(jenis: 'masuk' | 'keluar'): Buffer {
  const wb = XLSX.utils.book_new()

  const data = [
    ['BARCODE', 'ARTIKEL', 'KODE SIZE', 'QTY'],
    ['50410261214', '', '', 1],
    ['', '120072612', '13', 2],
    ['', '', '', ''],
  ]
  const wsData = XLSX.utils.aoa_to_sheet(data)
  wsData['!cols'] = [{ wch: 16 }, { wch: 14 }, { wch: 12 }, { wch: 8 }]
  XLSX.utils.book_append_sheet(wb, wsData, 'DATA')

  const petunjuk = [
    [`TEMPLATE UPLOAD STOCK ${jenis.toUpperCase()} — WARGA NGAWI`],
    [''],
    ['Cara isi:'],
    ['1. Isi kolom BARCODE dengan barcode 11 digit (contoh 50410261214 = artikel 504102612 kode size 14), ATAU'],
    ['2. Isi kolom ARTIKEL (9 digit, boleh juga kode lengkap 11 digit) + kolom KODE SIZE (2 digit dari MASTER SIZE).'],
    ['3. QTY = jumlah pcs (boleh dikosongkan, otomatis 1).'],
    ['4. Simpan file (xlsx/csv), lalu upload di halaman ' + (jenis === 'masuk' ? 'Scan (Stock Masuk)' : 'Stock Keluar') + '.'],
    [''],
    ['Catatan:'],
    jenis === 'masuk'
      ? ['Setiap baris OK akan MENAMBAH Stock Real Pop Up dan tercatat di log scan hari ini.']
      : ['Setiap baris OK akan MENGURANGI Stock Real Pop Up (Surat Jalan / Retur). Baris gagal bila stock real tidak cukup.'],
    ['Baris dengan data tidak dikenal akan ditolak — daftar error muncul setelah upload.'],
  ]
  const wsInfo = XLSX.utils.aoa_to_sheet(petunjuk)
  wsInfo['!cols'] = [{ wch: 110 }]
  XLSX.utils.book_append_sheet(wb, wsInfo, 'PETUNJUK')

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return out
}
