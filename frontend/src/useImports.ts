import { useCallback, useEffect, useState } from 'react'
import { api, type ImportJob } from './api'

export const ACTIVE = ['pending', 'rendering', 'ocr', 'segmenting', 'formatting']

export function useImports() {
  const [jobs, setJobs] = useState<ImportJob[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(
    () =>
      api
        .listImports()
        .then((j) => {
          setJobs(j)
          setError('')
        })
        .catch((e) => setError(e.message))
        .finally(() => setLoaded(true)),
    [],
  )

  const activeCount = jobs.filter((j) => ACTIVE.includes(j.status)).length
  const polling = activeCount > 0
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, polling ? 1500 : 8000)
    return () => clearInterval(t)
  }, [refresh, polling])

  return { jobs, loaded, error, refresh, activeCount }
}
