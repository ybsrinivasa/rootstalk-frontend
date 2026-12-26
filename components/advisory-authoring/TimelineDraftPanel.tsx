'use client'

// TimelineDraftPanel (v2, 2026-12-26) — "Describe the whole timeline
// in words" surface that mounts above the "+ Add Practice" button on
// each Timeline section (SA Portal Global Package Library +
// Global CHA Library).
//
// Flow:
//   1. CM types a paragraph describing N practices in this timeline
//      window.
//   2. POST /sa/ai-timeline-draft → backend returns N draft
//      practices + any unparsed segments.
//   3. Compact draft cards render below the textarea. CM reviews.
//   4. [Delete] removes one draft. [Save all N practices] sequentially
//      POSTs to the pipe's create-practice endpoint.
//   5. On empty timeline this panel sits prominently above
//      "+ Add Practice". On populated timeline it collapses to a
//      "+ Add more practices from a description" bar (expand on tap).
//
// Companion to v1 (the single-practice ✨ textarea inside
// PracticeFormModal itself — stays as the fallback for "add one more
// practice to an existing timeline later" flow).

import { useEffect, useState } from 'react'
import api from '@/lib/api'
import { practiceEndpoints, type PipeContext } from '@/lib/advisory-pipe'
import { PracticeFormModal } from './PracticeFormModal'

interface DraftPractice {
  l0: string
  l1: string | null
  l2: string | null
  common_name_cosh_id: string | null
  application_method_cosh_id: string | null
  dosage_unit_cosh_id: string | null
  dosage_qty: string | null
  frequency_days: number | null
  instructions: string | null
  title: string | null
  common_name_hint: string | null
  application_method_hint: string | null
  dosage_unit_hint: string | null
  brand_hint: string | null
  manufacturer_hint: string | null
  confidence_note: string | null
  label_claim_flag: {
    chemical_name: string
    registered_qty: string
    registered_unit: string
    typed_qty: string
    typed_unit: string | null
    message: string
  } | null
  source_segment: string | null
}

interface UnparsedSegment {
  text: string
  reason: string
}

interface DraftResponse {
  drafts: DraftPractice[]
  unparsed_segments: UnparsedSegment[]
}

interface Props {
  timelineId: string
  cropCoshId: string | null
  pipe: PipeContext
  /** When true, the panel collapses to a slim "+ Add more via
   *  description" bar; the input only appears on expand. Set from
   *  the parent based on whether this timeline already has practices. */
  startCollapsed: boolean
  /** Fired after a successful Save-all so the parent can reload the
   *  timeline's practice list. */
  onSaveComplete: () => void
}

// Humanise an L2 id ("CHEMICAL_PESTICIDES" → "Chemical Pesticides")
// for display on the draft card.
function labelFromId(s: string | null): string {
  if (!s) return '—'
  return s
    .split('_')
    .map(w => w.length === 0 ? '' : w[0] + w.slice(1).toLowerCase())
    .join(' ')
}

export function TimelineDraftPanel({
  timelineId, cropCoshId, pipe, startCollapsed, onSaveComplete,
}: Props) {
  const [aiEnabled, setAiEnabled] = useState(false)
  const [expanded, setExpanded] = useState(!startCollapsed)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<DraftPractice[]>([])
  const [unparsed, setUnparsed] = useState<UnparsedSegment[]>([])
  const [savingAll, setSavingAll] = useState(false)
  const [saveErrors, setSaveErrors] = useState<Record<number, string>>({})
  const [savedIndices, setSavedIndices] = useState<Set<number>>(new Set())
  // Index of the draft currently open in the Edit-a-draft modal (null = closed).
  const [editingIdx, setEditingIdx] = useState<number | null>(null)

  // Fetch the shared config flag once (gates render — same flag
  // powers v1's ✨ textarea on PracticeFormModal too).
  useEffect(() => {
    api.get<{ enabled: boolean }>('/sa/ai-practice-draft/config')
      .then(r => setAiEnabled(!!r.data?.enabled))
      .catch(() => setAiEnabled(false))
  }, [])

  if (!aiEnabled) return null

  async function handleDraft() {
    if (!description.trim()) return
    setBusy(true)
    setError('')
    setDrafts([])
    setUnparsed([])
    setSaveErrors({})
    setSavedIndices(new Set())
    try {
      const { data } = await api.post<DraftResponse>('/sa/ai-timeline-draft', {
        description: description.trim(),
        timeline_id: timelineId,
        crop_cosh_id: cropCoshId || null,
      })
      setDrafts(data.drafts || [])
      setUnparsed(data.unparsed_segments || [])
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
      const d = e?.response?.data?.detail
      const msg = typeof d === 'string' ? d : d?.message
      setError(msg || 'Draft unavailable. Please add practices manually.')
    } finally {
      setBusy(false)
    }
  }

  function deleteDraft(idx: number) {
    setDrafts(ds => ds.filter((_, i) => i !== idx))
    setSaveErrors(prev => {
      const next = { ...prev }
      delete next[idx]
      return next
    })
  }

  function draftToCreateBody(d: DraftPractice) {
    const elements: { element_type: string; value?: string; cosh_ref?: string; unit_cosh_id?: string }[] = []
    if (d.title) elements.push({ element_type: 'TITLE', value: d.title })
    if (d.common_name_cosh_id) elements.push({ element_type: 'COMMON_NAME', cosh_ref: d.common_name_cosh_id })
    if (d.application_method_cosh_id) elements.push({ element_type: 'APPLICATION_METHOD', cosh_ref: d.application_method_cosh_id })
    if (d.dosage_qty) elements.push({ element_type: 'DOSAGE', value: d.dosage_qty })
    if (d.dosage_unit_cosh_id) elements.push({ element_type: 'DOSAGE_UNIT', cosh_ref: d.dosage_unit_cosh_id })
    if (d.instructions) elements.push({ element_type: 'INSTRUCTIONS', value: d.instructions })
    return {
      l0_type: d.l0,
      l1_type: d.l1 || '',
      l2_type: d.l2 || '',
      display_order: 0,
      is_special_input: false,
      is_brand_locked: false,
      frequency_days: d.frequency_days,
      elements,
    }
  }

  async function saveAll() {
    const endpoint = practiceEndpoints(pipe).create(timelineId)
    setSavingAll(true)
    setSaveErrors({})
    const newErrors: Record<number, string> = {}
    const newlySaved = new Set(savedIndices)
    for (let i = 0; i < drafts.length; i++) {
      if (newlySaved.has(i)) continue  // skip already-saved on retry
      try {
        await api.post(endpoint, draftToCreateBody(drafts[i]))
        newlySaved.add(i)
      } catch (err: unknown) {
        const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
        const d = e?.response?.data?.detail
        newErrors[i] = (typeof d === 'string' ? d : d?.message) || 'Save failed'
      }
    }
    setSavedIndices(newlySaved)
    setSaveErrors(newErrors)
    setSavingAll(false)
    if (newlySaved.size === drafts.length && Object.keys(newErrors).length === 0) {
      // All saved — collapse + reset
      setDrafts([])
      setUnparsed([])
      setDescription('')
      setExpanded(false)  // next CM session shows "+ Add more" bar
    }
    onSaveComplete()
  }

  // ── Collapsed bar (populated timeline + no drafts in progress) ──
  if (!expanded && drafts.length === 0) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="w-full text-left text-xs font-medium text-indigo-600 py-2 px-3 rounded-lg border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 transition-colors mt-2">
        <span aria-hidden className="mr-1">✨</span>
        Add more practices from a description
      </button>
    )
  }

  // ── Expanded panel ──
  const unsavedCount = drafts.length - savedIndices.size
  return (
    <div className="mt-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <label className="text-sm font-medium text-slate-700 flex items-center gap-1.5">
          <span aria-hidden>✨</span>
          Describe the practices for this timeline
        </label>
        {drafts.length === 0 && (
          <button type="button" onClick={() => setExpanded(false)}
            className="text-xs text-slate-400 hover:text-slate-600">
            Collapse
          </button>
        )}
      </div>
      <textarea
        value={description}
        onChange={e => setDescription(e.target.value)}
        placeholder="e.g. In the first two weeks after sowing, apply DAP 2 kg per acre once every 2 days via fertigation. Also spray chlorantraniliprole 0.5 ml/L if aphids appear on new shoots, repeat after 10 days."
        rows={4}
        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-y bg-white"
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] text-slate-500">
          {busy
            ? 'Understanding your paragraph…'
            : drafts.length > 0
              ? 'Review the drafts below, then Save all.'
              : 'The parser drafts practices below; you review before saving.'}
        </p>
        <button type="button"
          onClick={handleDraft}
          disabled={busy || !description.trim()}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed">
          {busy ? 'Drafting…' : (drafts.length > 0 ? 'Re-draft' : 'Draft practices')}
        </button>
      </div>
      {error && <p className="text-[11px] text-rose-700">{error}</p>}

      {/* Draft cards */}
      {drafts.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-indigo-100">
          {drafts.map((d, idx) => {
            const isSaved = savedIndices.has(idx)
            const err = saveErrors[idx]
            return (
              <div key={idx}
                className={`rounded-lg border p-2.5 text-xs ${
                  isSaved
                    ? 'border-emerald-200 bg-emerald-50/60'
                    : err
                      ? 'border-rose-200 bg-rose-50/40'
                      : 'border-slate-200 bg-white'
                }`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium text-[10px]">
                        {labelFromId(d.l2)}
                      </span>
                      {isSaved && (
                        <span className="text-[10px] font-semibold text-emerald-700">✓ Saved</span>
                      )}
                    </div>
                    <div className="mt-1 text-slate-700">
                      {d.common_name_cosh_id ? (
                        <span>Chemical: <span className="font-mono text-slate-500">[resolved]</span></span>
                      ) : d.common_name_hint ? (
                        <span>Chemical: <span className="font-medium">{d.common_name_hint}</span> <span className="text-slate-400">(pick in form)</span></span>
                      ) : null}
                      {(d.dosage_qty || d.dosage_unit_cosh_id || d.dosage_unit_hint) && (
                        <span className="ml-2">
                          Dose: <span className="font-medium">{d.dosage_qty || '?'}</span>
                          {' '}
                          {d.dosage_unit_cosh_id
                            ? <span className="font-mono text-slate-500">[unit resolved]</span>
                            : d.dosage_unit_hint ? <span className="font-medium">{d.dosage_unit_hint}</span> : ''}
                        </span>
                      )}
                      {d.application_method_cosh_id ? (
                        <span className="ml-2">Method: <span className="font-mono text-slate-500">[resolved]</span></span>
                      ) : d.application_method_hint ? (
                        <span className="ml-2">Method: <span className="font-medium">{d.application_method_hint}</span></span>
                      ) : null}
                      {typeof d.frequency_days === 'number' && (
                        <span className="ml-2">Every {d.frequency_days} days</span>
                      )}
                    </div>
                    {d.instructions && (
                      <p className="mt-1 text-slate-500 italic text-[11px]">{d.instructions}</p>
                    )}
                    {(d.brand_hint || d.manufacturer_hint) && (
                      <p className="mt-1 text-[10px] text-slate-500">
                        {d.brand_hint && <>Brand hint: <span className="font-medium">{d.brand_hint}</span> </>}
                        {d.manufacturer_hint && <>· Manufacturer hint: <span className="font-medium">{d.manufacturer_hint}</span></>}
                        <span className="text-slate-400"> (pick in form)</span>
                      </p>
                    )}
                    {d.label_claim_flag && (
                      <div className="mt-1.5 rounded border border-amber-300 bg-amber-50 p-2">
                        <p className="text-[10px] text-amber-900 leading-relaxed">
                          <span aria-hidden className="mr-1">⚠</span>
                          {d.label_claim_flag.message}
                        </p>
                      </div>
                    )}
                    {err && (
                      <p className="mt-1 text-[10px] text-rose-700">⚠ {err}</p>
                    )}
                  </div>
                  {!isSaved && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button type="button" onClick={() => setEditingIdx(idx)}
                        disabled={savingAll}
                        className="text-indigo-600 hover:text-indigo-800 text-[10px] font-semibold px-1.5 py-0.5 border border-indigo-200 rounded disabled:opacity-40"
                        aria-label="Edit draft">
                        Edit
                      </button>
                      <button type="button" onClick={() => deleteDraft(idx)}
                        disabled={savingAll}
                        className="text-slate-400 hover:text-rose-600 text-sm font-bold px-1 disabled:opacity-40"
                        aria-label="Delete draft">
                        ×
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Unparsed segments — things Claude couldn't map to a taxonomy */}
      {unparsed.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-indigo-100">
          <p className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide">Not drafted — add manually if needed:</p>
          {unparsed.map((u, i) => (
            <div key={i} className="rounded border border-slate-200 bg-slate-50 p-2 text-[11px]">
              <p className="text-slate-700 italic">&ldquo;{u.text}&rdquo;</p>
              <p className="text-slate-400 mt-0.5">{u.reason}</p>
            </div>
          ))}
        </div>
      )}

      {drafts.length > 0 && (
        <div className="pt-2 border-t border-indigo-100 flex justify-end">
          <button type="button"
            onClick={saveAll}
            disabled={savingAll || unsavedCount === 0}
            className="px-4 py-2 rounded-lg text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40">
            {savingAll
              ? 'Saving…'
              : unsavedCount === 0
                ? 'All saved'
                : `Save ${unsavedCount} practice${unsavedCount === 1 ? '' : 's'}`}
          </button>
        </div>
      )}

      {/* Edit-a-draft modal — opens the shared PracticeFormModal
          pre-populated with the draft's resolved values. CM fills any
          missing mandatory elements (brand / formulation cascade from
          the already-resolved common_name) and saves via the normal
          flow. After save, the draft is marked saved + removed. */}
      {editingIdx !== null && drafts[editingIdx] && (() => {
        const d = drafts[editingIdx]
        const ev: Record<string, string> = {}
        if (d.title) ev['TITLE'] = d.title
        if (d.common_name_cosh_id) ev['COMMON_NAME'] = d.common_name_cosh_id
        if (d.application_method_cosh_id) ev['APPLICATION_METHOD'] = d.application_method_cosh_id
        if (d.dosage_unit_cosh_id) ev['DOSAGE_UNIT'] = d.dosage_unit_cosh_id
        if (d.dosage_qty) ev['DOSAGE'] = d.dosage_qty
        if (d.instructions) ev['INSTRUCTIONS'] = d.instructions
        return (
          <PracticeFormModal
            open={true}
            mode="create"
            timelineId={timelineId}
            cropCoshId={cropCoshId || ''}
            pipe={pipe}
            prefill={{
              l0: d.l0,
              l1: d.l1 || '',
              l2: d.l2 || '',
              elementValues: ev,
              frequency_days: d.frequency_days,
            }}
            onClose={() => setEditingIdx(null)}
            onSaved={() => {
              // Mark this draft saved + close modal; parent reloads
              // the timeline's practice list.
              const idx = editingIdx
              setEditingIdx(null)
              if (idx !== null) {
                setSavedIndices(prev => new Set(prev).add(idx))
              }
              onSaveComplete()
            }}
          />
        )
      })()}
    </div>
  )
}
