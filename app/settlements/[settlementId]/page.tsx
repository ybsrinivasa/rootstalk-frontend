'use client'

// SA Portal — Settlement detail. Read-only view of a (client, month)
// settlement row + per-crop + per-facilitator breakdown. Displays
// the SA's filed amount vs the live gross so audit is easy. Row locks
// once the CA acknowledges.

import { useEffect, useState } from 'react'
import { useRouter, useParams } from 'next/navigation'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'

interface BreakdownCrop {
  crop_cosh_id: string
  sub_count: number
  total_markup_paise: number
  markup_per_sub_paise: number
}
interface BreakdownFacilitator {
  signup_promoter_user_id: string | null
  facilitator_name: string | null
  facilitator_phone: string | null
  sub_count: number
  total_markup_paise: number
}
interface SettlementDetail {
  id: string
  client_id: string
  year: number
  month: number
  status: 'PENDING' | 'PAYMENT_INITIATED' | 'ACKNOWLEDGED'
  sub_count_snapshot: number | null
  gross_markup_paise_snapshot: number | null
  amount_paid_paise: number | null
  payment_method: string | null
  payment_reference: string | null
  payment_initiated_at: string | null
  acknowledged_at: string | null
  sa_notes: string | null
  ca_notes: string | null
  per_crop_breakdown?: BreakdownCrop[]
  per_facilitator_breakdown?: BreakdownFacilitator[]
  live_totals?: {
    sub_count: number
    gross_markup_paise: number
    gross_base_paise: number
    gross_fee_paise: number
  }
}

function formatRupees(paise: number | null): string {
  if (paise == null) return '—'
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

function monthLabel(year: number, month: number): string {
  const d = new Date(year, month - 1, 1)
  return d.toLocaleString(undefined, { month: 'long', year: 'numeric' })
}

function statusBanner(status: SettlementDetail['status']) {
  if (status === 'ACKNOWLEDGED') return (
    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl mb-6">
      <p className="text-sm font-semibold text-emerald-900">✓ Acknowledged by CA. Row locked.</p>
    </div>
  )
  if (status === 'PAYMENT_INITIATED') return (
    <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl mb-6">
      <p className="text-sm font-semibold text-amber-900">⏳ Payment initiated. Waiting for CA to acknowledge receipt.</p>
    </div>
  )
  return null
}

export default function SettlementDetailPage() {
  const router = useRouter()
  const params = useParams()
  const id = typeof params?.settlementId === 'string' ? params.settlementId : ''

  const [row, setRow] = useState<SettlementDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!id) return
    api.get<SettlementDetail>(`/sa/settlements/${id}`)
      .then(r => setRow(r.data))
      .catch(e => {
        const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
        const msg = typeof detail === 'string'
          ? detail
          : (detail as { message?: string } | undefined)?.message
        setError(msg || 'Failed to load settlement.')
      })
      .finally(() => setLoading(false))
  }, [id])

  return (
    <AdminLayout>
      <div className="mb-6">
        <button
          onClick={() => router.push('/settlements')}
          className="text-sm text-blue-600 hover:text-blue-800"
        >
          ← Back to settlements
        </button>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-10 text-center text-slate-400 text-sm">Loading…</div>
      ) : !row ? (
        <div className="p-10 text-center text-slate-400 text-sm">Settlement not found.</div>
      ) : (
        <>
          <div className="mb-6">
            <h1 className="text-2xl font-bold text-slate-900">
              {monthLabel(row.year, row.month)} settlement
            </h1>
            <p className="text-xs text-slate-400 font-mono mt-1">{row.client_id}</p>
          </div>

          {statusBanner(row.status)}

          {/* Snapshots vs live */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-3">
                Frozen snapshot
              </p>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Self-subs</dt>
                  <dd className="font-medium text-slate-900">{row.sub_count_snapshot ?? '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Gross markup</dt>
                  <dd className="font-medium text-slate-900">
                    {formatRupees(row.gross_markup_paise_snapshot)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Amount paid</dt>
                  <dd className="font-semibold text-slate-900">
                    {formatRupees(row.amount_paid_paise)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Method</dt>
                  <dd className="text-slate-700">{row.payment_method || '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Reference</dt>
                  <dd className="text-slate-700 font-mono text-xs">{row.payment_reference || '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Initiated</dt>
                  <dd className="text-slate-700 text-xs">{formatDateTime(row.payment_initiated_at)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Acknowledged</dt>
                  <dd className="text-slate-700 text-xs">{formatDateTime(row.acknowledged_at)}</dd>
                </div>
              </dl>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-3">
                Live aggregate (audit)
              </p>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">Self-subs</dt>
                  <dd className="font-medium text-slate-900">{row.live_totals?.sub_count ?? '—'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Gross markup</dt>
                  <dd className="font-medium text-slate-900">
                    {formatRupees(row.live_totals?.gross_markup_paise ?? 0)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Gross base</dt>
                  <dd className="text-slate-700">{formatRupees(row.live_totals?.gross_base_paise ?? 0)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Gross fee collected</dt>
                  <dd className="text-slate-700">{formatRupees(row.live_totals?.gross_fee_paise ?? 0)}</dd>
                </div>
              </dl>
              <p className="text-xs text-slate-400 mt-3 pt-3 border-t border-slate-100">
                Live numbers may differ from the snapshot if subs changed
                state after PAYMENT_INITIATED. The snapshot is the
                authoritative source for what's been paid.
              </p>
            </div>
          </div>

          {/* Notes */}
          {(row.sa_notes || row.ca_notes) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
              {row.sa_notes && (
                <div className="bg-white rounded-xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500 mb-1">SA notes</p>
                  <p className="text-sm text-slate-800 whitespace-pre-wrap">{row.sa_notes}</p>
                </div>
              )}
              {row.ca_notes && (
                <div className="bg-white rounded-xl border border-slate-200 p-4">
                  <p className="text-xs text-slate-500 mb-1">CA notes</p>
                  <p className="text-sm text-slate-800 whitespace-pre-wrap">{row.ca_notes}</p>
                </div>
              )}
            </div>
          )}

          {/* Per-crop */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden mb-6">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h2 className="text-sm font-semibold text-slate-700">Per-crop breakdown</h2>
            </div>
            {!row.per_crop_breakdown || row.per_crop_breakdown.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">No subs this month.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-slate-600 text-xs">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Crop (cosh_id)</th>
                    <th className="text-right px-4 py-2 font-medium">Subs</th>
                    <th className="text-right px-4 py-2 font-medium">Markup / sub</th>
                    <th className="text-right px-4 py-2 font-medium">Total markup</th>
                  </tr>
                </thead>
                <tbody>
                  {row.per_crop_breakdown.map(c => (
                    <tr key={c.crop_cosh_id} className="border-t border-slate-100">
                      <td className="px-4 py-2 font-mono text-xs text-slate-500">{c.crop_cosh_id}</td>
                      <td className="px-4 py-2 text-right text-slate-700">{c.sub_count}</td>
                      <td className="px-4 py-2 text-right text-slate-700">{formatRupees(c.markup_per_sub_paise)}</td>
                      <td className="px-4 py-2 text-right font-medium text-slate-900">
                        {formatRupees(c.total_markup_paise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Per-facilitator */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
              <h2 className="text-sm font-semibold text-slate-700">Per-facilitator attribution</h2>
            </div>
            {!row.per_facilitator_breakdown || row.per_facilitator_breakdown.length === 0 ? (
              <div className="p-6 text-center text-slate-400 text-sm">No subs this month.</div>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-slate-600 text-xs">
                  <tr>
                    <th className="text-left px-4 py-2 font-medium">Facilitator</th>
                    <th className="text-right px-4 py-2 font-medium">Subs</th>
                    <th className="text-right px-4 py-2 font-medium">Total markup</th>
                  </tr>
                </thead>
                <tbody>
                  {row.per_facilitator_breakdown.map((f, i) => (
                    <tr key={f.signup_promoter_user_id || `null-${i}`} className="border-t border-slate-100">
                      <td className="px-4 py-2">
                        {f.facilitator_name ? (
                          <>
                            <p className="font-medium text-slate-900">{f.facilitator_name}</p>
                            {f.facilitator_phone && (
                              <p className="text-xs text-slate-400 font-mono">{f.facilitator_phone}</p>
                            )}
                          </>
                        ) : (
                          <p className="text-slate-400 text-xs italic">Farmer self-discovered</p>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right text-slate-700">{f.sub_count}</td>
                      <td className="px-4 py-2 text-right font-medium text-slate-900">
                        {formatRupees(f.total_markup_paise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </AdminLayout>
  )
}
