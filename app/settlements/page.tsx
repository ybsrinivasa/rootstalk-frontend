'use client'

// SA Portal — Monthly Settlements
//
// 2026-12-19 — Step 4 of the two-tier pricing rollout. SA picks a
// year + month and sees every real client with their aggregate markup
// for that month. For each row: either live aggregate (PENDING, no row)
// or settlement row status + actual amount paid.
//
// The actual "mark payment initiated" form lives on the detail page
// (click any row). This page is the entry + overview.

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'

interface ClientRow {
  client_id: string
  client_full_name: string
  client_short_name: string
  sub_count: number
  total_markup_paise: number
  status: 'PENDING' | 'PAYMENT_INITIATED' | 'ACKNOWLEDGED'
  settlement_row: {
    id: string
    amount_paid_paise: number | null
    acknowledged_at: string | null
  } | null
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function statusChip(status: ClientRow['status']) {
  const colors: Record<ClientRow['status'], string> = {
    PENDING: 'bg-slate-100 text-slate-600',
    PAYMENT_INITIATED: 'bg-amber-100 text-amber-800',
    ACKNOWLEDGED: 'bg-emerald-100 text-emerald-800',
  }
  const label = status === 'PAYMENT_INITIATED' ? 'Payment initiated' : status.charAt(0) + status.slice(1).toLowerCase()
  return (
    <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded ${colors[status]}`}>
      {label}
    </span>
  )
}

function monthName(month: number): string {
  return new Date(2000, month - 1, 1).toLocaleString(undefined, { month: 'long' })
}

export default function SettlementsPage() {
  const router = useRouter()
  const now = new Date()
  // Default to PREVIOUS month — the one you'd actually be settling
  // for right now (Dec 3 → settling November).
  const defaultYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear()
  const defaultMonth = now.getMonth() === 0 ? 12 : now.getMonth()
  const [year, setYear] = useState<number>(defaultYear)
  const [month, setMonth] = useState<number>(defaultMonth)

  const [clients, setClients] = useState<ClientRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    setLoading(true)
    try {
      const { data } = await api.get<{ clients: ClientRow[] }>(
        `/sa/settlements?year=${year}&month=${month}`
      )
      setClients(data.clients)
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string'
        ? detail
        : (detail as { message?: string } | undefined)?.message
      setError(msg || 'Failed to load settlements.')
    } finally {
      setLoading(false)
    }
  }, [year, month])

  useEffect(() => { void load() }, [load])

  // Month picker: previous 24 months.
  const monthOptions: Array<{ y: number; m: number; label: string }> = []
  const base = new Date()
  for (let i = 0; i < 24; i++) {
    const d = new Date(base.getFullYear(), base.getMonth() - i, 1)
    monthOptions.push({
      y: d.getFullYear(),
      m: d.getMonth() + 1,
      label: `${monthName(d.getMonth() + 1)} ${d.getFullYear()}`,
    })
  }

  const totalMarkup = clients.reduce((sum, c) => sum + c.total_markup_paise, 0)
  const totalSubs = clients.reduce((sum, c) => sum + c.sub_count, 0)
  const paidCount = clients.filter(c => c.status !== 'PENDING').length
  const ackCount = clients.filter(c => c.status === 'ACKNOWLEDGED').length

  return (
    <AdminLayout>
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Monthly Settlements</h1>
          <p className="text-slate-500 text-sm mt-1">
            Markup owed to each client for farmer self-subscriptions
            that activated during the IST calendar month.
          </p>
        </div>
        <select
          value={`${year}-${month}`}
          onChange={e => {
            const [y, m] = e.target.value.split('-').map(Number)
            setYear(y); setMonth(m)
          }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          {monthOptions.map(opt => (
            <option key={`${opt.y}-${opt.m}`} value={`${opt.y}-${opt.m}`}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500">Total markup (gross)</p>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {loading ? '…' : formatRupees(totalMarkup)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500">Self-subs activated</p>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {loading ? '…' : totalSubs}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500">Payments initiated</p>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {loading ? '…' : `${paidCount} / ${clients.length}`}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-xs text-slate-500">Acknowledged</p>
          <p className="text-xl font-bold text-slate-900 mt-1">
            {loading ? '…' : `${ackCount} / ${clients.length}`}
          </p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-slate-400 text-sm">Loading…</div>
        ) : clients.length === 0 ? (
          <div className="p-10 text-center text-slate-400 text-sm">No clients to settle.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 text-xs">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Client</th>
                <th className="text-right px-4 py-2 font-medium">Self-subs</th>
                <th className="text-right px-4 py-2 font-medium">Gross markup</th>
                <th className="text-left px-4 py-2 font-medium">Status</th>
                <th className="text-right px-4 py-2 font-medium">Amount paid</th>
                <th className="text-right px-4 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody>
              {clients.map(c => (
                <tr key={c.client_id} className="border-t border-slate-100 hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <p className="font-medium text-slate-900">{c.client_full_name}</p>
                    <p className="text-xs text-slate-400 font-mono">{c.client_short_name}</p>
                  </td>
                  <td className="px-4 py-2 text-right text-slate-700">{c.sub_count}</td>
                  <td className="px-4 py-2 text-right text-slate-900 font-medium">
                    {formatRupees(c.total_markup_paise)}
                  </td>
                  <td className="px-4 py-2">{statusChip(c.status)}</td>
                  <td className="px-4 py-2 text-right text-slate-700">
                    {c.settlement_row?.amount_paid_paise != null
                      ? formatRupees(c.settlement_row.amount_paid_paise)
                      : '—'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {c.settlement_row ? (
                      <button
                        onClick={() => router.push(`/settlements/${c.settlement_row!.id}`)}
                        className="text-xs text-blue-600 hover:text-blue-800"
                      >
                        Open
                      </button>
                    ) : (
                      <button
                        onClick={() => router.push(
                          `/settlements/new?client_id=${c.client_id}&year=${year}&month=${month}`
                        )}
                        disabled={c.total_markup_paise === 0}
                        className="text-xs text-blue-600 hover:text-blue-800 disabled:text-slate-300"
                      >
                        {c.total_markup_paise === 0 ? 'Nothing to pay' : 'Initiate payment'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AdminLayout>
  )
}
