'use client'

// Batch 39P-e (2026-05-16) — shared Add/Edit Practice modal.
//
// The single deepest piece of UCAT authoring surface: cascading
// L0 → L1 → L2 dropdowns over the practice taxonomy, plus a per-L2
// element form driven by `/practice-taxonomy/elements/{l2}`. Element
// inputs render as text / textarea / number / cosh dropdown / media
// upload / hyperlink preview / auto-calculated stub depending on the
// rule book's `source` string. The Common Name → Manufacturer ↔
// Trade Name brand cascade runs through `/cosh/options/*`. Brand
// Lock + frequency_days are persisted on the Practice row.
//
// CCA Global + CHA-PG Global both mount this component. Endpoints
// are derived from the pipe context via `practiceEndpoints(ctx)`.
//
// Lifted nearly verbatim from CCA's inline implementation (Batches
// 20 / 24 / 27 / 28 / 30 / 31 / 32 / 33 / 34 / 36 / 39C / 39D /
// 39H / 39I-a) — the prop shape and URL plumbing are the only
// material changes.

import { useEffect, useRef, useState, FormEvent } from 'react'
import api from '@/lib/api'
import { extractErrorMessage } from '@/lib/errors'
import { practiceEndpoints, type PipeContext } from '@/lib/advisory-pipe'

// ── Types ──────────────────────────────────────────────────────────────

interface CoshOption {
  cosh_id: string
  name: string
  // 2026-11-21 — Nutrient concentrations attached by the backend for
  // fertilizer Common Names (Chemical Fertilizer Products + Fertigation
  // Products L2s). Letters: N / P / K / Ca / Mg / S / Zn / Fe / Mn / Cu / B.
  // Only present when Cosh has data; absent = no data (not zero).
  concentrations?: Record<string, number>
}

// Format a Cosh concentration dict into a scannable suffix.
//   NPK present      → "10-26-26" (always triplet, zeros for missing).
//                      Secondaries / micros appended as ", 2 Zn, 0.5 B".
//   Only secondaries → "21% Zn, 0.5% B" (no NPK triplet).
//   Empty / absent   → "" (caller should skip the suffix).
// Numbers render as integers when whole ("10"), 1 decimal otherwise ("16.5").
function formatConcentrationSuffix(c?: Record<string, number>): string {
  if (!c) return ''
  const n = c.N ?? 0, p = c.P ?? 0, k = c.K ?? 0
  const npkPresent = n > 0 || p > 0 || k > 0
  const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1))
  const secondaryMicroOrder = ['Ca', 'Mg', 'S', 'Zn', 'Fe', 'Mn', 'Cu', 'B']
  const extras = secondaryMicroOrder
    .filter(l => (c[l] ?? 0) > 0)
    .map(l => ({ letter: l, val: c[l] }))
  if (npkPresent) {
    const base = `${num(n)}-${num(p)}-${num(k)}`
    if (extras.length === 0) return base
    return `${base}, ${extras.map(e => `${num(e.val)} ${e.letter}`).join(', ')}`
  }
  if (extras.length > 0) {
    return extras.map(e => `${num(e.val)}% ${e.letter}`).join(', ')
  }
  return ''
}

interface TaxonomyL2 { id: string; label: string }
interface TaxonomyL1 { id: string; label: string; l2: TaxonomyL2[] }
interface TaxonomyL0 { id: string; label: string; l1: TaxonomyL1[] }

export interface L2ElementField {
  name: string
  label: string
  source: string
  mandatory: boolean
  mandatory_if_set: string[]
  cascade_from: string[]
  auto_selected: boolean
  is_interval?: boolean
}

interface PracticeElement {
  element_type: string
  cosh_ref?: string | null
  value?: string | null
  unit_cosh_id?: string | null
}

export interface ExistingPractice {
  id: string
  l0_type: string
  l1_type: string | null
  l2_type: string | null
  display_order: number
  is_special_input: boolean
  is_brand_locked?: boolean
  elements?: PracticeElement[]
}

const UNIT_TYPE_SLUGS = new Set([
  'dosage_unit', 'volume_unit', 'temperature_unit', 'distance_unit',
  'time_unit', 'number_unit', 'irrigation_unit', 'size_unit', 'depth_unit',
])

function isCoshDropdownSource(source: string): boolean {
  if (source === 'cosh_core:common_name') return true
  if (source === 'cosh_core:application_method') return true
  if (source === 'cosh_core:formulation') return true
  if (source === 'cosh_core:planting_material') return true
  if (source === 'cosh_core:itk_name') return true
  if (source === 'cosh_core:maturity_index') return true
  if (source.startsWith('cosh_core:')) {
    return UNIT_TYPE_SLUGS.has(source.slice(10))
  }
  if (source === 'cosh_cascade:manufacturers_for_common_name') return true
  if (source === 'cosh_cascade:brands_for_common_name_and_manufacturer') return true
  if (source === 'cosh_cascade:formulation_for_brand') return true
  if (source === 'cosh_cascade:ai_concentration_for_brand') return true
  return false
}

function elementInputVariant(source: string): 'text' | 'textarea' | 'number' | 'media' | 'hyperlink' | 'auto' | 'select' {
  if (source === 'auto_calculated') return 'auto'
  if (source === 'hyperlink') return 'hyperlink'
  if (source.startsWith('media_')) return 'media'
  if (source.startsWith('number_')) return 'number'
  if (source === 'text_area') return 'textarea'
  if (isCoshDropdownSource(source)) return 'select'
  return 'text'
}

function coshHint(source: string): string {
  if (source.startsWith('cosh_core:')) return ` (Cosh: ${source.slice(10)})`
  if (source.startsWith('cosh_cascade:')) return ` (Cosh cascade: ${source.slice(13)})`
  return ''
}

function previewFromUrl(url: string): { kind: 'youtube' | 'vimeo' | 'generic'; thumb: string | null; host: string } {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    let ytId: string | null = null
    if (host === 'youtu.be') ytId = u.pathname.slice(1).split('/')[0] || null
    else if (host.endsWith('youtube.com')) {
      const v = u.searchParams.get('v')
      if (v) ytId = v
      else {
        const m = u.pathname.match(/^\/(embed|shorts)\/([^/?#]+)/)
        if (m) ytId = m[2]
      }
    }
    if (ytId && /^[A-Za-z0-9_-]{6,15}$/.test(ytId)) {
      return { kind: 'youtube', thumb: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`, host }
    }
    if (host.endsWith('vimeo.com')) {
      const m = u.pathname.match(/^\/(\d{5,})/)
      if (m) return { kind: 'vimeo', thumb: null, host }
    }
    return { kind: 'generic', thumb: null, host }
  } catch {
    return { kind: 'generic', thumb: null, host: '' }
  }
}

function HyperlinkPreview({ url }: { url: string }) {
  if (!url.trim()) return null
  const p = previewFromUrl(url.trim())
  if (p.kind === 'youtube' && p.thumb) {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer"
        className="mt-2 inline-flex items-center gap-3 border border-slate-200 rounded-xl overflow-hidden hover:border-blue-400 transition-colors max-w-sm">
        <div className="relative w-32 aspect-video bg-slate-100 shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.thumb} alt="" className="w-full h-full object-cover" />
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-9 h-9 rounded-full bg-black/60 flex items-center justify-center">
              <svg className="w-4 h-4 text-white ml-0.5" fill="currentColor" viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" />
              </svg>
            </div>
          </div>
        </div>
        <div className="py-2 pr-3 min-w-0">
          <p className="text-xs font-medium text-slate-700 truncate">YouTube video</p>
          <p className="text-[11px] text-slate-400 truncate">{p.host}</p>
        </div>
      </a>
    )
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
      className="mt-2 inline-flex items-center gap-2 border border-slate-200 rounded-lg px-3 py-2 hover:border-blue-400 transition-colors text-xs text-slate-600">
      <svg className="w-4 h-4 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
      </svg>
      <span className="truncate max-w-[220px]">{p.host || url}</span>
    </a>
  )
}

// ── Component ──────────────────────────────────────────────────────────

interface Props {
  open: boolean
  mode: 'create' | 'edit'
  timelineId: string
  /** Optional subtitle showing the timeline + parent context. CCA
   *  passes "Annual · DAS · 120d" style; PG passes
   *  "Day N → M after detection". */
  contextSubtitle?: string
  /** Timeline window — drives the live "N applications (first on
   *  Day X, then every Y days)" indicator next to
   *  NUMBER_OF_APPLICATIONS on frequency-based L2s. Restored Batch
   *  BB (2026-05-19) after the original implementation in Batch 34
   *  was lost when the modal was extracted into this shared
   *  component (Batch 39P-e). When omitted the field falls back to
   *  the "auto-calculated server-side" stub. */
  timelineWindow?: { from_value: number; to_value: number }
  cropCoshId: string
  /** PG / CHA-SP authoring: practice isn't crop-bound but the
   *  parent recommendation carries area_or_plant — pass it so the
   *  element form picks up VOLUME_PER_PLANT + VOLUME_PER_PLANT_UNIT
   *  on plant-wise PGs. Ignored when cropCoshId is set (CCA path
   *  derives measure from the crop). 2026-05-30 */
  areaOrPlant?: 'AREA_WISE' | 'PLANT_WISE' | null
  existingPractice?: ExistingPractice
  pipe: PipeContext
  /** Rule 1 (2026-05-22): Common Name cosh_ids already used by peer
   *  Practices in this same Timeline. The modal greys out these
   *  options in the COMMON_NAME dropdown when l1_type is PESTICIDE
   *  or FERTILIZER, pre-empting the backend's
   *  `common_name_duplicate_in_timeline` 422. Callers compute this
   *  from their loaded practiceMap; omit / empty Set when peers are
   *  unknown — the backend still catches it. The edit-in-place case
   *  is handled internally (the row's own CN is never greyed). */
  usedCommonNames?: Set<string>
  /** L0 buckets to hide from the create-mode selector. Used by
   *  QA "Common to all crops" SRs to suppress INPUT — INPUTs are
   *  inherently crop-specific (dose, brand, timing). Edit mode
   *  always shows the existing row's L0 so old data can be cleaned
   *  up; only the create flow is gated. */
  hiddenL0Types?: string[]
  /** 2026-12-10 PM — endpoint URL overrides. Lets the Package Library
   *  SA Portal page mount this modal without inventing a fake pipe
   *  (Package Library practices aren't timeline-bound). When provided,
   *  these URLs win over the pipe-derived ones. Signature matches the
   *  `pipe` version for drop-in use. */
  endpointOverride?: {
    create: () => string
    update: (practiceId: string) => string
  }
  /** 2026-12-26 v2 — When opening the modal to Edit-a-draft from
   *  TimelineDraftPanel, pre-populate the L0/L1/L2 cascade +
   *  elementValues from an AI-generated draft. CM then fills any
   *  missing mandatory fields (e.g. FORMULATION + AI_CONCENTRATION
   *  for CHEMICAL_PESTICIDES, which the resolver doesn't fill in
   *  v2.0) and saves via the normal flow. Only applies in 'create'
   *  mode; ignored in 'edit' mode where existingPractice wins.
   *
   *  2026-12-27 v2.5 — `elementHints` carries raw strings the AI
   *  extracted but couldn't resolve to a cosh_ref (typically cascade
   *  fields FORMULATION / AI_CONCENTRATION / BRAND_NAME / MANUFACTURER
   *  where resolution needs COMMON_NAME first). Rendered as a small
   *  "✨ Suggested: WP" chip next to the blank dropdown so the CM
   *  knows what the AI saw when picking. */
  prefill?: {
    l0: string
    l1: string
    l2: string
    elementValues: Record<string, string>
    elementHints?: Record<string, string>
    frequency_days?: number | null
  }
  onClose: () => void
  onSaved: (createdId?: string) => void
}

export function PracticeFormModal({
  open, mode, timelineId, contextSubtitle, timelineWindow, cropCoshId,
  areaOrPlant, existingPractice, pipe, usedCommonNames, hiddenL0Types,
  endpointOverride, prefill, onClose, onSaved,
}: Props) {
  const defaultEndpoints = practiceEndpoints(pipe)
  const endpoints = {
    create: endpointOverride
      ? endpointOverride.create
      : () => defaultEndpoints.create(timelineId),
    update: endpointOverride
      ? endpointOverride.update
      : (pid: string) => defaultEndpoints.update(timelineId, pid),
  }

  const [taxonomy, setTaxonomy] = useState<TaxonomyL0[]>([])
  const [practiceForm, setPracticeForm] = useState({
    l0_type: 'INPUT', l1_type: '', l2_type: '', display_order: '0',
    is_special_input: false, is_brand_locked: false,
  })
  const [l2Spec, setL2Spec] = useState<L2ElementField[]>([])
  const [l2Meta, setL2Meta] = useState<{ is_special_input: boolean; frequency_based: boolean }>({
    is_special_input: false, frequency_based: false,
  })
  const [elementValues, setElementValues] = useState<Record<string, string>>({})
  const [optionsByField, setOptionsByField] = useState<Record<string, CoshOption[]>>({})
  const [uploadingByField, setUploadingByField] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // 2026-06-20 — Authoring-time volume-formula combination check.
  // Mirror of the CA-portal hook (rootstalk-client-portal:
  // PracticeFormModal). Fires only after both APPLICATION_METHOD and
  // DOSAGE_UNIT are populated, debounced 400ms. Verdict drives the
  // yellow inline banner above the element form. Save is never
  // blocked. See `app/services/volume_formula_validator.py`.
  const [volumeWarning, setVolumeWarning] = useState<
    { verdict: string; message: string | null } | null
  >(null)

  // 2026-12-26 — Paragraph-to-Practice AI drafter (v1). CM types a
  // prose description; backend parses to pre-fill candidates; dosage
  // is cross-checked against label-claim data and flagged on mismatch.
  // Gated on a platform flag (settings.ai_practice_draft_enabled) so
  // it can be killed instantly if Claude misbehaves. Config is fetched
  // once on modal open; failure to fetch = button stays hidden.
  const [aiEnabled, setAiEnabled] = useState(false)
  const [aiDescription, setAiDescription] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiHint, setAiHint] = useState<{ application_method?: string; dosage_unit?: string; common_name?: string }>({})
  const [labelClaimFlag, setLabelClaimFlag] = useState<{
    chemical_name: string; registered_qty: string; registered_unit: string;
    typed_qty: string; typed_unit: string | null; message: string;
  } | null>(null)
  const [labelClaimReconfirmed, setLabelClaimReconfirmed] = useState(false)

  // Load taxonomy on mount.
  useEffect(() => {
    api.get<TaxonomyL0[]>('/practice-taxonomy')
      .then(r => setTaxonomy(r.data))
      .catch(() => setTaxonomy([]))
  }, [])

  // AI-draft feature flag. Fetched once; any failure (403, 503, flag
  // off, missing API key) means the button stays hidden — zero
  // user-visible noise.
  useEffect(() => {
    api.get<{ enabled: boolean }>('/sa/ai-practice-draft/config')
      .then(r => setAiEnabled(!!r.data?.enabled))
      .catch(() => setAiEnabled(false))
  }, [])

  // Reset AI-draft state every time the modal opens — otherwise a
  // prior CM's prose or a stale label-claim flag would persist.
  useEffect(() => {
    if (!open) return
    setAiDescription('')
    setAiError('')
    setAiBusy(false)
    setAiHint({})
    setLabelClaimFlag(null)
    setLabelClaimReconfirmed(false)
  }, [open])

  /** Match an extracted string against a loaded Cosh option list.
   *  Returns the cosh_id ONLY when exactly one option matches — any
   *  ambiguity (0 or 2+ matches) returns null and the caller falls
   *  back to showing the hint. Conservative: prevents wrong auto-
   *  selects on multi-match cases.
   *
   *  Match strategy: exact case-insensitive first; if none, bidirectional
   *  contains (useful when Cosh stores "Di-Ammonium Phosphate (DAP)"
   *  and CM typed "DAP", or vice versa). 2026-12-26.
   */
  function matchOption(options: CoshOption[] | undefined, extracted: string): string | null {
    if (!options || !extracted) return null
    const needle = extracted.trim().toLowerCase()
    if (!needle) return null
    const exact = options.filter(o => (o.name || '').trim().toLowerCase() === needle)
    if (exact.length === 1) return exact[0].cosh_id
    if (exact.length > 1) return null
    const contains = options.filter(o => {
      const hay = (o.name || '').trim().toLowerCase()
      return hay.includes(needle) || needle.includes(hay)
    })
    if (contains.length === 1) return contains[0].cosh_id
    return null
  }

  async function handleAiDraft() {
    if (!aiDescription.trim() || !practiceForm.l2_type) return
    setAiBusy(true); setAiError('')
    setLabelClaimFlag(null); setLabelClaimReconfirmed(false); setAiHint({})
    try {
      const { data } = await api.post<{
        instructions: string | null
        application_method: string | null
        dosage_qty: string | null
        dosage_unit: string | null
        frequency_days: number | null
        common_name_hint: string | null
        label_claim_flag: typeof labelClaimFlag
      }>('/sa/ai-practice-draft', {
        description: aiDescription.trim(),
        crop_cosh_id: cropCoshId || null,
      })
      // Pre-fill all element slots that exist on the current L2 spec.
      // For dropdowns (COMMON_NAME, APPLICATION_METHOD, DOSAGE_UNIT),
      // try to resolve the extracted string to a cosh_ref via the
      // already-loaded option list; fall back to showing a hint when
      // the match is ambiguous or zero (conservative — no wrong
      // auto-selects).
      const nextValues: Record<string, string> = { ...elementValues }
      const hasField = (name: string) => l2Spec.some(f => f.name === name)
      const hint: { application_method?: string; dosage_unit?: string; common_name?: string } = {}

      if (data.instructions && hasField('INSTRUCTIONS')) {
        nextValues['INSTRUCTIONS'] = data.instructions
      }
      if (data.dosage_qty && hasField('DOSAGE')) {
        nextValues['DOSAGE'] = data.dosage_qty
      }
      if (typeof data.frequency_days === 'number') {
        const intervalField = l2Spec.find(
          f => f.name.endsWith('_INTERVAL') && f.source === 'number_2dec',
        )
        if (intervalField) nextValues[intervalField.name] = String(data.frequency_days)
      }
      // COMMON_NAME dropdown match
      if (data.common_name_hint && hasField('COMMON_NAME')) {
        const matched = matchOption(optionsByField['COMMON_NAME'], data.common_name_hint)
        if (matched) nextValues['COMMON_NAME'] = matched
        else hint.common_name = data.common_name_hint
      }
      // APPLICATION_METHOD dropdown match
      if (data.application_method && hasField('APPLICATION_METHOD')) {
        const matched = matchOption(optionsByField['APPLICATION_METHOD'], data.application_method)
        if (matched) nextValues['APPLICATION_METHOD'] = matched
        else hint.application_method = data.application_method
      } else if (data.application_method) {
        hint.application_method = data.application_method
      }
      // DOSAGE_UNIT dropdown match
      if (data.dosage_unit && hasField('DOSAGE_UNIT')) {
        const matched = matchOption(optionsByField['DOSAGE_UNIT'], data.dosage_unit)
        if (matched) nextValues['DOSAGE_UNIT'] = matched
        else hint.dosage_unit = data.dosage_unit
      } else if (data.dosage_unit) {
        hint.dosage_unit = data.dosage_unit
      }
      setElementValues(nextValues)
      setAiHint(hint)
      setLabelClaimFlag(data.label_claim_flag || null)
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: { message?: string } | string } } }
      const d = e?.response?.data?.detail
      const msg = typeof d === 'string' ? d : d?.message
      setAiError(msg || 'Draft unavailable. Please fill the form manually.')
    } finally {
      setAiBusy(false)
    }
  }

  // Reset / seed form when modal opens.
  // 2026-12-27 — Use a ref to track whether we've already initialized
  // for the current open-session. Prevents a race where the taxonomy
  // GET resolves AFTER the L2 spec GET has already populated, causing
  // this effect to re-fire (deps include `taxonomy.length`), clear
  // the just-loaded l2Spec, and leave the modal with no elements
  // rendered (the L2 spec fetch doesn't re-fire because l2_type
  // didn't change from the same-value setState). Symptom seen 2026-
  // 12-27: Edit-a-draft on CHEMICAL_FERTILIZERS_NPK_DOSAGES opened
  // intermittently with element section empty.
  const initializedForOpenRef = useRef(false)
  useEffect(() => {
    if (!open) {
      initializedForOpenRef.current = false
      return
    }
    if (initializedForOpenRef.current) return
    initializedForOpenRef.current = true
    if (mode === 'edit' && existingPractice) {
      setPracticeForm({
        l0_type: existingPractice.l0_type,
        l1_type: existingPractice.l1_type || '',
        l2_type: existingPractice.l2_type || '',
        display_order: String(existingPractice.display_order),
        is_special_input: existingPractice.is_special_input,
        is_brand_locked: !!existingPractice.is_brand_locked,
      })
    } else if (prefill) {
      // 2026-12-26 v2 — Pre-populate from an AI-generated draft.
      // The L2 spec fetch effect below will load the element definitions
      // once l2_type is set; a second effect downstream of l2Spec loading
      // will then seed elementValues from prefill.elementValues for the
      // fields that exist on this L2.
      setPracticeForm({
        l0_type: prefill.l0,
        l1_type: prefill.l1,
        l2_type: prefill.l2,
        display_order: '0',
        is_special_input: false,
        is_brand_locked: false,
      })
      setL2Spec([]); setElementValues({}); setOptionsByField({})
      setL2Meta({ is_special_input: false, frequency_based: false })
    } else {
      // Pick the first non-hidden L0 from the loaded taxonomy as the
      // create-mode default. Falls back to 'INPUT' when taxonomy
      // hasn't loaded yet; a second effect (below) corrects the
      // selection once the taxonomy resolves and INPUT is hidden.
      const hidden = new Set(hiddenL0Types || [])
      const defaultL0 = taxonomy.find(l0 => !hidden.has(l0.id))?.id
        || (hidden.has('INPUT') ? 'NON_INPUT' : 'INPUT')
      setPracticeForm({
        l0_type: defaultL0, l1_type: '', l2_type: '', display_order: '0',
        is_special_input: false, is_brand_locked: false,
      })
      setL2Spec([]); setElementValues({}); setOptionsByField({})
      setL2Meta({ is_special_input: false, frequency_based: false })
    }
    setError('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mode, existingPractice, taxonomy.length, (hiddenL0Types || []).join(',')])

  // 2026-12-26 v2 — When prefill is provided and the L2 spec has
  // loaded, seed elementValues from prefill.elementValues (only for
  // field names that exist on this L2's spec — drops any stray keys
  // from the draft). Also seeds the *_INTERVAL field from
  // prefill.frequency_days when the L2 is frequency-based.
  // Runs once per (open, prefill, l2Spec.length) tuple so it fires
  // after the L2 spec fetch completes.
  useEffect(() => {
    if (!open || !prefill || mode === 'edit' || l2Spec.length === 0) return
    const next: Record<string, string> = {}
    const specNames = new Set(l2Spec.map(f => f.name))
    for (const [name, value] of Object.entries(prefill.elementValues)) {
      if (specNames.has(name) && value) next[name] = value
    }
    if (typeof prefill.frequency_days === 'number') {
      const interval = l2Spec.find(
        f => f.name.endsWith('_INTERVAL') && f.source === 'number_2dec',
      )
      if (interval) next[interval.name] = String(prefill.frequency_days)
    }
    setElementValues(prev => ({ ...prev, ...next }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prefill, l2Spec.length, mode])

  // 2026-12-27 v2.5 — Cascade-field hint auto-resolution. When cascade
  // options (FORMULATION / AI_CONCENTRATION / BRAND_NAME / MANUFACTURER
  // etc.) load AFTER prefill seeding, try to match the AI's raw hint
  // against the newly-loaded options. If exactly one option matches,
  // auto-select — saves CM the extra click when the AI extracted an
  // unambiguous value (e.g. "WP" → "Wettable Powder (WP)"; "50" → "50").
  // Watches optionsByField so it fires each time a new cascade loads
  // (cascade options depend on COMMON_NAME / BRAND_NAME which resolve
  // asynchronously after modal open). Match strategy (via matchOption,
  // defined above): exact case-insensitive first; then bidirectional
  // contains; require exactly one match (conservative).
  useEffect(() => {
    if (!open || !prefill?.elementHints || mode === 'edit' || l2Spec.length === 0) return
    const hints = prefill.elementHints
    const nextFills: Record<string, string> = {}
    for (const [name, hint] of Object.entries(hints)) {
      if (!hint) continue
      if (elementValues[name]) continue  // already filled (user picked or seeded)
      const opts = optionsByField[name]
      if (!opts || opts.length === 0) continue
      const matched = matchOption(opts, hint)
      if (matched) nextFills[name] = matched
    }
    if (Object.keys(nextFills).length > 0) {
      setElementValues(prev => ({ ...prev, ...nextFills }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prefill, l2Spec.length, mode, optionsByField])

  const currentL0 = taxonomy.find(l0 => l0.id === practiceForm.l0_type)
  const currentL1 = currentL0?.l1.find(l1 => l1.id === practiceForm.l1_type)

  // Per-L2 spec fetch.
  //
  // crop_cosh_id is optional on the backend (only affects whether
  // plant-wise extras like VOLUME_PER_PLANT are appended). The
  // SA-portal PG editor passes cropCoshId='' because PG isn't
  // crop-bound; without this fetch, the element form never renders
  // and Add Practice fails server-side with MISSING_MANDATORY.
  useEffect(() => {
    if (!practiceForm.l2_type) {
      setL2Spec([]); setElementValues({}); setOptionsByField({})
      setL2Meta({ is_special_input: false, frequency_based: false })
      return
    }
    const qs = new URLSearchParams()
    if (cropCoshId) qs.set('crop_cosh_id', cropCoshId)
    if (!cropCoshId && areaOrPlant) qs.set('area_or_plant', areaOrPlant)
    const suffix = qs.toString() ? `?${qs}` : ''
    api.get<{ elements: L2ElementField[]; is_special_input?: boolean; frequency_based?: boolean }>(
      `/practice-taxonomy/elements/${encodeURIComponent(practiceForm.l2_type)}${suffix}`,
    )
      .then(r => {
        setL2Spec(r.data.elements)
        const fresh: Record<string, string> = {}
        const existing = existingPractice?.elements || []
        for (const f of r.data.elements) {
          const match = existing.find(e => e.element_type === f.name)
          fresh[f.name] = match?.cosh_ref || match?.value || ''
        }
        setElementValues(fresh)
        setOptionsByField({})
        const newMeta = {
          is_special_input: !!r.data.is_special_input,
          frequency_based: !!r.data.frequency_based,
        }
        setL2Meta(newMeta)
        setPracticeForm(prev => ({
          ...prev,
          is_special_input: mode === 'edit' && existingPractice
            ? existingPractice.is_special_input
            : newMeta.is_special_input,
        }))
      })
      .catch(() => {
        setL2Spec([]); setElementValues({}); setOptionsByField({})
        setL2Meta({ is_special_input: false, frequency_based: false })
      })
  }, [practiceForm.l2_type, cropCoshId, areaOrPlant, existingPractice, mode])

  // L2-level dropdowns (no cascade parent).
  useEffect(() => {
    if (!practiceForm.l2_type || l2Spec.length === 0) return
    const l2 = practiceForm.l2_type
    const fetched: Record<string, CoshOption[]> = {}
    const pending: Promise<unknown>[] = []
    for (const f of l2Spec) {
      if (f.cascade_from.length > 0) continue
      if (f.source === 'cosh_core:common_name') {
        pending.push(api.get<CoshOption[]>(
          `/cosh/options/common-names?l2=${encodeURIComponent(l2)}`,
        ).then(r => { fetched[f.name] = r.data }).catch(() => { fetched[f.name] = [] }))
      } else if (f.source === 'cosh_core:application_method') {
        pending.push(api.get<CoshOption[]>(
          `/cosh/options/application-methods?l2=${encodeURIComponent(l2)}`,
        ).then(r => { fetched[f.name] = r.data }).catch(() => { fetched[f.name] = [] }))
      } else if (f.source.startsWith('cosh_core:') && UNIT_TYPE_SLUGS.has(f.source.slice(10))) {
        const slug = f.source.slice(10)
        pending.push(api.get<CoshOption[]>(
          `/cosh/options/units?l2=${encodeURIComponent(l2)}&unit_type=${encodeURIComponent(slug)}`,
        ).then(r => { fetched[f.name] = r.data }).catch(() => { fetched[f.name] = [] }))
      } else if (f.source === 'cosh_core:planting_material') {
        pending.push(api.get<CoshOption[]>(
          `/cosh/options/planting-materials`,
        ).then(r => { fetched[f.name] = r.data }).catch(() => { fetched[f.name] = [] }))
      } else if (f.source === 'cosh_core:itk_name') {
        pending.push(api.get<CoshOption[]>(
          `/cosh/options/itks`,
        ).then(r => { fetched[f.name] = r.data }).catch(() => { fetched[f.name] = [] }))
      } else if (f.source === 'cosh_core:maturity_index') {
        if (cropCoshId) {
          pending.push(api.get<CoshOption[]>(
            `/cosh/options/maturity-indices?crop=${encodeURIComponent(cropCoshId)}`,
          ).then(r => { fetched[f.name] = r.data }).catch(() => { fetched[f.name] = [] }))
        } else {
          fetched[f.name] = []
        }
      } else if (f.source === 'cosh_core:formulation') {
        // 2026-05-22 — NPK Dosages L2s have no Common Name on the
        // Practice, so the brand-cascade effect below (gated on
        // commonName) never fires. The backend's `list_formulations`
        // detects NPK L2s and routes through the `formulations_L2_npk`
        // Connect instead. For other L2s with `cosh_core:formulation`
        // + no cascade, this also fires harmlessly (returns the
        // brand-cascade default for that L2).
        pending.push(api.get<CoshOption[]>(
          `/cosh/options/formulations?l2=${encodeURIComponent(l2)}`,
        ).then(r => { fetched[f.name] = r.data }).catch(() => { fetched[f.name] = [] }))
      }
    }
    if (pending.length === 0) return
    Promise.all(pending).then(() => setOptionsByField(prev => ({ ...prev, ...fetched })))
  }, [practiceForm.l2_type, l2Spec, cropCoshId])

  // 2026-06-20 — Volume-formula combination check (mirror of
  // CA-portal modal). Watches APPLICATION_METHOD + DOSAGE_UNIT
  // cosh_ref values. Debounce 400ms before hitting backend.
  useEffect(() => {
    const method = elementValues['APPLICATION_METHOD'] || ''
    const dosageUnit = elementValues['DOSAGE_UNIT'] || ''
    if (!practiceForm.l2_type || !timelineId || !method || !dosageUnit) {
      setVolumeWarning(null)
      return
    }
    const handle = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({
          timeline_id: timelineId,
          l2: practiceForm.l2_type,
          method,
          dosage_unit: dosageUnit,
        })
        // 2026-07-14 — pass COMMON_NAME so the backend can also flag
        // the phase-mismatch case (e.g. ml/L dosage on a common name
        // whose only brands are solid formulations).
        const commonNameRef = elementValues['COMMON_NAME'] || ''
        if (commonNameRef) qs.set('common_name', commonNameRef)
        const { data } = await api.get<{ verdict: string; message: string | null }>(
          `/practice-taxonomy/check-volume-formula?${qs}`,
        )
        setVolumeWarning(
          data.verdict === 'ok' || data.verdict === 'l2_unseeded' ? null : data
        )
      } catch {
        setVolumeWarning(null)
      }
    }, 400)
    return () => clearTimeout(handle)
  }, [
    practiceForm.l2_type,
    timelineId,
    elementValues['APPLICATION_METHOD'],
    elementValues['DOSAGE_UNIT'],
    elementValues['COMMON_NAME'],
  ])

  // Brand cascade — Common Name → MFR / TN bidirectional + F / a.i.
  const commonName = elementValues['COMMON_NAME'] || ''
  const manufacturer = elementValues['MANUFACTURER'] || ''
  const brandName = elementValues['BRAND_NAME'] || ''
  // v1.11 — AI ↔ Formulation cross-filter. See canonical rationale in
  // CA portal's PracticeFormModal.tsx.
  const formField = l2Spec.find(f => f.source === 'cosh_cascade:formulation_for_brand')
  const aiField = l2Spec.find(f => f.source === 'cosh_cascade:ai_concentration_for_brand')
  const currentForm = formField ? (elementValues[formField.name] || '') : ''
  const currentAi = aiField ? (elementValues[aiField.name] || '') : ''

  useEffect(() => {
    if (l2Spec.length === 0) return
    if (!commonName) return
    const cnEnc = encodeURIComponent(commonName)
    const tnSuffix = brandName ? `&trade_name=${encodeURIComponent(brandName)}` : ''
    const l2Suffix = practiceForm.l2_type ? `&l2=${encodeURIComponent(practiceForm.l2_type)}` : ''
    const formQ = currentAi ? `&ai_concentration=${encodeURIComponent(currentAi)}` : ''
    const aiQ = currentForm ? `&formulation=${encodeURIComponent(currentForm)}` : ''
    const url_form = `/cosh/options/formulations?common_name=${cnEnc}${tnSuffix}${l2Suffix}${formQ}`
    const url_ai = `/cosh/options/ai-concentrations?common_name=${cnEnc}${tnSuffix}${l2Suffix}${aiQ}`
    const url_form_core = `/cosh/options/formulations?common_name=${cnEnc}${tnSuffix}${l2Suffix}`
    const fetched: Record<string, CoshOption[]> = {}
    const pending: Promise<unknown>[] = []
    for (const f of l2Spec) {
      if (f.source === 'cosh_cascade:formulation_for_brand') {
        pending.push(api.get<CoshOption[]>(url_form)
          .then(r => { fetched[f.name] = r.data })
          .catch(() => { fetched[f.name] = [] }))
      } else if (f.source === 'cosh_cascade:ai_concentration_for_brand') {
        pending.push(api.get<CoshOption[]>(url_ai)
          .then(r => { fetched[f.name] = r.data })
          .catch(() => { fetched[f.name] = [] }))
      } else if (f.source === 'cosh_core:formulation' && f.cascade_from.length === 0) {
        pending.push(api.get<CoshOption[]>(url_form_core)
          .then(r => { fetched[f.name] = r.data })
          .catch(() => { fetched[f.name] = [] }))
      }
    }
    if (pending.length === 0) return
    Promise.all(pending).then(() => {
      setOptionsByField(prev => ({ ...prev, ...fetched }))
      // v1.11 — clear stale selections that no longer appear in the
      // narrowed list. Self-terminating (cleared → wider sibling
      // fetch on next tick).
      setElementValues(prev => {
        let next: Record<string, string> | null = null
        for (const [name, opts] of Object.entries(fetched)) {
          const cur = prev[name] || ''
          if (cur && !opts.some(o => o.cosh_id === cur)) {
            if (next === null) next = { ...prev }
            next[name] = ''
          }
        }
        return next ?? prev
      })
    })
  }, [commonName, brandName, currentForm, currentAi, l2Spec, practiceForm.l2_type])

  // MFR list refresh (bidirectional with TN).
  useEffect(() => {
    if (l2Spec.length === 0) return
    if (!commonName) return
    const mfrField = l2Spec.find(f => f.source === 'cosh_cascade:manufacturers_for_common_name')
    if (!mfrField) return
    const cnEnc = encodeURIComponent(commonName)
    const tnSuffix = brandName ? `&trade_name=${encodeURIComponent(brandName)}` : ''
    const l2Suffix = practiceForm.l2_type ? `&l2=${encodeURIComponent(practiceForm.l2_type)}` : ''
    api.get<CoshOption[]>(`/cosh/options/manufacturers?common_name=${cnEnc}${tnSuffix}${l2Suffix}`)
      .then(r => {
        setOptionsByField(prev => ({ ...prev, [mfrField.name]: r.data }))
        setElementValues(prev => {
          const cur = prev[mfrField.name] || ''
          if (cur && !r.data.some(o => o.cosh_id === cur)) {
            return { ...prev, [mfrField.name]: '' }
          }
          return prev
        })
      })
      .catch(() => {})
  }, [commonName, brandName, l2Spec, practiceForm.l2_type])

  // TN list refresh (bidirectional with MFR).
  useEffect(() => {
    if (l2Spec.length === 0) return
    if (!commonName) return
    const tnField = l2Spec.find(f => f.source === 'cosh_cascade:brands_for_common_name_and_manufacturer')
    if (!tnField) return
    const cnEnc = encodeURIComponent(commonName)
    const mfrSuffix = manufacturer ? `&manufacturer=${encodeURIComponent(manufacturer)}` : ''
    const l2Suffix = practiceForm.l2_type ? `&l2=${encodeURIComponent(practiceForm.l2_type)}` : ''
    api.get<CoshOption[]>(`/cosh/options/trade-names?common_name=${cnEnc}${mfrSuffix}${l2Suffix}`)
      .then(r => {
        setOptionsByField(prev => ({ ...prev, [tnField.name]: r.data }))
        setElementValues(prev => {
          const cur = prev[tnField.name] || ''
          if (cur && !r.data.some(o => o.cosh_id === cur)) {
            return { ...prev, [tnField.name]: '' }
          }
          return prev
        })
      })
      .catch(() => {})
  }, [commonName, manufacturer, l2Spec, practiceForm.l2_type])

  function setElementValue(fieldName: string, value: string) {
    const cascadeValuesToClear: Record<string, string[]> = {
      COMMON_NAME:      ['MANUFACTURER', 'BRAND_NAME', 'FORMULATION', 'AI_CONCENTRATION', 'APPLICATION_METHOD', 'DOSAGE', 'DOSAGE_UNIT'],
      MANUFACTURER:     ['FORMULATION', 'AI_CONCENTRATION', 'APPLICATION_METHOD', 'DOSAGE', 'DOSAGE_UNIT'],
      BRAND_NAME:       ['FORMULATION', 'AI_CONCENTRATION', 'APPLICATION_METHOD', 'DOSAGE', 'DOSAGE_UNIT'],
      FORMULATION:      ['AI_CONCENTRATION', 'DOSAGE', 'DOSAGE_UNIT'],
      AI_CONCENTRATION: ['DOSAGE', 'DOSAGE_UNIT'],
    }
    const cnDrivenOptions = ['MANUFACTURER', 'BRAND_NAME', 'FORMULATION', 'AI_CONCENTRATION']
    const valuesToClear = cascadeValuesToClear[fieldName] || []
    setElementValues(prev => {
      const next = { ...prev, [fieldName]: value }
      for (const c of valuesToClear) if (c in next) next[c] = ''
      return next
    })
    if (valuesToClear.length > 0 && !value) {
      setOptionsByField(prev => {
        const next = { ...prev }
        for (const c of cnDrivenOptions) {
          if (valuesToClear.includes(c)) delete next[c]
        }
        return next
      })
    }
  }

  async function uploadMediaFile(fieldName: string, file: File, folder: string): Promise<void> {
    setUploadingByField(s => ({ ...s, [fieldName]: true }))
    try {
      const form = new FormData()
      form.append('file', file)
      form.append('folder', folder)
      const { data } = await api.post<{ url: string; key: string }>('/media/upload', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setElementValue(fieldName, data.url)
      // 2026-06-30 — Clear stale validation error from a prior submit
      // that fired before the upload completed (the value was empty,
      // backend returned MISSING_MANDATORY). Now that the URL has
      // landed, the SE shouldn't keep staring at a misleading error.
      setError('')
    } finally {
      setUploadingByField(s => ({ ...s, [fieldName]: false }))
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setSaving(true); setError('')

    const elements: { element_type: string; value?: string; cosh_ref?: string; unit_cosh_id?: string }[] = []
    for (const field of l2Spec) {
      const variant = elementInputVariant(field.source)
      if (variant === 'auto') continue
      const raw = elementValues[field.name]
      if (raw === undefined || raw.trim() === '') continue
      if (variant === 'select') {
        elements.push({ element_type: field.name, cosh_ref: raw.trim() })
      } else {
        elements.push({ element_type: field.name, value: raw.trim() })
      }
    }

    let frequency_days: number | null = null
    const intervalField = l2Spec.find(f => f.name.endsWith('_INTERVAL') && f.source === 'number_2dec')
    if (intervalField) {
      const raw = elementValues[intervalField.name]
      const parsed = raw ? parseInt(raw, 10) : NaN
      if (!Number.isNaN(parsed)) frequency_days = parsed
    }

    const hasBrandElement = elements.some(
      el => el.element_type === 'BRAND_NAME' && (el.cosh_ref || '').trim(),
    )
    const body = {
      l0_type: practiceForm.l0_type,
      l1_type: practiceForm.l1_type || null,
      l2_type: practiceForm.l2_type || null,
      display_order: parseInt(practiceForm.display_order),
      is_special_input: practiceForm.is_special_input,
      is_brand_locked: practiceForm.is_brand_locked && hasBrandElement,
      frequency_days,
      elements,
    }

    try {
      let createdId: string | undefined
      if (mode === 'edit' && existingPractice) {
        // PATCH when the caller supplied endpointOverride (Package
        // Library uses partial-update semantics); PUT for pipe-derived
        // routes (CCA/PG atomic-replace).
        if (endpointOverride) {
          await api.patch(endpoints.update(existingPractice.id), body)
        } else {
          await api.put(endpoints.update(existingPractice.id), body)
        }
      } else {
        const { data } = await api.post<{ id: string }>(endpoints.create(), body)
        createdId = data?.id
      }
      onSaved(createdId)
      onClose()
    } catch (err: unknown) {
      // 2026-06-30 — For L2-element validation errors, expand the
      // generic "1 error(s) (MISSING_MANDATORY)" message into a
      // field-by-field list so the SE knows which input to fix.
      // Backend ships `errors[].field_name` and `errors[].message`
      // on `detail` for these failures (`/services/l2_element_validator.py`).
      const detail = (err as { response?: { data?: { detail?: { code?: string; errors?: Array<{ message?: string; field_name?: string }> } } } })
        ?.response?.data?.detail
      const fieldErrors = detail?.errors
      if (fieldErrors && fieldErrors.length > 0) {
        setError(fieldErrors.map(e => e.message || `${e.field_name} is invalid`).join(' · '))
      } else {
        setError(extractErrorMessage(err, mode === 'edit' ? 'Failed to update practice.' : 'Failed to add practice.'))
      }
    } finally { setSaving(false) }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[90vh] flex flex-col">
        <div className="p-6 border-b border-slate-100">
          <h2 className="font-bold text-slate-900">
            {mode === 'edit' ? 'Edit Practice' : 'Add Practice'}
          </h2>
          {contextSubtitle && (
            <p className="text-xs text-slate-500 mt-1">{contextSubtitle}</p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {/* 2026-12-26 — Paragraph-to-Practice AI drafter (v1).
              Hidden entirely when the platform flag is off or the
              config fetch failed. Button disabled until L2 is picked
              (parser fills element slots which only exist per L2). */}
          {aiEnabled && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3">
              <label className="block text-sm font-medium text-slate-700 mb-1.5 flex items-center gap-1.5">
                <span aria-hidden>✨</span>
                Describe this practice in your own words
              </label>
              <textarea
                value={aiDescription}
                onChange={e => setAiDescription(e.target.value)}
                placeholder={'e.g. When pods start forming, spray Imidacloprid 0.3 ml per litre every 10 days if aphids visible on new shoots. Spray in the morning only.'}
                rows={3}
                className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-y"
              />
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="text-[11px] text-slate-500">
                  {!practiceForm.l2_type
                    ? 'Pick L0 / L1 / L2 above first — the parser fills the fields that apply to this practice type.'
                    : 'The parser pre-fills fields below; you review before saving.'}
                </p>
                <button type="button"
                  onClick={handleAiDraft}
                  disabled={aiBusy || !aiDescription.trim() || !practiceForm.l2_type}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed">
                  {aiBusy ? 'Drafting…' : 'Draft it'}
                </button>
              </div>
              {aiError && (
                <p className="mt-2 text-[11px] text-rose-700">{aiError}</p>
              )}
              {!aiError && !aiBusy && (aiHint.application_method || aiHint.dosage_unit || aiHint.common_name) && (
                <div className="mt-2 text-[11px] text-slate-600 space-y-0.5">
                  {aiHint.common_name && (
                    <p>→ Suggested <span className="font-medium">COMMON_NAME</span>: <span className="font-mono">{aiHint.common_name}</span> <span className="text-slate-400">(no unique match in dropdown)</span></p>
                  )}
                  {aiHint.application_method && (
                    <p>→ Suggested <span className="font-medium">APPLICATION_METHOD</span>: <span className="font-mono">{aiHint.application_method}</span></p>
                  )}
                  {aiHint.dosage_unit && (
                    <p>→ Suggested <span className="font-medium">DOSAGE_UNIT</span>: <span className="font-mono">{aiHint.dosage_unit}</span></p>
                  )}
                  <p className="text-slate-400">Pick these from the dropdowns below.</p>
                </div>
              )}
              {labelClaimFlag && (
                <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5">
                  <p className="text-xs text-amber-900 leading-relaxed">
                    <span aria-hidden className="mr-1">⚠</span>
                    {labelClaimFlag.message}
                  </p>
                  <label className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-900 cursor-pointer">
                    <input type="checkbox"
                      checked={labelClaimReconfirmed}
                      onChange={e => setLabelClaimReconfirmed(e.target.checked)}
                      className="rounded border-amber-400"
                    />
                    I confirm {labelClaimFlag.typed_qty} {labelClaimFlag.typed_unit || labelClaimFlag.registered_unit} is correct (special case)
                  </label>
                </div>
              )}
            </div>
          )}

          {/* L0 / L1 / L2 cascade */}
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">Type (L0)</label>
            <select value={practiceForm.l0_type}
              onChange={e => setPracticeForm(f => ({
                ...f, l0_type: e.target.value, l1_type: '', l2_type: '',
              }))}
              className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
              {taxonomy.length === 0 && <option value="INPUT">INPUT</option>}
              {taxonomy
                .filter(l0 => {
                  if (!hiddenL0Types?.includes(l0.id)) return true
                  // Edit mode: keep the existing L0 visible so an
                  // earlier-authored INPUT row can still be opened
                  // and cleaned up. Hidden only applies to the
                  // create-new flow.
                  return mode === 'edit' && existingPractice?.l0_type === l0.id
                })
                .map(l0 => (
                  <option key={l0.id} value={l0.id}>{l0.label}</option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">L1</label>
            <select value={practiceForm.l1_type}
              onChange={e => setPracticeForm(f => ({ ...f, l1_type: e.target.value, l2_type: '' }))}
              disabled={!currentL0}
              className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50">
              <option value="">— pick L1 —</option>
              {(currentL0?.l1 || []).map(l1 => (
                <option key={l1.id} value={l1.id}>{l1.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5">L2</label>
            <select value={practiceForm.l2_type}
              onChange={e => setPracticeForm(f => ({ ...f, l2_type: e.target.value }))}
              disabled={!currentL1}
              className="w-full border border-slate-200 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50">
              <option value="">— pick L2 —</option>
              {(currentL1?.l2 || []).map(l2 => (
                <option key={l2.id} value={l2.id}>{l2.label}</option>
              ))}
            </select>
          </div>

          {/* Special Input checkbox (L2-driven) */}
          {l2Meta.is_special_input && (
            <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-700">
              <input type="checkbox" checked={practiceForm.is_special_input}
                onChange={e => setPracticeForm(f => ({ ...f, is_special_input: e.target.checked }))}
                className="w-4 h-4 rounded" />
              Special input (never suppressed by Relations / CQ)
            </label>
          )}

          {/* Per-L2 element form */}
          {l2Spec.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                Element values
              </p>
              {/* 2026-06-20 — Volume-formula warning. Mirror of
                  CA-portal banner; unsupported_combo is amber +
                  strong, method_unseeded softer. */}
              {volumeWarning && (
                <div className={`rounded-md border px-3 py-2 text-xs ${
                  volumeWarning.verdict === 'unsupported_combo'
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-yellow-50 border-yellow-200 text-yellow-800'
                }`}>
                  <p className="font-semibold mb-0.5">
                    {volumeWarning.verdict === 'unsupported_combo'
                      ? '⚠ Dosage unit & application method combination unsupported'
                      : '⚠ Application method has no volume formulas'}
                  </p>
                  <p>{volumeWarning.message}</p>
                  <p className="text-[11px] mt-1 opacity-75">
                    You can still save this practice. The dealer will enter quantities manually at order time.
                  </p>
                </div>
              )}
              {l2Spec.map(field => {
                const variant = elementInputVariant(field.source)
                if (variant === 'auto') {
                  // Batch BB (2026-05-19) — live "N applications
                  // (first on Day X, then every Y days)" indicator
                  // restored. Same formula as backend's Batch 34
                  // calc: applications across the timeline window
                  // = floor((duration - 1) / interval) + 1, with
                  // first application on Day from_value + 1.
                  // Falls back to the legacy "auto-calculated
                  // server-side" stub when no timelineWindow is
                  // passed (callers that haven't been updated yet).
                  const intervalF = l2Spec.find(f =>
                    f.name.endsWith('_INTERVAL') && f.source === 'number_2dec',
                  )
                  const rawInterval = intervalF ? (elementValues[intervalF.name] || '') : ''
                  const interval = rawInterval ? parseInt(rawInterval, 10) : NaN
                  let n = 0
                  if (timelineWindow && !Number.isNaN(interval) && interval > 0) {
                    const duration = timelineWindow.to_value - timelineWindow.from_value + 1
                    if (duration >= 1) n = Math.floor((duration - 1) / interval) + 1
                  }
                  const firstDay = timelineWindow ? timelineWindow.from_value + 1 : null
                  return (
                    <div key={field.name} className="text-xs text-slate-500">
                      <span className="font-medium text-slate-700">
                        {field.label || field.name}:
                      </span>{' '}
                      {!timelineWindow ? (
                        <span className="italic text-slate-400">auto-calculated server-side</span>
                      ) : Number.isNaN(interval) || interval <= 0 ? (
                        // 2026-05-22 — interval blank ⇒ one-shot. Indicator
                        // reflects what the farmer sees: a single application
                        // somewhere in the window, no fixed cadence.
                        <span className="text-slate-600">
                          <span className="font-semibold">1 application</span>
                          {' '}
                          <span className="text-slate-400">— at any time during this timeline</span>
                        </span>
                      ) : n < 2 ? (
                        <span className="text-amber-700">
                          Interval too long for this timeline — frequency
                          practices repeat at least twice. Shorten the
                          interval or leave it blank for a one-time
                          application.
                        </span>
                      ) : (
                        <>
                          <span className="font-semibold text-slate-900">
                            {n} application{n === 1 ? '' : 's'}
                          </span>{' '}
                          <span className="text-slate-400">
                            (first on Day {firstDay}, then every {interval} day{interval === 1 ? '' : 's'})
                          </span>
                        </>
                      )}
                    </div>
                  )
                }
                const value = elementValues[field.name] || ''
                const opts = optionsByField[field.name] || []
                // Rule 1 pre-emption: when the field is COMMON_NAME and
                // l1_type is PESTICIDE/FERTILIZER, grey out any cosh_id
                // already used by a peer practice. Never grey out the
                // row's own current CN (so edit-in-place still works).
                const isCnGated = field.name === 'COMMON_NAME'
                  && (practiceForm.l1_type === 'PESTICIDE' || practiceForm.l1_type === 'FERTILIZER')
                  && usedCommonNames !== undefined
                // 2026-12-27 v2.5 — show AI suggestion chip for fields
                // that have a prefill hint but no value yet. Common
                // for cascade fields (FORMULATION / AI_CONCENTRATION /
                // BRAND_NAME / MANUFACTURER) where the paragraph
                // mentioned the value but the resolver couldn't walk
                // the cascade without COMMON_NAME first. CM sees the
                // extracted text next to the empty dropdown.
                const aiHint = prefill?.elementHints?.[field.name]
                const showAiHint = !!aiHint && !value
                return (
                  <div key={field.name}>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {field.label || field.name}
                      {field.mandatory && <span className="text-red-500 ml-0.5">*</span>}
                      <span className="text-[10px] text-slate-400 font-normal">
                        {coshHint(field.source)}
                      </span>
                      {showAiHint && (
                        <span className="ml-2 text-[10px] text-indigo-600 font-normal">
                          ✨ Suggested: <span className="font-medium">{aiHint}</span>
                        </span>
                      )}
                    </label>
                    {variant === 'select' ? (
                      <select value={value}
                        onChange={e => setElementValue(field.name, e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500">
                        <option value="">— select —</option>
                        {opts.map(o => {
                          const usedElsewhere = isCnGated
                            && usedCommonNames!.has(o.cosh_id)
                            && o.cosh_id !== value
                          const concSuffix = formatConcentrationSuffix(o.concentrations)
                          return (
                            <option key={o.cosh_id} value={o.cosh_id} disabled={usedElsewhere}>
                              {o.name}{concSuffix ? ` · ${concSuffix}` : ''}{usedElsewhere ? ' — already used in this Timeline' : ''}
                            </option>
                          )
                        })}
                      </select>
                    ) : variant === 'textarea' ? (
                      <textarea value={value}
                        onChange={e => setElementValue(field.name, e.target.value)}
                        rows={2}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none" />
                    ) : variant === 'number' ? (
                      <>
                        <input type="number" value={value}
                          step={field.source === 'number_4dec' ? '0.0001' : field.source === 'number_2dec' ? '0.01' : '1'}
                          placeholder={field.is_interval ? 'leave blank for one-time application' : undefined}
                          onChange={e => setElementValue(field.name, e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                        {field.is_interval && (
                          // 2026-05-22 — interval is non-mandatory. Blank ⇒
                          // "apply once at any time during this timeline"
                          // (one-shot path); the farmer's advisory surfaces
                          // it the same way a non-frequency practice does.
                          <p className="text-[11px] text-slate-400 mt-1">
                            Leave blank if this practice is to be applied
                            once at any time during the timeline.
                          </p>
                        )}
                      </>
                    ) : variant === 'media' ? (
                      <div>
                        {value && (
                          <a href={value} target="_blank" rel="noopener noreferrer"
                            className="text-xs text-blue-600 hover:underline break-all">
                            {value}
                          </a>
                        )}
                        <input type="file"
                          accept={field.source === 'media_image' ? 'image/*' : field.source === 'media_audio' ? 'audio/*' : undefined}
                          onChange={e => {
                            const file = e.target.files?.[0]
                            if (file) uploadMediaFile(field.name, file, field.source === 'media_image' ? 'practice-images' : 'practice-audio')
                          }}
                          disabled={!!uploadingByField[field.name]}
                          className="mt-1 block text-xs" />
                        {uploadingByField[field.name] && <p className="text-[11px] text-slate-400 mt-1">Uploading…</p>}
                      </div>
                    ) : variant === 'hyperlink' ? (
                      <div>
                        <input type="url" value={value}
                          onChange={e => setElementValue(field.name, e.target.value)}
                          placeholder="https://..."
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                        <HyperlinkPreview url={value} />
                      </div>
                    ) : (
                      <input type="text" value={value}
                        onChange={e => setElementValue(field.name, e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* Brand Lock checkbox — only when L2 has a BRAND_NAME field. */}
          {l2Spec.some(f => f.name === 'BRAND_NAME') && (
            <label className="flex items-center gap-2 cursor-pointer text-sm text-slate-700 pt-2 border-t border-slate-100">
              <input type="checkbox" checked={practiceForm.is_brand_locked}
                onChange={e => setPracticeForm(f => ({ ...f, is_brand_locked: e.target.checked }))}
                disabled={!elementValues['BRAND_NAME']}
                title={!elementValues['BRAND_NAME'] ? 'Pick a Brand first to enable Brand Lock.' : ''}
                className="w-4 h-4 rounded" />
              🔒 Lock Brand
              <span className="text-[11px] text-slate-400">
                (restricts purchase to this exact brand)
              </span>
            </label>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          {/* 2026-06-20 — Same warning, mirrored just above the
              action buttons so the SE sees it at the save moment
              (the modal is tall; the field-level banner can scroll
              out of view). */}
          {volumeWarning && (
            <div className={`rounded-md border px-3 py-2 text-xs ${
              volumeWarning.verdict === 'unsupported_combo'
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-yellow-50 border-yellow-200 text-yellow-800'
            }`}>
              <p className="font-semibold mb-0.5">
                {volumeWarning.verdict === 'unsupported_combo'
                  ? '⚠ Dosage unit & application method combination unsupported'
                  : '⚠ Application method has no volume formulas'}
              </p>
              <p>{volumeWarning.message}</p>
              <p className="text-[11px] mt-1 opacity-75">
                You can still save this practice. The dealer will enter quantities manually at order time.
              </p>
            </div>
          )}

          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onClose}
              className="flex-1 border border-slate-200 text-slate-700 font-medium py-2.5 rounded-xl text-sm">Cancel</button>
            <button type="submit"
              disabled={
                saving
                || !practiceForm.l2_type
                // 2026-06-30 — Block submit while any file is still
                // uploading. Pre-fix the SE could click Add Practice
                // before the upload completed, the empty URL produced
                // a server-side MISSING_MANDATORY, and the modal
                // showed the warning even though a retry (after the
                // upload landed) saved cleanly.
                || Object.values(uploadingByField).some(Boolean)
              }
              className="flex-1 bg-blue-600 text-white font-semibold py-2.5 rounded-xl text-sm disabled:opacity-50">
              {saving
                ? (mode === 'edit' ? 'Saving…' : 'Adding…')
                : Object.values(uploadingByField).some(Boolean)
                  ? 'Waiting for upload…'
                  : (mode === 'edit' ? 'Save Changes' : 'Add Practice')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
