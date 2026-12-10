'use client'

/**
 * SA Portal — Package Advisory Library · Practices (CM-authored).
 *
 * Crop picker at top + accordion of categories (from the taxonomy
 * tree). Each category shows the practices filed under it directly.
 * Create / rename / delete via modal. SA or CM gate per settled
 * design 2026-12-10.
 *
 * Backend endpoints:
 *   GET /admin/cosh/crops                              — crop picker
 *   GET /sa/package-categories/tree                    — taxonomy
 *   GET /sa/package-practices?crop_cosh_id=X           — list per crop
 *   POST /sa/package-practices                         — create
 *   PATCH /sa/package-practices/{id}                   — update
 *   DELETE /sa/package-practices/{id}                  — delete
 */
import { useEffect, useMemo, useState } from 'react'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'

interface CoshCrop {
  cosh_id: string
  name_en: string
  status: string
}

interface CategoryNode {
  id: string
  name: string
  parent_id: string | null
  display_order: number
  practice_count: number
  children: CategoryNode[]
}

interface Practice {
  id: string
  crop_cosh_id: string
  category_id: string
  display_order: number
  l0: string | null
  l1: string | null
  l2: string | null
  common_name_of_input: string | null
  ai_concentration: string | null
  formulation_type: string | null
  dosage_qty: string | null
  dosage_unit: string | null
  application_method: string | null
  general_information: string | null
  instructions: string | null
  created_at: string
  updated_at: string
}

// Mirror of backend _ALLOWED_L0 + _ALLOWED_L1_L2.
const L0_OPTIONS = ['Input', 'Non-Input', 'General Information']
const L1_L2_OPTIONS: Record<string, string[]> = {
  Pesticides: ['Chemical Pesticides', 'Botanical Pesticides', 'Microbial Pesticides', 'Insect Traps', 'Other Pesticides'],
  Fertilizer: ['Chemical Fertilizers', 'Manures', 'PGR Tonics', 'Biofertilizers'],
  Information: ['Information'],
  ITKs: ['ITKs'],
}

type FormState = {
  id?: string
  crop_cosh_id: string
  category_id: string
  display_order: number
  l0: string
  l1: string
  l2: string
  common_name_of_input: string
  ai_concentration: string
  formulation_type: string
  dosage_qty: string
  dosage_unit: string
  application_method: string
  general_information: string
  instructions: string
}

export default function PackageLibraryPracticesPage() {
  const [crops, setCrops] = useState<CoshCrop[]>([])
  const [cropId, setCropId] = useState<string>('')
  const [tree, setTree] = useState<CategoryNode[]>([])
  const [practices, setPractices] = useState<Practice[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState<string>('')
  const [saving, setSaving] = useState(false)
  const [deleteRow, setDeleteRow] = useState<Practice | null>(null)
  const [deleteError, setDeleteError] = useState<string>('')
  const [deleting, setDeleting] = useState(false)

  // Load crops + taxonomy once.
  useEffect(() => {
    Promise.all([
      api.get<CoshCrop[]>('/admin/cosh/crops'),
      api.get<{ categories: CategoryNode[] }>('/sa/package-categories/tree'),
    ]).then(([c, t]) => {
      setCrops(c.data.filter(x => x.status === 'active'))
      setTree(t.data.categories)
    })
  }, [])

  // Refresh practices on crop change.
  async function refreshPractices() {
    if (!cropId) { setPractices([]); setLoading(false); return }
    setLoading(true)
    try {
      const { data } = await api.get<Practice[]>(
        '/sa/package-practices', { params: { crop_cosh_id: cropId } },
      )
      setPractices(data)
    } finally { setLoading(false) }
  }
  useEffect(() => { refreshPractices() /* eslint-disable-next-line */ }, [cropId])

  // Flatten tree so the category picker in the form can render as
  // one indented dropdown (easier than a tree-select for v1).
  const categoryOptions = useMemo(() => {
    const out: { id: string; label: string; depth: number }[] = []
    function walk(nodes: CategoryNode[], depth: number) {
      for (const n of nodes) {
        out.push({ id: n.id, label: `${'— '.repeat(depth - 1)}${n.name}`, depth })
        walk(n.children, depth + 1)
      }
    }
    walk(tree, 1)
    return out
  }, [tree])

  const categoryNameById = useMemo(() => {
    const m: Record<string, string> = {}
    function walk(nodes: CategoryNode[]) {
      for (const n of nodes) { m[n.id] = n.name; walk(n.children) }
    }
    walk(tree)
    return m
  }, [tree])

  // Group practices by category_id for the accordion.
  const practicesByCategory = useMemo(() => {
    const m: Record<string, Practice[]> = {}
    for (const p of practices) {
      if (!m[p.category_id]) m[p.category_id] = []
      m[p.category_id].push(p)
    }
    return m
  }, [practices])

  function newForm(): FormState | null {
    if (!cropId) return null
    return {
      crop_cosh_id: cropId,
      category_id: categoryOptions[0]?.id || '',
      display_order: 0,
      l0: 'General Information',
      l1: 'Information',
      l2: 'Information',
      common_name_of_input: '',
      ai_concentration: '',
      formulation_type: '',
      dosage_qty: '',
      dosage_unit: '',
      application_method: '',
      general_information: '',
      instructions: '',
    }
  }

  function editForm(p: Practice): FormState {
    return {
      id: p.id,
      crop_cosh_id: p.crop_cosh_id,
      category_id: p.category_id,
      display_order: p.display_order,
      l0: p.l0 || 'General Information',
      l1: p.l1 || 'Information',
      l2: p.l2 || 'Information',
      common_name_of_input: p.common_name_of_input || '',
      ai_concentration: p.ai_concentration || '',
      formulation_type: p.formulation_type || '',
      dosage_qty: p.dosage_qty || '',
      dosage_unit: p.dosage_unit || '',
      application_method: p.application_method || '',
      general_information: p.general_information || '',
      instructions: p.instructions || '',
    }
  }

  async function save() {
    if (!form) return
    setSaving(true); setError('')
    try {
      const body: Record<string, unknown> = {
        crop_cosh_id: form.crop_cosh_id,
        category_id: form.category_id,
        display_order: form.display_order,
        l0: form.l0, l1: form.l1, l2: form.l2,
        common_name_of_input: form.common_name_of_input.trim() || null,
        ai_concentration: form.ai_concentration.trim() || null,
        formulation_type: form.formulation_type.trim() || null,
        dosage_qty: form.dosage_qty.trim() || null,
        dosage_unit: form.dosage_unit.trim() || null,
        application_method: form.application_method.trim() || null,
        general_information: form.general_information.trim() || null,
        instructions: form.instructions.trim() || null,
      }
      if (form.id) {
        await api.patch(`/sa/package-practices/${form.id}`, body)
      } else {
        await api.post('/sa/package-practices', body)
      }
      setForm(null)
      await refreshPractices()
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: { message?: string } | string } } }
      const d = err.response?.data?.detail
      setError(typeof d === 'string' ? d : (d?.message || 'Save failed'))
    } finally { setSaving(false) }
  }

  async function doDelete() {
    if (!deleteRow) return
    setDeleting(true); setDeleteError('')
    try {
      await api.delete(`/sa/package-practices/${deleteRow.id}`)
      setDeleteRow(null)
      await refreshPractices()
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: { message?: string } | string } } }
      const d = err.response?.data?.detail
      setDeleteError(typeof d === 'string' ? d : (d?.message || 'Delete failed'))
    } finally { setDeleting(false) }
  }

  const l2Options = L1_L2_OPTIONS[form?.l1 || ''] || []

  return (
    <AdminLayout>
      <div className="max-w-5xl mx-auto px-4 py-6">
        <div className="flex items-start justify-between mb-5">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Package Library — Practices
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              CM-authored library of reusable Package practices.
              Grouped by SA-authored categories.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <select value={cropId}
              onChange={e => setCropId(e.target.value)}
              className="border border-slate-300 rounded-lg px-3 py-2 text-sm min-w-[200px] focus:outline-none focus:ring-2 focus:ring-blue-500">
              <option value="">— Pick a crop —</option>
              {crops.map(c => (
                <option key={c.cosh_id} value={c.cosh_id}>{c.name_en}</option>
              ))}
            </select>
            <button onClick={() => {
              const f = newForm()
              if (f) { setForm(f); setError('') }
            }}
              disabled={!cropId || categoryOptions.length === 0}
              title={!cropId
                ? 'Pick a crop first'
                : categoryOptions.length === 0
                  ? 'No categories exist yet. Create some in Categories first.'
                  : ''}
              className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-sm font-medium px-4 py-2 rounded-lg">
              + Add Practice
            </button>
          </div>
        </div>

        {!cropId && (
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-6 text-center">
            <p className="text-sm text-slate-600">
              Pick a crop above to view and manage its Package Library practices.
            </p>
          </div>
        )}

        {cropId && categoryOptions.length === 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-6 text-center">
            <p className="text-sm text-amber-900">
              No categories exist yet. Create at least one under <span className="font-semibold">Package Library · Categories</span> (SA role required).
            </p>
          </div>
        )}

        {cropId && loading && <p className="text-sm text-slate-500">Loading practices…</p>}

        {cropId && !loading && categoryOptions.length > 0 && (
          <div className="space-y-4">
            {tree.map(root => (
              <CategoryBlock
                key={root.id} node={root} depth={1}
                practicesByCategory={practicesByCategory}
                categoryNameById={categoryNameById}
                onEdit={(p) => { setForm(editForm(p)); setError('') }}
                onDelete={(p) => { setDeleteRow(p); setDeleteError('') }}
              />
            ))}
            {practices.length === 0 && (
              <p className="text-xs text-slate-500 text-center py-6">
                No practices for this crop yet. Click <span className="font-semibold">+ Add Practice</span> to create the first one.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Create / edit modal */}
      {form && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onClick={() => !saving && setForm(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-2xl w-full p-6 max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-3">
              {form.id ? 'Edit Practice' : 'New Practice'}
            </h2>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">Category</label>
                  <select value={form.category_id}
                    onChange={e => setForm({ ...form, category_id: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    {categoryOptions.map(o => (
                      <option key={o.id} value={o.id}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">Display Order</label>
                  <input type="number" value={form.display_order}
                    onChange={e => setForm({ ...form, display_order: parseInt(e.target.value || '0', 10) || 0 })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">L0</label>
                  <select value={form.l0}
                    onChange={e => setForm({ ...form, l0: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    {L0_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">L1</label>
                  <select value={form.l1}
                    onChange={e => {
                      const nextL1 = e.target.value
                      const defaultL2 = L1_L2_OPTIONS[nextL1]?.[0] || ''
                      setForm({ ...form, l1: nextL1, l2: defaultL2 })
                    }}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    {Object.keys(L1_L2_OPTIONS).map(o => (
                      <option key={o} value={o}>{o}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">L2</label>
                  <select value={form.l2}
                    onChange={e => setForm({ ...form, l2: e.target.value })}
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
                    {l2Options.map(o => <option key={o} value={o}>{o}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">
                    Common Name of Input
                  </label>
                  <input type="text" value={form.common_name_of_input}
                    onChange={e => setForm({ ...form, common_name_of_input: e.target.value })}
                    placeholder="e.g., Imidacloprid"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">
                    AI Concentration
                  </label>
                  <input type="text" value={form.ai_concentration}
                    onChange={e => setForm({ ...form, ai_concentration: e.target.value })}
                    placeholder="e.g., 70"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">
                    Formulation Type
                  </label>
                  <input type="text" value={form.formulation_type}
                    onChange={e => setForm({ ...form, formulation_type: e.target.value })}
                    placeholder="e.g., WG, SC, EC"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">
                    Dosage Qty
                  </label>
                  <input type="text" value={form.dosage_qty}
                    onChange={e => setForm({ ...form, dosage_qty: e.target.value })}
                    placeholder="e.g., 20"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-600 block mb-1">
                    Dosage Unit
                  </label>
                  <input type="text" value={form.dosage_unit}
                    onChange={e => setForm({ ...form, dosage_unit: e.target.value })}
                    placeholder="e.g., g/acre, ml/L"
                    className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">
                  Application Method
                </label>
                <input type="text" value={form.application_method}
                  onChange={e => setForm({ ...form, application_method: e.target.value })}
                  placeholder="e.g., Foliar spray, Soil application"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">
                  General Information
                </label>
                <textarea value={form.general_information}
                  onChange={e => setForm({ ...form, general_information: e.target.value })}
                  rows={3}
                  placeholder="Prose for General Information practices; leave blank for input practices."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">
                  Instructions
                </label>
                <textarea value={form.instructions}
                  onChange={e => setForm({ ...form, instructions: e.target.value })}
                  rows={2}
                  placeholder="Short instruction text shown alongside the input."
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>

              {error && (
                <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded px-3 py-2">
                  {error}
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setForm(null)} disabled={saving}
                className="text-sm text-slate-600 px-4 py-2 rounded-lg hover:bg-slate-100 disabled:opacity-50">
                Cancel
              </button>
              <button onClick={save} disabled={saving || !form.category_id}
                className="bg-blue-600 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50">
                {saving ? 'Saving…' : form.id ? 'Save' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm modal */}
      {deleteRow && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onClick={() => !deleting && setDeleteRow(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6"
            onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-2">Delete practice?</h2>
            <p className="text-sm text-slate-700">
              This practice will be permanently removed from the library.
            </p>
            <div className="text-xs text-slate-500 mt-2 space-y-0.5">
              <div><span className="font-medium">Common Name:</span> {deleteRow.common_name_of_input || '—'}</div>
              <div><span className="font-medium">General Info:</span> {deleteRow.general_information || '—'}</div>
            </div>
            {deleteError && (
              <div className="mt-3 bg-red-50 border border-red-200 rounded px-3 py-2">
                <p className="text-xs text-red-800">{deleteError}</p>
              </div>
            )}
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setDeleteRow(null)} disabled={deleting}
                className="text-sm text-slate-600 px-4 py-2 rounded-lg hover:bg-slate-100 disabled:opacity-50">
                Cancel
              </button>
              <button onClick={doDelete} disabled={deleting}
                className="bg-red-600 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-red-700 disabled:opacity-50">
                {deleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  )
}

function CategoryBlock({
  node, depth, practicesByCategory, categoryNameById, onEdit, onDelete,
}: {
  node: CategoryNode
  depth: number
  practicesByCategory: Record<string, Practice[]>
  categoryNameById: Record<string, string>
  onEdit: (p: Practice) => void
  onDelete: (p: Practice) => void
}) {
  const direct = practicesByCategory[node.id] || []
  const indentPx = (depth - 1) * 16
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      style={{ marginLeft: `${indentPx}px` }}>
      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
        <div className="text-sm font-semibold text-slate-800">
          {node.name}
          <span className="ml-2 text-xs font-normal text-slate-500">
            {direct.length} practice{direct.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>
      {direct.length > 0 && (
        <div className="divide-y divide-slate-100">
          {direct
            .sort((a, b) => a.display_order - b.display_order)
            .map(p => (
              <div key={p.id} className="px-4 py-2 flex items-center gap-3 hover:bg-slate-50">
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium text-slate-900">
                    {p.common_name_of_input || p.general_information || '(blank)'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                    <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l0}</span>
                    <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l1} · {p.l2}</span>
                    {p.ai_concentration && (
                      <span>AI: {p.ai_concentration}{p.formulation_type ? ` ${p.formulation_type}` : ''}</span>
                    )}
                    {p.dosage_qty && (
                      <span>Dose: {p.dosage_qty}{p.dosage_unit ? ` ${p.dosage_unit}` : ''}</span>
                    )}
                    {p.application_method && (
                      <span>Method: {p.application_method}</span>
                    )}
                  </div>
                  {p.instructions && (
                    <div className="text-[11px] text-slate-400 mt-0.5 italic">{p.instructions}</div>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button onClick={() => onEdit(p)}
                    className="text-[11px] text-slate-700 hover:bg-slate-100 border border-slate-200 rounded px-2 py-0.5">
                    Edit
                  </button>
                  <button onClick={() => onDelete(p)}
                    className="text-[11px] text-red-700 hover:bg-red-50 border border-red-200 rounded px-2 py-0.5">
                    Delete
                  </button>
                </div>
              </div>
            ))}
        </div>
      )}
      {node.children.length > 0 && (
        <div className="p-2 space-y-2 bg-slate-50/50">
          {node.children.map(c => (
            <CategoryBlock
              key={c.id} node={c} depth={depth + 1}
              practicesByCategory={practicesByCategory}
              categoryNameById={categoryNameById}
              onEdit={onEdit} onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </div>
  )
}
