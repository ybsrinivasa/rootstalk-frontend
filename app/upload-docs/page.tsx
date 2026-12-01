'use client'
import { useState, useEffect, useMemo } from 'react'
import AdminLayout from '@/components/AdminLayout'
import api from '@/lib/api'

// SA Portal — Upload Documents
// Phase 1 (2026-12-01): single document type (Crop Health Advisory).
// SA picks a crop, uploads an xlsx, backend validates + normalises
// in one shot. Report is inline + the normalised file is downloadable.
// Replace = new upload for the same crop; the old row flips to
// SUPERSEDED but remains visible in the history drawer.

interface CoshCrop { cosh_id: string; name_en: string; status: string }

interface ReportSummary {
  row_count?: number
  problem_count?: number
  error_count?: number
  warning_count?: number
  auto_correction_count?: number
  cosh_match_rate?: Record<string, { matched: number; unmatched: number }>
}

interface Report {
  summary?: ReportSummary
  errors?: Array<{ row?: number; code: string; message: string; column?: string; value?: unknown }>
  warnings?: Array<{ row?: number; code: string; message: string; column?: string; value?: unknown }>
  auto_corrections?: Array<{ row?: number; column: string; from: unknown; to: unknown; reason?: string }>
  cosh_match?: Record<string, Array<{ value: string; matched_to?: string | null; suggestions?: string[] }>>
}

interface UploadedDoc {
  id: string
  doc_type: string
  crop_cosh_id: string | null
  version: number
  status: 'UPLOADED' | 'SUPERSEDED'
  uploaded_at: string
  uploaded_by_user_id: string | null
  original_filename: string
  original_s3_url: string
  normalised_s3_url: string | null
  summary: ReportSummary
  report: Report
}

export default function UploadDocsPage() {
  const [crops, setCrops] = useState<CoshCrop[]>([])
  const [docs, setDocs] = useState<UploadedDoc[]>([])
  const [loading, setLoading] = useState(true)

  // Upload form
  const [cropId, setCropId] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [lastUploadId, setLastUploadId] = useState<string | null>(null)

  // Expanded report row + history drawer
  const [expanded, setExpanded] = useState<string | null>(null)
  const [historyCrop, setHistoryCrop] = useState<string | null>(null)
  const [history, setHistory] = useState<UploadedDoc[]>([])

  async function load() {
    try {
      const [c, d] = await Promise.all([
        api.get<CoshCrop[]>('/admin/cosh/crops'),
        api.get<UploadedDoc[]>('/admin/upload-docs/crop-health'),
      ])
      setCrops(c.data)
      setDocs(d.data)
    } finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  const cropById = useMemo(() => {
    const m = new Map<string, CoshCrop>()
    for (const c of crops) m.set(c.cosh_id, c)
    return m
  }, [crops])

  const cropsSorted = useMemo(
    () => [...crops].sort((a, b) => a.name_en.localeCompare(b.name_en)),
    [crops],
  )

  async function doUpload() {
    if (!cropId || !file) {
      setUploadError('Pick a crop and an .xlsx file.')
      return
    }
    setUploading(true); setUploadError('')
    try {
      const fd = new FormData()
      fd.append('crop_cosh_id', cropId)
      fd.append('file', file)
      const { data } = await api.post<UploadedDoc>(
        '/admin/upload-docs/crop-health', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      )
      setLastUploadId(data.id)
      setExpanded(data.id)
      setFile(null); setCropId('')
      const input = document.getElementById('upload-xlsx') as HTMLInputElement | null
      if (input) input.value = ''
      await load()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      if (typeof detail === 'string') setUploadError(detail)
      else if (detail && typeof detail === 'object' && 'message' in detail) {
        setUploadError(String((detail as { message: unknown }).message))
      } else setUploadError('Upload failed. Check the console.')
    } finally { setUploading(false) }
  }

  async function openHistory(crop_cosh_id: string) {
    setHistoryCrop(crop_cosh_id); setHistory([])
    const { data } = await api.get<UploadedDoc[]>(
      `/admin/upload-docs/crop-health/history?crop_cosh_id=${encodeURIComponent(crop_cosh_id)}`,
    )
    setHistory(data)
  }

  async function downloadUrl(docId: string, which: 'original' | 'normalised') {
    const { data } = await api.get<{ url: string; filename: string }>(
      `/admin/upload-docs/${docId}/${which}`,
    )
    // S3 URLs are public-read per the module convention — open in a
    // new tab so the browser handles the download natively.
    window.open(data.url, '_blank', 'noopener')
  }

  return (
    <AdminLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Upload Documents</h1>
        <p className="text-slate-500 text-sm mt-0.5">
          Upload SA reference documents. v1 covers Crop Health Advisory xlsx per crop.
        </p>
      </div>

      {/* ── Upload form ───────────────────────────────────────────── */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 mb-6">
        <h2 className="text-base font-semibold text-slate-900">Crop Health Advisory Documents</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Pick a crop, upload the xlsx. Validation + normalisation runs
          in one step; the old version for that crop (if any) moves to
          history.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-3 items-end">
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Crop</span>
            <select
              value={cropId}
              onChange={e => setCropId(e.target.value)}
              className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm">
              <option value="">— Select crop —</option>
              {cropsSorted.map(c => (
                <option key={c.cosh_id} value={c.cosh_id}>{c.name_en}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Excel file (.xlsx)</span>
            <input
              id="upload-xlsx"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={e => setFile(e.target.files?.[0] || null)}
              className="mt-1 w-full text-sm file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200"
            />
          </label>
          <button
            onClick={doUpload}
            disabled={uploading || !cropId || !file}
            className="shrink-0 h-10 text-sm bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium px-4 rounded-lg">
            {uploading ? 'Uploading…' : 'Upload'}
          </button>
        </div>
        {uploadError && (
          <p className="text-xs text-red-600 mt-3">✗ {uploadError}</p>
        )}
        {lastUploadId && !uploadError && !uploading && (
          <p className="text-xs text-emerald-700 mt-3">
            ✓ Uploaded. Expand the row below to see the report.
          </p>
        )}
      </div>

      {/* ── Live list (one latest row per crop) ───────────────────── */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-slate-800">Current documents</h2>
        </div>
        {loading ? (
          <p className="text-center py-12 text-slate-400 text-sm">Loading…</p>
        ) : docs.length === 0 ? (
          <p className="text-center py-12 text-slate-400 text-sm">No documents yet. Upload one above.</p>
        ) : docs.map(d => {
          const crop = d.crop_cosh_id ? cropById.get(d.crop_cosh_id) : null
          const isExpanded = expanded === d.id
          const s = d.summary || {}
          const errBadge = (s.error_count ?? 0) > 0
          const warnBadge = (s.warning_count ?? 0) > 0
          return (
            <div key={d.id} className="border-b border-slate-100 last:border-0">
              <div
                className="px-5 py-3 flex items-center justify-between gap-4 cursor-pointer hover:bg-slate-50"
                onClick={() => setExpanded(isExpanded ? null : d.id)}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-medium text-slate-900">{crop?.name_en ?? d.crop_cosh_id}</span>
                    <span className="text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded">v{d.version}</span>
                    <span className="text-xs text-slate-500">{d.original_filename}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs text-slate-500">
                    <span>{new Date(d.uploaded_at).toLocaleString()}</span>
                    <span>·</span>
                    <span>{s.row_count ?? 0} rows</span>
                    <span>·</span>
                    <span>{s.problem_count ?? 0} problems</span>
                    {errBadge && (
                      <span className="ml-1 text-red-600">
                        {s.error_count} error{(s.error_count ?? 0) > 1 ? 's' : ''}
                      </span>
                    )}
                    {warnBadge && (
                      <span className="ml-1 text-amber-700">
                        {s.warning_count} warning{(s.warning_count ?? 0) > 1 ? 's' : ''}
                      </span>
                    )}
                    {(s.auto_correction_count ?? 0) > 0 && (
                      <span className="ml-1 text-sky-700">
                        {s.auto_correction_count} auto-correction{(s.auto_correction_count ?? 0) > 1 ? 's' : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={e => { e.stopPropagation(); downloadUrl(d.id, 'original') }}
                    className="text-xs text-slate-600 hover:text-blue-600 underline">
                    Original
                  </button>
                  {d.normalised_s3_url && (
                    <button
                      onClick={e => { e.stopPropagation(); downloadUrl(d.id, 'normalised') }}
                      className="text-xs text-slate-600 hover:text-blue-600 underline">
                      Normalised
                    </button>
                  )}
                  <button
                    onClick={e => { e.stopPropagation(); if (d.crop_cosh_id) openHistory(d.crop_cosh_id) }}
                    className="text-xs text-slate-500 hover:text-slate-800 underline">
                    History
                  </button>
                  <span className="text-slate-400 text-sm">{isExpanded ? '▾' : '▸'}</span>
                </div>
              </div>
              {isExpanded && <ReportView report={d.report} />}
            </div>
          )
        })}
      </div>

      {/* ── History drawer ────────────────────────────────────────── */}
      {historyCrop && (
        <div
          className="fixed inset-0 bg-slate-900/40 z-40 flex items-end md:items-center justify-center p-4"
          onClick={() => setHistoryCrop(null)}>
          <div
            className="bg-white rounded-xl max-w-2xl w-full max-h-[80vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 bg-white px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                History — {cropById.get(historyCrop)?.name_en ?? historyCrop}
              </h3>
              <button onClick={() => setHistoryCrop(null)} className="text-slate-500 hover:text-slate-800">✕</button>
            </div>
            {history.length === 0 ? (
              <p className="text-center py-8 text-slate-400 text-sm">Loading…</p>
            ) : (
              <div>
                {history.map(h => (
                  <div key={h.id} className="px-5 py-3 border-b border-slate-100 last:border-0">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-slate-900">v{h.version}</span>
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                            h.status === 'UPLOADED'
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-slate-100 text-slate-500'
                          }`}>
                            {h.status}
                          </span>
                          <span className="text-xs text-slate-500">{h.original_filename}</span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{new Date(h.uploaded_at).toLocaleString()}</p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          onClick={() => downloadUrl(h.id, 'original')}
                          className="text-xs text-slate-600 hover:text-blue-600 underline">Original</button>
                        {h.normalised_s3_url && (
                          <button
                            onClick={() => downloadUrl(h.id, 'normalised')}
                            className="text-xs text-slate-600 hover:text-blue-600 underline">Normalised</button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </AdminLayout>
  )
}

// ─── Report viewer ───────────────────────────────────────────────────

function ReportView({ report }: { report: Report }) {
  const errors = report.errors || []
  const warnings = report.warnings || []
  const autoC = report.auto_corrections || []
  const cosh = report.cosh_match || {}

  return (
    <div className="px-5 pb-4 bg-slate-50/50 border-t border-slate-100">
      {errors.length > 0 && (
        <Section title={`Errors (${errors.length})`} tone="red">
          <ul className="text-xs space-y-1">
            {errors.slice(0, 50).map((e, i) => (
              <li key={i} className="text-slate-700">
                <span className="font-mono text-slate-500">
                  {e.row != null ? `row ${e.row}` : 'file'}
                  {e.column ? ` · ${e.column}` : ''}:
                </span>{' '}
                {e.message}
              </li>
            ))}
            {errors.length > 50 && (
              <li className="text-slate-400 italic">…and {errors.length - 50} more; full list in the downloaded normalised file.</li>
            )}
          </ul>
        </Section>
      )}

      {warnings.length > 0 && (
        <Section title={`Warnings (${warnings.length})`} tone="amber">
          <ul className="text-xs space-y-1">
            {warnings.slice(0, 50).map((w, i) => (
              <li key={i} className="text-slate-700">
                <span className="font-mono text-slate-500">
                  {w.row != null ? `row ${w.row}` : 'file'}
                  {w.column ? ` · ${w.column}` : ''}:
                </span>{' '}
                {w.message}
              </li>
            ))}
            {warnings.length > 50 && (
              <li className="text-slate-400 italic">…and {warnings.length - 50} more.</li>
            )}
          </ul>
        </Section>
      )}

      {autoC.length > 0 && (
        <Section title={`Auto-corrections (${autoC.length})`} tone="sky">
          <ul className="text-xs space-y-1">
            {autoC.slice(0, 50).map((a, i) => (
              <li key={i} className="text-slate-700">
                <span className="font-mono text-slate-500">
                  row {a.row} · {a.column}:
                </span>{' '}
                <span className="line-through text-slate-400">{String(a.from)}</span>{' → '}
                <span className="text-emerald-700 font-medium">{String(a.to)}</span>
                {a.reason && <span className="text-slate-500"> — {a.reason}</span>}
              </li>
            ))}
            {autoC.length > 50 && (
              <li className="text-slate-400 italic">…and {autoC.length - 50} more.</li>
            )}
          </ul>
        </Section>
      )}

      {Object.keys(cosh).length > 0 && (
        <Section title="Cosh catalog match" tone="slate">
          <div className="space-y-3">
            {Object.entries(cosh).map(([col, items]) => {
              const matched = items.filter(x => x.matched_to).length
              const unmatched = items.length - matched
              return (
                <div key={col}>
                  <div className="text-xs font-medium text-slate-700 mb-1">
                    {col} — {matched} matched · {unmatched} unmatched
                  </div>
                  {unmatched > 0 && (
                    <ul className="text-xs space-y-0.5 pl-3">
                      {items.filter(x => !x.matched_to).slice(0, 20).map((x, i) => (
                        <li key={i} className="text-slate-700">
                          <span className="font-mono text-amber-700">{x.value}</span>
                          {x.suggestions && x.suggestions.length > 0 && (
                            <span className="text-slate-500">
                              {' '}— suggestions: {x.suggestions.join(', ')}
                            </span>
                          )}
                        </li>
                      ))}
                      {unmatched > 20 && (
                        <li className="text-slate-400 italic">…and {unmatched - 20} more.</li>
                      )}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        </Section>
      )}

      {errors.length === 0 && warnings.length === 0 && autoC.length === 0 && Object.keys(cosh).length === 0 && (
        <p className="text-xs text-slate-400 py-3">Clean upload — no issues to report.</p>
      )}
    </div>
  )
}

function Section({ title, tone, children }: { title: string; tone: 'red' | 'amber' | 'sky' | 'slate'; children: React.ReactNode }) {
  const toneClass = {
    red: 'text-red-700 border-red-200',
    amber: 'text-amber-800 border-amber-200',
    sky: 'text-sky-700 border-sky-200',
    slate: 'text-slate-700 border-slate-200',
  }[tone]
  return (
    <div className={`mt-3 border-t ${toneClass} pt-3`}>
      <h4 className={`text-xs font-semibold mb-1.5 ${toneClass.split(' ')[0]}`}>{title}</h4>
      {children}
    </div>
  )
}
