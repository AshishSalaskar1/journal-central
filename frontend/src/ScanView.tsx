import { useEffect, useRef, useState } from 'react'
import { api, type Entry } from './api'
import { Icon } from './ui'

const src = (e: Entry, page: number) => api.vaultFile(`${e.scan_dir}/page_${String(page).padStart(4, '0')}.png`)

export default function ScanView({ entry }: { entry: Entry }) {
  const first = entry.pages[0] ?? 1
  const [page, setPage] = useState(first)
  const [loadedSrc, setLoadedSrc] = useState('')
  const [failed, setFailed] = useState('')
  const [zoom, setZoom] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (zoom) dialog.current?.showModal()
  }, [zoom])

  if (!entry.scan_dir) {
    return (
      <div className="scan scan-none">
        <p>Written in Journal Central.</p>
        <p className="muted">There is no scan for this entry.</p>
      </div>
    )
  }

  const url = src(entry, page)
  const last = Math.max(entry.scan_pages, first)
  return (
    <figure className="scan">
      <div className="scan-bar">
        <button className="icon-btn" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          <Icon name="left" size={15} />
        </button>
        <span>Page {page} of {last}</span>
        <button className="icon-btn" aria-label="Next page" disabled={page >= last} onClick={() => setPage(page + 1)}>
          <Icon name="right" size={15} />
        </button>
        <span className="spacer" />
        <button className="icon-btn" aria-label="Enlarge scan" onClick={() => setZoom(true)}>
          <Icon name="zoom" size={15} />
        </button>
      </div>
      <div className="scan-img">
        {failed === url ? (
          <p className="muted scan-missing">This page image is missing from the vault.</p>
        ) : (
          <>
            {loadedSrc !== url && <div className="skeleton scan-skel" />}
            <img
              key={url}
              src={url}
              loading="lazy"
              decoding="async"
              alt={`Scan of page ${page}`}
              className={loadedSrc === url ? 'ready' : ''}
              onLoad={() => setLoadedSrc(url)}
              onError={() => setFailed(url)}
              onClick={() => setZoom(true)}
            />
          </>
        )}
      </div>
      <dialog ref={dialog} className="lightbox" onClose={() => setZoom(false)} onClick={(e) => e.target === dialog.current && dialog.current?.close()}>
        {zoom && <img src={url} alt={`Scan of page ${page}, enlarged`} />}
        <button className="icon-btn lightbox-x" aria-label="Close" onClick={() => dialog.current?.close()}>
          <Icon name="x" size={18} />
        </button>
      </dialog>
    </figure>
  )
}
