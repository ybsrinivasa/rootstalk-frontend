'use client'

/**
 * SA Portal — Package Advisory Library · Category Taxonomy.
 *
 * Settled design 2026-12-10 (see memory
 * project_package_library_design_parked_2026_12_10.md). SA-only page.
 * Tree view of categories, up to 3 levels deep. Create / rename /
 * reorder / delete. Reparenting is intentionally not supported in v1.
 *
 * Backend endpoints (all SA-gated):
 *   GET    /sa/package-categories/tree
 *   POST   /sa/package-categories           {name, parent_id?, display_order?}
 *   PATCH  /sa/package-categories/{id}      {name?, display_order?}
 *   DELETE /sa/package-categories/{id}
 */
import { useEffect, useState, createContext, useContext, type CSSProperties } from 'react'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'
import {
  DndContext, closestCenter, PointerSensor, KeyboardSensor,
  useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext, verticalListSortingStrategy, arrayMove,
  sortableKeyboardCoordinates, useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

interface CategoryNode {
  id: string
  name: string
  parent_id: string | null
  display_order: number
  practice_count: number
  children: CategoryNode[]
  created_at: string
  updated_at: string
}

const MAX_DEPTH = 3

type FormState =
  | { mode: 'create'; parent_id: string | null; parent_name: string; name: string; display_order: number }
  | { mode: 'edit'; id: string; name: string; display_order: number }

export default function PackageLibraryCategoriesPage() {
  const [tree, setTree] = useState<CategoryNode[]>([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState<FormState | null>(null)
  const [error, setError] = useState<string>('')
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [deleteNode, setDeleteNode] = useState<CategoryNode | null>(null)
  const [deleteError, setDeleteError] = useState<string>('')
  const [deleting, setDeleting] = useState(false)

  async function refresh() {
    setLoading(true)
    try {
      const { data } = await api.get<{ categories: CategoryNode[] }>(
        '/sa/package-categories/tree',
      )
      setTree(data.categories)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { refresh() }, [])

  function toggleExpand(id: string) {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  async function save() {
    if (!form) return
    setSaving(true); setError('')
    try {
      if (form.mode === 'create') {
        const body: Record<string, unknown> = {
          name: form.name.trim(),
          display_order: form.display_order,
        }
        if (form.parent_id) body.parent_id = form.parent_id
        await api.post('/sa/package-categories', body)
        // Auto-expand the parent so the new child is visible.
        if (form.parent_id) {
          setExpanded(prev => new Set(prev).add(form.parent_id as string))
        }
      } else {
        await api.patch(`/sa/package-categories/${form.id}`, {
          name: form.name.trim(),
          display_order: form.display_order,
        })
      }
      setForm(null)
      await refresh()
    } catch (e: unknown) {
      // Surface the backend's structured 422 message if present.
      const err = e as { response?: { data?: { detail?: { message?: string } | string } } }
      const d = err.response?.data?.detail
      setError(typeof d === 'string' ? d : (d?.message || 'Save failed'))
    } finally {
      setSaving(false)
    }
  }

  async function doDelete() {
    if (!deleteNode) return
    setDeleting(true); setDeleteError('')
    try {
      await api.delete(`/sa/package-categories/${deleteNode.id}`)
      setDeleteNode(null)
      await refresh()
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: { message?: string } | string } } }
      const d = err.response?.data?.detail
      setDeleteError(typeof d === 'string' ? d : (d?.message || 'Delete failed'))
    } finally {
      setDeleting(false)
    }
  }

  // Drag-and-drop sibling reorder (2026-12-23). Each parent-scope is
  // its own SortableContext — top-level roots + each category's
  // children form independent sortable lists. No reparenting (per
  // Option A settled 2026-12-23 — dropping outside the source list
  // is a no-op).
  const dndSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  async function handleDragEnd(parentId: string | null, event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const siblings = parentId === null
      ? tree
      : findChildren(tree, parentId)
    if (!siblings) return
    const oldIndex = siblings.findIndex(n => n.id === active.id)
    const newIndex = siblings.findIndex(n => n.id === over.id)
    if (oldIndex === -1 || newIndex === -1) return
    const reordered = arrayMove(siblings, oldIndex, newIndex)
    // Optimistic: patch the tree in place, revert on error.
    const prev = tree
    setTree(patchChildren(tree, parentId, reordered))
    try {
      await api.put('/sa/package-categories/reorder', {
        parent_id: parentId,
        category_ids: reordered.map(n => n.id),
      })
    } catch {
      setTree(prev)
      alert('Reorder failed. Please try again.')
    }
  }

  return (
    <AdminLayout>
      <div className="max-w-4xl mx-auto px-4 py-6">
        <div className="flex items-start justify-between mb-5">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              Package Library — Categories
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              SA-authored taxonomy used by Content Managers to file
              Package Library practices. Up to 3 levels deep.
            </p>
          </div>
          <button
            onClick={() => setForm({
              mode: 'create', parent_id: null, parent_name: '',
              name: '', display_order: 0,
            })}
            className="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium px-4 py-2 rounded-lg">
            + Add top-level
          </button>
        </div>

        {loading && (
          <p className="text-sm text-slate-500">Loading…</p>
        )}

        {!loading && tree.length === 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-6 text-center">
            <p className="text-sm text-amber-900">
              No categories yet. Click <span className="font-semibold">Add top-level</span> to create the first one.
            </p>
          </div>
        )}

        {!loading && tree.length > 0 && (
          <div className="bg-white border border-slate-200 rounded-xl divide-y">
            <DndContext sensors={dndSensors} collisionDetection={closestCenter}
              onDragEnd={(e) => handleDragEnd(null, e)}>
              <SortableContext items={tree.map(n => n.id)}
                strategy={verticalListSortingStrategy}>
                {tree.map(node => (
                  <TreeNode
                    key={node.id} node={node} depth={1}
                    expanded={expanded}
                    onToggle={toggleExpand}
                    onAddChild={(parent) => setForm({
                      mode: 'create', parent_id: parent.id,
                      parent_name: parent.name, name: '', display_order: 0,
                    })}
                    onEdit={(n) => setForm({
                      mode: 'edit', id: n.id,
                      name: n.name, display_order: n.display_order,
                    })}
                    onDelete={(n) => { setDeleteNode(n); setDeleteError('') }}
                    dndSensors={dndSensors}
                    onChildDragEnd={handleDragEnd}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </div>
        )}
      </div>

      {/* Create / edit modal */}
      {form && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onClick={() => !saving && setForm(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6"
            onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-1">
              {form.mode === 'edit'
                ? 'Rename / Reorder Category'
                : form.parent_id
                  ? `New Sub-category under “${form.parent_name}”`
                  : 'New Top-level Category'}
            </h2>
            {form.mode === 'edit' && (
              <p className="text-xs text-slate-500 mb-3">
                Reparenting isn’t supported — moving a category to a different parent needs deletion and recreation.
              </p>
            )}
            <div className="space-y-3 mt-4">
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">
                  Name
                </label>
                <input type="text" value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g., Irrigation"
                  autoFocus
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1">
                  Display Order
                </label>
                <input type="number" value={form.display_order}
                  onChange={e => setForm({ ...form, display_order: parseInt(e.target.value || '0', 10) || 0 })}
                  className="w-32 border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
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
              <button onClick={save} disabled={saving || !form.name.trim()}
                className="bg-blue-600 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-blue-700 disabled:opacity-50">
                {saving ? 'Saving…' : form.mode === 'edit' ? 'Save' : 'Create'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirm modal */}
      {deleteNode && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4"
          onClick={() => !deleting && setDeleteNode(null)}>
          <div className="bg-white rounded-xl shadow-xl max-w-md w-full p-6"
            onClick={e => e.stopPropagation()}>
            <h2 className="text-lg font-semibold mb-2">Delete category?</h2>
            <p className="text-sm text-slate-700">
              <span className="font-semibold">{deleteNode.name}</span> will be permanently removed.
            </p>
            {deleteError ? (
              <div className="mt-3 bg-red-50 border border-red-200 rounded px-3 py-2">
                <p className="text-xs text-red-800">{deleteError}</p>
              </div>
            ) : (
              <p className="text-xs text-slate-500 mt-2">
                If the category has child categories or practices under it, the server will refuse. Reassign them first.
              </p>
            )}
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setDeleteNode(null)} disabled={deleting}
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

// Helpers for the optimistic tree-patch after drag-reorder.
function findChildren(tree: CategoryNode[], parentId: string): CategoryNode[] | null {
  for (const n of tree) {
    if (n.id === parentId) return n.children
    const nested = findChildren(n.children, parentId)
    if (nested) return nested
  }
  return null
}

function patchChildren(
  tree: CategoryNode[], parentId: string | null, reordered: CategoryNode[],
): CategoryNode[] {
  if (parentId === null) return reordered
  return tree.map(n => {
    if (n.id === parentId) return { ...n, children: reordered }
    return { ...n, children: patchChildren(n.children, parentId, reordered) }
  })
}

type DragListeners = Record<string, (event: unknown) => void> | undefined
const CategoryDragHandleContext = createContext<DragListeners>(undefined)

interface TreeNodeProps {
  node: CategoryNode
  depth: number
  expanded: Set<string>
  onToggle: (id: string) => void
  onAddChild: (parent: CategoryNode) => void
  onEdit: (n: CategoryNode) => void
  onDelete: (n: CategoryNode) => void
  dndSensors: ReturnType<typeof useSensors>
  onChildDragEnd: (parentId: string | null, event: DragEndEvent) => void
}

function TreeNode({
  node, depth, expanded, onToggle, onAddChild, onEdit, onDelete,
  dndSensors, onChildDragEnd,
}: TreeNodeProps) {
  const hasChildren = node.children.length > 0
  const isExpanded = expanded.has(node.id)
  const canAddChild = depth < MAX_DEPTH
  const indentPx = (depth - 1) * 20
  const {
    attributes, listeners, setNodeRef, transform, transition, isDragging,
  } = useSortable({ id: node.id })
  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }
  return (
    <>
      <div ref={setNodeRef} style={style} {...attributes}>
        <div className="flex items-center gap-2 px-3 py-2 hover:bg-slate-50"
          style={{ paddingLeft: `${indentPx + 12}px` }}>
          <CategoryDragHandleContext.Provider value={listeners as DragListeners}>
            <DragHandle />
          </CategoryDragHandleContext.Provider>
          {hasChildren ? (
            <button onClick={() => onToggle(node.id)}
              className="text-slate-400 hover:text-slate-700 w-5 h-5 flex items-center justify-center">
              {isExpanded ? '▾' : '▸'}
            </button>
          ) : (
            <span className="w-5 h-5" />
          )}
          <span className="text-sm text-slate-900 font-medium flex-1">
            {node.name}
          </span>
          {node.practice_count > 0 && (
            <span className="text-[11px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
              {node.practice_count} practice{node.practice_count === 1 ? '' : 's'}
            </span>
          )}
          <span className="text-[11px] text-slate-400 w-10 text-right">
            #{node.display_order}
          </span>
          <div className="flex items-center gap-1">
            {canAddChild && (
              <button onClick={() => onAddChild(node)}
                className="text-[11px] text-emerald-700 hover:bg-emerald-50 border border-emerald-200 rounded px-2 py-0.5"
                title={`Add a sub-category under ${node.name}`}>
                + Child
              </button>
            )}
            <button onClick={() => onEdit(node)}
              className="text-[11px] text-slate-700 hover:bg-slate-100 border border-slate-200 rounded px-2 py-0.5">
              Rename
            </button>
            <button onClick={() => onDelete(node)}
              className="text-[11px] text-red-700 hover:bg-red-50 border border-red-200 rounded px-2 py-0.5">
              Delete
            </button>
          </div>
        </div>
      </div>
      {isExpanded && hasChildren && (
        <DndContext sensors={dndSensors} collisionDetection={closestCenter}
          onDragEnd={(e) => onChildDragEnd(node.id, e)}>
          <SortableContext items={node.children.map(c => c.id)}
            strategy={verticalListSortingStrategy}>
            {node.children.map(c => (
              <TreeNode
                key={c.id} node={c} depth={depth + 1}
                expanded={expanded}
                onToggle={onToggle}
                onAddChild={onAddChild}
                onEdit={onEdit}
                onDelete={onDelete}
                dndSensors={dndSensors}
                onChildDragEnd={onChildDragEnd}
              />
            ))}
          </SortableContext>
        </DndContext>
      )}
    </>
  )
}

function DragHandle() {
  const listeners = useContext(CategoryDragHandleContext)
  return (
    <button type="button" {...(listeners || {})}
      className="text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing"
      title="Drag to reorder among siblings"
      aria-label="Drag to reorder">
      <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M4 8h16M4 16h16" />
      </svg>
    </button>
  )
}
