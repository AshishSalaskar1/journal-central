import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

const PATHS = {
  journal: 'M5 4.5A1.5 1.5 0 0 1 6.5 3H18v17H6.5A1.5 1.5 0 0 0 5 21.5v-17ZM5 21.5A1.5 1.5 0 0 0 6.5 23H18M9 8h5M9 12h5',
  import: 'M12 15V4m0 0L8 8m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  search: 'm20 20-3.5-3.5M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z',
  x: 'M6 6l12 12M18 6 6 18',
  edit: 'M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17v3Zm9-13 4 4',
  trash: 'M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  alert: 'M12 8v5m0 3.5v.01M10.3 4.2 2.8 17.5A2 2 0 0 0 4.5 20.5h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z',
  file: 'M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v5h5',
  left: 'm15 5-7 7 7 7',
  right: 'm9 5 7 7-7 7',
  retry: 'M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15m0 5v-5h5',
  zoom: 'm20 20-3.5-3.5M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM10.5 8v5M8 10.5h5',
  lock: 'M6 11h12v9H6v-9Zm2 0V8a4 4 0 0 1 8 0v3',
  plus: 'M12 5v14M5 12h14',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  pen: 'm14 4 6 6-9 9H5v-6l9-9ZM4 21h16',
  sparkle: 'M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8L11 3Zm8 11 .8 2.2L22 17l-2.2.8L19 20l-.8-2.2L16 17l2.2-.8L19 14Z',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  up: 'm5 15 7-7 7 7',
  download: 'M12 4v11m0 0 4-4m-4 4-4-4M4 19h16',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0-13v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  mic: 'M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm-6-3a6 6 0 0 0 12 0m-6 6v3',
  play: 'M8 5.5v13l11-6.5-11-6.5Z',
  pause: 'M8 5v14m8-14v14',
  copy: 'M9 9h10v11H9V9Zm-4 6V4h10',
  down: 'm5 9 7 7 7-7',
  system: 'M4 5h16v11H4V5Zm5 15h6m-3-4v4',
} as const

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

interface Toast { id: number; kind: 'ok' | 'error'; text: string }
interface ConfirmOptions { title: string; body?: string; action: string; danger?: boolean }
interface UI {
  toast: (text: string, kind?: Toast['kind']) => void
  confirm: (opts: ConfirmOptions) => Promise<boolean>
}

const Ctx = createContext<UI | null>(null)

export function useUI(): UI {
  const ui = useContext(Ctx)
  if (!ui) throw new Error('useUI must be used inside UIProvider')
  return ui
}

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [dialog, setDialog] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null)
  const ref = useRef<HTMLDialogElement>(null)
  const nextId = useRef(1)

  const toast = useCallback((text: string, kind: Toast['kind'] = 'ok') => {
    const id = nextId.current++
    setToasts((t) => [...t, { id, kind, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3500)
  }, [])

  const confirm = useCallback(
    (opts: ConfirmOptions) => new Promise<boolean>((resolve) => setDialog({ ...opts, resolve })),
    [],
  )

  useEffect(() => {
    if (dialog && ref.current && !ref.current.open) ref.current.showModal()
  }, [dialog])

  function close(answer: boolean) {
    dialog?.resolve(answer)
    ref.current?.close()
    setDialog(null)
  }

  return (
    <Ctx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon name={t.kind === 'ok' ? 'check' : 'alert'} size={16} />
            {t.text}
          </div>
        ))}
      </div>
      <dialog ref={ref} className="dialog" onCancel={(e) => { e.preventDefault(); close(false) }} onClick={(e) => e.target === ref.current && close(false)}>
        {dialog && (
          <div className="dialog-body">
            <h2>{dialog.title}</h2>
            {dialog.body && <p>{dialog.body}</p>}
            <div className="dialog-actions">
              <button className="btn" onClick={() => close(false)}>Cancel</button>
              <button className={`btn ${dialog.danger ? 'btn-danger' : 'btn-primary'}`} autoFocus onClick={() => close(true)}>
                {dialog.action}
              </button>
            </div>
          </div>
        )}
      </dialog>
    </Ctx.Provider>
  )
}
