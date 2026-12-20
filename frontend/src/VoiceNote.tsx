import { useRef, useState } from 'react'
import { api, type Recording } from './api'
import AudioPlayer from './AudioPlayer'
import Md from './Markdown'
import { Icon, useUI } from './ui'

const bytes = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`)

export default function VoiceNote({ rec, q, onChange, onRemoved }: { rec: Recording; q: string; onChange: (r: Recording) => void; onRemoved: () => void }) {
  const { toast, confirm } = useUI()
  const [busy, setBusy] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(() => !!q.trim() && !!rec.transcript)

  async function transcribe() {
    if (rec.transcript) {
      const ok = await confirm({
        title: 'Regenerate the transcript with AI?',
        body: 'This runs Azure AI Speech again and replaces the current transcript, including one you uploaded. It uses your Azure quota.',
        action: 'Regenerate',
      })
      if (!ok) return
    }
    setBusy(true)
    try {
      onChange(await api.makeTranscript(rec.id))
      setOpen(true)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function upload(file?: File) {
    if (!file) return
    if (rec.transcript) {
      const ok = await confirm({ title: 'Replace the transcript?', body: 'The file you choose replaces the current transcript.', action: 'Replace transcript' })
      if (!ok) return
    }
    setBusy(true)
    try {
      onChange(await api.uploadTranscript(rec.id, file))
      setOpen(true)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function removeTranscript() {
    const ok = await confirm({ title: 'Delete this transcript?', body: 'The voice note itself stays. You can generate a new transcript later.', action: 'Delete transcript', danger: true })
    if (!ok) return
    try {
      onChange(await api.deleteTranscript(rec.id))
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  async function remove() {
    const ok = await confirm({
      title: `Delete “${rec.title}”?`,
      body: 'The recording and its transcript move to the trash folder inside your vault, so you can still recover them from there.',
      action: 'Delete voice note',
      danger: true,
    })
    if (!ok) return
    try {
      await api.deleteRecording(rec.id)
      toast('Voice note deleted')
      onRemoved()
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(rec.transcript ?? '')
      toast('Transcript copied')
    } catch {
      toast('Could not copy. Select the text and copy it instead.', 'error')
    }
  }

  const panel = `tr-${rec.id}`
  return (
    <section className="voice" aria-label={`Voice note: ${rec.title}`}>
      <header className="voice-head">
        <span className="voice-icon"><Icon name="mic" size={16} /></span>
        <div className="voice-title">
          <b>{rec.title}</b>
          <span className="muted">Voice note · {bytes(rec.size)} · {rec.filename.split('.').pop()?.toUpperCase()}</span>
        </div>
        <a className="icon-btn" href={api.recordingAudio(rec.id, true)} download aria-label={`Download ${rec.title}`} title="Download audio">
          <Icon name="download" size={16} />
        </a>
        <button className="icon-btn danger" onClick={remove} aria-label={`Delete ${rec.title}`} title="Delete voice note">
          <Icon name="trash" size={16} />
        </button>
      </header>

      <AudioPlayer src={api.recordingAudio(rec.id)} label={rec.title} />

      <input ref={picker} type="file" hidden accept=".txt,.md,text/plain,text/markdown" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = '' }} />
      <div className="transcript">
        {busy ? (
          <p className="tr-busy" role="status">
            <span className="spinner" aria-hidden="true" /> Transcribing and formatting. Long recordings can take a minute.
          </p>
        ) : rec.transcript ? (
          <>
            <div className="tr-bar">
              <button className="tr-toggle" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
                <Icon name="down" size={14} /> Transcript
                {rec.transcript_source && <span className="chip src-chip">{rec.transcript_source === 'ai' ? 'AI' : 'Uploaded'}</span>}
              </button>
              <span className="spacer" />
              {open && (
                <button className="icon-btn" onClick={copy} aria-label="Copy transcript" title="Copy transcript">
                  <Icon name="copy" size={15} />
                </button>
              )}
              <button className="btn btn-quiet btn-sm" onClick={transcribe}>
                <Icon name="retry" size={14} /> Regenerate with AI
              </button>
              <button className="btn btn-quiet btn-sm" onClick={() => picker.current?.click()}>
                <Icon name="import" size={14} /> Re-upload
              </button>
              <button className="icon-btn danger" onClick={removeTranscript} aria-label="Delete transcript" title="Delete transcript">
                <Icon name="x" size={15} />
              </button>
            </div>
            {open && (
              <div id={panel} className="tr-body">
                <Md text={rec.transcript} q={q} className="ink" />
              </div>
            )}
          </>
        ) : (
          <div className="tr-actions">
            <button className="btn btn-sm tr-get" onClick={transcribe}>
              <Icon name="sparkle" size={15} /> {rec.has_raw ? 'Finish transcript' : 'Generate with AI'}
            </button>
            <button className="btn btn-sm" onClick={() => picker.current?.click()}>
              <Icon name="import" size={15} /> Upload transcript
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
