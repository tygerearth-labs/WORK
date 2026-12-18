/**
 * Identitas perangkat (Fase 1 — lihat DESIGN-MESIN-TRANSAKSI.md).
 *
 * UUID dibuat SEKALI di perangkat dan disimpan permanen di localStorage.
 * Dipakai nanti di Fase 2+ untuk outbox (per-device sequence) dan alokasi stok
 * per perangkat. Nama perangkat boleh diubah user (dibaca manusia) — default
 * dibuat otomatis.
 */

const ID_KEY = 'popwork-device-id'
const NAME_KEY = 'popwork-device-name'

function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  } catch {
    /* jatuh ke fallback */
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/** UUID perangkat — dibuat sekali, tetap sama walau browser ditutup dibuka lagi. */
export function getDeviceId(): string {
  if (typeof localStorage === 'undefined') return ''
  let id = ''
  try {
    id = localStorage.getItem(ID_KEY) || ''
    if (!id) {
      id = makeId()
      localStorage.setItem(ID_KEY, id)
    }
  } catch {
    id = id || makeId() // localStorage diblokir — tetap ada ID untuk sesi ini
  }
  return id
}

/** ID pendek yang nyaman dibaca/dikirim (8 karakter awal). */
export function getDeviceShortId(): string {
  return getDeviceId().slice(0, 8)
}

/** Nama perangkat yang diberi user (bisa kosong). */
export function getDeviceName(): string {
  if (typeof localStorage === 'undefined') return ''
  try {
    return localStorage.getItem(NAME_KEY) || ''
  } catch {
    return ''
  }
}

export function setDeviceName(name: string): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(NAME_KEY, name.trim().slice(0, 40))
  } catch {
    /* abaikan */
  }
}

/** Nama tampil: nama user bila ada, selain itu otomatis dari ID pendek. */
export function deviceLabel(): string {
  const n = getDeviceName()
  if (n) return n
  return `Perangkat-${getDeviceShortId() || '????'}`
}
