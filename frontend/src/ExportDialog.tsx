import { useEffect, useMemo, useRef, useState } from 'react'
import { api, type Entry } from './api'
import { Icon, useUI } from './ui'

type Format = 'pdf' | 'pdf_side' | 'html'

const FORMATS: { value: Format; title: string; body: string }[] = [
  { value: 'pdf', title: 'PDF, text only', body: 'Clean pages with your entries, oldest first.' },
  { value: 'pdf_side', title: 'PDF with originals', body: 'One page per entry: your text on the left, the scanned page on the right.' },
  { value: 'html', title: 'Web page', body: 'One HTML file that looks like your journal. Opens in any browser, no app needed.' },
]

const iso = (d: Date) => d.toLocaleDateString('sv-SE')

export default function ExportDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useUI()
  const ref = useRef<HTMLDialogElement>(null)
  const [all, setAll] = useState<Entry[] | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [format, setFormat] = useState<Format>('pdf')
  const [scans, setScans] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    ref.current?.showModal()
    api.entries().then((list) => {
      setAll(list)
      const dates = list.map((e) => e.date).sort()
      setFrom(dates[0] ?? '')
      setTo(dates.at(-1) ?? '')
    }).catch((e) => toast(e.message, 'error'))
  }, [toast])

  const inRange = useMemo(() => (all ?? []).filter((e) => (!from || e.date >= from) && (!to || e.date <= to)), [all, from, to])
  const withScans = inRange.filter((e) => e.scan_dir).length

  function preset(kind: 'all' | 'month' | 'days' | 'year') {
    const dates = (all ?? []).map((e) => e.date).sort()
    const now = new Date()
    if (kind === 'all') {
      setFrom(dates[0] ?? '')
      setTo(dates.at(-1) ?? '')
    } else if (kind === 'month') {
      setFrom(iso(new Date(now.getFullYear(), now.getMonth(), 1)))
      setTo(iso(now))
    } else if (kind === 'days') {
      setFrom(iso(new Date(now.getTime() - 29 * 86400000)))
      setTo(iso(now))
    } else {
      setFrom(`${now.getFullYear()}-01-01`)
      setTo(iso(now))
    }
  }

  async function run() {
    setBusy(true)
    try {
      const { blob, name } = await api.exportJournal({ format, from, to, scans })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      toast(`Exported ${inRange.length} ${inRange.length === 1 ? 'entry' : 'entries'} as ${name}`)
      ref.current?.close()
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={ref} className="dialog export" onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <div className="dialog-body">
        <h2>Export journal</h2>

        <fieldset className="ex-group">
          <legend>Date range</legend>
          <div className="ex-range">
            <label>
              From
              <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              To
              <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
          <div className="ex-presets">
            <button className="btn btn-quiet btn-sm" onClick={() => preset('all')}>All entries</button>
            <button className="btn btn-quiet btn-sm" onClick={() => preset('month')}>This month</button>
            <button className="btn btn-quiet btn-sm" onClick={() => preset('days')}>Last 30 days</button>
            <button className="btn btn-quiet btn-sm" onClick={() => preset('year')}>This year</button>
          </div>
          <p className={inRange.length || !all ? 'muted' : 'bad'} aria-live="polite">
            {all === null
              ? 'Loading entries…'
              : inRange.length === 0
                ? 'No entries in this range.'
                : `${inRange.length} ${inRange.length === 1 ? 'entry' : 'entries'} in this range, ${withScans} with a scan.`}
          </p>
        </fieldset>

        <fieldset className="ex-group">
          <legend>Format</legend>
          <div className="ex-formats">
            {FORMATS.map((f) => (
              <label key={f.value} className={`ex-card ${format === f.value ? 'on' : ''}`}>
                <input type="radio" name="format" checked={format === f.value} onChange={() => setFormat(f.value)} />
                <b>{f.title}</b>
                <span>{f.body}</span>
              </label>
            ))}
          </div>
          {format === 'html' && (
            <label className="check">
              <input type="checkbox" checked={scans} onChange={(e) => setScans(e.target.checked)} />
              Include the scanned pages (makes the file larger)
            </label>
          )}
          {format === 'pdf_side' && inRange.length > withScans && (
            <p className="muted">Entries you wrote in the app have no scan, so their right side stays empty.</p>
          )}
        </fieldset>

        <div className="dialog-actions">
          <button className="btn" onClick={() => ref.current?.close()}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || inRange.length === 0} onClick={run}>
            <Icon name="download" size={16} /> {busy ? 'Exporting…' : 'Export'}
          </button>
        </div>
      </div>
    </dialog>
  )
}
