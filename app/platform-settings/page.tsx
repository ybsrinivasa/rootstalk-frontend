'use client'

// SA Portal — Platform Settings
//
// 2026-12-19 — Step 1 of the two-tier pricing rollout. SA edits the
// global base subscription fee (₹) that every farmer SELF-sub starts
// from. Markup (per-crop, per-client) is set by the CA in the client
// portal and stacks on top. See project_two_tier_pricing_direction_
// 2026-12-18.md.
//
// 2027-01-01 — Added the per-client base-override section below. The
// global base is the default; an override, when set, REPLACES the base
// for a specific client (CA markup still layers on top). Use cases:
// test/demo orgs, strategic/discount partners, NGO tie-ups.

import { useEffect, useState } from 'react'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'

interface PlatformSettings {
  base_subscription_fee_paise: number
  updated_at: string
  updated_by_user_id: string | null
}

interface HistoryRow {
  id: string
  base_subscription_fee_paise: number
  changed_at: string
  changed_by_user_id: string | null
  changed_by_name: string | null
  changed_by_email: string | null
}

interface OverrideRow {
  client_id: string
  client_name: string
  client_short_name: string | null
  base_subscription_fee_paise_override: number | null
}

function formatRupees(paise: number): string {
  return `₹${(paise / 100).toFixed(2)}`
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  })
}

function extractErrorMessage(e: unknown): string {
  const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
  if (typeof detail === 'string') return detail
  return (detail as { message?: string } | undefined)?.message || ''
}

export default function PlatformSettingsPage() {
  const [current, setCurrent] = useState<PlatformSettings | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [overrides, setOverrides] = useState<OverrideRow[]>([])
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [editRupees, setEditRupees] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Per-client override editor state — one inline editor at a time.
  const [editingOverrideClientId, setEditingOverrideClientId] = useState<string | null>(null)
  const [overrideRupeesInput, setOverrideRupeesInput] = useState('')
  const [savingOverride, setSavingOverride] = useState(false)

  async function load() {
    setError('')
    try {
      const [s, h, o] = await Promise.all([
        api.get<PlatformSettings>('/platform-settings'),
        api.get<HistoryRow[]>('/platform-settings/history'),
        api.get<OverrideRow[]>('/platform-settings/base-overrides'),
      ])
      setCurrent(s.data)
      setHistory(h.data)
      setOverrides(o.data)
    } catch (e) {
      setError(extractErrorMessage(e) || 'Failed to load platform settings.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  function startEdit() {
    if (!current) return
    setEditRupees((current.base_subscription_fee_paise / 100).toFixed(2))
    setError('')
    setSuccess('')
    setEditing(true)
  }

  async function save() {
    setError('')
    setSuccess('')
    const rupees = parseFloat(editRupees)
    if (isNaN(rupees) || rupees <= 0) {
      setError('Enter a positive amount in rupees.')
      return
    }
    const paise = Math.round(rupees * 100)
    if (paise < 1 || paise > 100000) {
      setError('Base must be between ₹0.01 and ₹1,000.')
      return
    }
    if (current && paise === current.base_subscription_fee_paise) {
      setError('New value is the same as the current base.')
      return
    }

    const confirmed = confirm(
      `Set the platform base to ${formatRupees(paise)}?\n\n` +
      `This affects every NEW farmer self-subscription across every client.\n` +
      `Existing subscriptions are unchanged (snapshotted at create time).`
    )
    if (!confirmed) return

    setSaving(true)
    try {
      await api.patch('/platform-settings', { base_subscription_fee_paise: paise })
      setSuccess(`Base updated to ${formatRupees(paise)}.`)
      setEditing(false)
      await load()
    } catch (e) {
      setError(extractErrorMessage(e) || 'Failed to update base price.')
    } finally {
      setSaving(false)
    }
  }

  function startOverrideEdit(row: OverrideRow) {
    const seed = row.base_subscription_fee_paise_override != null
      ? (row.base_subscription_fee_paise_override / 100).toFixed(2)
      : (current ? (current.base_subscription_fee_paise / 100).toFixed(2) : '')
    setOverrideRupeesInput(seed)
    setEditingOverrideClientId(row.client_id)
    setError('')
    setSuccess('')
  }

  function cancelOverrideEdit() {
    setEditingOverrideClientId(null)
    setOverrideRupeesInput('')
  }

  async function saveOverride(row: OverrideRow) {
    setError('')
    setSuccess('')
    const rupees = parseFloat(overrideRupeesInput)
    if (isNaN(rupees) || rupees <= 0) {
      setError('Enter a positive amount in rupees.')
      return
    }
    const paise = Math.round(rupees * 100)
    if (paise < 1 || paise > 100000) {
      setError('Override must be between ₹0.01 and ₹1,000.')
      return
    }
    if (paise === row.base_subscription_fee_paise_override) {
      setError('New value is the same as the current override.')
      return
    }

    const confirmed = confirm(
      `Set ${row.client_name}'s base to ${formatRupees(paise)}?\n\n` +
      `This replaces the global base for every NEW subscription on ` +
      `${row.client_name}'s packages. CA markup (if any) still adds on top. ` +
      `Existing subscriptions are unchanged.`
    )
    if (!confirmed) return

    setSavingOverride(true)
    try {
      await api.put(`/platform-settings/base-overrides/${row.client_id}`, {
        base_subscription_fee_paise_override: paise,
      })
      setSuccess(`${row.client_name} base override set to ${formatRupees(paise)}.`)
      cancelOverrideEdit()
      await load()
    } catch (e) {
      setError(extractErrorMessage(e) || 'Failed to set override.')
    } finally {
      setSavingOverride(false)
    }
  }

  async function clearOverride(row: OverrideRow) {
    if (row.base_subscription_fee_paise_override == null) return
    const confirmed = confirm(
      `Clear ${row.client_name}'s base override?\n\n` +
      `This reverts ${row.client_name} to the global base ` +
      `(${current ? formatRupees(current.base_subscription_fee_paise) : '—'}) ` +
      `for every NEW subscription. Existing subscriptions are unchanged.`
    )
    if (!confirmed) return

    setSavingOverride(true)
    setError('')
    setSuccess('')
    try {
      await api.delete(`/platform-settings/base-overrides/${row.client_id}`)
      setSuccess(`${row.client_name} override cleared — now inherits the global base.`)
      await load()
    } catch (e) {
      setError(extractErrorMessage(e) || 'Failed to clear override.')
    } finally {
      setSavingOverride(false)
    }
  }

  return (
    <AdminLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Platform Settings</h1>
        <p className="text-slate-500 text-sm mt-1">
          Global base subscription fee. Applied to every farmer self-
          subscription across every client — snapshotted at sub create
          time so existing subscriptions are never affected.
        </p>
      </div>

      {error && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}
      {success && (
        <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-800">
          {success}
        </div>
      )}

      {/* Current value + edit affordance */}
      <div className="bg-white rounded-xl border border-slate-200 p-6 mb-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-2">
          Current base
        </p>
        {loading ? (
          <div className="h-8 w-40 bg-slate-100 rounded animate-pulse" />
        ) : !current ? (
          <p className="text-slate-400 text-sm">—</p>
        ) : !editing ? (
          <div className="flex items-center justify-between">
            <div>
              <p className="text-3xl font-bold text-slate-900">
                {formatRupees(current.base_subscription_fee_paise)}
              </p>
              <p className="text-xs text-slate-400 mt-1">
                Last updated {formatDateTime(current.updated_at)}
              </p>
            </div>
            <button
              onClick={startEdit}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
            >
              Edit
            </button>
          </div>
        ) : (
          <div>
            <div className="flex items-center gap-2 mb-3">
              <span className="text-xl text-slate-500">₹</span>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max="1000"
                value={editRupees}
                onChange={e => setEditRupees(e.target.value)}
                autoFocus
                disabled={saving}
                className="flex-1 max-w-[180px] px-3 py-2 text-xl font-semibold border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <span className="text-sm text-slate-400">per sub</span>
            </div>
            <div className="flex gap-2 mt-2">
              <button
                onClick={save}
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button
                onClick={() => { setEditing(false); setError('') }}
                disabled={saving}
                className="px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-600 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
            <p className="text-xs text-slate-500 mt-3">
              Range: ₹0.01 to ₹1,000. Changes take effect on the next
              self-subscription; existing subs are unaffected.
            </p>
          </div>
        )}
      </div>

      {/* Per-client base overrides */}
      <div className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-2">
          Per-client base overrides
        </p>
        <p className="text-xs text-slate-500 mb-3">
          Set a different base for a specific client. Overrides REPLACE the
          global base for that client. CA markup (if any) still adds on top.
          Leave blank to inherit the global base.
        </p>
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          {loading ? (
            <div className="p-6 text-center text-slate-400 text-sm">Loading…</div>
          ) : overrides.length === 0 ? (
            <div className="p-6 text-center text-slate-400 text-sm">
              No clients yet.
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">Client</th>
                  <th className="text-left px-4 py-2 font-medium">Current base</th>
                  <th className="text-right px-4 py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {overrides.map(row => {
                  const isEditing = editingOverrideClientId === row.client_id
                  const hasOverride = row.base_subscription_fee_paise_override != null
                  return (
                    <tr key={row.client_id} className="border-t border-slate-100 align-middle">
                      <td className="px-4 py-2 text-slate-800">
                        <div className="font-medium">{row.client_name}</div>
                        {row.client_short_name && (
                          <div className="text-xs text-slate-400">{row.client_short_name}</div>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        {isEditing ? (
                          <div className="flex items-center gap-2">
                            <span className="text-slate-500">₹</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0.01"
                              max="1000"
                              value={overrideRupeesInput}
                              onChange={e => setOverrideRupeesInput(e.target.value)}
                              autoFocus
                              disabled={savingOverride}
                              className="w-28 px-2 py-1 border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                            />
                          </div>
                        ) : hasOverride ? (
                          <span className="font-semibold text-slate-900">
                            {formatRupees(row.base_subscription_fee_paise_override as number)}
                          </span>
                        ) : (
                          <span className="text-slate-400 italic">
                            Inherits {current ? formatRupees(current.base_subscription_fee_paise) : '—'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {isEditing ? (
                          <div className="flex gap-2 justify-end">
                            <button
                              onClick={() => saveOverride(row)}
                              disabled={savingOverride}
                              className="px-3 py-1 rounded bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {savingOverride ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              onClick={cancelOverrideEdit}
                              disabled={savingOverride}
                              className="px-3 py-1 rounded border border-slate-300 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex gap-2 justify-end">
                            <button
                              onClick={() => startOverrideEdit(row)}
                              className="px-3 py-1 rounded bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                            >
                              {hasOverride ? 'Edit' : 'Set'}
                            </button>
                            {hasOverride && (
                              <button
                                onClick={() => clearOverride(row)}
                                disabled={savingOverride}
                                className="px-3 py-1 rounded border border-slate-300 text-xs text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Audit history */}
      <div>
        <p className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-2">
          Change history
        </p>
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          {loading ? (
            <div className="p-6 text-center text-slate-400 text-sm">Loading…</div>
          ) : history.length === 0 ? (
            <div className="p-6 text-center text-slate-400 text-sm">No history yet.</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-xs">
                <tr>
                  <th className="text-left px-4 py-2 font-medium">When</th>
                  <th className="text-left px-4 py-2 font-medium">New base</th>
                  <th className="text-left px-4 py-2 font-medium">Changed by</th>
                </tr>
              </thead>
              <tbody>
                {history.map(h => (
                  <tr key={h.id} className="border-t border-slate-100">
                    <td className="px-4 py-2 text-slate-600">{formatDateTime(h.changed_at)}</td>
                    <td className="px-4 py-2 text-slate-900 font-semibold">
                      {formatRupees(h.base_subscription_fee_paise)}
                    </td>
                    <td className="px-4 py-2 text-slate-600">
                      {h.changed_by_name || h.changed_by_email || (h.changed_by_user_id ? 'Unknown' : 'System (seed)')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </AdminLayout>
  )
}
