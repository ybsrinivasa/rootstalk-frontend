'use client'

// TimelineDraftPanel (v2.5, 2026-12-27) — "Describe the whole timeline
// in words" surface that mounts above the "+ Add Practice" button on
// each Timeline section (SA Portal Global Package Library +
// Global CHA Library).
//
// v2.5 shift from v2.0: DraftPractice now carries a per-L2 `elements`
// dict keyed by actual element field names (COMMON_NAME, DOSAGE,
// TEMPERATURE, DISTANCE, DEPTH_OF_SOWING, …) rather than the old flat
// chemical/dose/method shape. Lets v2.5 handle all 70 L2s, not just
// the ~20 input-pesticide-shaped ones.
//
// Flow:
//   1. CM types a paragraph describing N practices in this timeline
//      window.
//   2. POST /sa/ai-timeline-draft → backend returns N draft practices
//      (each with an elements dict) + any unparsed segments.
//   3. Compact draft cards render below the textarea. CM reviews.
//   4. [Edit] opens PracticeFormModal pre-populated from the elements
//      dict; CM fills missing mandatory fields (cascade dropdowns
//      like BRAND_NAME, FORMULATION-from-cascade), saves via modal.
//   5. [Delete] removes one draft from local state.
//   6. [Save all] sequentially POSTs to the pipe's create endpoint
//      using the elements dict directly (works for L2s where every
//      mandatory field is resolved).
//
// Companion to v1 (single-practice ✨ textarea inside PracticeFormModal
// itself — stays as the fallback for "add one more" flow).

import { useEffect, useState } from 'react'
import api from '@/lib/api'
import { practiceEndpoints, type PipeContext } from '@/lib/advisory-pipe'
import { PracticeFormModal } from './PracticeFormModal'

interface ElementValue {
  cosh_ref?: string | null
  value?: string | null
  raw?: string | null
  hint?: string | null
}

interface DraftPractice {
  l0: string
  l1: string
  l2: string
  elements: Record<string, ElementValue>
  label_claim_flag: {
    chemical_name: string
    registered_qty: string
    registered_unit: string
    typed_qty: string
    typed_unit: string | null
    message: string
  } | null
  confidence_note: string | null
  source_segment: string | null
}

interface UnparsedSegment {
  text: string
  reason: string
}

interface SkippedDuplicate {
  text: string
  existing_summary: string
  reason: string
}

interface DraftResponse {
  drafts: DraftPractice[]
  unparsed_segments: UnparsedSegment[]
  skipped_duplicates: SkippedDuplicate[]
}

interface Props {
  timelineId: string
  cropCoshId: string | null
  cropMeasure?: 'AREA_WISE' | 'PLANT_WISE' | null
  pipe: PipeContext
  startCollapsed: boolean
  onSaveComplete: () => void
}

function labelFromId(s: string | null): string {
  if (!s) return '—'
  return s
    .split('_')
    .map(w => w.length === 0 ? '' : w[0] + w.slice(1).toLowerCase())
    .join(' ')
}

// Which element names are "headline-worthy" for the compact draft card
// summary (shown next to the L2 badge). Order matters — first match
// wins; cap display at ~3 chips. Covers the fields CMs care about at
// a glance across the main patterns.
const CARD_SUMMARY_FIELDS = [
  // Primary identifiers
  'COMMON_NAME', 'TITLE', 'PLANTING_MATERIAL', 'ITK_NAME', 'MATURITY_INDEX',
  // Pesticide / fertilizer product fields
  'BRAND_NAME', 'MANUFACTURER', 'FORMULATION', 'AI_CONCENTRATION',
  // NPK (Pattern H + I — Chemical Fertilizers NPK Dosages / Fertigation NPK)
  'N_DOSAGE', 'P_DOSAGE', 'K_DOSAGE', 'UNIT',
  // Application + headline numerics across other patterns
  'APPLICATION_METHOD',
  'DOSAGE', 'QUANTITY', 'DISTANCE', 'TEMPERATURE', 'TIME',
  'DEPTH_OF_SOWING', 'NO_OF_SEEDLINGS_PER_HILL', 'NO_OF_SEEDS_PER_HOLE',
  'NUMBER_OF_PLANTS', 'IRRIGATION_DURATION',
  'BED_WIDTH', 'PIT_LENGTH',
  // Repeat/frequency tails
  'FERTIGATION_INTERVAL', 'IRRIGATION_INTERVAL', 'REPEAT_INTERVAL',
]
const CARD_SUMMARY_MAX = 5

function elementDisplay(ev: ElementValue | undefined): string | null {
  if (!ev) return null
  if (ev.cosh_ref) return '✓'  // resolved — don't dump UUID; label resolved by dropdown
  if (ev.value) return ev.value
  if (ev.hint) return ev.hint
  return null
}

export function TimelineDraftPanel({
  timelineId, cropCoshId, cropMeasure, pipe, startCollapsed, onSaveComplete,
}: Props) {
  const [aiEnabled, setAiEnabled] = useState(false)
  const [expanded, setExpanded] = useState(!startCollapsed)
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<DraftPractice[]>([])
  const [unparsed, setUnparsed] = useState<UnparsedSegment[]>([])
  const [skipped, setSkipped] = useState<SkippedDuplicate[]>([])
  const [savingAll, setSavingAll] = useState(false)
  const [saveErrors, setSaveErrors] = useState<Record<number, string>>({})
  const [savedIndices, setSavedIndices] = useState<Set<number>>(new Set())
  const [editingIdx, setEditingIdx] = useState<number | null>(null)

  useEffect(() => {
    api.get<{ enabled: boolean }>('/sa/ai-practice-draft/config')
      .then(r => setAiEnabled(!!r.data?.enabled))
      .catch(() => setAiEnabled(false))
  }, [])

  if (!aiEnabled) return null

  async function handleDraft() {
    if (!description.trim()) return
    setBusy(true); setError('')
    setDrafts([]); setUnparsed([]); setSkipped([])
    setSaveErrors({}); setSavedIndices(new Set())
    try {
      const { data } = await api.post<DraftResponse>('/sa/ai-timeline-draft', {
        description: description.trim(),
        timeline_id: timelineId,
        crop_cosh_id: cropCoshId || null,
        crop_measure: cropMeasure || null,
      })
      setDrafts(data.drafts || [])
      setUnparsed(data.unparsed_segments || [])
      setSkipped(data.skipped_duplicates || [])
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
    // Walk the elements dict and build the create-payload elements
    // array. The backend's L2 element validator will reject missing
    // mandatory fields with a MISSING_MANDATORY 422 — that surfaces
    // as a per-card error and the CM Edits to fill them.
    //
    // 2026-12-27 — special handling for frequency fields (FERTIGATION_
    // INTERVAL / IRRIGATION_INTERVAL / REPEAT_INTERVAL): the backend
    // reads frequency_days off the top-level body (not elements), so
    // we extract any *_INTERVAL value from the elements dict and set
    // it on both frequency_days AND the element row (the save path
    // double-books it for save-time consistency).
    const elements: { element_type: string; value?: string; cosh_ref?: string; unit_cosh_id?: string }[] = []
    let frequency_days: number | null = null
    for (const [name, ev] of Object.entries(d.elements || {})) {
      if (!ev) continue
      if (ev.cosh_ref) {
        elements.push({ element_type: name, cosh_ref: ev.cosh_ref })
      } else if (ev.value) {
        elements.push({ element_type: name, value: ev.value })
        if (name.endsWith('_INTERVAL')) {
          const n = parseInt(ev.value, 10)
          if (!Number.isNaN(n)) frequency_days = n
        }
      }
      // ev with only `hint` → dropdown field Claude couldn't resolve;
      // omit from save (would fail validation anyway). CM fills via Edit.
    }
    return {
      l0_type: d.l0,
      l1_type: d.l1,
      l2_type: d.l2,
      display_order: 0,
      is_special_input: false,
      is_brand_locked: false,
      frequency_days,
      elements,
    }
  }

  function draftToPrefillElementValues(d: DraftPractice): Record<string, string> {
    // Flatten the elements dict into the modal's elementValues shape
    // ({FIELD_NAME: cosh_ref | value}). Hints are NOT pre-filled
    // (modal's dropdown shows blank; CM picks from live cascade —
    // see draftToPrefillElementHints for the ✨ chip displayed next
    // to the blank dropdown).
    const ev: Record<string, string> = {}
    for (const [name, elem] of Object.entries(d.elements || {})) {
      if (!elem) continue
      if (elem.cosh_ref) ev[name] = elem.cosh_ref
      else if (elem.value) ev[name] = elem.value
    }
    return ev
  }

  function draftToPrefillElementHints(d: DraftPractice): Record<string, string> {
    // Collect hints for every element where Claude extracted a raw
    // string but couldn't resolve to a cosh_ref / value (cascade
    // fields; cosh_core fields where semantic match failed). Modal
    // shows these next to the blank dropdown so CM knows what the
    // AI saw.
    const hints: Record<string, string> = {}
    for (const [name, elem] of Object.entries(d.elements || {})) {
      if (!elem) continue
      if (elem.hint) hints[name] = elem.hint
    }
    return hints
  }

  function draftFrequencyDays(d: DraftPractice): number | null {
    for (const [name, elem] of Object.entries(d.elements || {})) {
      if (!name.endsWith('_INTERVAL') || !elem) continue
      if (elem.value) {
        const n = parseInt(elem.value, 10)
        if (!Number.isNaN(n)) return n
      }
    }
    return null
  }

  async function saveAll() {
    const endpoint = practiceEndpoints(pipe).create(timelineId)
    setSavingAll(true)
    setSaveErrors({})
    const newErrors: Record<number, string> = {}
    const newlySaved = new Set(savedIndices)
    for (let i = 0; i < drafts.length; i++) {
      if (newlySaved.has(i)) continue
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
      setDrafts([]); setUnparsed([]); setSkipped([]); setDescription('')
      setExpanded(false)
    }
    onSaveComplete()
  }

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
        placeholder="e.g. In the first two weeks after sowing, apply DAP 2 kg per acre once every 2 days via fertigation. Also spray chlorantraniliprole 0.5 ml/L if aphids appear on new shoots, repeat after 10 days. Check for fruit borer every 3 days."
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
            // Build the compact field summary (first N non-null headline fields;
            // cap at CARD_SUMMARY_MAX to keep card compact but still show NPK triples)
            const chips: { label: string; display: string }[] = []
            for (const fieldName of CARD_SUMMARY_FIELDS) {
              if (chips.length >= CARD_SUMMARY_MAX) break
              const ev = d.elements[fieldName]
              const disp = elementDisplay(ev)
              if (disp) chips.push({ label: labelFromId(fieldName), display: disp })
            }
            const instructions = d.elements['INSTRUCTIONS']?.value
            return (
              <div key={idx}
                className={`rounded-lg border p-2.5 text-xs ${
                  isSaved ? 'border-emerald-200 bg-emerald-50/60'
                    : err ? 'border-rose-200 bg-rose-50/40'
                      : 'border-slate-200 bg-white'
                }`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-block px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-medium text-[10px]">
                        {labelFromId(d.l2)}
                      </span>
                      {isSaved && (
                        <span className="text-[10px] font-semibold text-emerald-700">✓ Saved</span>
                      )}
                    </div>
                    <div className="mt-1 text-slate-700 flex flex-wrap gap-x-3 gap-y-0.5">
                      {chips.map((c, i) => (
                        <span key={i}>
                          <span className="text-slate-400">{c.label}:</span>{' '}
                          <span className="font-medium">{c.display}</span>
                        </span>
                      ))}
                      {chips.length === 0 && (
                        <span className="text-slate-400 italic">(No structured fields extracted)</span>
                      )}
                    </div>
                    {instructions && (
                      <p className="mt-1 text-slate-500 italic text-[11px]">{instructions}</p>
                    )}
                    {d.confidence_note && (
                      <p className="mt-1 text-[10px] text-amber-700">⚑ {d.confidence_note}</p>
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

      {/* Skipped duplicates — segments that already exist as practices in
          this timeline. Rendered differently from unparsed so CM sees
          the AI consciously chose NOT to redraft these. */}
      {skipped.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-indigo-100">
          <p className="text-[10px] font-semibold text-emerald-700 uppercase tracking-wide">Already in this timeline — not drafted again:</p>
          {skipped.map((s, i) => (
            <div key={i} className="rounded border border-emerald-200 bg-emerald-50/40 p-2 text-[11px]">
              <p className="text-slate-700 italic">&ldquo;{s.text}&rdquo;</p>
              <p className="text-emerald-700 mt-0.5">↳ matches: <span className="font-mono">{s.existing_summary}</span></p>
              {s.reason && <p className="text-slate-400 mt-0.5">{s.reason}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Unparsed segments */}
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
            {savingAll ? 'Saving…'
              : unsavedCount === 0 ? 'All saved'
                : `Save ${unsavedCount} practice${unsavedCount === 1 ? '' : 's'}`}
          </button>
        </div>
      )}

      {/* Edit-a-draft modal */}
      {editingIdx !== null && drafts[editingIdx] && (() => {
        const d = drafts[editingIdx]
        return (
          <PracticeFormModal
            open={true}
            mode="create"
            timelineId={timelineId}
            cropCoshId={cropCoshId || ''}
            pipe={pipe}
            prefill={{
              l0: d.l0,
              l1: d.l1,
              l2: d.l2,
              elementValues: draftToPrefillElementValues(d),
              elementHints: draftToPrefillElementHints(d),
              frequency_days: draftFrequencyDays(d),
            }}
            onClose={() => setEditingIdx(null)}
            onSaved={() => {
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
