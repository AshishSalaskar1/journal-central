import { useEffect, useMemo, useState } from 'react'
import { api, type CommitResult, type Draft, type ImportJob } from './api'
import Md from './Markdown'
import MarkdownEditor from './MarkdownEditor'
import { Icon, useUI } from './ui'

const FLAG_TEXT: Record<string, string> = {
  illegible: 'Handwriting unclear',
  no_date: 'No date found',
  invalid_date: 'Check the date',
  duplicate_in_import: 'Same date appears twice',
}
const flagText = (f: string) => FLAG_TEXT[f] ?? f.replace(/_/g, ' ')

const OPTIONS: { value: 'skip' | 'overwrite' | 'append'; label: string; hint: string }[] = [
  { value: 'skip', label: 'Keep existing', hint: 'Do not save this entry' },
  { value: 'overwrite', label: 'Replace', hint: 'Use this text instead' },
  { value: 'append', label: 'Add below', hint: 'Put this after the existing text' },
]

function Viewer({ job, pageNo, setPageNo }: { job: ImportJob; pageNo: number; setPageNo: (n: number) => void }) {
  const [zoom, setZoom] = useState(false)
  const [loadedId, setLoadedId] = useState<number | null>(null)
  const page = job.pages.find((p) => p.page_no === pageNo)
  const loaded = !!page && loadedId === page.id
  const last = job.pages.length
  return (
    <aside className="viewer" aria-label="Scanned page">
      <div className="viewer-bar">
        <button className="icon-btn" aria-label="Previous page" disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)}>
          <Icon name="left" size={16} />
        </button>
        <span className="viewer-title">Page {pageNo} of {last}</span>
        <button className="icon-btn" aria-label="Next page" disabled={pageNo >= last} onClick={() => setPageNo(pageNo + 1)}>
          <Icon name="right" size={16} />
        </button>
        <span className="spacer" />
        <button className={`icon-btn ${zoom ? 'on' : ''}`} aria-pressed={zoom} aria-label="Zoom in" onClick={() => setZoom(!zoom)}>
          <Icon name="zoom" size={16} />
        </button>
      </div>
      <div className={`viewer-scroll ${zoom ? 'zoomed' : ''}`}>
        {page && (
          <>
            {!loaded && <div className="skeleton viewer-skel" />}
            <img
              key={page.id}
              src={api.pageImage(page.id)}
              alt={`Scan of page ${pageNo}`}
              className={loaded ? 'ready' : ''}
              onLoad={() => setLoadedId(page.id)}
              onClick={() => setZoom(!zoom)}
            />
          </>
        )}
      </div>
    </aside>
  )
}

function DraftSheet({
  d,
  job,
  active,
  onFocus,
  patch,
  remove,
  index,
}: {
  d: Draft
  job: ImportJob
  active: boolean
  onFocus: () => void
  patch: (d: Draft, p: Parameters<typeof api.patchDraft>[1]) => void
  remove: (d: Draft) => void
  index: number
}) {
  const [text, setText] = useState(d.text)
  const flags = d.flags.split(',').filter(Boolean)
  const needsChoice = d.conflict || flags.includes('duplicate_in_import')
  const skipped = !needsChoice && d.resolution === 'skip'
  const missingDate = !d.date && !skipped
  return (
    <article
      className={`draft ${active ? 'active' : ''} ${skipped ? 'skipped' : ''}`}
      style={{ ['--i' as string]: Math.min(index, 8) }}
      onFocusCapture={onFocus}
      onMouseEnter={onFocus}
    >
      <div className="draft-head">
        <label className={`date-field ${missingDate ? 'bad' : ''}`}>
          <span className="sr-only">Entry date</span>
          <input type="date" value={d.date ?? ''} onChange={(e) => patch(d, { date: e.target.value })} />
        </label>
        {d.date_raw && <span className="muted">written as “{d.date_raw}”</span>}
        <span className="spacer" />
        {d.start_page && job.pages.some((p) => p.page_no === d.start_page) && (
          <button className="btn btn-quiet btn-sm" onClick={onFocus}>Page {d.start_page}</button>
        )}
        <button className="icon-btn danger" aria-label="Remove this entry" onClick={() => remove(d)}>
          <Icon name="trash" size={16} />
        </button>
      </div>

      {flags.length > 0 && (
        <div className="flags">
          {flags.map((f) => (
            <span key={f} className="flag"><Icon name="alert" size={13} />{flagText(f)}</span>
          ))}
        </div>
      )}

      {skipped ? (
        <div className="sheet compact">
          <Md text={text} className="ink" />
        </div>
      ) : (
        <MarkdownEditor
          compact
          value={text}
          label="Entry text"
          onChange={setText}
          onBlur={() => text !== d.text && patch(d, { text })}
        />
      )}

      {needsChoice && (
        <fieldset className="choice">
          <legend>
            {d.conflict ? 'You already have an entry for this date.' : 'Another entry in this import has the same date.'} What should happen?
          </legend>
          <div className="segments">
            {OPTIONS.map((o) => (
              <label key={o.value} className={d.resolution === o.value ? 'on' : ''} title={o.hint}>
                <input type="radio" name={`res-${d.id}`} checked={d.resolution === o.value} onChange={() => patch(d, { resolution: o.value })} />
                {o.label}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {!needsChoice && (
        <div className="draft-foot">
          {skipped ? (
            <>
              <span className="muted">This entry will not be saved.</span>
              <button className="btn btn-quiet btn-sm" onClick={() => patch(d, { resolution: null })}>Include it again</button>
            </>
          ) : (
            <button className="btn btn-quiet btn-sm" onClick={() => patch(d, { resolution: 'skip' })}>Skip this entry</button>
          )}
        </div>
      )}
    </article>
  )
}

export default function Review({
  job,
  onDone,
  onBack,
  onViewJournal,
}: {
  job: ImportJob
  onDone: () => void
  onBack: () => void
  onViewJournal: () => void
}) {
  const { toast, confirm } = useUI()
  const [drafts, setDrafts] = useState<Draft[] | null>(null)
  const [result, setResult] = useState<CommitResult | null>(null)
  const [saving, setSaving] = useState(false)
  const [pageNo, setPageNo] = useState(1)
  const [activeId, setActiveId] = useState<number | null>(null)

  useEffect(() => {
    api.drafts(job.id).then((d) => {
      setDrafts(d)
      setPageNo(d[0]?.start_page ?? 1)
    }).catch((e) => toast(e.message, 'error'))
  }, [job.id])

  async function patch(d: Draft, p: Parameters<typeof api.patchDraft>[1]) {
    try {
      await api.patchDraft(d.id, p)
      // Patching one draft can change conflict flags on others, so refetch.
      setDrafts(await api.drafts(job.id))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  async function remove(d: Draft) {
    const ok = await confirm({
      title: 'Remove this entry?',
      body: 'It will not be saved to your journal. The scan is not affected.',
      action: 'Remove entry',
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteDraft(d.id)
      setDrafts(await api.drafts(job.id))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  async function commit() {
    setSaving(true)
    try {
      setResult(await api.commit(job.id))
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setSaving(false)
    }
  }

  const stats = useMemo(() => {
    const list = drafts ?? []
    const skipped = list.filter((d) => d.resolution === 'skip').length
    const missing = list.filter((d) => !d.date && d.resolution !== 'skip').length
    const conflicts = list.filter((d) => d.conflict && d.resolution !== 'skip').length
    return { total: list.length, saving: list.length - skipped, skipped, missing, conflicts }
  }, [drafts])

  if (result) {
    const rows: [string, string[]][] = [
      ['Added', result.created],
      ['Replaced', result.overwritten],
      ['Added to existing', result.appended],
      ['Skipped', result.skipped],
    ]
    return (
      <div className="finish">
        <svg className="finish-check" viewBox="0 0 52 52" aria-hidden="true">
          <circle cx="26" cy="26" r="24" />
          <path d="m15 27 8 8 15-17" />
        </svg>
        <h1>Import saved</h1>
        <p className="muted">{result.created.length + result.overwritten.length + result.appended.length} entries are now in your journal.</p>
        <dl className="finish-list">
          {rows.filter(([, v]) => v.length).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v.length} {v.length === 1 ? 'entry' : 'entries'}: {v.join(', ')}</dd>
            </div>
          ))}
        </dl>
        <div className="row-actions">
          <button className="btn btn-primary" onClick={onViewJournal}>Open journal</button>
          <button className="btn" onClick={onDone}>Import another PDF</button>
        </div>
      </div>
    )
  }

  const blocked = stats.missing > 0
  return (
    <div className="reviewing">
      <button className="btn btn-quiet back" onClick={onBack}>
        <Icon name="left" size={15} /> All imports
      </button>
      <header className="page-head">
        <div>
          <h1>Review entries</h1>
          <p className="muted">
            {job.filename}
            {drafts && `: ${drafts.length} ${drafts.length === 1 ? 'entry' : 'entries'} found`}
          </p>
        </div>
      </header>

      <div className="review-grid">
        <div className="drafts">
          {drafts === null &&
            [0, 1, 2].map((i) => <div key={i} className="skeleton draft-skel" />)}
          {drafts?.length === 0 && <p className="muted">No entries were found in this PDF.</p>}
          {drafts?.map((d, i) => (
            <DraftSheet
              key={d.id}
              d={d}
              job={job}
              index={i}
              active={activeId === d.id}
              onFocus={() => {
                setActiveId(d.id)
                if (d.start_page) setPageNo(d.start_page)
              }}
              patch={patch}
              remove={remove}
            />
          ))}
        </div>
        <Viewer job={job} pageNo={pageNo} setPageNo={setPageNo} />
      </div>

      <div className="savebar">
        <div className="savebar-text">
          <b>
            Saving {stats.saving} of {stats.total} {stats.total === 1 ? 'entry' : 'entries'}
          </b>
          <span className={blocked ? 'bad' : 'muted'}>
            {blocked
              ? `${stats.missing} ${stats.missing === 1 ? 'entry needs' : 'entries need'} a date or must be skipped.`
              : stats.conflicts > 0
                ? `${stats.conflicts} will change ${stats.conflicts === 1 ? 'an entry' : 'entries'} you already have.`
                : stats.skipped > 0
                  ? `${stats.skipped} skipped.`
                  : 'Everything looks ready.'}
          </span>
        </div>
        <button className="btn btn-primary btn-lg" disabled={blocked || saving || stats.total === 0} onClick={commit}>
          {saving ? 'Saving…' : 'Save to journal'}
        </button>
      </div>
    </div>
  )
}
