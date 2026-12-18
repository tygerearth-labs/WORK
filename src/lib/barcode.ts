export interface BarcodeCandidate {
  artikel: string
  code?: string
}

/**
 * Pecah hasil scan barcode menjadi kandidat [artikel(9), kodeSize(2)].
 * Contoh: 12007261213 -> artikel 120072612, size 13 (L).
 * Mendukung panjang 9 (artikel saja), 11 (standar), 12/13 (dengan prefix/checkdigit).
 */
export function barcodeCandidates(raw: string): BarcodeCandidate[] {
  const s = String(raw || '').toUpperCase().replace(/[^0-9A-Z]/g, '')
  const out: BarcodeCandidate[] = []
  const push = (a?: string, c?: string) => {
    if (a && a.length >= 6 && !out.some((o) => o.artikel === a && o.code === c)) out.push({ artikel: a, code: c })
  }
  if (s.length >= 11) push(s.slice(0, 9), s.slice(9, 11))
  if (s.length === 13) push(s.slice(2, 11), s.slice(11, 13))
  if (s.length === 12) push(s.slice(1, 10), s.slice(10, 12))
  if (s.length === 9) push(s)
  if (out.length === 0 && s.length >= 6) push(s.slice(0, Math.min(9, s.length)))
  return out
}
