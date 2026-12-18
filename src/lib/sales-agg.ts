import { createHash } from 'crypto'
import type { AggMap, ArtikelAggMap, SalesAgg, SalesAggDay, SalesLine, SalesReport } from './types'

export function normU(s: string): string {
  return String(s ?? '').trim().toUpperCase()
}

export function groupAggMap(m: AggMap): { label: string; qty: number; netto: number }[] {
  return Object.entries(m)
    .map(([label, [qty, netto]]) => ({ label, qty, netto }))
    .sort((a, b) => b.netto - a.netto || b.qty - a.qty)
}

/** Fungsi lama (dipakai di beberapa tempat): agregasi dari baris mentah */
export function groupAgg(lines: SalesLine[], keyFn: (l: SalesLine) => string) {
  const m = new Map<string, { label: string; qty: number; netto: number }>()
  for (const l of lines) {
    const k = keyFn(l) || '-'
    const cur = m.get(k) || { label: k, qty: 0, netto: 0 }
    cur.qty += l.qty
    cur.netto += l.nettoOmset
    m.set(k, cur)
  }
  return [...m.values()].sort((a, b) => b.netto - a.netto || b.qty - a.qty)
}

/** Klasifikasi tipe pembayaran dari kolom payment Excel penjualan */
export function classifyPayment(payment: string): 'tunai' | 'qris' | 'debit' {
  const p = String(payment ?? '').toUpperCase()
  if (p.includes('TUNAI')) return 'tunai'
  if (p.includes('QRIS')) return 'qris'
  return 'debit' // BRI (BANK BRI), DEBIT, KARTU, dll -> non-tunai non-qris
}

function bump(m: AggMap, label: string, qty: number, netto: number): void {
  const k = label || '-'
  const cur = m[k]
  if (cur) {
    cur[0] += qty
    cur[1] += netto
  } else {
    m[k] = [qty, netto]
  }
}

function bumpArtikel(m: ArtikelAggMap, kode: string, qty: number, netto: number, dept: string, brand: string): void {
  const k = kode || '-'
  const cur = m[k]
  if (cur) {
    cur[0] += qty
    cur[1] += netto
  } else {
    m[k] = [qty, netto, dept || '-', brand || '-']
  }
}

function emptyDay(): SalesAggDay {
  return {
    qty: 0, netto: 0, bruto: 0, disc: 0, tunai: 0, qris: 0, debit: 0,
    bagQty: 0, bagNetto: 0, bagBruto: 0, bagDisc: 0,
    trx: 0, trxIds: [],
    kasir: {}, payment: {}, brand: {}, dept: {}, promo: {},
    artikel: {}, size: {},
  }
}

/**
 * Baris shopping bag: kode extend mulai SPBOND (contoh SPBONDMED12/SPBONDLRG13 di kolom
 * Artikel Excel penjualan — dept AKSESORIS, brand SHOPING BAG) ATAU brand SHOPING BAG /
 * SHOPPING BAG. Deteksi brand bikin split Netto Spbond tetap benar walau kode bag baru
 * tidak berawalan SPBOND.
 */
export function isBagLine(l: { artikel?: string; brand?: string }): boolean {
  if (/^SPBOND/.test(String(l.artikel ?? '').toUpperCase())) return true
  return /SHOP+ING\s*BAG/.test(String(l.brand ?? '').toUpperCase())
}

/** Hash konten baris penjualan (anti upload duplikat, apapun nama filenya) */
export function salesHash(lines: SalesLine[]): string {
  const canon = lines
    .map((l) => [l.lineItemId, l.tanggal, l.idPenjualan, l.kasir, l.payment, l.promo, l.artikel, l.ukuran, l.qty, l.nettoOmset].join('\u0001'))
    .sort()
    .join('\n')
  return createHash('sha256').update(canon).digest('hex').slice(0, 20)
}

/** Bangun agregat per tanggal dari baris penjualan (dipanggil saat upload — baris mentah tidak disimpan) */
export function buildAgg(lines: SalesLine[]): SalesAgg {
  const agg: SalesAgg = {}
  for (const l of lines) {
    const d = String(l.tanggal ?? '').slice(0, 10)
    if (!d) continue
    const bag = isBagLine(l)
    const day = agg[d] || emptyDay()
    day.qty += l.qty
    day.netto += l.nettoOmset
    day.bruto += (l.hjpSystem || 0) * l.qty
    day.disc += l.discRp || 0
    if (bag) {
      day.bagQty += l.qty
      day.bagNetto += l.nettoOmset
      day.bagBruto += (l.hjpSystem || 0) * l.qty
      day.bagDisc += l.discRp || 0
    }
    const t = classifyPayment(l.payment)
    if (t === 'tunai') day.tunai += l.nettoOmset
    else if (t === 'qris') day.qris += l.nettoOmset
    else day.debit += l.nettoOmset
    if (l.idPenjualan && !day.trxIds.includes(l.idPenjualan)) {
      day.trxIds.push(l.idPenjualan)
      day.trx++
    }
    bump(day.kasir, l.kasir, l.qty, l.nettoOmset)
    bump(day.payment, l.payment, l.qty, l.nettoOmset)
    bump(day.brand, l.brand, l.qty, l.nettoOmset)
    bump(day.dept, l.dept, l.qty, l.nettoOmset)
    bump(day.promo, l.promo, l.qty, l.nettoOmset)
    bumpArtikel(day.artikel, l.artikel || l.artikel9, l.qty, l.nettoOmset, l.dept, l.brand)
    // utk map size: produk master + bag ber-kode SPBOND (produk fisik) — bag nonMaster
    // di LPH tetap masuk supaya kolom Terjual di halaman Stock Real ikut menghitungnya
    if (l.qty > 0 && (!l.nonMaster || /^SPBOND/.test(l.artikel))) {
      const sk = `${l.artikel9}|${normU(l.ukuran)}`
      day.size[sk] = (day.size[sk] || 0) + l.qty
    }
    agg[d] = day
  }
  return agg
}

export interface AggAccum {
  qty: number
  netto: number
  disc: number
  trxIds: Set<string>
  kasir: AggMap
  payment: AggMap
  brand: AggMap
  dept: AggMap
  promo: AggMap
  artikel: ArtikelAggMap
  perDay: Record<string, { qty: number; netto: number }>
}

/** Akumulator report penjualan — tambahkan agregat import (hanya yang sudah diposting) */
export function newAccum(): AggAccum {
  return {
    qty: 0, netto: 0, disc: 0,
    trxIds: new Set<string>(),
    kasir: {}, payment: {}, brand: {}, dept: {}, promo: {},
    artikel: {},
    perDay: {},
  }
}

export function accumAddDay(acc: AggAccum, day: SalesAggDay, date: string): void {
  acc.qty += day.qty
  acc.netto += day.netto
  acc.disc += day.disc
  for (const id of day.trxIds) acc.trxIds.add(id)
  const mergeInto = (target: AggMap, src: AggMap) => {
    for (const [k, [q, n]] of Object.entries(src)) bump(target, k, q, n)
  }
  mergeInto(acc.kasir, day.kasir)
  mergeInto(acc.payment, day.payment)
  mergeInto(acc.brand, day.brand)
  mergeInto(acc.dept, day.dept)
  mergeInto(acc.promo, day.promo)
  for (const [k, [q, n, dep, br]] of Object.entries(day.artikel)) bumpArtikel(acc.artikel, k, q, n, dep, br)
  const pd = acc.perDay[date] || { qty: 0, netto: 0 }
  pd.qty += day.qty
  pd.netto += day.netto
  acc.perDay[date] = pd
}

/** Selesaikan jadi bentuk SalesReport */
export function accumToReport(acc: AggAccum, periodFrom: string, periodTo: string): SalesReport {
  const trx = acc.trxIds.size
  return {
    kpi: {
      omzet: acc.netto,
      qty: acc.qty,
      trx,
      discRp: acc.disc,
      avg: trx ? Math.round(acc.netto / trx) : 0,
    },
    perKasir: groupAggMap(acc.kasir),
    perPayment: groupAggMap(acc.payment),
    perBrand: groupAggMap(acc.brand),
    perDept: groupAggMap(acc.dept),
    perPromo: groupAggMap(acc.promo),
    perDay: Object.entries(acc.perDay)
      .map(([label, v]) => ({ label, ...v }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    topItems: Object.entries(acc.artikel)
      .map(([artikel, [qty, omzet, dept, brand]]) => ({ artikel, dept, brand, qty, omzet }))
      .sort((a, b) => b.qty - a.qty || b.omzet - a.omzet)
      .slice(0, 15),
    periodFrom,
    periodTo,
  }
}

export function salesKpi(lines: SalesLine[]) {
  const trx = new Set<string>()
  let omzet = 0
  let qty = 0
  let discRp = 0
  for (const l of lines) {
    omzet += l.nettoOmset
    qty += l.qty
    discRp += l.discRp
    if (l.idPenjualan) trx.add(l.idPenjualan)
  }
  return { omzet, qty, trx: trx.size, discRp, avg: trx.size ? Math.round(omzet / trx.size) : 0 }
}

export function topItems(lines: SalesLine[], n = 15) {
  const m = new Map<string, { artikel: string; dept: string; brand: string; qty: number; omzet: number }>()
  for (const l of lines) {
    const k = l.artikel || l.artikel9 || '-'
    const cur = m.get(k) || { artikel: k, dept: l.dept, brand: l.brand, qty: 0, omzet: 0 }
    cur.qty += l.qty
    cur.omzet += l.nettoOmset
    m.set(k, cur)
  }
  return [...m.values()].sort((a, b) => b.qty - a.qty || b.omzet - a.omzet).slice(0, n)
}

export function perDay(lines: SalesLine[]) {
  const m = new Map<string, { label: string; qty: number; netto: number }>()
  for (const l of lines) {
    const k = l.tanggal.slice(0, 10) || '-'
    const cur = m.get(k) || { label: k, qty: 0, netto: 0 }
    cur.qty += l.qty
    cur.netto += l.nettoOmset
    m.set(k, cur)
  }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label))
}
