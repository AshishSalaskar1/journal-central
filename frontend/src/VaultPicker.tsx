import { useCallback, useEffect, useState } from 'react'
import { api, ApiError, type DirList, type VaultInfo } from './api'
import { Icon, useUI } from './ui'

export default function VaultPicker({ info, onOpened, onCancel }: { info: VaultInfo; onOpened: (v: VaultInfo) => void; onCancel?: () => void }) {
  const { toast, confirm } = useUI()
  const [dir, setDir] = useState<DirList | null>(null)
  const [typed, setTyped] = useState('')
  const [missing, setMissing] = useState(false)
  const [newName, setNewName] = useState<string | null>(null)
  const [migrate, setMigrate] = useState(true)
  const [busy, setBusy] = useState(false)

  const browse = useCallback(async (path?: string) => {
    try {
      const d = await api.listDir(path)
      setDir(d)
      setTyped(d.path)
      setMissing(false)
    } catch (e) {
      if (path) {
        setTyped(path)
        setMissing(true)
      } else toast((e as Error).message, 'error')
    }
  }, [toast])

  useEffect(() => {
    browse()
  }, [browse])

  async function open(path: string, isVault: boolean) {
    if (!isVault) {
      const ok = await confirm({
        title: 'Create a journal vault here?',
        body: `${path}\nThis adds entries, scans and originals folders. Your other files are not touched.`,
        action: 'Create vault',
      })
      if (!ok) return
    }
    setBusy(true)
    try {
      onOpened(await api.openVault(path, !isVault, migrate && info.legacy_available && !isVault))
    } catch (e) {
      toast(e instanceof ApiError ? e.message : (e as Error).message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function createFolder() {
    if (!dir || !newName?.trim()) return
    try {
      const { path } = await api.makeDir(`${dir.path.replace(/\/$/, '')}/${newName.trim()}`)
      setNewName(null)
      await browse(path)
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  const recent = info.recent.filter((r) => r.exists)
  return (
    <div className="welcome">
      <div className="welcome-card">
        <img src="/favicon.svg" alt="" width="44" height="44" />
        <h1>{onCancel ? 'Switch vault' : 'Choose where your journal lives'}</h1>
        <p className="lead">
          A vault is a normal folder. Your entries, scanned pages and original PDFs all stay inside it. Copy the folder to another computer, point Journal Central at it, and everything is there.
        </p>

        {recent.length > 0 && (
          <section className="recent" aria-label="Recent vaults">
            <h2>Recent vaults</h2>
            {recent.map((r) => (
              <button key={r.path} className="folder-row" disabled={busy} onClick={() => open(r.path, true)}>
                <Icon name="folder" size={18} />
                <span className="fr-main"><b>{r.name}</b><small>{r.path}</small></span>
                <span className="fr-go">Open</span>
              </button>
            ))}
          </section>
        )}

        <section aria-label="Pick a folder">
          <h2>{recent.length ? 'Or pick another folder' : 'Pick a folder'}</h2>
          <form
            className="pathbar"
            onSubmit={(e) => {
              e.preventDefault()
              browse(typed)
            }}
          >
            <button type="button" className="icon-btn" aria-label="Go to parent folder" disabled={!dir?.parent} onClick={() => dir?.parent && browse(dir.parent)}>
              <Icon name="up" size={16} />
            </button>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Folder path" spellCheck={false} />
            <button className="btn btn-sm" type="submit">Go</button>
          </form>

          {missing && (
            <p className="notice">
              That folder does not exist yet.{' '}
              <button className="linklike" onClick={() => api.makeDir(typed).then(() => browse(typed)).catch((e) => toast(e.message, 'error'))}>Create it</button>
            </p>
          )}

          {dir && (
            <ul className="folders">
              {dir.dirs.length === 0 && <li className="muted empty-dirs">No folders in here.</li>}
              {dir.dirs.map((d) => (
                <li key={d.path}>
                  <button className="folder-row" onClick={() => browse(d.path)} onDoubleClick={() => d.is_vault && open(d.path, true)}>
                    <Icon name="folder" size={18} />
                    <span className="fr-main"><b>{d.name}</b></span>
                    {d.is_vault && <span className="chip done">Journal vault</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="picker-foot">
            {newName === null ? (
              <button className="btn btn-quiet btn-sm" onClick={() => setNewName('')}>
                <Icon name="plus" size={14} /> New folder
              </button>
            ) : (
              <form
                className="row-inline"
                onSubmit={(e) => {
                  e.preventDefault()
                  createFolder()
                }}
              >
                <input autoFocus placeholder="Folder name" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New folder name" />
                <button className="btn btn-sm" type="submit" disabled={!newName.trim()}>Create</button>
                <button className="btn btn-quiet btn-sm" type="button" onClick={() => setNewName(null)}>Cancel</button>
              </form>
            )}
          </div>

          {info.legacy_available && dir && !dir.is_vault && (
            <label className="check">
              <input type="checkbox" checked={migrate} onChange={(e) => setMigrate(e.target.checked)} />
              Bring in the journal I already have on this computer
            </label>
          )}
        </section>

        <div className="welcome-actions">
          {onCancel && <button className="btn btn-quiet" onClick={onCancel}>Cancel</button>}
          <button className="btn btn-primary btn-lg" disabled={!dir || busy} onClick={() => dir && open(dir.path, dir.is_vault)}>
            {busy ? 'Opening…' : dir?.is_vault ? 'Open this vault' : 'Use this folder'}
          </button>
        </div>
      </div>
    </div>
  )
}
