import { useRef, useState } from 'react'
import { api, type ImportJob } from './api'
import type { Route } from './App'
import RecordingUploader from './RecordingUploader'
import Review from './Review'
import { Icon, useUI } from './ui'
import { ACTIVE, type useImports } from './useImports'

const STEPS = ['Read handwriting', 'Split and format', 'Review', 'Saved']

function stepOf(status: string): number {
  if (status === 'segmenting' || status === 'formatting') return 1
  if (status === 'review') return 2
  if (status === 'done') return 4
  return 0
}

const STATUS_TEXT: Record<string, string> = {
  pending: 'Starting up',
  rendering: 'Preparing pages',
  ocr: 'Reading handwriting',
  segmenting: 'Splitting into days',
  formatting: 'Formatting entries',
  review: 'Ready for your review',
  review_ocr: 'Some pages could not be read',
  failed: 'Import failed',
  done: 'Saved to journal',
}

function when(iso: string) {
  const d = new Date(iso)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const sameDay = d.toDateString() === new Date().toDateString()
  return sameDay ? `Today at ${time}` : `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} at ${time}`
}

function Stepper({ job }: { job: ImportJob }) {
  const current = stepOf(job.status)
  const total = job.pages.length
  const read = job.pages.filter((p) => p.ocr_status === 'done').length
  const failed = job.status === 'failed' || job.status === 'review_ocr'
  return (
    <ol className="stepper" aria-label="Import progress">
      {STEPS.map((label, i) => {
        const state = i < current ? 'done' : i === current ? (failed ? 'error' : 'active') : 'todo'
        const fill = state === 'done' ? 100 : state === 'active' && i === 0 && total ? (read / total) * 100 : state === 'active' && i === 2 ? 100 : 0
        const waiting = state === 'active' && i !== 2 && !(i === 0 && total && read > 0)
        return (
          <li key={label} className={`step ${state}`} aria-current={state === 'active' ? 'step' : undefined}>
            <span className={`bar ${waiting ? 'wait' : ''}`}>
              <span style={{ width: `${fill}%` }} />
            </span>
            <span className="step-label">
              {state === 'done' && <Icon name="check" size={13} />}
              {label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

function Dropzone({ year, setYear, onFile, busy }: { year: number; setYear: (y: number) => void; onFile: (f?: File) => void; busy: boolean }) {
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="upload">
      <label
        className={`dropzone ${over ? 'over' : ''} ${busy ? 'busy' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          onFile(e.dataTransfer.files[0])
        }}
      >
        <input
          ref={input}
          type="file"
          accept="application/pdf"
          disabled={busy}
          onChange={(e) => {
            onFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <span className="stack" aria-hidden="true"><i /><i /><i /></span>
        <span className="dz-title">{busy ? 'Uploading…' : over ? 'Drop to start importing' : 'Drop a scanned diary PDF here'}</span>
        <span className="dz-sub">{busy ? 'This takes a few seconds' : 'or click to choose a file'}</span>
      </label>
      <label className="year">
        <span>Year of the first entry</span>
        <input type="number" value={year} min={1900} max={2100} onChange={(e) => setYear(+e.target.value)} />
        <small>Diary dates usually leave out the year, so we use this one.</small>
      </label>
    </div>
  )
}

function Row({ job, onOpen, refresh }: { job: ImportJob; onOpen: () => void; refresh: () => void }) {
  const { toast, confirm } = useUI()
  const failedPages = job.pages.filter((p) => p.ocr_status === 'failed').map((p) => p.page_no)
  const total = job.pages.length
  const read = job.pages.filter((p) => p.ocr_status === 'done').length
  return (
    <li className="job">
      <div className="job-top">
        <span className="job-icon"><Icon name="file" size={20} /></span>
        <div className="job-main">
          <b className="job-name">{job.filename}</b>
          <span className="muted">
            {when(job.created_at)}
            {total > 0 && `, ${total} ${total === 1 ? 'page' : 'pages'}`}
          </span>
        </div>
        <span className={`chip ${job.status}`}>{job.status === 'review_ocr' && failedPages.length === 0 ? 'Needs a retry' : (STATUS_TEXT[job.status] ?? job.status)}</span>
        {job.status === 'review' && (
          <button className="btn btn-primary" onClick={onOpen}>Review entries</button>
        )}
        {job.status === 'review_ocr' && (
          <button
            className="btn"
            onClick={() => api.retry(job.id).then(refresh).catch((e) => toast(e.message, 'error'))}
          >
            <Icon name="retry" size={15} /> {failedPages.length ? 'Retry failed pages' : 'Retry'}
          </button>
        )}
        {!ACTIVE.includes(job.status) && (
          <button
            className="icon-btn danger"
            aria-label={`Remove ${job.filename} from imports`}
            title="Remove from imports"
            onClick={async () => {
              const saved = job.status === 'done'
              const ok = await confirm({
                title: 'Remove this import?',
                body: saved
                  ? 'The entries you saved stay in your journal, with their scans. Only this item leaves the list.'
                  : 'The scanned pages and the original PDF for this import are deleted from your vault.',
                action: 'Remove import',
                danger: true,
              })
              if (ok) api.deleteImport(job.id).then(refresh).catch((e) => toast(e.message, 'error'))
            }}
          >
            <Icon name="trash" size={16} />
          </button>
        )}
      </div>
      {job.status !== 'failed' && <Stepper job={job} />}
      {job.status === 'ocr' && total > 0 && <p className="muted job-note">{read} of {total} pages read</p>}
      {job.status === 'review_ocr' && (
        <p className="job-note bad">
          {failedPages.length
            ? `${failedPages.length === 1 ? 'Page' : 'Pages'} ${failedPages.join(', ')} failed. Retry to read just ${failedPages.length === 1 ? 'that page' : 'those pages'}.`
            : `${job.error || 'Processing stopped.'} Your pages are already read, so Retry only repeats the last steps.`}
        </p>
      )}
      {job.status === 'failed' && <p className="job-note bad">{job.error || 'Something went wrong while importing this file.'}</p>}
    </li>
  )
}

export default function ImportPage({ imports, go }: { imports: ReturnType<typeof useImports>; go: (r: Route) => void }) {
  const { toast } = useUI()
  const [year, setYear] = useState(new Date().getFullYear())
  const [busy, setBusy] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [kind, setKind] = useState<'pdf' | 'voice'>('pdf')
  const { jobs, loaded, refresh } = imports

  async function onFile(file?: File) {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      toast('That file is not a PDF. Choose a scanned diary PDF.', 'error')
      return
    }
    setBusy(true)
    try {
      await api.upload(file, year)
      await refresh()
      toast('Upload received. Reading your pages now.')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const open = jobs.find((j) => j.id === openId)
  if (open && (open.status === 'review' || open.status === 'done')) {
    return (
      <Review
        job={open}
        onBack={() => setOpenId(null)}
        onViewJournal={() => go('journal')}
        onDone={() => {
          setOpenId(null)
          refresh()
        }}
      />
    )
  }

  const active = jobs.filter((j) => ACTIVE.includes(j.status)).length
  return (
    <>
      <header className="page-head">
        <div>
          <h1>Import</h1>
          <p className="muted">{kind === 'pdf' ? 'Turn scanned diary pages into dated journal entries.' : 'Attach a voice recording to a day in your journal.'}</p>
        </div>
        <div className="tabs" role="group" aria-label="What to import">
          <button className={kind === 'pdf' ? 'on' : ''} aria-pressed={kind === 'pdf'} onClick={() => setKind('pdf')}>Scanned PDF</button>
          <button className={kind === 'voice' ? 'on' : ''} aria-pressed={kind === 'voice'} onClick={() => setKind('voice')}>Voice note</button>
        </div>
      </header>
      {kind === 'pdf' ? (
        <Dropzone year={year} setYear={setYear} onFile={onFile} busy={busy} />
      ) : (
        <RecordingUploader onDone={() => go('journal')} />
      )}

      <h2 className="section-title">
        Your imports
        {active > 0 && <span className="live"><i /> {active} in progress</span>}
      </h2>
      {loaded && jobs.length === 0 && <p className="muted">Nothing imported yet. Your uploads will appear here and stay after you refresh.</p>}
      <ul className="jobs">
        {jobs.map((j) => (
          <Row key={j.id} job={j} refresh={refresh} onOpen={() => setOpenId(j.id)} />
        ))}
      </ul>
    </>
  )
}
