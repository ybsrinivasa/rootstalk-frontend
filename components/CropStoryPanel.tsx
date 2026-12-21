'use client'

/**
 * Crop Story panel — SA Portal / Package Library · Practices (crop page).
 *
 * Two logical sections stacked:
 * 1. CCA-Critical Problems — small CRUD list, SA/CM-curated. These feed
 *    into the Claude prompt so the AI knows which problems to address
 *    preventively in the CCA PoP output.
 * 2. Crop Story generation + versions — model picker (Sonnet default,
 *    Opus with warning), Generate button (blocked while a generation
 *    is in-flight for this crop), downloadable .docx per version with
 *    "library unchanged / library changed" staleness chip.
 *
 * Backend endpoints:
 *   GET/POST/PUT/DELETE /sa/crop-story/{crop}/critical-problems[/{id}]
 *   POST /sa/crop-story/{crop}/generate
 *   GET  /sa/crop-story/{crop}/active
 *   GET  /sa/crop-story/{crop}/versions
 *   GET  /sa/crop-story/{crop}/versions/{id}/download
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import api from '@/lib/api'

interface CriticalProblem {
  id: string
  crop_cosh_id: string
  problem_name: string
  stage_hint: string | null
  severity_note: string | null
  display_order: number
}

interface CropStoryVersion {
  id: string
  crop_cosh_id: string
  version: number
  status: 'PENDING' | 'GENERATING' | 'READY' | 'FAILED'
  generated_by_user_id: string | null
  generated_by_name: string | null
  model_version: string
  prompt_version: string
  library_snapshot_hash: string | null
  is_library_current: boolean | null
  s3_url: string | null
  error_message: string | null
  input_token_count: number | null
  output_token_count: number | null
  created_at: string
  started_at: string | null
  completed_at: string | null
}

type Model = 'claude-sonnet-4-6' | 'claude-opus-4-7'

export function CropStoryPanel({ cropCoshId, cropName }: {
  cropCoshId: string
  cropName: string
}) {
  // ── Critical problems state ─────────────────────────────────────
  const [problems, setProblems] = useState<CriticalProblem[]>([])
  const [newProblem, setNewProblem] = useState<string>('')
  const [newStage, setNewStage] = useState<string>('')
  const [newSeverity, setNewSeverity] = useState<string>('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editStage, setEditStage] = useState('')
  const [editSeverity, setEditSeverity] = useState('')

  // ── Crop story state ────────────────────────────────────────────
  const [versions, setVersions] = useState<CropStoryVersion[]>([])
  const [model, setModel] = useState<Model>('claude-sonnet-4-6')
  const [active, setActive] = useState<{
    active: boolean
    status?: string
    started_at?: string
  }>({ active: false })
  const [triggering, setTriggering] = useState(false)
  const [err, setErr] = useState('')

  const loadProblems = useCallback(async () => {
    const { data } = await api.get<CriticalProblem[]>(
      `/sa/crop-story/${cropCoshId}/critical-problems`,
    )
    setProblems(data)
  }, [cropCoshId])

  const loadVersions = useCallback(async () => {
    const { data } = await api.get<CropStoryVersion[]>(
      `/sa/crop-story/${cropCoshId}/versions`,
    )
    setVersions(data)
  }, [cropCoshId])

  const loadActive = useCallback(async () => {
    const { data } = await api.get<{
      active: boolean; status?: string; started_at?: string
    }>(`/sa/crop-story/${cropCoshId}/active`)
    setActive(data)
  }, [cropCoshId])

  useEffect(() => {
    if (!cropCoshId) return
    loadProblems()
    loadVersions()
    loadActive()
  }, [cropCoshId, loadProblems, loadVersions, loadActive])

  // Poll every 5s while a generation is in-flight so the UI picks up
  // READY / FAILED without the user refreshing.
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null)
  useEffect(() => {
    if (pollTimer.current) {
      clearInterval(pollTimer.current)
      pollTimer.current = null
    }
    if (active.active) {
      pollTimer.current = setInterval(() => {
        loadActive()
        loadVersions()
      }, 5000)
    }
    return () => {
      if (pollTimer.current) clearInterval(pollTimer.current)
    }
  }, [active.active, loadActive, loadVersions])

  // ── Critical problems CRUD ──────────────────────────────────────

  async function addProblem() {
    const name = newProblem.trim()
    if (!name) return
    try {
      await api.post(`/sa/crop-story/${cropCoshId}/critical-problems`, {
        problem_name: name,
        stage_hint: newStage.trim() || null,
        severity_note: newSeverity.trim() || null,
      })
      setNewProblem(''); setNewStage(''); setNewSeverity('')
      await loadProblems()
    } catch {
      alert('Failed to add problem.')
    }
  }

  function beginEdit(p: CriticalProblem) {
    setEditingId(p.id)
    setEditName(p.problem_name)
    setEditStage(p.stage_hint || '')
    setEditSeverity(p.severity_note || '')
  }

  async function saveEdit(id: string) {
    const name = editName.trim()
    if (!name) return
    try {
      await api.put(`/sa/crop-story/${cropCoshId}/critical-problems/${id}`, {
        problem_name: name,
        stage_hint: editStage.trim() || null,
        severity_note: editSeverity.trim() || null,
      })
      setEditingId(null)
      await loadProblems()
    } catch {
      alert('Failed to save.')
    }
  }

  async function removeProblem(id: string) {
    if (!confirm('Remove this problem from the CCA-critical list?')) return
    try {
      await api.delete(`/sa/crop-story/${cropCoshId}/critical-problems/${id}`)
      await loadProblems()
    } catch {
      alert('Failed to remove.')
    }
  }

  // ── Generation ──────────────────────────────────────────────────

  async function generate() {
    setErr('')
    setTriggering(true)
    try {
      await api.post(`/sa/crop-story/${cropCoshId}/generate`, { model })
      await loadActive()
      await loadVersions()
    } catch (e: unknown) {
      const message = (e as { response?: { data?: { detail?: unknown } } })
        ?.response?.data?.detail
      if (typeof message === 'object' && message && 'code' in message
        && (message as { code: unknown }).code === 'generation_in_progress') {
        setErr('A generation is already in progress for this crop.')
        await loadActive()
      } else {
        setErr('Failed to start generation.')
      }
    } finally {
      setTriggering(false)
    }
  }

  function downloadUrl(versionId: string): string {
    return `/sa/crop-story/${cropCoshId}/versions/${versionId}/download`
  }

  // ── Render ──────────────────────────────────────────────────────

  return (
    <div className="mt-8 border-t border-slate-200 pt-6 space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-800">
          Crop Story — {cropName}
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          AI-generated Package of Practices (.docx) you can share with
          client agronomy teams for review. Library content + CIBRC
          Label Claim + CCA-critical problems are fed to Claude; brand
          names + manufacturers are stripped; chemical pesticides are
          restricted to Label Claim.
        </p>
      </div>

      {/* ── CCA-Critical Problems ────────────────────────────────── */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <h3 className="text-sm font-semibold text-slate-700">
          CCA-Critical Problems
        </h3>
        <p className="text-xs text-slate-500 mt-0.5">
          Problems you consider certain to occur and significant enough
          to address preventively in the CCA. These are fed to Claude
          so the output weaves preventive practices around each.
        </p>

        <div className="mt-3 space-y-2">
          {problems.length === 0 && (
            <p className="text-xs text-slate-400 italic">
              No problems added yet.
            </p>
          )}
          {problems.map(p => (
            <div key={p.id} className="border border-slate-100 rounded p-2">
              {editingId === p.id ? (
                <div className="space-y-2">
                  <input value={editName}
                    onChange={e => setEditName(e.target.value)}
                    placeholder="Problem name (e.g. 'Fruit borer')"
                    className="w-full border border-slate-300 rounded px-2 py-1 text-sm" />
                  <div className="flex gap-2">
                    <input value={editStage}
                      onChange={e => setEditStage(e.target.value)}
                      placeholder="Stage hint (e.g. 'Flowering')"
                      className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs" />
                    <input value={editSeverity}
                      onChange={e => setEditSeverity(e.target.value)}
                      placeholder="Severity note (optional)"
                      className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs" />
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => saveEdit(p.id)}
                      className="text-xs bg-blue-600 text-white px-3 py-1 rounded hover:bg-blue-700">
                      Save
                    </button>
                    <button onClick={() => setEditingId(null)}
                      className="text-xs text-slate-500 hover:underline">
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-slate-800">
                      {p.problem_name}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {p.stage_hint && <>Stage: {p.stage_hint}</>}
                      {p.stage_hint && p.severity_note && <> · </>}
                      {p.severity_note}
                    </p>
                  </div>
                  <button onClick={() => beginEdit(p)}
                    className="text-xs text-blue-600 hover:underline">
                    Edit
                  </button>
                  <button onClick={() => removeProblem(p.id)}
                    className="text-xs text-rose-600 hover:underline">
                    Remove
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="mt-3 border-t border-slate-100 pt-3 space-y-2">
          <input value={newProblem}
            onChange={e => setNewProblem(e.target.value)}
            placeholder="Add problem (e.g. 'Fruit borer')"
            className="w-full border border-slate-300 rounded px-2 py-1 text-sm" />
          <div className="flex gap-2">
            <input value={newStage}
              onChange={e => setNewStage(e.target.value)}
              placeholder="Stage hint (optional, e.g. 'Flowering')"
              className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs" />
            <input value={newSeverity}
              onChange={e => setNewSeverity(e.target.value)}
              placeholder="Severity note (optional)"
              className="flex-1 border border-slate-300 rounded px-2 py-1 text-xs" />
            <button onClick={addProblem}
              disabled={!newProblem.trim()}
              className="text-sm bg-blue-600 text-white px-3 py-1 rounded hover:bg-blue-700 disabled:opacity-40">
              Add
            </button>
          </div>
        </div>
      </div>

      {/* ── Generation panel ─────────────────────────────────────── */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <h3 className="text-sm font-semibold text-slate-700">
          Generate Crop Story
        </h3>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="model" value="claude-sonnet-4-6"
                checked={model === 'claude-sonnet-4-6'}
                onChange={() => setModel('claude-sonnet-4-6')} />
              <span>Sonnet 4.6 <span className="text-xs text-slate-500">(default)</span></span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="radio" name="model" value="claude-opus-4-7"
                checked={model === 'claude-opus-4-7'}
                onChange={() => setModel('claude-opus-4-7')} />
              <span>Opus 4.7</span>
            </label>
          </div>
          <button onClick={generate}
            disabled={active.active || triggering}
            className="text-sm bg-green-600 text-white px-4 py-2 rounded hover:bg-green-700 disabled:opacity-40 disabled:cursor-not-allowed">
            {active.active
              ? `Generating v${(versions[0]?.version ?? 0) + 0}…`
              : triggering ? 'Starting…' : `Generate v${(versions[0]?.version ?? 0) + 1}`}
          </button>
        </div>
        {model === 'claude-opus-4-7' && (
          <p className="text-xs text-amber-700 mt-2 bg-amber-50 border border-amber-200 rounded px-2 py-1 inline-block">
            ⚠ Opus costs ~5× more per run. Use only when Sonnet output
            needs more depth.
          </p>
        )}
        {active.active && (
          <p className="text-xs text-blue-600 mt-2">
            A generation is in progress (status: {active.status}
            {active.started_at
              ? `, started ${new Date(active.started_at).toLocaleTimeString()}`
              : ''}
            ). New generations are blocked until it completes.
          </p>
        )}
        {err && <p className="text-xs text-rose-600 mt-2">{err}</p>}
      </div>

      {/* ── Versions list ────────────────────────────────────────── */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <h3 className="text-sm font-semibold text-slate-700">
          Previous Versions
        </h3>
        {versions.length === 0 && (
          <p className="text-xs text-slate-400 italic mt-2">
            No versions yet. Generate the first one above.
          </p>
        )}
        <div className="mt-3 space-y-2">
          {versions.map(v => (
            <div key={v.id} className="border border-slate-100 rounded px-3 py-2 flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-slate-800">
                    v{v.version}
                  </span>
                  <StatusBadge status={v.status} />
                  <span className="text-xs text-slate-500">
                    {new Date(v.created_at).toLocaleString()}
                  </span>
                  {v.generated_by_name && (
                    <span className="text-xs text-slate-500">
                      by {v.generated_by_name}
                    </span>
                  )}
                  <span className="text-xs text-slate-400">
                    {v.model_version === 'claude-opus-4-7' ? 'Opus' : 'Sonnet'}
                  </span>
                  {v.status === 'READY' && v.is_library_current === true && (
                    <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 px-1.5 py-0.5 rounded">
                      ✓ library unchanged
                    </span>
                  )}
                  {v.status === 'READY' && v.is_library_current === false && (
                    <span className="text-[10px] bg-amber-50 text-amber-800 border border-amber-200 px-1.5 py-0.5 rounded">
                      ⚠ library has changed since this version
                    </span>
                  )}
                </div>
                {v.status === 'FAILED' && v.error_message && (
                  <p className="text-xs text-rose-600 mt-1">
                    {v.error_message}
                  </p>
                )}
                {v.status === 'READY' && (
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {v.input_token_count || 0} in / {v.output_token_count || 0} out tokens
                  </p>
                )}
              </div>
              {v.status === 'READY' && v.s3_url && (
                <a
                  href={v.s3_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sm text-blue-600 hover:underline">
                  Download .docx
                </a>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  const cls = status === 'READY'
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : status === 'FAILED'
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-blue-50 text-blue-700 border-blue-200'
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded border ${cls}`}>
      {status}
    </span>
  )
}
