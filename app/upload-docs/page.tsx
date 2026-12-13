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
}

interface ReportIssue {
  row?: number
  field?: string
  rule?: string
  message: string
}

interface AutoCorrection {
  row?: number
  field?: string
  from?: unknown
  to?: unknown
  reason?: string
}

interface CoshUnmatchedValue {
  value: string
  row_count?: number
  rows?: number[]
  suggestions?: string[]
}

interface CoshColumnMatch {
  rows_with_value?: number
  matched?: number
  unmatched?: number
  match_pct?: number
  unmatched_values?: CoshUnmatchedValue[]
}

interface Report {
  summary?: ReportSummary
  errors?: ReportIssue[]
  warnings?: ReportIssue[]
  auto_corrections?: AutoCorrection[]
  cosh_match?: Record<string, CoshColumnMatch>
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
  published_at: string | null
  published_by_user_id: string | null
  summary: ReportSummary
  report: Report
}

// Sentinel used as a history-drawer key for doc types that aren't
// crop-scoped (Label Claim docs span all crops). The drawer's key
// field was originally `historyCrop: string` — we reuse that for
// both crop and sentinel.
const LC_INSECTICIDE_KEY = '__label_claim_insecticide__'
const LC_FUNGICIDE_KEY = '__label_claim_fungicide__'

export default function UploadDocsPage() {
  const [crops, setCrops] = useState<CoshCrop[]>([])
  const [docs, setDocs] = useState<UploadedDoc[]>([])
  const [liDocs, setLiDocs] = useState<UploadedDoc[]>([])
  const [fiDocs, setFiDocs] = useState<UploadedDoc[]>([])
  const [loading, setLoading] = useState(true)

  // Upload form (Crop Health Advisory)
  const [cropId, setCropId] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [lastUploadId, setLastUploadId] = useState<string | null>(null)

  // Upload form (Label Claim · Insecticides) — no crop picker
  const [liFile, setLiFile] = useState<File | null>(null)
  const [liUploading, setLiUploading] = useState(false)
  const [liUploadError, setLiUploadError] = useState('')
  const [liLastUploadId, setLiLastUploadId] = useState<string | null>(null)

  // Upload form (Label Claim · Fungicides) — no crop picker
  const [fiFile, setFiFile] = useState<File | null>(null)
  const [fiUploading, setFiUploading] = useState(false)
  const [fiUploadError, setFiUploadError] = useState('')
  const [fiLastUploadId, setFiLastUploadId] = useState<string | null>(null)

  // Expanded report row + history drawer
  const [expanded, setExpanded] = useState<string | null>(null)
  const [historyCrop, setHistoryCrop] = useState<string | null>(null)
  const [history, setHistory] = useState<UploadedDoc[]>([])

  // Publish-to-CP action per row (shared across list + history drawer).
  const [publishingId, setPublishingId] = useState<string | null>(null)

  async function load() {
    try {
      const [c, d, l, f] = await Promise.all([
        api.get<CoshCrop[]>('/admin/cosh/crops'),
        api.get<UploadedDoc[]>('/admin/upload-docs/crop-health'),
        api.get<UploadedDoc[]>('/admin/upload-docs/label-claim-insecticide'),
        api.get<UploadedDoc[]>('/admin/upload-docs/label-claim-fungicide'),
      ])
      setCrops(c.data)
      setDocs(d.data)
      setLiDocs(l.data)
      setFiDocs(f.data)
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

  async function openLabelClaimInsecticideHistory() {
    setHistoryCrop(LC_INSECTICIDE_KEY); setHistory([])
    const { data } = await api.get<UploadedDoc[]>(
      '/admin/upload-docs/label-claim-insecticide/history',
    )
    setHistory(data)
  }

  async function doUploadLabelClaimInsecticide() {
    if (!liFile) {
      setLiUploadError('Pick an .xlsx file.')
      return
    }
    setLiUploading(true); setLiUploadError('')
    try {
      const fd = new FormData()
      fd.append('file', liFile)
      const { data } = await api.post<UploadedDoc>(
        '/admin/upload-docs/label-claim-insecticide', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      )
      setLiLastUploadId(data.id)
      setExpanded(data.id)
      setLiFile(null)
      const input = document.getElementById('upload-li-xlsx') as HTMLInputElement | null
      if (input) input.value = ''
      await load()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      if (typeof detail === 'string') setLiUploadError(detail)
      else if (detail && typeof detail === 'object' && 'message' in detail) {
        setLiUploadError(String((detail as { message: unknown }).message))
      } else setLiUploadError('Upload failed. Check the console.')
    } finally { setLiUploading(false) }
  }

  async function openLabelClaimFungicideHistory() {
    setHistoryCrop(LC_FUNGICIDE_KEY); setHistory([])
    const { data } = await api.get<UploadedDoc[]>(
      '/admin/upload-docs/label-claim-fungicide/history',
    )
    setHistory(data)
  }

  async function doUploadLabelClaimFungicide() {
    if (!fiFile) {
      setFiUploadError('Pick an .xlsx file.')
      return
    }
    setFiUploading(true); setFiUploadError('')
    try {
      const fd = new FormData()
      fd.append('file', fiFile)
      const { data } = await api.post<UploadedDoc>(
        '/admin/upload-docs/label-claim-fungicide', fd,
        { headers: { 'Content-Type': 'multipart/form-data' } },
      )
      setFiLastUploadId(data.id)
      setExpanded(data.id)
      setFiFile(null)
      const input = document.getElementById('upload-fi-xlsx') as HTMLInputElement | null
      if (input) input.value = ''
      await load()
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      if (typeof detail === 'string') setFiUploadError(detail)
      else if (detail && typeof detail === 'object' && 'message' in detail) {
        setFiUploadError(String((detail as { message: unknown }).message))
      } else setFiUploadError('Upload failed. Check the console.')
    } finally { setFiUploading(false) }
  }

  async function downloadUrl(docId: string, which: 'original' | 'normalised') {
    const { data } = await api.get<{ url: string; filename: string }>(
      `/admin/upload-docs/${docId}/${which}`,
    )
    // S3 URLs are public-read per the module convention — open in a
    // new tab so the browser handles the download natively.
    window.open(data.url, '_blank', 'noopener')
  }

  async function togglePublish(doc: UploadedDoc) {
    setPublishingId(doc.id)
    try {
      const action = doc.published_at ? 'unpublish-from-cp' : 'publish-to-cp'
      await api.post(`/admin/upload-docs/${doc.id}/${action}`)
      await load()
      // If the history drawer is open, refresh it too so the chip
      // updates in place — dispatch based on doc_type.
      if (historyCrop === LC_INSECTICIDE_KEY && doc.doc_type === 'LABEL_CLAIM_INSECTICIDE') {
        await openLabelClaimInsecticideHistory()
      } else if (historyCrop === LC_FUNGICIDE_KEY && doc.doc_type === 'LABEL_CLAIM_FUNGICIDE') {
        await openLabelClaimFungicideHistory()
      } else if (historyCrop && doc.crop_cosh_id === historyCrop) {
        await openHistory(historyCrop)
      }
    } catch (err: unknown) {
      const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail
      const msg = typeof detail === 'string'
        ? detail
        : (detail && typeof detail === 'object' && 'message' in detail)
          ? String((detail as { message: unknown }).message)
          : 'Action failed.'
      alert(msg)
    } finally {
      setPublishingId(null)
    }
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
                    <PublishChip doc={d} />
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
                    onClick={e => { e.stopPropagation(); togglePublish(d) }}
                    disabled={publishingId === d.id}
                    className={`text-xs font-medium px-3 py-1 rounded-md disabled:opacity-50 ${
                      d.published_at
                        ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}>
                    {publishingId === d.id
                      ? '…'
                      : d.published_at ? 'Unpublish' : 'Publish to CP'}
                  </button>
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

      {/* ── Label Claim · Insecticides — upload form ─────────────── */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 mt-8 mb-6">
        <h2 className="text-base font-semibold text-slate-900">Label Claim · Insecticides</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Upload the CIBRC insecticide label-claim xlsx (one master file
          covers every crop). Validation + normalisation runs in one step;
          the old version (if any) moves to history.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-end">
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Excel file (.xlsx)</span>
            <input
              id="upload-li-xlsx"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={e => setLiFile(e.target.files?.[0] || null)}
              className="mt-1 w-full text-sm file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200"
            />
          </label>
          <button
            onClick={doUploadLabelClaimInsecticide}
            disabled={liUploading || !liFile}
            className="shrink-0 h-10 text-sm bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium px-4 rounded-lg">
            {liUploading ? 'Uploading…' : 'Upload'}
          </button>
        </div>
        {liUploadError && (
          <p className="text-xs text-red-600 mt-3">✗ {liUploadError}</p>
        )}
        {liLastUploadId && !liUploadError && !liUploading && (
          <p className="text-xs text-emerald-700 mt-3">
            ✓ Uploaded. Expand the row below to see the report.
          </p>
        )}
      </div>

      {/* ── Label Claim · Insecticides — current document ────────── */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden mb-6">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-slate-800">Current Label Claim · Insecticides document</h2>
        </div>
        {loading ? (
          <p className="text-center py-12 text-slate-400 text-sm">Loading…</p>
        ) : liDocs.length === 0 ? (
          <p className="text-center py-12 text-slate-400 text-sm">No document yet. Upload one above.</p>
        ) : liDocs.map(d => {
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
                    <span className="text-sm font-medium text-slate-900">Insecticides</span>
                    <span className="text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded">v{d.version}</span>
                    <PublishChip doc={d} />
                    <span className="text-xs text-slate-500">{d.original_filename}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs text-slate-500">
                    <span>{new Date(d.uploaded_at).toLocaleString()}</span>
                    <span>·</span>
                    <span>{s.row_count ?? 0} rows</span>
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
                    onClick={e => { e.stopPropagation(); togglePublish(d) }}
                    disabled={publishingId === d.id}
                    className={`text-xs font-medium px-3 py-1 rounded-md disabled:opacity-50 ${
                      d.published_at
                        ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}>
                    {publishingId === d.id
                      ? '…'
                      : d.published_at ? 'Unpublish' : 'Publish to CP'}
                  </button>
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
                    onClick={e => { e.stopPropagation(); openLabelClaimInsecticideHistory() }}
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

      {/* ── Label Claim · Fungicides — upload form ──────────────── */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 mt-8 mb-6">
        <h2 className="text-base font-semibold text-slate-900">Label Claim · Fungicides</h2>
        <p className="text-xs text-slate-500 mt-0.5 mb-4">
          Upload the CIBRC fungicide label-claim xlsx (one master file
          covers every crop). Validation + normalisation runs in one step;
          the old version (if any) moves to history.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3 items-end">
          <label className="block">
            <span className="text-xs font-medium text-slate-700">Excel file (.xlsx)</span>
            <input
              id="upload-fi-xlsx"
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={e => setFiFile(e.target.files?.[0] || null)}
              className="mt-1 w-full text-sm file:mr-3 file:py-2 file:px-3 file:rounded-md file:border-0 file:bg-slate-100 file:text-slate-700 hover:file:bg-slate-200"
            />
          </label>
          <button
            onClick={doUploadLabelClaimFungicide}
            disabled={fiUploading || !fiFile}
            className="shrink-0 h-10 text-sm bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium px-4 rounded-lg">
            {fiUploading ? 'Uploading…' : 'Upload'}
          </button>
        </div>
        {fiUploadError && (
          <p className="text-xs text-red-600 mt-3">✗ {fiUploadError}</p>
        )}
        {fiLastUploadId && !fiUploadError && !fiUploading && (
          <p className="text-xs text-emerald-700 mt-3">
            ✓ Uploaded. Expand the row below to see the report.
          </p>
        )}
      </div>

      {/* ── Label Claim · Fungicides — current document ─────────── */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden mb-6">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-slate-800">Current Label Claim · Fungicides document</h2>
        </div>
        {loading ? (
          <p className="text-center py-12 text-slate-400 text-sm">Loading…</p>
        ) : fiDocs.length === 0 ? (
          <p className="text-center py-12 text-slate-400 text-sm">No document yet. Upload one above.</p>
        ) : fiDocs.map(d => {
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
                    <span className="text-sm font-medium text-slate-900">Fungicides</span>
                    <span className="text-xs text-slate-500 bg-slate-100 px-2 py-0.5 rounded">v{d.version}</span>
                    <PublishChip doc={d} />
                    <span className="text-xs text-slate-500">{d.original_filename}</span>
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs text-slate-500">
                    <span>{new Date(d.uploaded_at).toLocaleString()}</span>
                    <span>·</span>
                    <span>{s.row_count ?? 0} rows</span>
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
                    onClick={e => { e.stopPropagation(); togglePublish(d) }}
                    disabled={publishingId === d.id}
                    className={`text-xs font-medium px-3 py-1 rounded-md disabled:opacity-50 ${
                      d.published_at
                        ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        : 'bg-emerald-600 text-white hover:bg-emerald-700'
                    }`}>
                    {publishingId === d.id
                      ? '…'
                      : d.published_at ? 'Unpublish' : 'Publish to CP'}
                  </button>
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
                    onClick={e => { e.stopPropagation(); openLabelClaimFungicideHistory() }}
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
                History — {historyCrop === LC_INSECTICIDE_KEY
                  ? 'Label Claim · Insecticides'
                  : historyCrop === LC_FUNGICIDE_KEY
                    ? 'Label Claim · Fungicides'
                    : (cropById.get(historyCrop)?.name_en ?? historyCrop)}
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
                          <PublishChip doc={h} />
                          <span className="text-xs text-slate-500">{h.original_filename}</span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">{new Date(h.uploaded_at).toLocaleString()}</p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        {/* History drawer intentionally omits the
                            Publish/Unpublish toggle — only the
                            latest version per crop is publishable
                            (422 not_current_version from backend
                            would reject SUPERSEDED rows). The chip
                            still renders here so the SA can see
                            which historical version was once live. */}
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
  const errors = Array.isArray(report.errors) ? report.errors : []
  const warnings = Array.isArray(report.warnings) ? report.warnings : []
  const autoC = Array.isArray(report.auto_corrections) ? report.auto_corrections : []
  const cosh = (report.cosh_match && typeof report.cosh_match === 'object') ? report.cosh_match : {}

  return (
    <div className="px-5 pb-4 bg-slate-50/50 border-t border-slate-100">
      {errors.length > 0 && (
        <Section title={`Errors (${errors.length})`} tone="red">
          <IssueList items={errors} cap={50} tailLabel="more; full list in the downloaded normalised file." />
        </Section>
      )}

      {warnings.length > 0 && (
        <Section title={`Warnings (${warnings.length})`} tone="amber">
          <IssueList items={warnings} cap={50} tailLabel="more." />
        </Section>
      )}

      {autoC.length > 0 && (
        <Section title={`Auto-corrections (${autoC.length})`} tone="sky">
          <ul className="text-xs space-y-1">
            {autoC.slice(0, 50).map((a, i) => (
              <li key={i} className="text-slate-700">
                <span className="font-mono text-slate-500">
                  {a.row != null ? `row ${a.row}` : 'file'}
                  {a.field ? ` · ${a.field}` : ''}:
                </span>{' '}
                <span className="line-through text-slate-400">{String(a.from ?? '')}</span>{' → '}
                <span className="text-emerald-700 font-medium">{String(a.to ?? '')}</span>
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
            {Object.entries(cosh).map(([col, summary]) => {
              const s = (summary && typeof summary === 'object') ? summary : {}
              const matched = s.matched ?? 0
              const unmatched = s.unmatched ?? 0
              const pct = s.match_pct ?? 0
              const rowsWith = s.rows_with_value ?? 0
              const unmatchedValues = Array.isArray(s.unmatched_values) ? s.unmatched_values : []
              return (
                <div key={col}>
                  <div className="text-xs font-medium text-slate-700 mb-1">
                    {col} — {matched}/{rowsWith} rows matched
                    <span className="text-slate-500 font-normal">
                      {' '}({pct.toFixed(1)}%){unmatched > 0 && ` · ${unmatched} unmatched`}
                    </span>
                  </div>
                  {unmatchedValues.length > 0 && (
                    <ul className="text-xs space-y-0.5 pl-3">
                      {unmatchedValues.slice(0, 20).map((v, i) => (
                        <li key={i} className="text-slate-700">
                          <span className="font-mono text-amber-700">{v.value}</span>
                          {v.row_count != null && (
                            <span className="text-slate-400"> ×{v.row_count}</span>
                          )}
                          {Array.isArray(v.suggestions) && v.suggestions.length > 0 && (
                            <span className="text-slate-500">
                              {' '}— did you mean: {v.suggestions.join(', ')}?
                            </span>
                          )}
                        </li>
                      ))}
                      {unmatchedValues.length > 20 && (
                        <li className="text-slate-400 italic">…and {unmatchedValues.length - 20} more unique values.</li>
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

function IssueList({ items, cap, tailLabel }: { items: ReportIssue[]; cap: number; tailLabel: string }) {
  return (
    <ul className="text-xs space-y-1">
      {items.slice(0, cap).map((e, i) => (
        <li key={i} className="text-slate-700">
          <span className="font-mono text-slate-500">
            {e.row != null ? `row ${e.row}` : 'file'}
            {e.field ? ` · ${e.field}` : ''}
            {e.rule ? ` [${e.rule}]` : ''}:
          </span>{' '}
          {e.message}
        </li>
      ))}
      {items.length > cap && (
        <li className="text-slate-400 italic">…and {items.length - cap} {tailLabel}</li>
      )}
    </ul>
  )
}

function PublishChip({ doc }: { doc: UploadedDoc }) {
  if (doc.published_at) {
    const when = new Date(doc.published_at).toLocaleDateString()
    return (
      <span
        title={`Published to CP on ${new Date(doc.published_at).toLocaleString()}`}
        className="text-xs px-2 py-0.5 rounded-full font-medium bg-emerald-100 text-emerald-700">
        Published · {when}
      </span>
    )
  }
  return (
    <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-slate-100 text-slate-500">
      Draft
    </span>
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
