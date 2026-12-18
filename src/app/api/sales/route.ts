import { NextRequest, NextResponse } from 'next/server'
import { applySalesGroups, ensureDB, mutate, normLabel, pushEvent, isBagKode, findBagStockRow } from '@/lib/store'
import { buildAgg, salesHash } from '@/lib/sales-agg'
import { parsePenjualan } from '@/lib/parse'
import type { DB, SalesGroup, SalesImport, SalesImportSummary } from '@/lib/types'

export const dynamic = 'force-dynamic'

function summarize(db: DB, imp: SalesImport): SalesImportSummary {
  // baris grup yang itemnya tidak pernah discan masuk (hanya relevan utk yang belum diposting)
  let shortagePreview = 0
  if (imp.status === 'pending') {
    for (const g of imp.groups) {
      // bag: cek fleksibel (kode penuh / 9 digit, ukuran cocok atau satu-satunya)
      const exists = isBagKode(g.a)
        ? !!findBagStockRow(db, g.a, g.u)
        : db.stockReal.some((r) => r.artikel === g.a && normLabel(r.sizeLabel) === g.u)
      if (!exists) shortagePreview += g.qty
    }
  }
  return {
    id: imp.id,
    filename: imp.filename,
    importedAt: imp.importedAt,
    periodFrom: imp.periodFrom,
    periodTo: imp.periodTo,
    status: imp.status,
    appliedAt: imp.appliedAt,
    lineCount: imp.lineCount,
    dupCount: imp.dupCount || 0,
    qty: imp.qty,
    omzet: imp.omzet,
    bagQty: Object.values(imp.agg || {}).reduce((s, a) => s + (a.bagQty || 0), 0),
    bagNetto: Object.values(imp.agg || {}).reduce((s, a) => s + (a.bagNetto || 0), 0),
    nonMasterCount: imp.nonMasterCount || 0,
    shortagePreview,
  }
}

export async function GET() {
  const db = await ensureDB()
  const list = [...db.salesImports]
    .sort((a, b) => b.importedAt.localeCompare(a.importedAt))
    .map((imp) => summarize(db, imp))
  return NextResponse.json({ imports: list })
}

/**
 * POST: upload Excel penjualan harian -> baca, anti-duplikasi, lalu LANGSUNG diposting
 * (stock real dikurangi otomatis). Baris mentah Excel TIDAK disimpan — hanya agregat.
 */
export async function POST(req: NextRequest) {
  try {
    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ message: 'File Excel tidak ditemukan' }, { status: 400 })
    }
    const buf = await file.arrayBuffer()
    const parsed = parsePenjualan(buf, file.name)
    if (parsed.lines.length === 0) {
      return NextResponse.json({ message: 'Sheet Detail tidak berisi baris penjualan. Pastikan file penjualan-harian dari sistem EDP.' }, { status: 400 })
    }

    const hash = salesHash(parsed.lines)

    // Anti-duplikasi file + baris diperiksa dalam satu mutate atomik.
    // Ini menghindari pembacaan Neon terpisah sebelum transaksi penulisan.
    const result = await mutate((db) => {
      const same = db.salesImports.find((i) => i.hash === hash)
      if (same) {
        return {
          duplicate: true as const,
          message: `File duplikat — konten identik dengan "${same.filename}" yang sudah diimport ${same.importedAt.slice(0, 10)}. Tidak ada data ditambahkan.`,
        }
      }

      // --- anti duplikasi level baris: lineItemId yang sudah pernah diimport dilewati ---
      const knownIds = new Set<string>()
      for (const imp of db.salesImports) for (const id of imp.ids || []) knownIds.add(id)
      const newLines = parsed.lines.filter((l) => !knownIds.has(l.lineItemId))
      const dupCount = parsed.lines.length - newLines.length
      if (newLines.length === 0) {
        return { duplicate: true as const, message: 'Semua baris di file ini sudah pernah diimport sebelumnya. Tidak ada data ditambahkan.' }
      }

      // posting: kurangi stock real langsung. SPBONDLRG13/SPBONDMED12 sekarang produk fisik
      // (ada di LPH & stock real) — penjualannya juga mengurangi stock real seperti produk lain.
      // Catatan: baris bag di LPH ditandai BUKAN PRODUK MASTER (kolom ID Penjualan EDP) jadi
      // nonMaster=true — tapi tetap HARUS motong stock, kodenya dipakai penuh (mis. SPBONDMED12).
      const groups: SalesGroup[] = []
      for (const l of newLines) {
        if (l.qty <= 0) continue
        const bag = isBagKode(l.artikel)
        if (l.nonMaster && !bag) continue
        const a = bag ? l.artikel : l.artikel9
        const u = normLabel(l.ukuran)
        const cur = groups.find((x) => x.a === a && x.u === u)
        if (cur) cur.qty += l.qty
        else groups.push({ a, u, qty: l.qty })
      }
      const posted = applySalesGroups(db, groups)

      const imp: SalesImport = {
        id: crypto.randomUUID(),
        filename: file.name,
        hash,
        importedAt: new Date().toISOString(),
        periodFrom: parsed.periodFrom,
        periodTo: parsed.periodTo,
        status: 'applied',
        appliedAt: new Date().toISOString(),
        lineCount: newLines.length,
        dupCount,
        nonMasterCount: newLines.filter((l) => l.nonMaster).length,
        qty: newLines.reduce((s, l) => s + l.qty, 0),
        omzet: newLines.reduce((s, l) => s + l.nettoOmset, 0),
        ids: newLines.map((l) => l.lineItemId).filter(Boolean),
        groups,
        bagApplied: true, // bag sudah dipotong via groups di atas — jangan dikoreksi ulang migrasi
        agg: buildAgg(newLines),
      }
      db.salesImports.push(imp)
      pushEvent(db, 'sales', `Import penjualan — ${imp.filename}`, `${imp.qty} pcs · omzet Rp ${Math.round(imp.omzet).toLocaleString('id-ID')} · ${imp.lineCount} baris baru${imp.dupCount ? `, ${imp.dupCount} duplikat dilewati` : ''}. Sudah diposting ke stock.`, parsed.periodFrom === parsed.periodTo ? parsed.periodFrom : `${parsed.periodFrom} s/d ${parsed.periodTo}`)
      return {
        duplicate: false as const,
        summary: summarize(db, imp),
        deducted: posted.deducted,
        createdCount: posted.created.length,
      }
    })

    if (result.duplicate) {
      return NextResponse.json({ message: result.message }, { status: 409 })
    }
    return NextResponse.json({ import: result.summary, deducted: result.deducted, createdCount: result.createdCount })
  } catch (e) {
    return NextResponse.json({ message: 'Gagal membaca file: ' + (e instanceof Error ? e.message : String(e)) }, { status: 500 })
  }
}
