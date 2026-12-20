import { useEffect, useRef, useState } from 'react'
import { Icon } from './ui'

const SPEEDS = [1, 1.25, 1.5, 2, 0.75]

function clock(s: number) {
  if (!Number.isFinite(s) || s < 0) return '0:00'
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(Math.floor(s % 60)).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

// Only one clip plays at a time.
let current: HTMLAudioElement | null = null

export default function AudioPlayer({ src, label }: { src: string; label: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const a = audio.current
    return () => {
      a?.pause()
      if (current === a) current = null
    }
  }, [])

  function toggle() {
    const a = audio.current
    if (!a) return
    if (a.paused) {
      if (current && current !== a) current.pause()
      current = a
      a.play().catch(() => setFailed(true))
    } else {
      a.pause()
    }
  }

  function seek(to: number) {
    if (audio.current) audio.current.currentTime = Math.max(0, Math.min(duration || to, to))
  }

  function cycleSpeed() {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
    setSpeed(next)
    if (audio.current) audio.current.playbackRate = next
  }

  const pct = duration ? (time / duration) * 100 : 0
  return (
    <div className={`player ${playing ? 'playing' : ''} ${failed ? 'failed' : ''}`}>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onDurationChange={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setFailed(true)}
      />
      <button className="play-btn" onClick={toggle} disabled={failed} aria-label={playing ? `Pause ${label}` : `Play ${label}`}>
        <Icon name={playing ? 'pause' : 'play'} size={20} />
      </button>
      <div className="player-main">
        <div className="eq" aria-hidden="true"><i /><i /><i /><i /><i /></div>
        <input
          type="range"
          className="seek"
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(time, duration || 0)}
          disabled={!duration}
          style={{ ['--pct' as string]: `${pct}%` }}
          aria-label={`Seek in ${label}`}
          aria-valuetext={`${clock(time)} of ${clock(duration)}`}
          onChange={(e) => seek(+e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'j') seek(time - 10)
            if (e.key === 'l') seek(time + 10)
          }}
        />
        <div className="player-times">
          <span>{clock(time)}</span>
          <span>{duration ? clock(duration) : '–:––'}</span>
        </div>
      </div>
      <button className="speed" onClick={cycleSpeed} aria-label={`Playback speed ${speed}x. Change speed`} title="Playback speed">
        {speed}×
      </button>
      {failed && <p className="player-error">Your browser can’t play this format. Download it to listen in another app.</p>}
    </div>
  )
}
