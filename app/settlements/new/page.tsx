'use client'

// SA Portal — Initiate Payment form (step 4 → state transition
// PENDING → PAYMENT_INITIATED). Reached from the Settlements list via
// the "Initiate payment" affordance on a PENDING row.

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'

interface SettlementRow {
  id: string
  client_id: string
  year: number
  month: number
  status: string
  sub_count_snapshot: number | null
  gross_markup_paise_snapshot: number | null
  amount_paid_paise: number | null
  payment_method: string | null
  payment_reference: string | null
  totals?: {
    sub_count: number
    gross_markup_paise: number
    gross_base_paise: number
    gross_fee_paise: number
  }
}

interface ClientRow {
  client_id: string
  client_full_name: string
  sub_count: number
  total_markup_paise: number
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function monthLabel(year: number, month: number): string {
  const d = new Date(year, month - 1, 1)
  return d.toLocaleString(undefined, { month: 'long', year: 'numeric' })
}

function InitiatePaymentContent() {
  const router = useRouter()
  const sp = useSearchParams()
  const clientId = sp?.get('client_id') || ''
  const year = parseInt(sp?.get('year') || '0', 10)
  const month = parseInt(sp?.get('month') || '0', 10)

  const [preview, setPreview] = useState<ClientRow | null>(null)
  const [previewLoading, setPreviewLoading] = useState(true)
  const [amountRupees, setAmountRupees] = useState('')
  const [method, setMethod] = useState('NEFT')
  const [reference, setReference] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // Pull preview numbers from the roster endpoint so we can show
  // (and pre-fill) the gross markup the SA is about to reconcile.
  useEffect(() => {
    if (!clientId || !year || !month) { setPreviewLoading(false); return }
    api.get<{ clients: ClientRow[] }>(`/sa/settlements?year=${year}&month=${month}`)
      .then(r => {
        const row = r.data.clients.find(c => c.client_id === clientId) || null
        setPreview(row)
        if (row) setAmountRupees((row.total_markup_paise / 100).toFixed(2))
      })
      .catch(() => { /* fall through — we still let the SA type freely */ })
      .finally(() => setPreviewLoading(false))
  }, [clientId, year, month])

  async function submit() {
    setError('')
    const rupees = parseFloat(amountRupees)
    if (isNaN(rupees) || rupees <= 0) { setError('Enter a positive amount in rupees.'); return }
    const paise = Math.round(rupees * 100)
    if (paise < 1) { setError('Amount must be at least ₹0.01.'); return }
    if (!method.trim()) { setError('Payment method required.'); return }
    if (!reference.trim()) { setError('Payment reference required.'); return }

    const confirmed = confirm(
      `Mark payment of ${formatRupees(paise)} initiated for ` +
      `${preview?.client_full_name || clientId}, ${monthLabel(year, month)}?\n\n` +
      `This fires FCM + email to the client's CA(s). The row will be ` +
      `locked once the CA acknowledges.`
    )
    if (!confirmed) return

    setSaving(true)
    try {
      const { data } = await api.post<SettlementRow>('/sa/settlements', {
        client_id: clientId,
        year,
        month,
        amount_paid_paise: paise,
        payment_method: method.trim(),
        payment_reference: reference.trim(),
        sa_notes: notes.trim() || undefined,
      })
      router.replace(`/settlements/${data.id}`)
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string'
        ? detail
        : (detail as { message?: string } | undefined)?.message
      setError(msg || 'Failed to initiate payment.')
    } finally {
      setSaving(false)
    }
  }

  if (!clientId || !year || !month) {
    return (
      <AdminLayout>
        <div className="max-w-xl mx-auto bg-white rounded-xl border border-slate-200 p-8 text-center">
          <p className="text-slate-500 text-sm">
            Missing parameters. Go back to <a href="/settlements" className="text-blue-600 underline">Settlements</a>.
          </p>
        </div>
      </AdminLayout>
    )
  }

  return (
    <AdminLayout>
      <div className="mb-6">
        <button
          onClick={() => router.back()}
          className="text-sm text-blue-600 hover:text-blue-800"
        >
          ← Back
        </button>
        <h1 className="text-2xl font-bold text-slate-900 mt-2">Initiate Payment</h1>
        <p className="text-slate-500 text-sm mt-1">
          {monthLabel(year, month)} settlement for{' '}
          <span className="font-medium text-slate-700">
            {previewLoading ? '…' : (preview?.client_full_name || 'this client')}
          </span>
        </p>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Preview */}
      {preview && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-6">
          <p className="text-xs text-blue-700 font-medium uppercase tracking-widest">Gross markup to settle</p>
          <p className="text-2xl font-bold text-slate-900 mt-1">
            {formatRupees(preview.total_markup_paise)}
          </p>
          <p className="text-xs text-blue-700 mt-1">
            {preview.sub_count} self-subscriptions activated this month
          </p>
        </div>
      )}

      {/* Form */}
      <div className="bg-white rounded-xl border border-slate-200 p-6 max-w-2xl">
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Amount actually paid <span className="text-red-500">*</span>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-slate-500">₹</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={amountRupees}
                onChange={e => setAmountRupees(e.target.value)}
                className="flex-1 max-w-[220px] px-3 py-2 border border-slate-300 rounded-lg"
                placeholder="0.00"
              />
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Post-tax / platform-cut / bank charges. Typically lower than gross.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Method <span className="text-red-500">*</span>
              </label>
              <select
                value={method}
                onChange={e => setMethod(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option>NEFT</option>
                <option>RTGS</option>
                <option>IMPS</option>
                <option>UPI</option>
                <option>Cheque</option>
                <option>Other</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Reference / txn id <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={reference}
                onChange={e => setReference(e.target.value)}
                placeholder="e.g. SBIN262612189301"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Notes (optional)</label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              rows={3}
              placeholder="Any context for the CA — e.g. TDS deducted, partial month, etc."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
          </div>

          <div className="flex gap-2 pt-2">
            <button
              onClick={submit}
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? 'Submitting…' : 'Mark Payment Initiated'}
            </button>
            <button
              onClick={() => router.back()}
              disabled={saving}
              className="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </AdminLayout>
  )
}

export default function InitiatePaymentPage() {
  return (
    <Suspense fallback={<AdminLayout><div className="text-sm text-slate-400">Loading…</div></AdminLayout>}>
      <InitiatePaymentContent />
    </Suspense>
  )
}
