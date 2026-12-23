'use client'

/**
 * SA Portal — Package Advisory Library · Practices (CM-authored).
 *
 * Option A redo 2026-12-10 PM: reuses the existing Cosh-cascade
 * <PracticeFormModal> instead of a plain-text form. CMs get the full
 * L2-spec dynamic field set, Cosh cascades (CN → MFR → Brand →
 * Formulation → AI → Method), L2-specific elements (TITLE / ITK_NAME
 * / VOLUME_PER_PLANT etc.), media uploads, volume-formula validator —
 * same experience as the CCA Global Add Practice flow.
 *
 * Backend endpoints:
 *   GET /admin/cosh/crops                              — crop picker
 *   GET /sa/package-categories/tree                    — taxonomy
 *   GET /sa/package-practices?crop_cosh_id=X           — list per crop
 *   GET /sa/package-practices/{id}                     — load for edit
 *   POST /sa/package-practices                         — create
 *   PATCH /sa/package-practices/{id}                   — update
 *   DELETE /sa/package-practices/{id}                  — delete
 */
import { useEffect, useMemo, useState, createContext, useContext, type CSSProperties } from 'react'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'
import { PracticeFormModal, type ExistingPractice } from '@/components/advisory-authoring/PracticeFormModal'
import { CropStoryPanel } from '@/components/CropStoryPanel'
import {
  DndContext, closestCenter, PointerSensor, KeyboardSensor,
  useSensor, useSensors, useDroppable, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, verticalListSortingStrategy, arrayMove,
  sortableKeyboardCoordinates, useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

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

interface PracticeElement {
  element_type: string
  value: string | null
  cosh_ref: string | null
  unit_cosh_id: string | null
}

interface Practice {
  id: string
  crop_cosh_id: string
  category_id: string
  display_order: number
  status: 'DRAFT' | 'ACTIVE'
  l0_type: string | null
  l1_type: string | null
  l2_type: string | null
  is_special_input: boolean
  is_brand_locked: boolean
  frequency_days: number | null
  common_name_of_input: string | null
  ai_concentration: string | null
  formulation_type: string | null
  dosage_qty: string | null
  dosage_unit: string | null
  application_method: string | null
  general_information: string | null
  instructions: string | null
  // 2026-12-11 — SA/CM → CA SE guidance; library-only.
  curator_note: string | null
  elements: PracticeElement[]
  // 2026-12-20 — Server-computed humanised value chip (e.g. "60 · cm")
  // for non-input / spacing / sowing practices where
  // common_name_of_input + general_information are both empty.
  values_summary: string | null
  created_at: string
  updated_at: string
}

// Caller context for the modal — which crop + which category the
// new/edited practice belongs to. category_id is only used to
// construct the create payload (the modal itself doesn't know about
// categories).
type FormCtx =
  | { mode: 'create'; categoryId: string }
  | { mode: 'edit'; practice: Practice }

export default function PackageLibraryPracticesPage() {
  const [crops, setCrops] = useState<CoshCrop[]>([])
  const [cropId, setCropId] = useState<string>('')
  const [tree, setTree] = useState<CategoryNode[]>([])
  const [practices, setPractices] = useState<Practice[]>([])
  const [loading, setLoading] = useState(true)
  const [formCtx, setFormCtx] = useState<FormCtx | null>(null)
  const [deleteRow, setDeleteRow] = useState<Practice | null>(null)
  const [deleteError, setDeleteError] = useState<string>('')
  const [deleting, setDeleting] = useState(false)
  const [labelClaimChips, setLabelClaimChips] = useState<Record<string, 'CROP' | 'CROP_GROUP'>>({})

  useEffect(() => {
    Promise.all([
      api.get<CoshCrop[]>('/admin/cosh/crops'),
      api.get<{ categories: CategoryNode[] }>('/sa/package-categories/tree'),
    ]).then(([c, t]) => {
      setCrops(c.data.filter(x => x.status === 'active'))
      setTree(t.data.categories)
    })
  }, [])

  async function refreshPractices() {
    if (!cropId) { setPractices([]); setLabelClaimChips({}); setLoading(false); return }
    setLoading(true)
    try {
      const { data } = await api.get<Practice[]>(
        '/sa/package-practices', { params: { crop_cosh_id: cropId } },
      )
      setPractices(data)
    } finally { setLoading(false) }
    // Fire-and-forget: chip refresh runs alongside the list. No pest
    // context in the Package Library so only CROP / CROP_GROUP tiers
    // fire (PEST tier needs SpRec-side pest_cosh_id).
    api.get<{ chips: Record<string, 'CROP' | 'CROP_GROUP'> }>(
      '/sa/package-practices-label-claim-chips',
      { params: { crop_cosh_id: cropId } },
    ).then(r => setLabelClaimChips(r.data.chips || {}))
      .catch(() => setLabelClaimChips({}))
  }
  useEffect(() => { refreshPractices() /* eslint-disable-next-line */ }, [cropId])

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

  const practicesByCategory = useMemo(() => {
    const m: Record<string, Practice[]> = {}
    for (const p of practices) {
      if (!m[p.category_id]) m[p.category_id] = []
      m[p.category_id].push(p)
    }
    return m
  }, [practices])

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

  async function togglePublish(p: Practice) {
    const nextAction = p.status === 'ACTIVE' ? 'unpublish' : 'publish'
    try {
      await api.post(`/sa/package-practices/${p.id}/${nextAction}`)
      await refreshPractices()
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      alert(err.response?.data?.detail || `${nextAction} failed`)
    }
  }

  async function saveCuratorNote(practiceId: string, next: string) {
    const payload = next.trim() === '' ? null : next
    await api.patch(`/sa/package-practices/${practiceId}`, {
      curator_note: payload,
    })
    // Patch in-place so the row stays put without a full refresh.
    setPractices(prev => prev.map(row =>
      row.id === practiceId ? { ...row, curator_note: payload } : row
    ))
  }

  // Modal endpoints — inject the category_id into the POST body via
  // a tiny axios interceptor shim is overkill; instead, the modal
  // accepts endpointOverride and the backend expects category_id in
  // the payload. We wrap by passing an ExistingPractice for edit
  // (with its own category_id) + a create URL that the backend can
  // read the category_id from the body.
  //
  // Note: the modal doesn't know about our category_id field. So we
  // hand-roll the create payload by subclassing the endpointOverride
  // with a POST wrapper. Simpler: the modal's payload already
  // includes l0_type/l1_type/l2_type/elements/flags; our backend
  // needs crop_cosh_id + category_id too. We inject those via
  // customEndpoints that returns a path including the category
  // AND relies on a backend endpoint variant that reads them from
  // the URL.
  //
  // Simplest: URL carries crop_cosh_id + category_id as query
  // params that the backend echoes into the model. See the
  // /sa/package-practices endpoint for the accepted shape.
  //
  // Actually simpler still: the modal's `body` already contains all
  // L0/L1/L2/elements/flags. We append crop_cosh_id + category_id
  // via query params on the create URL, and the backend extracts
  // them from the body as POSTed. The backend's PracticeCreateIn
  // schema requires them in the body — so we need the modal to
  // include them. Since modal doesn't know, we patch the fetch
  // via an interceptor OR pre-register axios defaults.
  //
  // Quickest clean path: do NOT use endpointOverride directly.
  // Wrap the modal's save by intercepting via a custom
  // save-completion POST. That requires modal modification OR
  // posting `crop_cosh_id` + `category_id` via URL + having the
  // backend read them from URL params.
  //
  // For now, add them as query params. Backend reads query first,
  // falls back to body. Clean enough.
  const makeEndpoints = (categoryId: string) => ({
    create: () => `/sa/package-practices?crop_cosh_id=${encodeURIComponent(cropId)}&category_id=${encodeURIComponent(categoryId)}`,
    update: (practiceId: string) => `/sa/package-practices/${practiceId}`,
  })

  // Map our Practice shape to the modal's ExistingPractice shape.
  function toExisting(p: Practice): ExistingPractice {
    return {
      id: p.id,
      l0_type: p.l0_type || 'INPUT',
      l1_type: p.l1_type,
      l2_type: p.l2_type,
      display_order: p.display_order,
      is_special_input: p.is_special_input,
      is_brand_locked: p.is_brand_locked,
      frequency_days: p.frequency_days,
      elements: p.elements.map(e => ({
        element_type: e.element_type,
        value: e.value || undefined,
        cosh_ref: e.cosh_ref || undefined,
        unit_cosh_id: e.unit_cosh_id || undefined,
      })),
    } as ExistingPractice
  }

  const formCategoryId =
    formCtx?.mode === 'create' ? formCtx.categoryId
    : formCtx?.mode === 'edit' ? formCtx.practice.category_id
    : ''

  // Drag-and-drop for practices across + within categories (2026-12-23).
  // One top-level DndContext wraps every CategoryBlock. Each category's
  // practice list is its own SortableContext (items = practice ids in
  // display_order). Empty categories are droppable via useDroppable with
  // id = `drop-${categoryId}` so practices can be dragged into them too.
  //
  // On drop: build the destination category's new ordered list, call the
  // reorder endpoint, optimistic UI. Cross-category drag updates the
  // practice's category_id server-side; source-category gaps in
  // display_order are harmless.
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  async function handlePracticeDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over) return
    const activeId = String(active.id)
    const overId = String(over.id)
    if (activeId === overId) return

    const activePractice = practices.find(p => p.id === activeId)
    if (!activePractice) return

    // Resolve destination (category_id + insert index).
    let destCategoryId: string
    let destIndex: number
    if (overId.startsWith('drop-')) {
      destCategoryId = overId.slice('drop-'.length)
      const destList = (practicesByCategory[destCategoryId] || [])
        .slice()
        .sort((a, b) => a.display_order - b.display_order)
      destIndex = destList.length
    } else {
      const overPractice = practices.find(p => p.id === overId)
      if (!overPractice) return
      destCategoryId = overPractice.category_id
      const destList = (practicesByCategory[destCategoryId] || [])
        .slice()
        .sort((a, b) => a.display_order - b.display_order)
      destIndex = destList.findIndex(p => p.id === overId)
      if (destIndex === -1) destIndex = destList.length
    }

    const srcCategoryId = activePractice.category_id
    const destList = (practicesByCategory[destCategoryId] || [])
      .slice()
      .sort((a, b) => a.display_order - b.display_order)

    let newDestList: Practice[]
    if (srcCategoryId === destCategoryId) {
      const oldIdx = destList.findIndex(p => p.id === activeId)
      if (oldIdx === -1 || oldIdx === destIndex) return
      newDestList = arrayMove(destList, oldIdx, destIndex)
    } else {
      newDestList = [...destList]
      // Insert at destIndex (end if destIndex === length)
      newDestList.splice(destIndex, 0, { ...activePractice, category_id: destCategoryId })
    }

    // Optimistic patch — update the full practices array so every
    // affected category's render reflects the new state.
    const prev = practices
    const movedIds = new Set(newDestList.map(p => p.id))
    const nextPractices: Practice[] = []
    // Keep practices not in the destination list untouched EXCEPT clear
    // the active's old category reference (it's being moved).
    for (const p of practices) {
      if (movedIds.has(p.id)) continue
      nextPractices.push(p)
    }
    // Re-add the destination list with fresh display_order + category_id.
    newDestList.forEach((p, idx) => {
      nextPractices.push({
        ...p,
        category_id: destCategoryId,
        display_order: idx + 1,
      })
    })
    setPractices(nextPractices)

    try {
      await api.put('/sa/package-practices/reorder', {
        category_id: destCategoryId,
        practice_ids: newDestList.map(p => p.id),
      })
    } catch {
      setPractices(prev)
      alert('Reorder failed. Please try again.')
    }
  }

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
              Uses the same Cosh-cascade form as CCA Global authoring.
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
          <DndContext sensors={dndSensors} collisionDetection={closestCenter}
            onDragEnd={handlePracticeDragEnd}>
            <div className="space-y-4">
              {tree.map(root => (
                <CategoryBlock
                  key={root.id} node={root} depth={1}
                  practicesByCategory={practicesByCategory}
                  labelClaimChips={labelClaimChips}
                  onNoteSave={saveCuratorNote}
                  onAdd={(categoryId) => setFormCtx({ mode: 'create', categoryId })}
                  onEdit={(p) => setFormCtx({ mode: 'edit', practice: p })}
                  onDelete={(p) => { setDeleteRow(p); setDeleteError('') }}
                  onTogglePublish={togglePublish}
                />
              ))}
            </div>
          </DndContext>
        )}

        {cropId && (
          <CropStoryPanel
            cropCoshId={cropId}
            cropName={crops.find(c => c.cosh_id === cropId)?.name_en || cropId}
          />
        )}
      </div>

      {/* Cosh-cascade practice form (shared with CCA/PG authoring) */}
      {formCtx && cropId && formCategoryId && (
        <PracticeFormModal
          open={true}
          mode={formCtx.mode}
          timelineId=""
          cropCoshId={cropId}
          existingPractice={formCtx.mode === 'edit' ? toExisting(formCtx.practice) : undefined}
          pipe={{ pipe: 'CCA_GLOBAL', parentId: '' }}
          endpointOverride={makeEndpoints(formCategoryId)}
          onClose={() => setFormCtx(null)}
          onSaved={async () => {
            setFormCtx(null)
            await refreshPractices()
          }}
        />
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

// 2026-12-20 — Turn "pre-sowing/planting" → "Pre-Sowing/Planting".
// Capitalises the first letter of every word, where a "word" is any
// run of word-chars delimited by non-word chars (space, hyphen,
// slash). Everything after the leading letter is left as-is so an
// intentionally-cased acronym like "NPK" stays "NPK".
function toTitleCase(s: string): string {
  return s.replace(/\b(\w)/g, c => c.toUpperCase())
}

// 2026-12-20 — Stable soft-pastel palette for top-level category
// cards. One accent per entry: `border` for the 4px left stripe,
// `tint` for the header background wash. Luminosity is kept roughly
// constant across entries so no one entry visually screams louder
// than another. Assignment is a hash of category.id so re-ordering
// the categories doesn't scramble the mapping.
const CATEGORY_ACCENTS: Array<{ border: string; tint: string }> = [
  { border: '#86B99A', tint: 'rgba(134, 185, 154, 0.08)' }, // sage
  { border: '#8FB4D8', tint: 'rgba(143, 180, 216, 0.08)' }, // sky
  { border: '#E5A989', tint: 'rgba(229, 169, 137, 0.09)' }, // peach
  { border: '#B199C9', tint: 'rgba(177, 153, 201, 0.08)' }, // lavender
  { border: '#D9C06B', tint: 'rgba(217, 192, 107, 0.10)' }, // lemon
  { border: '#D08FA0', tint: 'rgba(208, 143, 160, 0.09)' }, // rose
]

function accentForCategoryId(id: string): { border: string; tint: string } {
  // djb2-ish string hash — cheap, well-distributed enough for a
  // 6-bucket mod.
  let h = 5381
  for (let i = 0; i < id.length; i++) {
    h = ((h << 5) + h + id.charCodeAt(i)) >>> 0
  }
  return CATEGORY_ACCENTS[h % CATEGORY_ACCENTS.length]
}

function CategoryBlock({
  node, depth, practicesByCategory, labelClaimChips, onAdd, onEdit, onDelete, onTogglePublish, onNoteSave,
}: {
  node: CategoryNode
  depth: number
  practicesByCategory: Record<string, Practice[]>
  labelClaimChips: Record<string, 'CROP' | 'CROP_GROUP'>
  onAdd: (categoryId: string) => void
  onEdit: (p: Practice) => void
  onDelete: (p: Practice) => void
  onTogglePublish: (p: Practice) => void
  onNoteSave: (practiceId: string, next: string) => Promise<void>
}) {
  const direct = (practicesByCategory[node.id] || [])
    .slice()
    .sort((a, b) => a.display_order - b.display_order)
  const indentPx = (depth - 1) * 16
  const isTopLevel = depth === 1
  // Make the practices-list area of this category a drop target so an
  // empty category (or a category where you want to drop below the last
  // existing practice) can still receive a cross-category drag.
  const { setNodeRef: setDroppableRef, isOver } = useDroppable({
    id: `drop-${node.id}`,
    data: { categoryId: node.id },
  })
  // 2026-12-20 — Top-level categories get Title Case + larger font +
  // a coloured left-border accent for visual anchoring. Sub-categories
  // stay in the existing muted slate styling so the hierarchy reads
  // top-level ≫ sub. Colour assignment is a stable hash off category.id
  // so re-ordering doesn't scramble the mapping ("lavender = Nutrient
  // management" persists).
  const displayName = isTopLevel ? toTitleCase(node.name) : node.name
  const accent = isTopLevel ? accentForCategoryId(node.id) : null
  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      style={{
        marginLeft: `${indentPx}px`,
        borderLeftWidth: isTopLevel ? '4px' : undefined,
        borderLeftColor: accent?.border,
      }}>
      <div className={`px-4 ${isTopLevel ? 'py-3' : 'py-2'} border-b border-slate-200 flex items-center justify-between`}
        style={{ background: isTopLevel ? accent!.tint : undefined }}>
        <div className={`font-semibold text-slate-800 ${isTopLevel ? 'text-base' : 'text-sm'}`}>
          {displayName}
          <span className="ml-2 text-xs font-normal text-slate-500">
            {direct.length} practice{direct.length === 1 ? '' : 's'}
          </span>
        </div>
        <button onClick={() => onAdd(node.id)}
          className="text-[11px] text-emerald-700 hover:bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5">
          + Add Practice
        </button>
      </div>
      <div ref={setDroppableRef}
        className={`divide-y divide-slate-100 ${isOver ? 'bg-emerald-50/40' : ''}`}>
        {direct.length === 0 && (
          <div className="px-4 py-3 text-[11px] text-slate-400 italic text-center">
            {isOver
              ? 'Drop here to move into this category'
              : 'No practices yet — drag one here, or click "+ Add Practice" above.'}
          </div>
        )}
        <SortableContext items={direct.map(p => p.id)}
          strategy={verticalListSortingStrategy}>
          {direct.map(p => (
              <SortablePracticeRow key={p.id} id={p.id}>
              <div
                className={`px-4 py-2 hover:bg-slate-50 ${p.status === 'DRAFT' ? 'bg-amber-50/40' : ''}`}>
                <div className="flex items-center gap-3">
                <PracticeDragHandle />
                <div className="flex-1 min-w-0">
                  <div className="text-xs font-medium text-slate-900 flex items-center gap-2">
                    {p.status === 'DRAFT' ? (
                      <span className="text-[10px] bg-amber-200 text-amber-900 px-1.5 py-0.5 rounded font-semibold">DRAFT</span>
                    ) : (
                      <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded font-semibold">PUBLISHED</span>
                    )}
                    {(p.common_name_of_input || p.general_information) && (
                      <span>{p.common_name_of_input || p.general_information}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap gap-2">
                    <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l0_type}</span>
                    <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.l1_type} · {p.l2_type}</span>
                    {/* 2026-12-20 — Humanised data after the L0-L1-L2 taxonomy chips.
                        Backend computes values_summary by resolving Cosh unit refs
                        and joining non-blank element values with " · ". None when
                        there's nothing meaningful (renderer just skips the chip). */}
                    {p.values_summary && (
                      <span className="px-1.5 py-0.5 bg-slate-100 rounded">{p.values_summary}</span>
                    )}
                    {labelClaimChips[p.id] === 'CROP' && (
                      <span className="bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded font-semibold"
                        title="CIBRC-approved for this crop (any pest).">
                        Crop Label Claim
                      </span>
                    )}
                    {labelClaimChips[p.id] === 'CROP_GROUP' && (
                      <span className="bg-sky-100 text-sky-800 px-1.5 py-0.5 rounded font-semibold"
                        title="CIBRC-approved for a related crop in the same family.">
                        CropGroup Label Claim
                      </span>
                    )}
                    {p.ai_concentration && (
                      <span>AI: {p.ai_concentration}{p.formulation_type ? ` ${p.formulation_type}` : ''}</span>
                    )}
                    {p.dosage_qty && (
                      <span>Dose: {p.dosage_qty}{p.dosage_unit ? ` ${p.dosage_unit}` : ''}</span>
                    )}
                    {p.application_method && (<span>Method: {p.application_method}</span>)}
                    {p.is_brand_locked && (<span className="text-amber-700">🔒 locked</span>)}
                    {p.is_special_input && (<span className="text-yellow-700">special</span>)}
                  </div>
                  {p.instructions && (
                    <div className="text-[11px] text-slate-400 mt-0.5 italic">{p.instructions}</div>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  {p.status === 'DRAFT' ? (
                    <button onClick={() => onTogglePublish(p)}
                      className="text-[11px] text-emerald-700 hover:bg-emerald-50 border border-emerald-300 rounded px-2 py-0.5 font-medium"
                      title="Make this practice visible to clients">
                      ✓ Publish
                    </button>
                  ) : (
                    <button onClick={() => onTogglePublish(p)}
                      className="text-[11px] text-amber-700 hover:bg-amber-50 border border-amber-300 rounded px-2 py-0.5"
                      title="Hide this practice from clients (keeps the row + content)">
                      Unpublish
                    </button>
                  )}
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
                <CuratorNoteEditor
                  key={`note-${p.id}`}
                  initial={p.curator_note}
                  onSave={(next) => onNoteSave(p.id, next)}
                />
              </div>
              </SortablePracticeRow>
            ))}
        </SortableContext>
      </div>
      {node.children.length > 0 && (
        <div className="p-2 space-y-2 bg-slate-50/50">
          {node.children.map(c => (
            <CategoryBlock
              key={c.id} node={c} depth={depth + 1}
              practicesByCategory={practicesByCategory}
              labelClaimChips={labelClaimChips}
              onAdd={onAdd} onEdit={onEdit} onDelete={onDelete}
              onTogglePublish={onTogglePublish}
              onNoteSave={onNoteSave}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// 2026-12-11 — SA/CM → CA SE curator note. Collapsed by default to
// keep the row dense; expands to a textarea with a 500-char hint on
// click. Save fires PATCH; Cancel discards local edits. Not inside
// PracticeFormModal by user direction — this is authoring-time
// guidance that's independent of the practice's data shape.
const CURATOR_NOTE_LIMIT = 500

function CuratorNoteEditor({
  initial, onSave,
}: {
  initial: string | null
  onSave: (next: string) => Promise<void>
}) {
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState(initial || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSave() {
    setSaving(true); setError(null)
    try {
      await onSave(draft)
      setExpanded(false)
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } }
      setError(err.response?.data?.detail || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  function handleCancel() {
    setDraft(initial || '')
    setError(null)
    setExpanded(false)
  }

  const hasNote = !!(initial && initial.trim())
  const chars = draft.length
  const overLimit = chars > CURATOR_NOTE_LIMIT

  if (!expanded) {
    return (
      <div className="mt-1">
        {hasNote ? (
          <button
            onClick={() => setExpanded(true)}
            className="text-[11px] text-left text-indigo-700 hover:text-indigo-900 bg-indigo-50 border border-indigo-100 rounded px-2 py-1 w-full">
            <span className="font-semibold mr-1">SE note:</span>
            <span className="text-slate-700">{initial}</span>
          </button>
        ) : (
          <button
            onClick={() => setExpanded(true)}
            className="text-[11px] text-slate-500 hover:text-indigo-700 underline">
            + Add SE note
          </button>
        )}
      </div>
    )
  }

  return (
    <div className="mt-2 bg-indigo-50/50 border border-indigo-200 rounded p-2 space-y-1.5">
      <div className="text-[11px] font-semibold text-indigo-900">
        SE note <span className="text-[10px] text-slate-500 font-normal">(for the client SE, not shown to farmers)</span>
      </div>
      <textarea
        value={draft}
        onChange={e => setDraft(e.target.value)}
        rows={3}
        placeholder="e.g. Goes well for Shiraz / wine-making grapes"
        className="w-full text-xs border border-slate-300 rounded px-2 py-1 resize-y bg-white focus:outline-none focus:ring-1 focus:ring-indigo-400"
      />
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] ${overLimit ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
          {chars} / {CURATOR_NOTE_LIMIT}
          {overLimit && ' — over the recommended limit'}
        </span>
        {error && <span className="text-[11px] text-red-600">{error}</span>}
        <div className="flex gap-1 ml-auto">
          <button
            onClick={handleCancel}
            disabled={saving}
            className="text-[11px] text-slate-700 hover:bg-slate-100 border border-slate-200 rounded px-2 py-0.5 disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="text-[11px] text-white bg-indigo-600 hover:bg-indigo-700 border border-indigo-700 rounded px-2 py-0.5 disabled:opacity-50">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Drag-and-drop for practices (2026-12-23) ────────────────────────
// Drag handle lives inside each practice row; listeners thread through
// a context so the row JSX doesn't need prop-plumbing. Same shape as
// the CCA/CHA/QA reorder on the CA Portal side — see
// `feedback_broadcastchannel_same_tab_delivery_race_2026_12_22.md`
// for the pattern.
type PracticeDragListeners = Record<string, (event: unknown) => void> | undefined
const PracticeDragHandleContext = createContext<PracticeDragListeners>(undefined)

function SortablePracticeRow({ id, children }: { id: string; children: React.ReactNode }) {
  const {
    attributes, listeners, setNodeRef, transform, transition, isDragging,
  } = useSortable({ id })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }
  return (
    <div ref={setNodeRef} style={style} {...attributes}>
      <PracticeDragHandleContext.Provider value={listeners as PracticeDragListeners}>
        {children}
      </PracticeDragHandleContext.Provider>
    </div>
  )
}

function PracticeDragHandle() {
  const listeners = useContext(PracticeDragHandleContext)
  return (
    <button type="button" {...(listeners || {})}
      className="text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing -ml-1"
      title="Drag to reorder within category or move across categories"
      aria-label="Drag to reorder or move this practice">
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M4 8h16M4 16h16" />
      </svg>
    </button>
  )
}
