'use client'
import { useState, useEffect, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import AdminLayout from '@/components/AdminLayout'
import SoilNutrientPanel from '@/components/SoilNutrientPanel'
import FeatureAccessPanel from '@/components/FeatureAccessPanel'
import api from '@/lib/api'
import { extractErrorMessage } from '@/lib/errors'

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8001'

type PaymentModel = 'COMPANY_PAYS' | 'FARMER_PAYS'

type Client = {
  id: string; full_name: string; short_name: string; display_name: string | null
  ca_name: string; ca_email: string; ca_phone: string; status: string
  is_manufacturer: boolean; hq_address: string | null; gst_number: string | null
  pan_number: string | null; primary_colour: string | null; secondary_colour: string | null
  tagline: string | null; logo_url: string | null; website: string | null
  support_phone: string | null; office_phone: string | null; social_links: Record<string, string> | null
  payment_model: PaymentModel
  // 2026-07-04 — SA-only flag to hide COMPANY_PAYS clients from the
  // farmer's Crops & Companies drawer surface. Backend refuses True
  // when payment_model is FARMER_PAYS. Default False on legacy rows.
  hidden_from_discovery: boolean
  // 2026-07-05 — Cosh input_manufacturers cosh_id linking this client
  // to Cosh's manufacturer core. Only meaningful when is_manufacturer
  // is true; backend refuses to set it otherwise. Powers the QR Brand
  // Portfolio picker on the CA side.
  cosh_manufacturer_id: string | null
  // 2026-09-16 — Advisory-Only Mode fields. See scoping doc.
  advisory_only_mode?: boolean
  dealer_list_enabled?: boolean
  subscription_fee_paise?: number | null
  // v1.13 (2026-09-18) — INPUT alert pre-window lead time (days).
  input_alert_lead_days?: number | null
  // v2 (2026-09-22 Checkbox 3) — hybrid mode toggle.
  in_app_orders_enabled?: boolean
  // 2026-12-16 — Internal Training (spec v0.3) SA toggle. When true,
  // the active CA can create training sessions for this Client's own
  // field team. See ~/Desktop/internal_training_spec_v0.3_2026-12-16.md.
  internal_training_enabled?: boolean
  // Client flavour markers — read-only here, used to disable the
  // Internal Training checkbox on sandbox clients.
  is_training?: boolean
  is_coaching?: boolean
  rejection_reason: string | null; approved_at: string | null; created_at: string
  /** Backend-computed env-driven login URL — built from FRONTEND_BASE_URL.
   *  Replaced the previously hardcoded `https://rootstalk.in/<short_name>`
   *  which was wrong on testing (CA portal lives on rstalk-ca.eywa.farm). */
  login_url: string | null
  // 2026-05-22 — added so the Edit modal can show the current org
  // types as already-checked. Missing this field caused the modal
  // to render all checkboxes unchecked → SA's "no change" save would
  // wipe the existing tags.
  org_type_cosh_ids?: string[]
}

// 2026-05-22: list now fetched live from Cosh `organization_types`
// Core via `/cosh/options/organization-types`.
interface OrgTypeOption { cosh_id: string; name: string }

// 2026-07-07 — per-client CA table. Rows returned by
// `GET /admin/clients/{id}/cas`. Sorted ACTIVE-first server-side.
interface CARow {
  id: string
  user_id: string
  name: string | null
  email: string | null
  phone: string | null
  status: 'ACTIVE' | 'INACTIVE'
  activated_at: string
  deactivated_at: string | null
}

export default function ClientDetailPage() {
  const { clientId } = useParams()
  const router = useRouter()
  const [client, setClient] = useState<Client | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [showReject, setShowReject] = useState(false)
  const [showEdit, setShowEdit] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [newLink, setNewLink] = useState('')
  const [editForm, setEditForm] = useState<Partial<Client> & { org_type_cosh_ids?: string[] }>({})
  const [saving, setSaving] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const logoRef = useRef<HTMLInputElement>(null)
  // CM assignment
  const [cmAssignment, setCmAssignment] = useState<{ cm_user_id: string | null; cm_name: string | null; cm_email: string | null; rights: string | null } | null>(null)
  const [allCMs, setAllCMs] = useState<{ id: string; name: string | null; email: string | null }[]>([])
  const [showCMAssign, setShowCMAssign] = useState(false)
  const [cmForm, setCmForm] = useState({ cm_user_id: '', rights: 'EDIT' })
  const [savingCM, setSavingCM] = useState(false)
  const [cmError, setCmError] = useState<string>('')
  const [orgTypes, setOrgTypes] = useState<OrgTypeOption[]>([])
  // 2026-07-05 — Cosh input_manufacturers list for the "Cosh
  // Manufacturer" dropdown on the client-edit modal. Only rendered
  // when is_manufacturer is true. Sorted server-side by name.
  const [coshMfrs, setCoshMfrs] = useState<{ cosh_id: string; name: string }[]>([])
  // 2026-10-17 (Phase 6a / Decision U) — multi-select Linked
  // Manufacturers for the Soil Nutrient module's product picker.
  // Independent of the single `cosh_manufacturer_id` above (QR).
  const [linkedMfrs, setLinkedMfrs] = useState<{ cosh_id: string; name: string }[]>([])
  const [savingLinkedMfrs, setSavingLinkedMfrs] = useState(false)
  const [linkedMfrsSearch, setLinkedMfrsSearch] = useState('')
  // Phase 5 Chunk E — toast after a manufacturer-link save reporting
  // how many Own Brand auto-attaches fired on DRAFT practices.
  const [retroAttachToast, setRetroAttachToast] = useState<string | null>(null)
  // Per-client CA table (2026-07-07)
  const [showCAs, setShowCAs] = useState(false)
  const [cas, setCAs] = useState<CARow[]>([])
  const [casLoading, setCasLoading] = useState(false)
  const [showAddCA, setShowAddCA] = useState(false)
  const [newCAForm, setNewCAForm] = useState({ ca_email: '', ca_name: '' })
  const [caActionErr, setCaActionErr] = useState('')
  const [caBusy, setCaBusy] = useState(false)

  useEffect(() => { load() }, [clientId])

  useEffect(() => {
    api.get<OrgTypeOption[]>(`/cosh/options/organization-types`)
      .then(r => setOrgTypes(r.data))
      .catch(() => setOrgTypes([]))
    api.get<{ cosh_id: string; name: string }[]>('/admin/cosh/manufacturers')
      .then(r => setCoshMfrs(r.data))
      .catch(() => setCoshMfrs([]))
  }, [])

  // Load the Client's linked Manufacturers (Phase 6a / Decision U).
  useEffect(() => {
    if (!clientId) return
    api.get<{ cosh_id: string; name: string }[]>(`/admin/clients/${clientId}/manufacturers`)
      .then(r => setLinkedMfrs(r.data))
      .catch(() => setLinkedMfrs([]))
  }, [clientId])

  async function saveLinkedManufacturers(nextIds: string[]) {
    setSavingLinkedMfrs(true)
    setRetroAttachToast(null)
    try {
      const r0 = await api.put<{
        client_id: string
        cosh_ids: string[]
        retro_attach?: {
          practices_attached: number
          by_sprec: { sp_id: string; count: number }[]
        }
      }>(`/admin/clients/${clientId}/manufacturers`, { cosh_ids: nextIds })
      // Re-fetch so names are consistent with Cosh master
      const r = await api.get<{ cosh_id: string; name: string }[]>(`/admin/clients/${clientId}/manufacturers`)
      setLinkedMfrs(r.data)
      // Phase 5 Chunk E (2026-12-09) — surface the retro-attach count
      // so the SA sees how many Input practices just picked up an
      // Own Brand. Zero → no toast (cleaner).
      const n = r0.data.retro_attach?.practices_attached || 0
      if (n > 0) {
        const sps = r0.data.retro_attach?.by_sprec?.length || 0
        setRetroAttachToast(
          `${n} DRAFT Input practice${n === 1 ? '' : 's'} auto-attached to an Own Brand ` +
          `across ${sps} SpRec DRAFT${sps === 1 ? '' : 's'}.`
        )
      }
    } catch {
      // keep local state on failure; user retries
    } finally {
      setSavingLinkedMfrs(false)
    }
  }

  async function load() {
    try {
      const [clientRes, cmRes, usersRes] = await Promise.allSettled([
        api.get(`/admin/clients/${clientId}`),
        api.get(`/admin/clients/${clientId}/cm-assignment`),
        api.get('/admin/users'),
      ])
      if (clientRes.status === 'fulfilled') setClient(clientRes.value.data)
      if (cmRes.status === 'fulfilled') setCmAssignment(cmRes.value.data)
      if (usersRes.status === 'fulfilled') {
        const cms = (usersRes.value.data as { id: string; name: string | null; email: string | null; roles: string[] }[])
          .filter(u => u.roles.includes('CONTENT_MANAGER'))
        setAllCMs(cms)
      }
    } finally { setLoading(false) }
  }

  async function saveCMAssignment() {
    setSavingCM(true); setCmError('')
    try {
      await api.put(`/admin/clients/${clientId}/cm-assignment`, cmForm)
      setShowCMAssign(false)
      load()
    } catch (err: unknown) {
      // 2026-06-30 — prior failure mode swallowed IntegrityError from
      // the backend and rendered the unchanged page. Show the real
      // error so the SA can act on it.
      setCmError(extractErrorMessage(err, 'Could not save CM assignment. Please try again.'))
    } finally { setSavingCM(false) }
  }

  async function removeCMAssignment() {
    if (!confirm('Remove CM from this client?')) return
    await api.delete(`/admin/clients/${clientId}/cm-assignment`)
    load()
  }

  async function openManageCAs() {
    setShowCAs(true)
    setShowAddCA(false)
    setCaActionErr('')
    await loadCAs()
  }

  async function loadCAs() {
    setCasLoading(true)
    try {
      const { data } = await api.get<CARow[]>(`/admin/clients/${clientId}/cas`)
      setCAs(data)
    } catch (err: unknown) {
      setCaActionErr(extractErrorMessage(err, 'Could not load CA history.'))
    } finally { setCasLoading(false) }
  }

  async function submitNewCA() {
    if (!newCAForm.ca_email.trim() || !newCAForm.ca_name.trim()) return
    setCaBusy(true); setCaActionErr('')
    try {
      const { data } = await api.post<CARow[]>(`/admin/clients/${clientId}/cas`, newCAForm)
      setCAs(data)
      setNewCAForm({ ca_email: '', ca_name: '' })
      setShowAddCA(false)
      // Refresh main client card so the CA Name/Email/Phone rows
      // mirror the new active CA.
      load()
    } catch (err: unknown) {
      setCaActionErr(extractErrorMessage(err, 'Could not add CA. Please try again.'))
    } finally { setCaBusy(false) }
  }

  async function activatePastCA(cu_id: string) {
    if (!confirm('Make this the active CA? The current CA will be deactivated.')) return
    setCaBusy(true); setCaActionErr('')
    try {
      const { data } = await api.post<CARow[]>(
        `/admin/clients/${clientId}/cas/${cu_id}/activate`,
      )
      setCAs(data)
      load()
    } catch (err: unknown) {
      setCaActionErr(extractErrorMessage(err, 'Could not activate CA. Please try again.'))
    } finally { setCaBusy(false) }
  }

  function openEdit() {
    if (!client) return
    setEditForm({
      full_name: client.full_name,
      display_name: client.display_name || '',
      tagline: client.tagline || '',
      ca_name: client.ca_name,
      ca_phone: client.ca_phone,
      ca_email: client.ca_email,
      is_manufacturer: client.is_manufacturer,
      payment_model: client.payment_model,
      hidden_from_discovery: !!client.hidden_from_discovery,
      cosh_manufacturer_id: client.cosh_manufacturer_id || '',
      logo_url: client.logo_url || '',
      primary_colour: client.primary_colour || '',
      secondary_colour: client.secondary_colour || '',
      hq_address: client.hq_address || '',
      website: client.website || '',
      support_phone: client.support_phone || '',
      office_phone: client.office_phone || '',
      social_links: client.social_links || {},
      org_type_cosh_ids: client.org_type_cosh_ids || [],
      // 2026-09-16 — Advisory-Only Mode.
      advisory_only_mode: !!client.advisory_only_mode,
      dealer_list_enabled: !!client.dealer_list_enabled,
      subscription_fee_paise: client.subscription_fee_paise ?? null,
      input_alert_lead_days: client.input_alert_lead_days ?? null,
      in_app_orders_enabled: !!client.in_app_orders_enabled,
      // 2026-12-16 — Internal Training SA toggle.
      internal_training_enabled: !!client.internal_training_enabled,
    })
    setShowEdit(true)
  }

  async function uploadLogo(file: File) {
    setUploadingLogo(true)
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('folder', 'logos')
      const { data } = await api.post('/media/upload', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setEditForm(f => ({ ...f, logo_url: data.url }))
    } finally { setUploadingLogo(false) }
  }

  async function saveEdit() {
    setSaving(true)
    try {
      const payload = { ...editForm }
      if (!payload.logo_url) delete payload.logo_url
      await api.put(`/admin/clients/${clientId}`, payload)
      setShowEdit(false)
      load()
    } finally { setSaving(false) }
  }

  async function approve() {
    setActing(true)
    try {
      await api.put(`/admin/clients/${clientId}/approve`)
      load()
    } catch (e: unknown) {
      alert(extractErrorMessage(e, 'Failed to approve'))
    } finally { setActing(false) }
  }

  async function reject() {
    if (!rejectReason.trim()) return
    setActing(true)
    try {
      await api.put(`/admin/clients/${clientId}/reject`, { reason: rejectReason })
      setShowReject(false)
      load()
    } finally { setActing(false) }
  }

  async function toggleStatus() {
    if (!client) return
    const newStatus = client.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE'
    await api.put(`/admin/clients/${clientId}/status`, { status: newStatus })
    load()
  }

  async function regenerateLink() {
    setRegenerating(true)
    try {
      const { data } = await api.post(`/admin/clients/${clientId}/regenerate-link`)
      setNewLink(data.onboarding_link)
    } finally { setRegenerating(false) }
  }

  if (loading) return <AdminLayout><div className="py-20 text-center text-slate-400">Loading…</div></AdminLayout>
  if (!client) return <AdminLayout><div className="py-20 text-center text-red-500">Not found</div></AdminLayout>

  const hasCaData = !!client.display_name || !!client.hq_address
  // Backend computes login_url from FRONTEND_BASE_URL — single source of
  // truth across testing/prod. No more hardcoded rootstalk.in here.
  const loginUrl = client.login_url ?? ''

  return (
    <AdminLayout>
      <div className="mb-6 flex items-center gap-3 flex-wrap">
        <button onClick={() => router.back()} className="text-slate-400 hover:text-slate-700 text-sm">← Back</button>
        <span className="text-slate-300">|</span>
        {client.logo_url && <img src={client.logo_url} alt="" className="w-8 h-8 rounded object-cover border border-slate-200" />}
        <h1 className="text-xl font-bold text-slate-900">{client.full_name}</h1>
        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
          { ACTIVE: 'bg-emerald-100 text-emerald-700', PENDING_REVIEW: 'bg-amber-100 text-amber-700',
            INACTIVE: 'bg-slate-100 text-slate-500', REJECTED: 'bg-red-100 text-red-600' }[client.status] || ''
        }`}>{client.status.replace('_', ' ')}</span>
        <button onClick={() => router.push(`/clients/${clientId}/subscriptions`)}
          className="text-xs px-3 py-1 border border-emerald-200 text-emerald-700 rounded-lg hover:bg-emerald-50 font-medium">
          Subscriptions →
        </button>
        {/* Login URL — item #6 */}
        {client.status === 'ACTIVE' && (
          <a href={loginUrl} target="_blank" rel="noopener noreferrer"
            className="ml-auto text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded-lg hover:bg-blue-100 font-mono">
            {loginUrl} ↗
          </a>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 mb-6">
        {/* SA-side */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">SA Details</p>
          <Row label="Short name" value={<span className="font-mono bg-slate-100 px-1.5 rounded text-sm">{client.short_name}</span>} />
          <Row label="Login URL" value={<span className="text-xs font-mono text-blue-600">{loginUrl}</span>} />
          <Row label="CA Name" value={client.ca_name} />
          <Row label="CA Email" value={client.ca_email} />
          <Row label="CA Phone" value={client.ca_phone} />
          {client.status === 'ACTIVE' && (
            <div className="flex justify-end -mt-1 mb-1">
              <button
                onClick={openManageCAs}
                className="text-xs font-medium text-blue-600 hover:text-blue-800 underline"
              >
                Manage CAs
              </button>
            </div>
          )}
          <Row label="Manufacturer" value={client.is_manufacturer ? 'Yes — QR module enabled' : 'No'} />
          <Row label="Payment Model" value={
            <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${
              client.payment_model === 'COMPANY_PAYS'
                ? 'bg-blue-100 text-blue-700'
                : 'bg-emerald-100 text-emerald-700'
            }`}>
              {client.payment_model === 'COMPANY_PAYS' ? 'Company Pays' : 'Farmer Pays'}
            </span>
          } />
          {/* 2026-09-24: Advisory-Only is now the DEFAULT mode.
              Show a "Shop-Led" row when this client is on the
              non-default (advisory_only_mode = false). For advisory-
              only clients, still surface the optional sub-flags
              (nearby-dealers list + in-app ordering) since those are
              orthogonal add-ons. */}
          {!client.advisory_only_mode && (
            <Row label="Mode" value={
              <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 border border-emerald-200">
                Shop-Led
              </span>
            } />
          )}
          {client.advisory_only_mode && (client.dealer_list_enabled || client.in_app_orders_enabled) && (
            <Row label="Advisory-Only add-ons" value={
              <span className="inline-flex items-center gap-2">
                {client.dealer_list_enabled && (
                  <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-purple-50 text-purple-700 border border-purple-200">
                    Nearby-dealers list
                  </span>
                )}
                {client.in_app_orders_enabled && (
                  <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
                    In-app ordering
                  </span>
                )}
                {client.subscription_fee_paise !== null && client.subscription_fee_paise !== undefined && (
                  <span className="text-xs text-slate-600">
                    · ₹{Math.round(client.subscription_fee_paise / 100)}/crop
                  </span>
                )}
              </span>
            } />
          )}
          <Row label="Registered" value={new Date(client.created_at).toLocaleDateString()} />
          {client.approved_at && <Row label="Approved" value={new Date(client.approved_at).toLocaleDateString()} />}
          {client.rejection_reason && (
            <div className="mt-2 bg-red-50 border border-red-100 rounded-lg px-3 py-2">
              <p className="text-xs font-semibold text-red-600 mb-0.5">Rejection reason</p>
              <p className="text-xs text-red-700">{client.rejection_reason}</p>
            </div>
          )}
        </div>

        {/* CA-side */}
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">CA Submission</p>
          {!hasCaData
            ? <p className="text-sm text-slate-400 italic">CA has not submitted their details yet.</p>
            : <>
              {client.logo_url && (
                <div className="mb-3">
                  <img src={client.logo_url} alt="Logo" className="h-12 object-contain border border-slate-100 rounded-lg p-1 bg-white" />
                </div>
              )}
              <Row label="Display Name" value={client.display_name} />
              <Row label="Tagline" value={client.tagline} />
              <Row label="Address" value={client.hq_address} />
              <Row label="GST" value={client.gst_number} />
              <Row label="PAN" value={client.pan_number} />
              <Row label="Website" value={client.website} />
              <Row label="Support Phone" value={client.support_phone} />
              {client.primary_colour && (
                <div className="flex items-center gap-2 py-1.5 border-b border-slate-50">
                  <span className="text-xs text-slate-400 w-32">Colours</span>
                  <div className="flex gap-1 items-center">
                    <div className="w-5 h-5 rounded border border-slate-200" style={{ background: client.primary_colour }} />
                    <span className="text-xs font-mono text-slate-600">{client.primary_colour}</span>
                    {client.secondary_colour && (
                      <>
                        <div className="w-5 h-5 rounded border border-slate-200 ml-1" style={{ background: client.secondary_colour }} />
                        <span className="text-xs font-mono text-slate-600">{client.secondary_colour}</span>
                      </>
                    )}
                  </div>
                </div>
              )}
              {client.social_links && Object.keys(client.social_links).length > 0 && (
                <div className="py-1.5 border-b border-slate-50">
                  <span className="text-xs text-slate-400">Social</span>
                  <div className="flex gap-2 mt-1 flex-wrap">
                    {Object.entries(client.social_links).map(([k, v]) => v && (
                      <a key={k} href={v} target="_blank" rel="noopener noreferrer"
                        className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded capitalize hover:bg-slate-200">{k}</a>
                    ))}
                  </div>
                </div>
              )}
            </>
          }
        </div>
      </div>

      {/* Soil Nutrient Module panel — 2026-10-15 Phase 1 */}
      {client.status === 'ACTIVE' && (
        <div className="mb-5">
          <SoilNutrientPanel clientId={clientId as string} />
        </div>
      )}

      {/* Feature Access panel — 2026-11-22 Phase 1 (Messaging / Touchpoints) */}
      {client.status === 'ACTIVE' && (
        <div className="mb-5">
          <FeatureAccessPanel clientId={clientId as string} />
        </div>
      )}

      {/* CM Assignment section */}
      {client.status === 'ACTIVE' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 mb-5">
          <div className="flex items-center justify-between mb-3">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Assigned Content Manager</p>
            {cmAssignment?.cm_user_id ? (
              <div className="flex gap-2">
                <button onClick={() => { setCmForm({ cm_user_id: cmAssignment.cm_user_id!, rights: cmAssignment.rights || 'EDIT' }); setShowCMAssign(true) }}
                  className="text-xs px-3 py-1 bg-slate-100 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-200">
                  Change
                </button>
                <button onClick={removeCMAssignment}
                  className="text-xs px-3 py-1 border border-red-200 rounded-lg text-red-500 hover:bg-red-50">
                  Remove
                </button>
              </div>
            ) : (
              <button onClick={() => { setCmForm({ cm_user_id: '', rights: 'EDIT' }); setShowCMAssign(true) }}
                className="text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 font-medium">
                + Assign CM
              </button>
            )}
          </div>
          {cmAssignment?.cm_user_id ? (
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-full bg-purple-100 flex items-center justify-center text-purple-700 font-bold text-sm">
                {(cmAssignment.cm_name || 'C')[0]}
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-800">{cmAssignment.cm_name || '—'}</p>
                <p className="text-xs text-slate-400">{cmAssignment.cm_email}</p>
              </div>
              <span className={`ml-auto text-xs px-2 py-0.5 rounded-full font-medium ${
                cmAssignment.rights === 'EDIT' ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-500'
              }`}>
                {cmAssignment.rights === 'EDIT' ? 'Edit rights' : 'View only'}
              </span>
            </div>
          ) : (
            <p className="text-sm text-slate-400 italic">No CM assigned. Content for this client is unmanaged.</p>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex gap-3 flex-wrap">
        {client.status === 'PENDING_REVIEW' && hasCaData && (
          <>
            <button onClick={approve} disabled={acting}
              className="px-5 py-2 text-sm bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 font-medium">
              {acting ? 'Processing…' : 'Approve & Create CA Account'}
            </button>
            <button onClick={() => setShowReject(true)}
              className="px-5 py-2 text-sm border border-red-200 text-red-600 rounded-lg hover:bg-red-50">
              Reject
            </button>
          </>
        )}
        {/* Regenerate link — item #1: show for REJECTED or PENDING_REVIEW (link might have expired) */}
        {['REJECTED', 'PENDING_REVIEW'].includes(client.status) && (
          <button onClick={regenerateLink} disabled={regenerating}
            className="px-5 py-2 text-sm border border-blue-200 text-blue-600 rounded-lg hover:bg-blue-50 disabled:opacity-50">
            {regenerating ? 'Generating…' : '↻ Regenerate & Resend Link'}
          </button>
        )}
        {(client.status === 'ACTIVE' || client.status === 'INACTIVE') && (
          <>
            <button onClick={openEdit}
              className="px-5 py-2 text-sm border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50">
              Edit Details
            </button>
            <button onClick={toggleStatus}
              className={`px-5 py-2 text-sm rounded-lg font-medium ${
                client.status === 'ACTIVE'
                  ? 'border border-red-200 text-red-500 hover:bg-red-50'
                  : 'border border-emerald-200 text-emerald-600 hover:bg-emerald-50'
              }`}>
              {client.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
            </button>
          </>
        )}
      </div>

      {/* Regenerated link display */}
      {newLink && (
        <div className="mt-4 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3">
          <p className="text-xs font-semibold text-blue-700 mb-1">New onboarding link (valid 24 hours):</p>
          <div className="flex items-center gap-2">
            <p className="text-xs font-mono text-blue-800 flex-1 truncate">{newLink}</p>
            <button onClick={() => { navigator.clipboard.writeText(newLink) }}
              className="text-xs text-blue-600 border border-blue-300 px-2 py-1 rounded hover:bg-blue-100 shrink-0">
              Copy
            </button>
          </div>
        </div>
      )}

      {/* Reject modal */}
      {showReject && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-xl">
            <h2 className="text-lg font-bold text-slate-900 mb-3">Reject Application</h2>
            <p className="text-sm text-slate-500 mb-3">Reason (will be recorded; send a new link to let them resubmit):</p>
            <textarea value={rejectReason} onChange={e => setRejectReason(e.target.value)} rows={3}
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-400"
              placeholder="Reason for rejection…" />
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setShowReject(false)} className="px-4 py-2 text-sm text-slate-600">Cancel</button>
              <button onClick={reject} disabled={!rejectReason.trim() || acting}
                className="px-4 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50">
                {acting ? 'Rejecting…' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit modal — item #2 */}
      {showEdit && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <h2 className="font-bold text-slate-900 text-lg">Edit Company Details</h2>
              <button onClick={() => setShowEdit(false)} className="text-slate-400 text-xl">✕</button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <p className="text-xs text-slate-400 bg-slate-50 rounded-lg px-3 py-2">
                ⚠ Short Name and Login URL cannot be changed. GST and PAN are locked post-approval.
              </p>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Full Name" value={editForm.full_name || ''} onChange={v => setEditForm(f => ({ ...f, full_name: v }))} />
                <Field label="PWA Display Name" value={editForm.display_name || ''} onChange={v => setEditForm(f => ({ ...f, display_name: v }))} />
                <Field label="CA Name" value={editForm.ca_name || ''} onChange={v => setEditForm(f => ({ ...f, ca_name: v }))} />
                <Field label="CA Email" value={editForm.ca_email || ''} onChange={v => setEditForm(f => ({ ...f, ca_email: v }))} type="email" />
                <Field label="CA Phone" value={editForm.ca_phone || ''} onChange={v => setEditForm(f => ({ ...f, ca_phone: v }))} />
                <Field label="Tagline" value={editForm.tagline || ''} onChange={v => setEditForm(f => ({ ...f, tagline: v }))} />
              </div>

              {/* Logo upload — item #3 */}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Company Logo</label>
                <div className="flex items-center gap-3">
                  {editForm.logo_url && (
                    <img src={editForm.logo_url} alt="Logo" className="h-12 object-contain border border-slate-200 rounded-lg p-1" />
                  )}
                  <input ref={logoRef} type="file" accept="image/*" className="hidden"
                    onChange={e => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
                  <button onClick={() => logoRef.current?.click()} disabled={uploadingLogo}
                    className="px-4 py-2 text-sm border border-slate-200 rounded-lg text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                    {uploadingLogo ? 'Uploading…' : editForm.logo_url ? 'Change Logo' : 'Upload Logo'}
                  </button>
                  {editForm.logo_url && (
                    <button onClick={() => setEditForm(f => ({ ...f, logo_url: '' }))}
                      className="text-xs text-red-400 hover:text-red-600">Remove</button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Primary Colour" value={editForm.primary_colour || ''} onChange={v => setEditForm(f => ({ ...f, primary_colour: v }))} type="color" />
                <Field label="Secondary Colour" value={editForm.secondary_colour || ''} onChange={v => setEditForm(f => ({ ...f, secondary_colour: v }))} type="color" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Website" value={editForm.website || ''} onChange={v => setEditForm(f => ({ ...f, website: v }))} />
                <Field label="Support Phone" value={editForm.support_phone || ''} onChange={v => setEditForm(f => ({ ...f, support_phone: v }))} />
                <Field label="Office Phone" value={editForm.office_phone || ''} onChange={v => setEditForm(f => ({ ...f, office_phone: v }))} />
                <div className="col-span-2">
                  <Field label="HQ Address" value={editForm.hq_address || ''} onChange={v => setEditForm(f => ({ ...f, hq_address: v }))} />
                </div>
              </div>

              {/* Social links — mirrors CA form */}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-2">Social Media</label>
                <div className="grid grid-cols-2 gap-2">
                  {['twitter', 'instagram', 'linkedin', 'facebook', 'youtube'].map(platform => (
                    <div key={platform} className="flex items-center gap-2">
                      <span className="text-xs text-slate-400 w-16 capitalize shrink-0">{platform}</span>
                      <input value={(editForm.social_links as Record<string, string>)?.[platform] || ''}
                        onChange={e => setEditForm(f => ({
                          ...f,
                          social_links: { ...(f.social_links || {}), [platform]: e.target.value }
                        }))}
                        placeholder="URL"
                        className="flex-1 border border-slate-200 rounded-lg px-2 py-1.5 text-xs focus:outline-none" />
                    </div>
                  ))}
                </div>
              </div>

              {/* Is Manufacturer + Org Types — item #8 */}
              <div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={!!editForm.is_manufacturer}
                    onChange={e => setEditForm(f => ({
                      ...f,
                      is_manufacturer: e.target.checked,
                      // 2026-07-05 — Clear the Cosh manufacturer link
                      // when un-checking is_manufacturer. Backend
                      // refuses the pair (is_manufacturer=false +
                      // cosh_manufacturer_id set) with 422; clearing
                      // client-side keeps the modal from hitting it.
                      cosh_manufacturer_id: e.target.checked ? f.cosh_manufacturer_id : '',
                    }))}
                    className="w-4 h-4 rounded" />
                  <span className="text-sm text-slate-700">Is Manufacturer (enables QR Code module)</span>
                </label>
              </div>

              {/* 2026-07-05 — Cosh Manufacturer picker. Rendered only
                  when is_manufacturer is on. Deterministic link into
                  Cosh's input_manufacturers Core — replaces the
                  fragile free-text search the CA portal used to have.
                  Optional at approval time; SA can set later. */}
              {editForm.is_manufacturer && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-2">
                    Cosh Manufacturer <span className="text-slate-400 font-normal">(for QR Brand Portfolio)</span>
                  </label>
                  <select
                    value={editForm.cosh_manufacturer_id || ''}
                    onChange={e => setEditForm(f => ({ ...f, cosh_manufacturer_id: e.target.value }))}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none">
                    <option value="">— Not linked —</option>
                    {coshMfrs.map(m => (
                      <option key={m.cosh_id} value={m.cosh_id}>{m.name}</option>
                    ))}
                  </select>
                  <p className="text-xs text-slate-400 mt-1">
                    Links this client to a Cosh manufacturer so their pesticide / fertilizer brands surface automatically on the QR Brand Portfolio. Seed varieties come from RootsTalk and don&apos;t use this link.
                  </p>
                </div>
              )}

              {/* 2026-10-17 (Phase 6a / Decision U) — Linked Manufacturers
                  multi-select for the Soil Nutrient module's product
                  picker. Independent of the single-select QR picker
                  above. Clients can be linked to multiple Manufacturers;
                  the Client Portal product selector filters Cosh
                  products to just those Manufacturers' output. */}
              {editForm.is_manufacturer && (
                <div className="border-t border-slate-100 pt-4">
                  <label className="block text-xs font-medium text-slate-600 mb-2">
                    Linked Manufacturers <span className="text-slate-400 font-normal">(for Soil Nutrient product catalog + Brand List auto-attach)</span>
                  </label>
                  {retroAttachToast && (
                    <div className="mb-2 flex items-start justify-between gap-3 text-xs bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-md px-3 py-2">
                      <span>{retroAttachToast}</span>
                      <button
                        onClick={() => setRetroAttachToast(null)}
                        className="text-indigo-700 hover:text-indigo-900 underline">
                        Dismiss
                      </button>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 mb-2 min-h-[32px]">
                    {linkedMfrs.length === 0 ? (
                      <span className="text-xs text-slate-400 italic">
                        No manufacturers linked yet.
                      </span>
                    ) : (
                      linkedMfrs.map(m => (
                        <span key={m.cosh_id}
                          className="inline-flex items-center gap-1.5 text-xs bg-purple-50 text-purple-700 px-2 py-1 rounded border border-purple-200">
                          {m.name}
                          <button type="button"
                            disabled={savingLinkedMfrs}
                            onClick={() => {
                              const next = linkedMfrs
                                .filter(x => x.cosh_id !== m.cosh_id)
                                .map(x => x.cosh_id)
                              saveLinkedManufacturers(next)
                            }}
                            className="text-purple-600 hover:text-purple-900 disabled:opacity-50">×</button>
                        </span>
                      ))
                    )}
                  </div>
                  <input type="text"
                    value={linkedMfrsSearch}
                    onChange={e => setLinkedMfrsSearch(e.target.value)}
                    placeholder="Search Cosh manufacturers to add…"
                    disabled={savingLinkedMfrs}
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white disabled:opacity-50" />
                  {linkedMfrsSearch.trim() && (
                    <div className="mt-1 max-h-48 overflow-y-auto border border-slate-200 rounded-lg">
                      {coshMfrs
                        .filter(m =>
                          m.name.toLowerCase().includes(linkedMfrsSearch.toLowerCase())
                          && !linkedMfrs.some(x => x.cosh_id === m.cosh_id)
                        )
                        .slice(0, 50)
                        .map(m => (
                          <button key={m.cosh_id} type="button"
                            disabled={savingLinkedMfrs}
                            onClick={() => {
                              const nextIds = [...linkedMfrs.map(x => x.cosh_id), m.cosh_id]
                              saveLinkedManufacturers(nextIds)
                              setLinkedMfrsSearch('')
                            }}
                            className="w-full text-left px-3 py-1.5 text-xs hover:bg-slate-50 border-b border-slate-100 last:border-0 disabled:opacity-50">
                            {m.name}
                          </button>
                        ))}
                    </div>
                  )}
                  <p className="text-xs text-slate-400 mt-2">
                    Pick one or more Cosh Manufacturers this Client is associated with. The Client Portal Products page will filter the Cosh product catalog to just these Manufacturers&apos; products (with a toggle for the Client to expand to all Cosh products if they want to list market products they don&apos;t manufacture themselves).
                  </p>
                </div>
              )}

              {/* Payment Model — spec §11.1. Editable post-approval per
                  KK feedback 2026-05-09. Backend `ClientEdit` schema
                  has accepted Optional[PaymentModel] since the original
                  payment_model batch; only the SA-portal UI was
                  missing the affordance. */}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-2">Payment Model</label>
                <div className="flex gap-2">
                  {(['COMPANY_PAYS', 'FARMER_PAYS'] as const).map(pm => (
                    <button key={pm} type="button"
                      onClick={() => setEditForm(f => ({
                        ...f,
                        payment_model: pm,
                        // Clear hidden_from_discovery when flipping to
                        // FARMER_PAYS — the backend refuses True on
                        // that model, and leaving a stale True in
                        // state would fail the save with a 422.
                        hidden_from_discovery: pm === 'FARMER_PAYS' ? false : f.hidden_from_discovery,
                      }))}
                      className={`flex-1 py-2 text-sm font-medium rounded-xl border-2 transition-all ${
                        editForm.payment_model === pm
                          ? (pm === 'COMPANY_PAYS'
                              ? 'border-blue-500 bg-blue-50 text-blue-700'
                              : 'border-emerald-500 bg-emerald-50 text-emerald-700')
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}>
                      {pm === 'COMPANY_PAYS' ? 'Company Pays' : 'Farmer Pays'}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Determines whether farmers self-subscribe (Farmer Pays) or only Promoter-assigned subscriptions are allowed (Company Pays).
                </p>
              </div>

              {/* 2026-07-04 — SA-only hide flag. Only meaningful for
                  COMPANY_PAYS clients: FARMER_PAYS clients are already
                  gated out of the two subscribe-flow discovery endpoints
                  and MUST remain discoverable in Crops & Companies so
                  farmers know where to subscribe. For COMPANY_PAYS the
                  checkbox suppresses the client from the district-scoped
                  drawer surface — used for internal / testing / demo
                  clients that shouldn't leak to real farmers.
                  Only rendered when the (currently-editing) payment
                  model is COMPANY_PAYS to keep the modal quiet on the
                  common case. */}
              {editForm.payment_model === 'COMPANY_PAYS' && (
                <div>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input type="checkbox"
                      checked={!!editForm.hidden_from_discovery}
                      onChange={e => setEditForm(f => ({ ...f, hidden_from_discovery: e.target.checked }))}
                      className="w-4 h-4 rounded mt-0.5" />
                    <span className="text-sm text-slate-700">
                      Hide from farmer discovery (Crops &amp; Companies)
                      <span className="block text-xs text-slate-400 mt-0.5">
                        For internal, testing, or demo clients. When enabled, farmers in this client's districts will NOT see it on the Crops &amp; Companies drawer surface.
                      </span>
                    </span>
                  </label>
                </div>
              )}

              {/* Advisory-Only Mode section (2026-09-16) — see
                  docs/AdvisoryOnly_v1_scoping.md §6. */}
              <div className="border-t border-slate-200 pt-4 space-y-2">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox"
                    checked={!!editForm.advisory_only_mode}
                    onChange={e => setEditForm(f => ({
                      ...f,
                      advisory_only_mode: e.target.checked,
                      // Default fee to ₹99 on enable; clear on disable.
                      subscription_fee_paise: e.target.checked
                        ? (f.subscription_fee_paise ?? 9900)
                        : null,
                      dealer_list_enabled: e.target.checked && f.dealer_list_enabled,
                    }))}
                    className="w-4 h-4 mt-0.5 accent-purple-600" />
                  <span className="text-sm text-slate-700">
                    Advisory-only mode
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Farmer sees input details up front and buys from any dealer.
                      In-app ordering, dealer/facilitator payment routing, and
                      brand-lock are hidden. This flag can be flipped anytime —
                      existing subscriptions keep the mode captured when they were
                      created; only new subscriptions pick up the current setting.
                    </span>
                  </span>
                </label>
                <label className={`flex items-start gap-2 ml-6 ${editForm.advisory_only_mode ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}>
                  <input type="checkbox"
                    checked={!!editForm.dealer_list_enabled}
                    disabled={!editForm.advisory_only_mode}
                    onChange={e => setEditForm(f => ({ ...f, dealer_list_enabled: e.target.checked }))}
                    className="w-4 h-4 mt-0.5 accent-purple-600" />
                  <span className="text-sm text-slate-700">
                    Show nearby-dealers list
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Include a read-only list of the 5 nearest onboarded dealers
                      on the farmer&apos;s crop dashboard, with search-by-location and
                      map view. No orders can be placed from this list.
                    </span>
                  </span>
                </label>
                <label className={`flex items-start gap-2 ml-6 ${editForm.advisory_only_mode ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}>
                  <input type="checkbox"
                    checked={!!editForm.in_app_orders_enabled}
                    disabled={!editForm.advisory_only_mode}
                    onChange={e => setEditForm(f => ({ ...f, in_app_orders_enabled: e.target.checked }))}
                    className="w-4 h-4 mt-0.5 accent-purple-600" />
                  <span className="text-sm text-slate-700">
                    Enable in-app ordering
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Farmer sees input details upfront (advisory-only behaviour) AND
                      can place in-app orders like Regular Mode. Alerts and QR
                      product authentication also behave like Regular Mode.
                      Only new subscriptions inherit this setting.
                    </span>
                  </span>
                </label>
                {editForm.advisory_only_mode && (
                  <div className="ml-6 pt-1">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Subscription fee per crop (₹)
                    </label>
                    <input type="number" min={0} step={1}
                      value={editForm.subscription_fee_paise !== null && editForm.subscription_fee_paise !== undefined
                        ? Math.round((editForm.subscription_fee_paise as number) / 100)
                        : ''}
                      onChange={e => setEditForm(f => ({
                        ...f,
                        subscription_fee_paise: e.target.value
                          ? Math.round(parseFloat(e.target.value) * 100)
                          : null,
                      }))}
                      className="w-32 px-3 py-1.5 text-sm border border-slate-300 rounded-lg" />
                    <p className="text-xs text-slate-500 mt-1">
                      Applies uniformly to farmer-pays and company-pays channels.
                      Bulk discounts do not apply.
                    </p>
                  </div>
                )}
                {editForm.advisory_only_mode && (
                  <div className="ml-6 pt-1">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Input alert lead days
                    </label>
                    <input type="number" min={0} step={1}
                      value={
                        editForm.input_alert_lead_days !== null &&
                        editForm.input_alert_lead_days !== undefined
                          ? (editForm.input_alert_lead_days as number)
                          : ''
                      }
                      placeholder="2"
                      onChange={e => setEditForm(f => ({
                        ...f,
                        input_alert_lead_days: e.target.value !== ''
                          ? parseInt(e.target.value, 10)
                          : null,
                      }))}
                      className="w-32 px-3 py-1.5 text-sm border border-slate-300 rounded-lg" />
                    <p className="text-xs text-slate-500 mt-1">
                      Days before an input&apos;s due window when the farmer
                      starts receiving daily reminders. 0 = only on the due
                      day. Leave blank for the default of 2.
                    </p>
                  </div>
                )}
              </div>

              {/* Internal Training (2026-12-16) — see
                  ~/Desktop/internal_training_spec_v0.3_2026-12-16.md.
                  Gates whether the active CA can create training sessions
                  for this Client's own field team. Disabled on sandbox
                  clients (backend also refuses with 422). */}
              <div className="border-t border-slate-200 pt-4">
                <label className={`flex items-start gap-2 ${client?.is_training || client?.is_coaching ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}>
                  <input type="checkbox"
                    checked={!!editForm.internal_training_enabled}
                    disabled={client?.is_training || client?.is_coaching}
                    onChange={e => setEditForm(f => ({
                      ...f,
                      internal_training_enabled: e.target.checked,
                    }))}
                    className="w-4 h-4 mt-0.5 accent-purple-600" />
                  <span className="text-sm text-slate-700">
                    Enable Internal Training
                    <span className="block text-xs text-slate-500 mt-0.5">
                      Lets the Client&apos;s active CA create short (≤3 days)
                      in-person training sessions for their own field team
                      on the PWA. Trainees get +913xxx phones (no SMS, OTP
                      in-app); all training data is isolated in a workspace
                      Client and auto-deleted at session end. Sandbox
                      clients can&apos;t enable this.
                    </span>
                  </span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-2">Organisation Types</label>
                <div className="grid grid-cols-2 gap-2">
                  {orgTypes.map(ot => (
                    <label key={ot.cosh_id} className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox"
                        checked={(editForm.org_type_cosh_ids || []).includes(ot.cosh_id)}
                        onChange={e => {
                          const checked = e.target.checked
                          // Functional setter — reads previous state at
                          // commit time so rapid double-clicks don't
                          // step on each other.
                          setEditForm(f => {
                            const current = f.org_type_cosh_ids || []
                            return {
                              ...f,
                              org_type_cosh_ids: checked
                                ? [...current, ot.cosh_id]
                                : current.filter(x => x !== ot.cosh_id),
                            }
                          })
                        }}
                        className="w-4 h-4 rounded" />
                      <span className="text-xs text-slate-700">{ot.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 px-6 py-4 border-t border-slate-100">
              <button onClick={() => setShowEdit(false)}
                className="px-5 py-2.5 rounded-xl border border-slate-200 text-slate-600 text-sm hover:bg-slate-50">
                Cancel
              </button>
              <button onClick={saveEdit} disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-green-700 text-white text-sm font-semibold hover:bg-green-800 disabled:opacity-40">
                {saving ? 'Saving…' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CM assignment modal */}
      {showCMAssign && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-xl">
            <h2 className="text-lg font-bold text-slate-900 mb-4">Assign Content Manager</h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Content Manager</label>
                <select value={cmForm.cm_user_id}
                  onChange={e => setCmForm(f => ({ ...f, cm_user_id: e.target.value }))}
                  className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm bg-white focus:outline-none">
                  <option value="">Select a CM…</option>
                  {allCMs.map(cm => (
                    <option key={cm.id} value={cm.id}>{cm.name || 'Unnamed'} ({cm.email})</option>
                  ))}
                </select>
                {allCMs.length === 0 && (
                  <p className="text-xs text-amber-600 mt-1">No Content Managers created yet. Add CMs in Team Users first.</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Access Rights</label>
                <div className="flex gap-2">
                  {(['EDIT', 'VIEW'] as const).map(r => (
                    <button key={r} onClick={() => setCmForm(f => ({ ...f, rights: r }))}
                      className={`flex-1 py-2 text-sm font-medium rounded-xl border-2 transition-all ${
                        cmForm.rights === r ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-600'
                      }`}>
                      {r === 'EDIT' ? 'Edit (default)' : 'View Only'}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  {cmForm.rights === 'EDIT' ? 'CM can view and edit advisory content for this client' : 'CM can view but cannot make changes'}
                </p>
              </div>
            </div>
            {cmError && (
              <p className="mt-3 text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg">{cmError}</p>
            )}
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => { setShowCMAssign(false); setCmError('') }} className="px-4 py-2 text-sm text-slate-600">Cancel</button>
              <button onClick={saveCMAssignment} disabled={!cmForm.cm_user_id || savingCM}
                className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50">
                {savingCM ? 'Saving…' : 'Assign CM'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2026-07-07 — per-client CA management modal. */}
      {showCAs && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Manage CAs</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {client.display_name || client.full_name}
                </p>
              </div>
              <button
                onClick={() => setShowCAs(false)}
                className="text-slate-400 hover:text-slate-700 text-xl leading-none"
              >
                ×
              </button>
            </div>

            {casLoading && (
              <p className="text-sm text-slate-500">Loading…</p>
            )}

            {!casLoading && cas.length > 0 && (
              <div className="space-y-3">
                {cas.map(row => (
                  <div
                    key={row.id}
                    className={`border rounded-xl p-3 ${
                      row.status === 'ACTIVE'
                        ? 'border-emerald-300 bg-emerald-50'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {row.name || 'Unnamed'}
                          </p>
                          {row.status === 'ACTIVE' && (
                            <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 bg-emerald-600 text-white rounded">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 truncate">{row.email}</p>
                        {row.phone && (
                          <p className="text-xs text-slate-500">{row.phone}</p>
                        )}
                        <p className="text-[11px] text-slate-400 mt-1">
                          Activated {new Date(row.activated_at).toLocaleDateString()}
                          {row.status !== 'ACTIVE' && row.deactivated_at && (
                            <> · Deactivated {new Date(row.deactivated_at).toLocaleDateString()}</>
                          )}
                        </p>
                      </div>
                      {row.status !== 'ACTIVE' && (
                        <button
                          onClick={() => activatePastCA(row.id)}
                          disabled={caBusy}
                          className="text-xs font-medium text-blue-600 hover:text-blue-800 underline whitespace-nowrap disabled:opacity-50"
                        >
                          Activate
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!casLoading && cas.length === 0 && (
              <p className="text-sm text-slate-500">No CAs recorded yet.</p>
            )}

            <div className="mt-4 pt-4 border-t border-slate-100">
              {!showAddCA ? (
                <button
                  onClick={() => { setShowAddCA(true); setCaActionErr('') }}
                  className="text-sm font-medium text-blue-600 hover:text-blue-800"
                >
                  + Add new CA
                </button>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm font-semibold text-slate-800">New CA</p>
                  <Field
                    label="Name"
                    value={newCAForm.ca_name}
                    onChange={v => setNewCAForm(f => ({ ...f, ca_name: v }))}
                  />
                  <Field
                    label="Email"
                    type="email"
                    value={newCAForm.ca_email}
                    onChange={v => setNewCAForm(f => ({ ...f, ca_email: v }))}
                  />
                  <p className="text-[11px] text-slate-500">
                    The current CA (if any) will be deactivated. A new CA account is
                    created if this email isn&apos;t already in RootsTalk; otherwise the
                    existing user is reassigned.
                  </p>
                  <div className="flex justify-end gap-2">
                    <button
                      onClick={() => { setShowAddCA(false); setNewCAForm({ ca_email: '', ca_name: '' }) }}
                      className="px-3 py-1.5 text-sm text-slate-600"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={submitNewCA}
                      disabled={caBusy || !newCAForm.ca_email.trim() || !newCAForm.ca_name.trim()}
                      className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
                    >
                      {caBusy ? 'Saving…' : 'Add CA'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {caActionErr && (
              <p className="mt-3 text-sm text-red-600 bg-red-50 px-3 py-2 rounded-lg">{caActionErr}</p>
            )}
          </div>
        </div>
      )}
    </AdminLayout>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  if (!value) return null
  return (
    <div className="flex items-start gap-2 py-1.5 border-b border-slate-50 last:border-0">
      <span className="text-xs text-slate-400 w-32 shrink-0 pt-0.5">{label}</span>
      <span className="text-sm text-slate-700">{value}</span>
    </div>
  )
}

function Field({ label, value, onChange, type = 'text' }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  return (
    <div>
      <label className="block text-xs font-medium text-slate-600 mb-1">{label}</label>
      <input type={type} value={value} onChange={e => onChange(e.target.value)}
        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-green-500/30 bg-white" />
    </div>
  )
}
