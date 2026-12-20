import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, ApiError, type Entry, type Recording } from './api'
import type { Route } from './App'
import Md from './Markdown'
import ExportDialog from './ExportDialog'
import MarkdownEditor from './MarkdownEditor'
import RecordingUploader from './RecordingUploader'
import ScanView from './ScanView'
import VoiceNote from './VoiceNote'
import { Icon, useUI } from './ui'

const parse = (d: string) => new Date(`${d}T00:00`)
const wordCount = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0)
const today = () => new Date().toLocaleDateString('sv-SE')
interface Day { date: string; entry?: Entry; notes: Recording[] }
const longDate = (d: string) => parse(d).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })

export default function Journal({ go, calendarSlot }: { go: (r: Route) => void; calendarSlot: HTMLElement | null }) {
  const { toast, confirm } = useUI()
  const [entries, setEntries] = useState<Entry[]>([])
  const [recordings, setRecordings] = useState<Recording[]>([])
  const [attaching, setAttaching] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState<{ date: string; text: string } | null>(null)
  const [original, setOriginal] = useState(() => localStorage.getItem('showOriginal') === '1')
  const [exporting, setExporting] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [calendarMonth, setCalendarMonth] = useState<string | null>(null)
  const [calendarSelection, setCalendarSelection] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)

  async function load(query = q) {
    try {
      const [e, r] = await Promise.all([api.entries(query), api.recordings(query)])
      setEntries(e)
      setRecordings(r)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setLoaded(true)
    }
  }

  useEffect(() => {
    const t = setTimeout(() => load(q), loaded ? 250 : 0)
    return () => clearTimeout(t)
  }, [q])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA'
      if (e.key === '/' && !typing) {
        e.preventDefault()
        search.current?.focus()
      }
      if (e.key === 'Escape' && !typing) {
        setSelecting(false)
        setPicked(new Set())
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  const months = useMemo(() => {
    const byDate = new Map<string, Day>()
    const day = (date: string) => byDate.get(date) ?? byDate.set(date, { date, notes: [] }).get(date)!
    for (const e of entries) day(e.date).entry = e
    for (const r of recordings) day(r.date).notes.push(r)
    const sorted = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date))
    const groups: { key: string; items: Day[] }[] = []
    for (const d of sorted) {
      const k = d.date.slice(0, 7)
      if (groups.at(-1)?.key === k) groups.at(-1)!.items.push(d)
      else groups.push({ key: k, items: [d] })
    }
    return groups
  }, [entries, recordings])
  const dayCount = months.reduce((n, m) => n + m.items.length, 0)

  const minCalendarMonth = months.at(-1)?.key
  const maxCalendarMonth = months[0]?.key
  const requestedCalendarMonth = calendarMonth ?? maxCalendarMonth ?? today().slice(0, 7)
  const visibleCalendarMonth =
    minCalendarMonth && maxCalendarMonth &&
    (requestedCalendarMonth < minCalendarMonth || requestedCalendarMonth > maxCalendarMonth)
      ? maxCalendarMonth
      : requestedCalendarMonth

  const [calendarYear, calendarMonthNumber] = visibleCalendarMonth.split('-').map(Number)
  const firstWeekday = new Date(calendarYear, calendarMonthNumber - 1, 1).getDay()
  const daysInCalendarMonth = new Date(calendarYear, calendarMonthNumber, 0).getDate()
  const calendarEntryDates = new Set([...entries.map((e) => e.date), ...recordings.map((r) => r.date)])
  const calendarEntryCount = [...calendarEntryDates].filter((d) => d.startsWith(visibleCalendarMonth)).length

  function moveCalendarMonth(amount: number) {
    const date = parse(`${visibleCalendarMonth}-01`)
    date.setMonth(date.getMonth() + amount)
    setCalendarMonth(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`)
  }

  function jumpToEntry(date: string) {
    setCalendarSelection(date)
    const entry = document.getElementById(`entry-${date}`)
    entry?.focus({ preventScroll: true })
    entry?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function toggleOriginal(on: boolean) {
    setOriginal(on)
    localStorage.setItem('showOriginal', on ? '1' : '0')
  }

  function stopSelecting() {
    setSelecting(false)
    setPicked(new Set())
  }

  function toggle(date: string) {
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(date)) n.delete(date)
      else n.add(date)
      return n
    })
  }

  async function save(date: string) {
    setSaving(true)
    try {
      await api.saveEntry(date, draft)
      setEditing(null)
      toast('Entry saved')
      await load()
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setSaving(false)
    }
  }

  async function create() {
    if (!creating) return
    setSaving(true)
    try {
      await api.createEntry(creating.date, creating.text)
      toast(`Saved the entry for ${longDate(creating.date)}`)
      setCreating(null)
      await load()
    } catch (e) {
      toast(e instanceof ApiError && e.status === 409 ? 'You already have an entry for that day. Edit it instead.' : (e as Error).message, 'error')
    } finally {
      setSaving(false)
    }
  }

  async function removeMany(dates: string[]) {
    const one = dates.length === 1
    const ok = await confirm({
      title: one ? `Delete the entry for ${longDate(dates[0])}?` : `Delete ${dates.length} entries?`,
      body: 'They move to the trash folder inside your vault, so you can still recover them from there.',
      action: one ? 'Delete entry' : `Delete ${dates.length} entries`,
      danger: true,
    })
    if (!ok) return
    try {
      const { deleted } = await api.deleteEntries(dates)
      toast(`${deleted} ${deleted === 1 ? 'entry' : 'entries'} deleted`)
      stopSelecting()
      await load()
    } catch (err) {
      toast((err as Error).message, 'error')
    }
  }

  const existing = creating && entries.some((e) => e.date === creating.date)
  let index = 0
  return (
    <>
      <header className="page-head sticky">
        <div>
          <h1>Journal</h1>
          {loaded && (
            <p className="muted">
              {`${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`}
              {recordings.length > 0 && `, ${recordings.length} voice ${recordings.length === 1 ? 'note' : 'notes'}`}
              {q.trim() && ' match'}
            </p>
          )}
        </div>
        <div className="head-tools">
          <div className="search">
            <Icon name="search" size={16} />
            <input
              ref={search}
              type="search"
              placeholder="Search your entries"
              aria-label="Search your entries"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {q ? (
              <button className="icon-btn" aria-label="Clear search" onClick={() => setQ('')}>
                <Icon name="x" size={14} />
              </button>
            ) : (
              <kbd aria-hidden="true">/</kbd>
            )}
          </div>
          <button className="btn" onClick={() => setExporting(true)}>
            <Icon name="download" size={16} /> Export
          </button>
          <button className="btn" onClick={() => setAttaching(today())} disabled={!!attaching}>
            <Icon name="mic" size={16} /> Voice note
          </button>
          <button className="btn btn-primary" onClick={() => setCreating({ date: today(), text: '' })} disabled={!!creating}>
            <Icon name="plus" size={16} /> New entry
          </button>
        </div>
        <div className="subtools">
          <label className="switch">
            <input type="checkbox" role="switch" checked={original} onChange={(e) => toggleOriginal(e.target.checked)} />
            <span className="track" aria-hidden="true" />
            Show original
          </label>
          <button className={`btn btn-quiet btn-sm ${selecting ? 'on' : ''}`} aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
            {selecting ? 'Done selecting' : 'Select'}
          </button>
        </div>
      </header>

      {exporting && <ExportDialog onClose={() => setExporting(false)} />}

      {attaching && (
        <section className="composer" aria-label="New voice note">
          <RecordingUploader
            initialDate={attaching}
            onCancel={() => setAttaching(null)}
            onDone={(date) => {
              setAttaching(null)
              load().then(() => setTimeout(() => jumpToEntry(date), 50))
            }}
          />
        </section>
      )}

      {creating && (
        <section className="composer" aria-label="New entry">
          <div className="composer-head">
            <label className={`date-field ${existing ? 'bad' : ''}`}>
              <span className="sr-only">Entry date</span>
              <input type="date" value={creating.date} onChange={(e) => setCreating({ ...creating, date: e.target.value })} />
            </label>
            {existing ? (
              <span className="bad">You already have an entry for this day.</span>
            ) : (
              <span className="muted">{creating.date ? parse(creating.date).toLocaleDateString(undefined, { weekday: 'long' }) : 'Pick a date'}</span>
            )}
          </div>
          <MarkdownEditor
            autoFocus
            value={creating.text}
            label="New entry text"
            onChange={(text) => setCreating({ ...creating, text })}
            onSubmit={create}
            onCancel={() => setCreating(null)}
            footer={
              <div className="sheet-bar">
                <span className="muted">{wordCount(creating.text)} words</span>
                <span className="spacer" />
                <button className="btn btn-quiet" onClick={() => setCreating(null)}>Cancel</button>
                <button className="btn btn-primary" disabled={saving || !creating.date || !creating.text.trim() || !!existing} onClick={create}>
                  {saving ? 'Saving…' : 'Save entry'}
                </button>
              </div>
            }
          />
        </section>
      )}

      {calendarSlot && loaded && dayCount > 0 && createPortal(
        <section className="calendar" aria-label="Journal calendar">
          <div className="calendar-head">
            <div>
              <h2 className="calendar-title">
                {parse(`${visibleCalendarMonth}-01`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </h2>
              <p className="calendar-hint">Select a marked day to jump to it.</p>
            </div>
            <div className="calendar-nav">
              <button
                className="icon-btn"
                aria-label="Previous month"
                disabled={!minCalendarMonth || visibleCalendarMonth <= minCalendarMonth}
                onClick={() => moveCalendarMonth(-1)}
              >
                <Icon name="left" size={16} />
              </button>
              <button
                className="icon-btn"
                aria-label="Next month"
                disabled={!maxCalendarMonth || visibleCalendarMonth >= maxCalendarMonth}
                onClick={() => moveCalendarMonth(1)}
              >
                <Icon name="right" size={16} />
              </button>
            </div>
          </div>
          <div className="calendar-weekdays" aria-hidden="true">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="calendar-days">
            {Array.from({ length: firstWeekday }, (_, i) => <span key={`blank-${i}`} aria-hidden="true" />)}
            {Array.from({ length: daysInCalendarMonth }, (_, i) => {
              const day = i + 1
              const date = `${visibleCalendarMonth}-${String(day).padStart(2, '0')}`
              const hasEntry = calendarEntryDates.has(date)
              const label = parse(date).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
              return (
                <button
                  key={date}
                  className={`calendar-day ${hasEntry ? 'has-entry' : ''} ${calendarSelection === date ? 'selected' : ''}`}
                  disabled={!hasEntry}
                  aria-label={`${label}${hasEntry ? ', entry' : ', no entry'}`}
                  aria-pressed={calendarSelection === date}
                  onClick={() => jumpToEntry(date)}
                >
                  <span>{day}</span>
                  {hasEntry && <span className="calendar-dot" aria-hidden="true" />}
                </button>
              )
            })}
          </div>
          <p className="calendar-count">{calendarEntryCount} {calendarEntryCount === 1 ? 'day' : 'days'} with entries this month</p>
        </section>,
        calendarSlot,
      )}

      {!loaded && (
        <div className="timeline" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div className="entry" key={i}>
              <div className="gutter">
                <div className="skeleton" style={{ width: 44, height: 40 }} />
              </div>
              <div className="sheet skeleton-sheet" />
            </div>
          ))}
        </div>
      )}

      {loaded && dayCount === 0 && !creating && !attaching && (
        <div className="empty">
          <div className="empty-sheet" aria-hidden="true" />
          {q.trim() ? (
            <>
              <h2>No entries match “{q.trim()}”</h2>
              <p>Try a different word, or clear the search to see everything.</p>
              <button className="btn" onClick={() => setQ('')}>Clear search</button>
            </>
          ) : (
            <>
              <h2>Your journal is empty</h2>
              <p>Write your first entry, or import a scanned diary PDF and each day becomes its own entry.</p>
              <div className="row-actions">
                <button className="btn btn-primary" onClick={() => setCreating({ date: today(), text: '' })}>
                  <Icon name="plus" size={16} /> Write an entry
                </button>
                <button className="btn" onClick={() => go('import')}>
                  <Icon name="import" size={16} /> Import a PDF
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="timeline">
        {months.map((m) => (
          <section key={m.key} aria-labelledby={`m-${m.key}`}>
            <h2 className="month" id={`m-${m.key}`}>
              {parse(`${m.key}-01`).toLocaleDateString(undefined, { month: 'long' })}
              <span>{m.key.slice(0, 4)}</span>
            </h2>
            {m.items.map(({ date, entry: e, notes }) => {
              const i = index++
              const isEditing = !!e && editing === date
              const isPicked = picked.has(date)
              const d = parse(date)
              return (
                <article
                  id={`entry-${date}`}
                  tabIndex={-1}
                  aria-label={`Journal day ${date}`}
                  className={`entry ${original && e ? 'split' : ''} ${isPicked ? 'picked' : ''} ${calendarSelection === date ? 'calendar-selected' : ''}`}
                  key={date}
                  style={{ ['--i' as string]: Math.min(i, 8) }}
                >
                  <div className="gutter">
                    {selecting && e && (
                      <input type="checkbox" className="pick" checked={isPicked} aria-label={`Select entry for ${date}`} onChange={() => toggle(date)} />
                    )}
                    <time dateTime={date}>
                      <span className="day">{d.getDate()}</span>
                      <span className="dow">{d.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                    </time>
                    {e?.source === 'scan' && e.pages[0] && <span className="src">page {e.pages[0]}</span>}
                    {e?.source === 'manual' && <span className="src">written</span>}
                    {!e && <span className="src">voice only</span>}
                  </div>
                  {original && e && <ScanView entry={e} />}
                  <div className="day-body">
                    {e && isEditing ? (
                      <MarkdownEditor
                        autoFocus
                        value={draft}
                        label={`Edit entry for ${date}`}
                        onChange={setDraft}
                        onSubmit={() => save(date)}
                        onCancel={() => setEditing(null)}
                        footer={
                          <div className="sheet-bar">
                            <span className="muted">{wordCount(draft)} words</span>
                            <span className="spacer" />
                            <button className="btn btn-quiet" onClick={() => setEditing(null)}>Cancel</button>
                            <button className="btn btn-primary" disabled={saving || draft === e.text} onClick={() => save(date)}>
                              {saving ? 'Saving…' : 'Save changes'}
                            </button>
                          </div>
                        }
                      />
                    ) : e ? (
                      <div className="sheet" onClick={selecting ? () => toggle(date) : undefined}>
                        <Md text={e.text} q={q} className="ink" />
                        {!selecting && (
                          <div className="sheet-actions">
                            <button
                              className="icon-btn"
                              aria-label={`Edit entry for ${date}`}
                              onClick={() => {
                                setEditing(date)
                                setDraft(e.text)
                              }}
                            >
                              <Icon name="edit" size={16} />
                            </button>
                            <button className="icon-btn danger" aria-label={`Delete entry for ${date}`} onClick={() => removeMany([date])}>
                              <Icon name="trash" size={16} />
                            </button>
                          </div>
                        )}
                      </div>
                    ) : null}
                    {notes.length > 0 && (
                      <div className="voice-list">
                        {notes.map((r) => (
                          <VoiceNote
                            key={r.id}
                            rec={r}
                            q={q}
                            onChange={(next) => setRecordings((all) => all.map((x) => (x.id === next.id ? next : x)))}
                            onRemoved={() => setRecordings((all) => all.filter((x) => x.id !== r.id))}
                          />
                        ))}
                      </div>
                    )}
                    {!selecting && (!e || notes.length === 0) && !isEditing && (
                      <div className="day-add">
                        {!e && (
                          <button className="btn btn-quiet btn-sm" onClick={() => { setCreating({ date, text: '' }); scrollTo({ top: 0, behavior: 'smooth' }) }}>
                            <Icon name="pen" size={14} /> Write an entry for this day
                          </button>
                        )}
                        {notes.length === 0 && (
                          <button className="btn btn-quiet btn-sm" onClick={() => { setAttaching(date); scrollTo({ top: 0, behavior: 'smooth' }) }}>
                            <Icon name="mic" size={14} /> Add a voice note
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              )
            })}
          </section>
        ))}
      </div>

      {selecting && (
        <div className="savebar">
          <div className="savebar-text">
            <b>{picked.size} selected</b>
            <span className="muted">Click entries to select them.</span>
          </div>
          <div className="row-actions">
            <button className="btn btn-quiet" onClick={() => setPicked(new Set(entries.map((e) => e.date)))}>Select all</button>
            <button className="btn btn-quiet" disabled={picked.size === 0} onClick={() => setPicked(new Set())}>Clear</button>
            <button className="btn btn-danger" disabled={picked.size === 0} onClick={() => removeMany([...picked])}>
              <Icon name="trash" size={15} /> Delete {picked.size || ''}
            </button>
          </div>
        </div>
      )}
    </>
  )
}
