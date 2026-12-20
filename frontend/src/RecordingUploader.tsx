import { useRef, useState } from 'react'
import { api } from './api'
import { Icon, useUI } from './ui'

const AUDIO_EXT = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'webm', 'weba', 'amr', '3gp', 'wma', 'aif', 'aiff', 'caf', 'mp4']
const today = () => new Date().toLocaleDateString('sv-SE')

// Picks a date from names like "Recording 2025-03-05" or "20250305_0912.m4a".
function dateFromName(name: string): string | null {
  const m = /(20\d{2}|19\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])/.exec(name)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

export default function RecordingUploader({ initialDate, onDone, onCancel }: { initialDate?: string; onDone: (date: string) => void; onCancel?: () => void }) {
  const { toast } = useUI()
  const [file, setFile] = useState<File | null>(null)
  const [date, setDate] = useState(initialDate ?? today())
  const [title, setTitle] = useState('')
  const [transcript, setTranscript] = useState<File | null>(null)
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  function pick(f?: File) {
    if (!f) return
    if (!AUDIO_EXT.includes(f.name.split('.').pop()?.toLowerCase() ?? '')) {
      toast('That file is not a supported audio format. Try MP3, M4A, WAV, OGG, FLAC or AAC.', 'error')
      return
    }
    setFile(f)
    if (!initialDate) setDate(dateFromName(f.name) ?? (f.lastModified ? new Date(f.lastModified).toLocaleDateString('sv-SE') : today()))
  }

  async function save() {
    if (!file) return
    setBusy(true)
    try {
      await api.uploadRecording(file, date, title, transcript)
      toast('Voice note saved to your journal')
      onDone(date)
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="voice-upload">
      <label
        className={`dropzone slim ${over ? 'over' : ''} ${busy ? 'busy' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          pick(e.dataTransfer.files[0])
        }}
      >
        <input ref={input} type="file" accept="audio/*,.m4a,.amr,.3gp,.opus,.caf,.wma" disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
        <span className="vu-icon" aria-hidden="true"><Icon name="mic" size={26} /></span>
        <span className="dz-title">{file ? file.name : over ? 'Drop to choose this recording' : 'Drop a voice recording here'}</span>
        <span className="dz-sub">{file ? `${(file.size / 1e6).toFixed(1)} MB. Click to choose a different file` : 'MP3, M4A, WAV, OGG, FLAC, AAC and more. Click to choose a file'}</span>
      </label>
      <div className="vu-fields">
        <label className="field">
          <span>Date of the recording</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="field">
          <span>Title <small>(optional)</small></span>
          <input type="text" value={title} placeholder={file ? file.name.replace(/\.[^.]+$/, '') : 'Morning walk'} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="field">
          <span>Transcript <small>(optional .txt or .md)</small></span>
          <div className="file-pick">
            <label className="btn btn-sm">
              <input type="file" accept=".txt,.md,text/plain,text/markdown" onChange={(e) => { setTranscript(e.target.files?.[0] ?? null); e.target.value = '' }} />
              {transcript ? 'Change file' : 'Choose file'}
            </label>
            {transcript ? (
              <>
                <span className="file-name" title={transcript.name}>{transcript.name}</span>
                <button className="icon-btn" aria-label="Remove transcript file" onClick={() => setTranscript(null)}><Icon name="x" size={14} /></button>
              </>
            ) : (
              <span className="muted file-name">Skip it to generate one with AI later</span>
            )}
          </div>
        </div>
        <div className="row-actions">
          {onCancel && <button className="btn btn-quiet" onClick={onCancel}>Cancel</button>}
          <button className="btn btn-primary" disabled={!file || !date || busy} onClick={save}>
            {busy ? 'Uploading…' : 'Save voice note'}
          </button>
        </div>
      </div>
      <p className="muted vu-note">Nothing is processed or sent anywhere. The file is copied into your vault. You can ask for an AI transcript later.</p>
    </div>
  )
}
