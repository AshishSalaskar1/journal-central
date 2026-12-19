import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api } from './api'
import AutoTextarea from './AutoTextarea'
import Md from './Markdown'
import { Icon, useUI } from './ui'

interface Props {
  value: string
  onChange: (v: string) => void
  onBlur?: () => void
  onSubmit?: () => void
  onCancel?: () => void
  autoFocus?: boolean
  compact?: boolean
  label: string
  footer?: ReactNode
}

const LIST = /^(\s*)([-*]|\d+\.) (.*)$/
const MARKER = /^(#{1,3} |[-*] |\d+\. )/

export default function MarkdownEditor({ value, onChange, onBlur, onSubmit, onCancel, autoFocus, compact, label, footer }: Props) {
  const { toast } = useUI()
  const ta = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<[number, number] | null>(null)
  const [tab, setTab] = useState<'write' | 'preview'>('write')
  const [busy, setBusy] = useState(false)
  const [before, setBefore] = useState<string | null>(null)

  useLayoutEffect(() => {
    if (pending.current && ta.current) {
      ta.current.setSelectionRange(...pending.current)
      pending.current = null
    }
  }, [value, tab])

  function apply(next: string, from: number, to = from) {
    pending.current = [from, to]
    onChange(next)
    ta.current?.focus()
  }

  function wrap(mark: string) {
    const el = ta.current
    if (!el) return
    const { selectionStart: s, selectionEnd: e } = el
    const n = mark.length
    if (value.slice(s - n, s) === mark && value.slice(e, e + n) === mark) {
      apply(value.slice(0, s - n) + value.slice(s, e) + value.slice(e + n), s - n, e - n)
    } else {
      apply(value.slice(0, s) + mark + value.slice(s, e) + mark + value.slice(e), s + n, e + n)
    }
  }

  function prefixLines(kind: 'bullet' | 'number' | 'heading') {
    const el = ta.current
    if (!el) return
    const { selectionStart: s, selectionEnd: e } = el
    const start = value.lastIndexOf('\n', s - 1) + 1
    const nl = value.indexOf('\n', e)
    const end = nl === -1 ? value.length : nl
    const lines = value.slice(start, end).split('\n')
    const make = (i: number) => (kind === 'bullet' ? '- ' : kind === 'heading' ? '## ' : `${i + 1}. `)
    const same = lines.every((l, i) => l.startsWith(make(i)))
    const out = lines.map((l, i) => (same ? l.slice(make(i).length) : make(i) + l.replace(MARKER, ''))).join('\n')
    apply(value.slice(0, start) + out + value.slice(end), start, start + out.length)
  }

  function onKeyDown(ev: KeyboardEvent<HTMLTextAreaElement>) {
    const mod = ev.metaKey || ev.ctrlKey
    if (ev.key === 'Escape') return onCancel?.()
    if (mod && ev.key === 'Enter') return onSubmit?.()
    if (mod && ev.key.toLowerCase() === 'b') {
      ev.preventDefault()
      return wrap('**')
    }
    if (mod && ev.key.toLowerCase() === 'i') {
      ev.preventDefault()
      return wrap('*')
    }
    const el = ev.currentTarget
    if (ev.key === 'Enter' && !ev.shiftKey && !mod && el.selectionStart === el.selectionEnd) {
      const pos = el.selectionStart
      const start = value.lastIndexOf('\n', pos - 1) + 1
      const m = LIST.exec(value.slice(start, pos))
      if (!m) return
      ev.preventDefault()
      if (m[3] === '') {
        apply(value.slice(0, start) + value.slice(pos), start)
      } else {
        const marker = /\d/.test(m[2]) ? `${parseInt(m[2]) + 1}.` : m[2]
        const ins = `\n${m[1]}${marker} `
        apply(value.slice(0, pos) + ins + value.slice(pos), pos + ins.length)
      }
    }
  }

  async function tidy() {
    setBusy(true)
    try {
      const { text } = await api.format(value)
      setBefore(value)
      onChange(text)
      toast('Tidied up. You can undo this.')
    } catch (e) {
      toast((e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  const keep = (e: React.MouseEvent) => e.preventDefault() // keep focus in the textarea
  const write = tab === 'write'
  return (
    <div className="md-editor" onBlurCapture={(e) => !e.currentTarget.contains(e.relatedTarget) && onBlur?.()}>
      <div className="md-toolbar" role="toolbar" aria-label="Formatting">
        <button type="button" className="tb" title="Bold (Ctrl+B)" aria-label="Bold" disabled={!write} onMouseDown={keep} onClick={() => wrap('**')}>
          <b>B</b>
        </button>
        <button type="button" className="tb" title="Italic (Ctrl+I)" aria-label="Italic" disabled={!write} onMouseDown={keep} onClick={() => wrap('*')}>
          <i>I</i>
        </button>
        <button type="button" className="tb" title="Highlight" aria-label="Highlight" disabled={!write} onMouseDown={keep} onClick={() => wrap('==')}>
          <Icon name="pen" size={15} />
        </button>
        <span className="tb-sep" />
        <button type="button" className="tb" title="Bullet list" aria-label="Bullet list" disabled={!write} onMouseDown={keep} onClick={() => prefixLines('bullet')}>
          <Icon name="list" size={15} />
        </button>
        <button type="button" className="tb" title="Numbered list" aria-label="Numbered list" disabled={!write} onMouseDown={keep} onClick={() => prefixLines('number')}>
          1.
        </button>
        <button type="button" className="tb" title="Heading" aria-label="Heading" disabled={!write} onMouseDown={keep} onClick={() => prefixLines('heading')}>
          H
        </button>
        <span className="tb-sep" />
        <button type="button" className="btn btn-quiet btn-sm" disabled={busy || !value.trim()} onClick={tidy} title="Reformat into bullets and highlights without changing your words">
          <Icon name="sparkle" size={14} /> {busy ? 'Tidying…' : 'Tidy up'}
        </button>
        {before !== null && (
          <button
            type="button"
            className="btn btn-quiet btn-sm"
            onClick={() => {
              onChange(before)
              setBefore(null)
            }}
          >
            Undo tidy
          </button>
        )}
        <span className="spacer" />
        <div className="tabs" role="tablist" aria-label="Editor mode">
          {(['write', 'preview'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t === 'write' ? 'Write' : 'Preview'}
            </button>
          ))}
        </div>
      </div>
      <div className={`sheet ${write ? 'editing' : ''} ${compact ? 'compact' : ''}`}>
        {write ? (
          <AutoTextarea
            inputRef={ta}
            autoFocus={autoFocus}
            className="ink"
            value={value}
            aria-label={label}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
          />
        ) : value.trim() ? (
          <Md text={value} className="ink" />
        ) : (
          <p className="muted preview-empty">Nothing to preview yet.</p>
        )}
        {footer}
      </div>
    </div>
  )
}
