'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, cx, rupiah, Badge, Button, Card, CardHeader, Icon, Input, useToast } from '@/components/ui'
import LogoLoader from '@/components/logo-loader'
import type { HarianMonthResponse } from '@/lib/types'
import { BULAN, KetBadge, StatCardMini, num, todayBangkokClient } from './report-ui'
import OmsetReportCard from './omset-report'

interface ValidasiRow {
  tipe: string
  uraian: string
  fisik: React.ReactNode
  /** total terhitung otomatis (fisik − pembanding; baris MODAL juga otomatis sekarang) */
  total: number
  lph: number | null
  tone?: 'red'
}

export default function ValidasiTab() {
  const today = todayBangkokClient()
  const [month, setMonth] = useState(today.slice(0, 7))
  const [data, setData] = useState<HarianMonthResponse | null>(null)
  const [loading, setLoading] = useState(true)

  // form validasi omset (settle fisik)
  const [vDate, setVDate] = useState('')
  const [vTunai, setVTunai] = useState('0')
  const [vQris, setVQris] = useState('0')
  const [vDebit, setVDebit] = useState('0')
  const [vModal, setVModal] = useState('0')
  // TUNAI MODAL = uang kembalian customer (cash float): pagi bawa modal (bawaan),
  // saat validasi dihitung sisanya (fisik). Total = fisik − bawaan — OTOMATIS,
  // cara hitungnya persis sama kyk validasi omset (fisik − LPH).
  const [vModalBawaan, setVModalBawaan] = useState('0')
  const [saving, setSaving] = useState(false)

  const { toast } = useToast()

  const applyData = useCallback((d: HarianMonthResponse) => {
    setData(d)
    setVDate((cur) => {
      const exists = cur && cur.startsWith(d.month) ? cur : ''
      if (exists) return cur
      const todayIn = today.startsWith(d.month) ? today : ''
      const withData = d.days.find((x) => x.hasData)
      return todayIn || withData?.date || `${d.month}-01`
    })
  }, [today])

  const load = useCallback((m: string, silent = false) => {
    if (!silent) setLoading(true)
    api<HarianMonthResponse>(`/api/report/harian?month=${m}`)
      .then(applyData)
      .catch((e) => toast(e.message, 'err'))
      .finally(() => setLoading(false))
  }, [applyData, toast])

  useEffect(() => { load(month) }, [month, load]) // eslint-disable-line react-hooks/exhaustive-deps

  const selectedDay = useMemo(() => data?.days.find((d) => d.date === vDate) || null, [data, vDate])

  // saat pindah tanggal validasi, isi input dari data tersimpan
  useEffect(() => {
    if (!selectedDay) return
    setVTunai(String(selectedDay.tunaiFisik || 0))
    setVQris(String(selectedDay.qrisFisik || 0))
    setVDebit(String(selectedDay.debitFisik || 0))
    // TUNAI MODAL — Fisik = uang modal dihitung saat validasi; Bawaan = modal dibawa pagi.
    // Data lama tanpa bawaan → dianggap modal utuh (bawaan = fisik).
    setVModal(String(selectedDay.modal || 0))
    setVModalBawaan(String(typeof selectedDay.modalBawaan === 'number' ? selectedDay.modalBawaan : (selectedDay.modal || 0)))
  }, [selectedDay])

  // ---- validasi live ----
  // TUNAI MODAL DIPISAH: uang tunai yang diinput di baris TUNAI (OMSET) adalah hasil penjualan
  // tunai SAJA (tanpa modal). Modal tidak ikut dihitung dalam validasi omset — hanya dicatat.
  const v = useMemo(() => {
    const tunai = num(vTunai)
    const qris = num(vQris)
    const debit = num(vDebit)
    const modal = num(vModal)
    const omsetLph = selectedDay?.omsetLph || 0
    return { tunai, qris, debit, modal, omsetLph, selisih: omsetLph - tunai - qris - debit }
  }, [vTunai, vQris, vDebit, vModal, selectedDay])

  // TUNAI MODAL — dihitung persis kayak validasi omset: Total = Fisik − Modal Dibawa (pagi).
  // Contoh: pagi bawa 500.000, saat validasi modal tersisa 450.000 → Total −50.000
  // (MINUS = modal terpakai buat kembalian customer; CLOP = modal utuh; LEBIH = modal nambah).
  const liveModalTotal = num(vModal) - num(vModalBawaan)

  const saveValidasi = useCallback(async () => {
    if (!vDate) return
    setSaving(true)
    try {
      await api('/api/report/harian', {
        method: 'POST',
        body: JSON.stringify({ date: vDate, fields: { tunaiFisik: v.tunai, qrisFisik: v.qris, debitFisik: v.debit, modal: v.modal, modalBawaan: num(vModalBawaan) } }),
      })
      toast(`Validasi ${vDate} tersimpan — ${v.selisih === 0 ? 'CLOP' : 'selisih ' + rupiah(Math.abs(v.selisih))}`, v.selisih === 0 ? 'ok' : 'warn')
      load(month, true)
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setSaving(false)
    }
  }, [vDate, v, vModalBawaan, month, load, toast])

  const monthLabel = useMemo(() => {
    const [y, m] = month.split('-')
    return `${BULAN[Number(m) - 1] || m} ${y}`
  }, [month])

  // PENTING: tidak boleh ada hook (useMemo/useState) setelah conditional return di bawah —
  // melanggar Rules of Hooks (crash "Rendered more hooks than during the previous render").

  if (loading && !data) {
    return <LogoLoader label="Memuat validasi omset…" />
  }
  if (!data) return null

  const rows = data.days
  const monthSelisOk = data.monthSelisih === 0

  // ringkasan validasi bulan ini (hari yang sudah diisi fisik) — kalkulasi biasa, tanpa hook
  // tanggal terpilih dihitung LANGSUNG dari input (belum simpan pun hasilnya sudah terlihat)
  const filled = rows.filter((d) => d.tunaiFisik || d.qrisFisik || d.debitFisik || d.modal || d.modalBawaan || (d.date === vDate && liveModalTotal !== 0))
  const vSum = {
    hari: filled.length,
    // Σ kembalian keluar — modalTotal otomatis dari server (fisik − bawaan); hari terpilih live
    modalTotal: filled.reduce((s, d) => s + (d.date === vDate ? liveModalTotal : (d.modalTotal || 0)), 0),
    modalFisik: filled.reduce((s, d) => s + (d.modal || 0), 0),
    tunaiNet: filled.reduce((s, d) => s + (d.tunaiNet || 0), 0),
    qris: filled.reduce((s, d) => s + (d.qrisFisik || 0), 0),
    debit: filled.reduce((s, d) => s + (d.debitFisik || 0), 0),
  }

  // ---- validasi rows (live dari input) ----
  // Bagian OMSET: dibandingkan dengan LPH — rumus OMSET − TUNAI − QRIS − DEBIT = 0
  const omsetRows: ValidasiRow[] = [
    {
      tipe: 'TUNAI', uraian: 'OMSET',
      fisik: <Input type="number" min={0} value={vTunai} onChange={(e) => setVTunai(e.target.value)} className="w-40 text-right py-1.5" />,
      total: v.tunai - (selectedDay?.tunaiLph || 0),
      lph: selectedDay?.tunaiLph || 0,
    },
    {
      tipe: 'BRI', uraian: 'QRIS',
      fisik: <Input type="number" min={0} value={vQris} onChange={(e) => setVQris(e.target.value)} className="w-40 text-right py-1.5" />,
      total: v.qris - (selectedDay?.qrisLph || 0),
      lph: selectedDay?.qrisLph || 0,
    },
    {
      tipe: 'BRI', uraian: 'DEBIT',
      fisik: <Input type="number" min={0} value={vDebit} onChange={(e) => setVDebit(e.target.value)} className="w-40 text-right py-1.5" />,
      total: v.debit - (selectedDay?.debitLph || 0),
      lph: selectedDay?.debitLph || 0,
    },
  ]

  // Bagian TUNAI MODAL — uang kembalian customer, DIPISAH dari omset (tidak masuk rumus
  // validasi). Total otomatis = fisik − bawaan pagi; bawaan diinput di kolom terakhir.
  const modalRow: ValidasiRow = {
    tipe: 'TUNAI', uraian: 'MODAL', tone: 'red',
    fisik: <Input type="number" min={0} value={vModal} onChange={(e) => setVModal(e.target.value)} className="w-40 text-right py-1.5" />,
    total: liveModalTotal,
    lph: null, // pembanding modal bukan LPH — modal dibawa pagi diinput manual di kolom kanan
  }

  return (
    <div className="space-y-4">
      {/* kontrol bulan */}
      <Card className="p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs font-semibold text-zinc-300 block mb-1">Bulan</label>
          <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        <Button variant="secondary" onClick={() => load(month)}>
          <Icon name="refresh" className="w-4 h-4" /> Refresh
        </Button>
        <div className="flex-1" />
        <div className="text-xs text-zinc-400">{monthLabel} · validasi kas &amp; settle per tanggal</div>
      </Card>

      {/* ringkasan bulan */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <StatCardMini label="Omzet LPH Bulan Ini" value={rupiah(data.totals.omsetLph)} tone="blue" sub="dari import Excel" />
        <StatCardMini label="Tunai (Omset) Bulan Ini" value={rupiah(vSum.tunaiNet)} sub={`${vSum.hari} hari tervalidasi`} />
        <StatCardMini label="QRIS + Debit Bulan Ini" value={rupiah(vSum.qris + vSum.debit)} tone="amber" sub={`QRIS ${rupiah(vSum.qris)} · Debit ${rupiah(vSum.debit)}`} />
        <StatCardMini label="Total Tunai Modal" value={rupiah(vSum.modalTotal)} tone="amber" sub={`Σ kembalian keluar ${vSum.hari} hari (minus = modal terpakai)`} />
        <StatCardMini
          label="Validasi Omzet Bulan Ini"
          value={monthSelisOk ? 'CLOP' : rupiah(Math.abs(data.monthSelisih))}
          tone={monthSelisOk ? 'green' : 'red'}
          sub={monthSelisOk ? 'Omset − Tunai − QRIS − Debit = 0' : 'Ada selisih — cek per tanggal'}
        />
      </div>

      {/* ============ VALIDASI OMSET ============ */}
      <Card>
        <CardHeader
          title="Validasi Omset"
          desc="TOTAL BY LPH dihitung otomatis dari data penjualan. TUNAI (OMSET) = uang tunai hasil penjualan SAJA. TUNAI MODAL dipisah — selisihnya tidak masalah, tetap tercatat di DB; yang wajib CLOP pas hanya OMSET."
          right={
            <Button size="sm" onClick={saveValidasi} disabled={saving || !vDate}>
              <Icon name="check" className="w-4 h-4" /> {saving ? 'Menyimpan…' : 'Simpan Validasi'}
            </Button>
          }
        />
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Tanggal</label>
              <Input
                type="date"
                value={vDate}
                min={rows[0]?.date}
                max={rows[rows.length - 1]?.date}
                onChange={(e) => setVDate(e.target.value)}
              />
            </div>
            {selectedDay && (
              <div className="text-xs text-zinc-400 pb-2">
                Omset LPH: <b className="text-zinc-100">{rupiah(selectedDay.omsetLph)}</b> · Tunai: {rupiah(selectedDay.tunaiLph)} · QRIS: {rupiah(selectedDay.qrisLph)} · Debit: {rupiah(selectedDay.debitLph)}
              </div>
            )}
          </div>

          {/* banner rumus — modal TIDAK ikut (dipisah) */}
          <div className={cx('rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-sm', v.selisih === 0 ? 'bg-emerald-500/10 border border-emerald-400/30' : 'bg-rose-500/10 border border-rose-400/30')}>
            <div className="font-mono text-xs md:text-sm text-zinc-200 leading-6">
              OMSET ({rupiah(v.omsetLph)}) − TUNAI ({rupiah(v.tunai)}) − QRIS ({rupiah(v.qris)}) − DEBIT ({rupiah(v.debit)}) ={' '}
              <b className={v.selisih === 0 ? 'text-emerald-200' : 'text-rose-200'}>{rupiah(Math.abs(v.selisih))}</b>
              <span className="block text-[10px] text-zinc-400 mt-0.5">TUNAI MODAL (fisik {rupiah(v.modal)} · bawaan pagi {rupiah(num(vModalBawaan))}) dipisah — tidak ikut dihitung di rumus omset.</span>
            </div>
            {v.selisih === 0 ? (
              <Badge tone="green" className="text-sm px-3 py-1">CLOP — TANPA MINUS</Badge>
            ) : (
              <Badge tone="red" className="text-sm px-3 py-1">SELISIH {rupiah(Math.abs(v.selisih))}</Badge>
            )}
          </div>

          {/* tabel validasi */}
          <div className="overflow-x-auto scrollbar-thin">
            <table className="w-full text-xs min-w-[760px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-wide text-white">
                  <th className="px-3 py-2 bg-zinc-800 text-left">Tipe Pembayaran</th>
                  <th className="px-2 py-2 bg-zinc-800 text-right">Settle / Fisik</th>
                  <th className="px-2 py-2 bg-zinc-800 text-right">Total (+/-)</th>
                  <th className="px-2 py-2 bg-zinc-800 text-center">Ket</th>
                  <th className="px-2 py-2 bg-zinc-800 text-right">Total by LPH</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/8">
                {omsetRows.map((r) => (
                  <tr key={r.uraian} className="hover:bg-white/5">
                    <td className="px-3 py-2">
                      <span className="font-bold text-zinc-100">{r.tipe}</span>
                      <span className="text-zinc-400"> · {r.uraian}</span>
                      {r.uraian === 'OMSET' && (
                        <span className="block text-[10px] text-zinc-400">uang tunai hasil penjualan saja — TANPA modal (modal dipisah di bawah)</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right">{r.fisik}</td>
                    <td className="px-2 py-2 text-right">
                      <span className={cx('font-bold', r.total === 0 ? 'text-emerald-200' : r.total < 0 ? 'text-rose-400' : 'text-amber-300')}>
                        {r.total === 0 ? 'Rp 0' : rupiah(r.total)}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-center"><KetBadge diff={r.total} /></td>
                    <td className="px-2 py-2 text-right font-semibold text-zinc-200">{r.lph === null ? <span className="text-zinc-300">—</span> : rupiah(r.lph)}</td>
                  </tr>
                ))}
                {/* pemisah: TUNAI MODAL dipisah dari omset */}
                <tr>
                  <td colSpan={5} className="px-3 py-1.5 bg-rose-500/15 border-y border-rose-400/30 text-[10px] font-extrabold uppercase tracking-wide text-rose-200">
                    Tunai Modal — uang kembalian customer, dipisah dari omset (hitungannya sama kyk validasi omset: Fisik − Modal Dibawa — tidak wajib CLOP)
                  </td>
                </tr>
                <tr className="bg-rose-500/10 hover:bg-white/5">
                  <td className="px-3 py-2">
                    <span className="font-bold text-zinc-100">{modalRow.tipe}</span>
                    <span className="text-zinc-400"> · {modalRow.uraian}</span>
                    <span className="block text-[10px] text-zinc-400">pagi bawa modal (isi kolom kanan, mis. 500.000) → saat validasi hitung modal tersisa di box Fisik (mis. 450.000) → TOTAL −50.000 = modal terpakai buat kembalian customer · CLOP = modal utuh</span>
                  </td>
                  <td className="px-2 py-2 text-right">{modalRow.fisik}</td>
                  <td className="px-2 py-2 text-right">
                    <span className={cx('font-bold', liveModalTotal === 0 ? 'text-emerald-200' : liveModalTotal < 0 ? 'text-rose-400' : 'text-amber-300')}>
                      {liveModalTotal === 0 ? 'Rp 0' : rupiah(liveModalTotal)}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-center"><KetBadge diff={liveModalTotal} /></td>
                  <td className="px-2 py-2 text-right">
                    <Input type="number" min={0} value={vModalBawaan} onChange={(e) => setVModalBawaan(e.target.value)} placeholder="modal dibawa" className="w-40 text-right py-1.5" />
                  </td>
                </tr>
                {/* total tunai modal bulan ini dari DB */}
                <tr className="bg-rose-500/[0.06]">
                  <td className="px-3 py-2 text-xs font-bold text-rose-200">TOTAL TUNAI MODAL (Σ KEMBALIAN) — {monthLabel}</td>
                  <td className="px-2 py-2" />
                  <td className="px-2 py-2 text-right font-extrabold text-rose-200 whitespace-nowrap">{rupiah(vSum.modalTotal)}</td>
                  <td className="px-2 py-2 text-center"><KetBadge diff={vSum.modalTotal} /></td>
                  <td className="px-2 py-2" />
                </tr>
              </tbody>
            </table>
          </div>

          <div className="text-[11px] text-zinc-400 leading-5">
            <b>TUNAI (OMSET)</b> = uang tunai hasil penjualan SAJA (tanpa modal) — dibandingkan dengan Tunai by LPH dari Excel penjualan.
            <br />
            <b>TUNAI MODAL</b> = uang kembalian customer, dipisah dari omset — cara hitung SAMA kyk validasi omset: pagi bawa modal → isi kolom <b>Modal Dibawa</b> (mis. 500.000). Saat validasi hitung uang modal yang tersisa → isi box <b>Fisik</b> (mis. 450.000) → <b>Total = Fisik − Modal Dibawa</b> (−50.000 berarti modal terpakai buat kembalian = MINUS, pas = modal utuh = CLOP, lebih = modal nambah = LEBIH). Modal <b>tidak menghalangi CLOP omset</b> — yang wajib CLOP pas hanya OMSET: Omset − Tunai − QRIS − Debit = 0 tanpa minus.
          </div>
        </div>
      </Card>

      {/* ============ QUICK REPORT OMSET (aktif saat status CLOP) ============ */}
      <OmsetReportCard date={vDate} unlocked={v.selisih === 0} />
    </div>
  )
}
