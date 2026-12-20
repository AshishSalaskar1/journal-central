export interface Page { id: number; page_no: number; ocr_status: string; ocr_error: string | null; ocr_text: string | null }
export interface ImportJob { id: number; filename: string; year_hint: number; status: string; error: string | null; created_at: string; pages: Page[] }
export interface Draft { id: number; position: number; date: string | null; date_raw: string | null; text: string; start_page: number | null; confidence: number | null; flags: string; conflict: boolean; resolution: string | null }
export interface Entry {
  date: string
  text: string
  source: 'manual' | 'scan'
  import_name: string | null
  scan_dir: string | null
  scan_pages: number
  pages: number[]
  updated_at: string | null
}
export interface Recording {
  id: string
  date: string
  title: string
  filename: string
  content_type: string
  size: number
  created: string
  transcript: string | null
  has_raw: boolean
  transcript_source: 'ai' | 'upload' | null
}
export interface RecentVault { path: string; name: string; exists: boolean }
export interface VaultInfo { open: boolean; path: string | null; name: string | null; entries: number; recent: RecentVault[]; legacy_available: boolean; home: string }
export interface DirList { path: string; parent: string | null; is_vault: boolean; dirs: { name: string; path: string; is_vault: boolean }[] }

export class ApiError extends Error {
  status: number
  detail?: string
  constructor(message: string, status: number, detail?: string) {
    super(message)
    this.status = status
    this.detail = detail
  }
}
export interface CommitResult { created: string[]; overwritten: string[]; appended: string[]; skipped: string[] }

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch('/api' + url, init)
  if (!r.ok) {
    const body = await r.json().catch(() => null)
    const detail = typeof body?.detail === 'string' ? body.detail : undefined
    throw new ApiError(detail ?? `Request failed (${r.status})`, r.status, detail)
  }
  return r.status === 204 ? (undefined as T) : r.json()
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

export const api = {
  vault: () => req<VaultInfo>('/vault'),
  openVault: (path: string, create = false, migrateLegacy = false) =>
    req<VaultInfo>('/vault/open', json('POST', { path, create, migrate_legacy: migrateLegacy })),
  listDir: (path?: string) => req<DirList>(`/fs/list${path ? `?path=${encodeURIComponent(path)}` : ''}`),
  makeDir: (path: string) => req<{ path: string }>('/fs/mkdir', json('POST', { path })),
  vaultFile: (path: string) => `/api/vault/file?path=${encodeURIComponent(path)}`,
  deleteImport: (id: number) => req<void>(`/imports/${id}`, { method: 'DELETE' }),
  createEntry: (date: string, text: string) => req<Entry>('/entries', json('POST', { date, text })),
  deleteEntries: (dates: string[]) => req<{ deleted: number }>('/entries/delete', json('POST', { dates })),
  upload: (file: File, year: number) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('year_hint', String(year))
    return req<ImportJob>('/imports', { method: 'POST', body: fd })
  },
  listImports: () => req<ImportJob[]>('/imports'),
  getImport: (id: number) => req<ImportJob>(`/imports/${id}`),
  retry: (id: number) => req<ImportJob>(`/imports/${id}/retry`, { method: 'POST' }),
  drafts: (id: number) => req<Draft[]>(`/imports/${id}/drafts`),
  patchDraft: (id: number, patch: Partial<Pick<Draft, 'date' | 'text' | 'resolution'>>) =>
    req<Draft>(`/drafts/${id}`, json('PATCH', patch)),
  deleteDraft: (id: number) => req<void>(`/drafts/${id}`, { method: 'DELETE' }),
  commit: (id: number) => req<CommitResult>(`/imports/${id}/commit`, { method: 'POST' }),
  entries: (q = '') => req<Entry[]>(`/entries${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  saveEntry: (date: string, text: string) => req<Entry>(`/entries/${date}`, json('PUT', { text })),
  deleteEntry: (date: string) => req<void>(`/entries/${date}`, { method: 'DELETE' }),
  format: (text: string) => req<{ text: string }>('/format', json('POST', { text })),
  exportJournal: async (p: { format: 'pdf' | 'pdf_side' | 'html'; from?: string; to?: string; scans: boolean }) => {
    const qs = new URLSearchParams({ format: p.format, scans: String(p.scans) })
    if (p.from) qs.set('from_', p.from)
    if (p.to) qs.set('to', p.to)
    const r = await fetch(`/api/export?${qs}`)
    if (!r.ok) {
      const body = await r.json().catch(() => null)
      throw new ApiError(typeof body?.detail === 'string' ? body.detail : `Export failed (${r.status})`, r.status)
    }
    const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? 'journal'
    return { blob: await r.blob(), name }
  },
  recordings: (q = '') => req<Recording[]>(`/recordings${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  uploadRecording: (file: File, date: string, title: string, transcript?: File | null) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('date', date)
    if (title.trim()) fd.append('title', title.trim())
    if (transcript) fd.append('transcript', transcript)
    return req<Recording>('/recordings', { method: 'POST', body: fd })
  },
  deleteRecording: (id: string) => req<void>(`/recordings/${id}`, { method: 'DELETE' }),
  recordingAudio: (id: string, download = false) => `/api/recordings/${id}/audio${download ? '?download=true' : ''}`,
  uploadTranscript: (id: string, file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return req<Recording>(`/recordings/${id}/transcript/upload`, { method: 'POST', body: fd })
  },
  makeTranscript: (id: string) => req<Recording>(`/recordings/${id}/transcript`, { method: 'POST' }),
  deleteTranscript: (id: string) => req<Recording>(`/recordings/${id}/transcript`, { method: 'DELETE' }),
  pageImage: (pageId: number) => `/api/pages/${pageId}/image`,
}
