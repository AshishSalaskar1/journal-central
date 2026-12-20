import { useEffect, useState } from 'react'
import { api, type VaultInfo } from './api'
import ImportPage from './ImportPage'
import Journal from './Journal'
import { Icon, UIProvider } from './ui'
import { useImports } from './useImports'
import VaultPicker from './VaultPicker'

type Theme = 'system' | 'light' | 'dark'

function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (localStorage.getItem('theme') as Theme) || 'system')
  useEffect(() => {
    if (theme === 'system') {
      delete document.documentElement.dataset.theme
      localStorage.removeItem('theme')
    } else {
      document.documentElement.dataset.theme = theme
      localStorage.setItem('theme', theme)
    }
  }, [theme])
  return [theme, setTheme] as const
}

const THEMES: { value: Theme; label: string; icon: 'system' | 'sun' | 'moon' }[] = [
  { value: 'system', label: 'Match system', icon: 'system' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
]

export type Route = 'journal' | 'import'

const readRoute = (): Route => (location.hash === '#/import' ? 'import' : 'journal')

function Shell({ vault, onSwitch }: { vault: VaultInfo; onSwitch: () => void }) {
  const [route, setRoute] = useState<Route>(readRoute)
  const [theme, setTheme] = useTheme()
  const [calendarSlot, setCalendarSlot] = useState<HTMLDivElement | null>(null)
  const imports = useImports()

  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  const go = (r: Route) => {
    location.hash = `#/${r}`
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/journal">
          <img src="/favicon.svg" alt="" width="30" height="30" />
          <span>Journal Central</span>
        </a>
        <nav aria-label="Main">
          <a href="#/journal" className={route === 'journal' ? 'nav-item active' : 'nav-item'} aria-current={route === 'journal' ? 'page' : undefined}>
            <Icon name="journal" />
            <span>Journal</span>
          </a>
          <a href="#/import" className={route === 'import' ? 'nav-item active' : 'nav-item'} aria-current={route === 'import' ? 'page' : undefined}>
            <Icon name="import" />
            <span>Import</span>
            {imports.activeCount > 0 && (
              <span className="nav-badge" title={`${imports.activeCount} importing`}>
                {imports.activeCount}
              </span>
            )}
          </a>
        </nav>
        <button className="vault-chip" onClick={onSwitch} title={`${vault.path}\nClick to switch vault`}>
          <Icon name="folder" size={16} />
          <span className="vc-main">
            <b>{vault.name}</b>
            <small>Switch vault</small>
          </span>
        </button>
        <div className="theme" role="group" aria-label="Theme">
          {THEMES.map((t) => (
            <button key={t.value} aria-pressed={theme === t.value} aria-label={t.label} title={t.label} onClick={() => setTheme(t.value)}>
              <Icon name={t.icon} size={16} />
            </button>
          ))}
        </div>
        <div ref={setCalendarSlot} className="sidebar-calendar-slot" />
      </aside>
      <main key={route} className="page">
        {route === 'journal' ? <Journal go={go} calendarSlot={calendarSlot} /> : <ImportPage imports={imports} go={go} />}
      </main>
    </div>
  )
}

function Root() {
  const [vault, setVault] = useState<VaultInfo | null>(null)
  const [picking, setPicking] = useState(false)
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    api.vault().then(setVault).catch(() => setOffline(true))
  }, [])

  if (offline)
    return (
      <div className="welcome">
        <div className="welcome-card">
          <h1>Can't reach the Journal Central server</h1>
          <p className="lead">Start the backend (<code>make backend</code>), then reload this page.</p>
          <button className="btn btn-primary" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    )
  if (!vault) return <div className="boot" aria-label="Loading" />
  if (!vault.open || picking)
    return (
      <VaultPicker
        info={vault}
        onCancel={vault.open ? () => setPicking(false) : undefined}
        onOpened={(v) => {
          setVault(v)
          setPicking(false)
        }}
      />
    )
  return <Shell key={vault.path} vault={vault} onSwitch={() => api.vault().then((v) => { setVault(v); setPicking(true) })} />
}

export default function App() {
  return (
    <UIProvider>
      <Root />
    </UIProvider>
  )
}
