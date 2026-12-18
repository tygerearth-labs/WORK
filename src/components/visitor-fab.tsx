'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, angka, Button, Icon, Input, Modal, useToast } from '@/components/ui'
import type { VisitorDayResponse } from '@/lib/types'

/** Jam operasional pop up (slot per jam) */
const JAM = ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00']

function todayBkk(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date())
  } catch {
    return new Date().toISOString().slice(0, 10)
  }
}

/**
 * Pop Up Visitor per jam — tersedia di SEMUA halaman (floating button kanan bawah).
 * Total per jam otomatis menjadi IN (visitor) di Report > Data Daily.
 */
export default function VisitorFab() {
  const today = todayBkk()
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(today)
  const [hours, setHours] = useState<Record<string, string>>({})
  const [total, setTotal] = useState(0)
  const [buy, setBuy] = useState(0)
  const [todayTotal, setTodayTotal] = useState(0)
  const [saving, setSaving] = useState(false)
  const { toast } = useToast()

  const load = useCallback((d: string) => {
    api<VisitorDayResponse>(`/api/visitor?date=${d}`)
      .then((r) => {
        const m: Record<string, string> = {}
        for (const [k, v] of Object.entries(r.hours || {})) m[k] = String(v)
        setHours(m)
        setTotal(r.total || 0)
        setBuy(r.buy || 0)
        if (d === today) setTodayTotal(r.total || 0)
      })
      .catch(() => {
        /* badge biarkan terakhir yang valid */
      })
  }, [today])

  useEffect(() => { load(date) }, [date, load])

  const setHour = (j: string, v: string) => {
    setHours((cur) => ({ ...cur, [j]: v }))
    const sum = Object.entries({ ...hours, [j]: v }).reduce((s, [, x]) => s + (Math.max(0, Math.round(Number(String(x).replace(/[^\d]/g, '')) || 0))), 0)
    setTotal(sum)
  }

  const save = async () => {
    setSaving(true)
    try {
      const payload: Record<string, number> = {}
      for (const [k, v] of Object.entries(hours)) {
        const n = Math.max(0, Math.round(Number(String(v).replace(/[^\d]/g, '')) || 0))
        if (n > 0) payload[k] = n
      }
      const r = await api<{ ok: boolean; total: number }>('/api/visitor', {
        method: 'POST',
        body: JSON.stringify({ date, hours: payload }),
      })
      setTotal(r.total)
      if (date === today) setTodayTotal(r.total)
      toast(`Visitor ${date} tersimpan — total ${angka(r.total)} orang`, 'ok')
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      {/* floating button — semua halaman */}
      <button
        onClick={() => setOpen(true)}
        className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-[60] w-14 h-14 rounded-full bg-red-600 text-white shadow-lg hover:bg-red-700 active:scale-95 transition flex items-center justify-center"
        title="Pop Up Visitor — input pengunjung per jam"
        aria-label="Input Visitor per Jam"
      >
        <Icon name="eye" className="w-6 h-6" />
        {todayTotal > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[22px] px-1 h-[22px] rounded-full bg-white/8 text-rose-400 text-[11px] font-extrabold border border-rose-400/30 flex items-center justify-center shadow">
            {angka(todayTotal)}
          </span>
        )}
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title={`Pop Up Visitor per Jam — ${date}`}>
        <div className="p-4 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="text-xs font-semibold text-zinc-300 block mb-1">Tanggal</label>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value || today)} />
            </div>
            <div className="flex-1" />
            <div className="text-right">
              <div className="text-[11px] text-zinc-400 uppercase font-semibold">Total Visitor</div>
              <div className="text-2xl font-extrabold text-rose-400 leading-none">{angka(total)}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {JAM.map((j) => (
              <label key={j} className="text-[11px] font-semibold text-zinc-300">
                {j}
                <Input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  placeholder="0"
                  value={hours[j] ?? ''}
                  onChange={(e) => setHour(j, e.target.value)}
                  className="w-full mt-0.5 py-1.5 text-sm"
                />
              </label>
            ))}
          </div>

          <div className="rounded-xl bg-sky-500/10 border border-sky-400/30 p-3 text-xs text-sky-200 space-y-1">
            <div>
              <span className="font-semibold">IN</span> di Report &gt; Data Daily otomatis memakai total ini (kalau belum diinput per jam, memakai input manual).
            </div>
            <div>
              <span className="font-semibold">BUY</span> otomatis = total struk dari Excel penjualan:{' '}
              <span className="font-extrabold">{angka(buy)}</span>
              {buy > 0 && total > 0 && (
                <span className="ml-1">· Conv. Rate = Buy/Visitor = {((buy / total) * 100).toFixed(1)}%</span>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>Tutup</Button>
            <Button onClick={save} disabled={saving}>
              <Icon name="check" className="w-4 h-4" /> {saving ? 'Menyimpan…' : 'Simpan'}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  )
}
