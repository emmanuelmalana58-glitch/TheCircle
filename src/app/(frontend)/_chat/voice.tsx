'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_VOICE_MS, WAVEFORM_BARS, formatDuration, type ChatMedia } from '@/lib/chat-shared'
import { Icon } from '../ui'
import type { SendVoice } from './use-chat'

// ---------------------------------------------------------------- recording
const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']

export function canRecordVoice() {
  return typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'
}

/** Squeezes the amplitude samples taken while recording into WAVEFORM_BARS values between 0 and 100. */
function toWaveform(samples: number[]) {
  if (!samples.length) return Array<number>(WAVEFORM_BARS).fill(12)
  const peak = Math.max(0.12, ...samples)
  return Array.from({ length: WAVEFORM_BARS }, (_, i) => {
    const from = Math.floor((i * samples.length) / WAVEFORM_BARS)
    const to = Math.max(from + 1, Math.floor(((i + 1) * samples.length) / WAVEFORM_BARS))
    const slice = samples.slice(from, to)
    return Math.max(8, Math.round((100 * Math.max(...slice)) / peak))
  })
}

/**
 * Records a voice message with MediaRecorder and measures loudness with an AnalyserNode so the bubble can
 * draw a waveform. `stop(true)` resolves with the clip, `stop(false)` throws it away.
 */
export function useVoiceRecorder(onLimit: () => void) {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [live, setLive] = useState<number[]>([])
  const recorder = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const stream = useRef<MediaStream | null>(null)
  const audioCtx = useRef<AudioContext | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const samples = useRef<number[]>([])
  const startedAt = useRef(0)
  const onLimitRef = useRef(onLimit)
  useEffect(() => { onLimitRef.current = onLimit })

  const cleanup = useCallback(() => {
    if (timer.current) clearInterval(timer.current)
    timer.current = null
    stream.current?.getTracks().forEach(t => t.stop())
    stream.current = null
    void audioCtx.current?.close().catch(() => {})
    audioCtx.current = null
    recorder.current = null
    setRecording(false); setElapsed(0); setLive([])
  }, [])
  useEffect(() => () => {
    if (recorder.current && recorder.current.state !== 'inactive') { recorder.current.onstop = null; recorder.current.stop() }
    cleanup()
  }, [cleanup])

  const start = useCallback(async () => {
    if (recorder.current) return
    const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
    const mimeType = MIME_CANDIDATES.find(t => MediaRecorder.isTypeSupported(t))
    const rec = mimeType ? new MediaRecorder(media, { mimeType }) : new MediaRecorder(media)
    stream.current = media; recorder.current = rec; chunks.current = []; samples.current = []
    rec.ondataavailable = e => { if (e.data.size) chunks.current.push(e.data) }

    // Loudness meter for the live bars + the stored waveform.
    try {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = new Ctx()
      audioCtx.current = ctx
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(media).connect(analyser)
      const buffer = new Uint8Array(analyser.fftSize)
      const sample = () => {
        analyser.getByteTimeDomainData(buffer)
        let peak = 0
        for (const v of buffer) peak = Math.max(peak, Math.abs(v - 128) / 128)
        samples.current.push(Math.min(1, peak * 1.6))
        setLive(old => [...old.slice(-31), Math.min(1, peak * 1.6)])
      }
      timer.current = setInterval(() => {
        sample()
        const ms = performance.now() - startedAt.current
        setElapsed(ms)
        if (ms >= MAX_VOICE_MS) onLimitRef.current()
      }, 100)
    } catch {
      timer.current = setInterval(() => {
        const ms = performance.now() - startedAt.current
        setElapsed(ms)
        if (ms >= MAX_VOICE_MS) onLimitRef.current()
      }, 250)
    }
    startedAt.current = performance.now()
    rec.start(250)
    setRecording(true)
  }, [])

  const stop = useCallback((keep: boolean) => new Promise<SendVoice | null>(resolve => {
    const rec = recorder.current
    if (!rec || rec.state === 'inactive') { cleanup(); resolve(null); return }
    const durationMs = Math.round(performance.now() - startedAt.current)
    const waveform = toWaveform(samples.current)
    rec.onstop = () => {
      const type = (rec.mimeType || chunks.current[0]?.type || 'audio/webm').split(';')[0]
      const blob = new Blob(chunks.current, { type })
      cleanup()
      resolve(keep && blob.size ? { blob, mimeType: type, fileName: `voice.${type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : 'webm'}`, durationMs, waveform } : null)
    }
    rec.stop()
  }), [cleanup])

  return { recording, elapsed, live, start, stop }
}

/** The bar shown instead of the text field while recording. */
export function RecordingBar({ elapsed, live, onCancel, onSend, busy }: { elapsed: number; live: number[]; onCancel: () => void; onSend: () => void; busy: boolean }) {
  const bars = Array.from({ length: 32 }, (_, i) => live[live.length - 32 + i] ?? 0)
  return <div role="status" aria-label="Recording a voice message" className="flex min-h-12 flex-1 items-center gap-3 rounded-full border border-[#efc9bd] bg-[#fdf0ea] pl-2 pr-1.5">
    <button type="button" aria-label="Cancel recording" onClick={onCancel} disabled={busy} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#a34230] hover:bg-[#f7dfd8]"><Icon name="trash" className="h-5 w-5" /></button>
    <span className="flex shrink-0 items-center gap-2 text-sm font-semibold tabular-nums text-[#a34230]"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#d9453a]" />{formatDuration(elapsed)}</span>
    <span aria-hidden="true" className="flex h-8 min-w-0 flex-1 items-center justify-end gap-[3px] overflow-hidden">{bars.map((v, i) => <span key={i} className="w-[3px] shrink-0 rounded-full bg-[#d9715c]" style={{ height: `${Math.max(12, v * 100)}%`, opacity: v ? 1 : 0.3 }} />)}</span>
    <button type="button" aria-label="Send voice message" onClick={onSend} disabled={busy} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#df705a] text-white hover:bg-[#d96049] disabled:opacity-60"><Icon name="send" className="h-4 w-4" /></button>
  </div>
}

// ----------------------------------------------------------------- playback
let playing: HTMLAudioElement | null = null
const SPEEDS = [1, 1.5, 2]

/** A voice note: play / pause, duration, a waveform you can tap to seek, and a speed toggle. */
export function VoiceBubble({ media, mine }: { media: ChatMedia; mine: boolean }) {
  const audio = useRef<HTMLAudioElement | null>(null)
  const raf = useRef(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [progress, setProgress] = useState(0)
  const [speed, setSpeed] = useState(1)
  const [failed, setFailed] = useState(false)
  const total = Math.max(1, media.durationMs ?? 1000)
  const bars = media.waveform?.length ? media.waveform : Array<number>(WAVEFORM_BARS).fill(30)

  const tick = useCallback(() => {
    const a = audio.current
    if (!a) return
    setProgress(Math.min(1, (a.currentTime * 1000) / total))
    raf.current = requestAnimationFrame(tick)
  }, [total])
  useEffect(() => () => { cancelAnimationFrame(raf.current); audio.current?.pause(); if (playing === audio.current) playing = null }, [])

  const ensure = useCallback(() => {
    if (audio.current) return audio.current
    const a = new Audio(media.url)
    a.preload = 'auto'
    a.onended = () => { cancelAnimationFrame(raf.current); setIsPlaying(false); setProgress(0); a.currentTime = 0; if (playing === a) playing = null }
    a.onpause = () => { cancelAnimationFrame(raf.current); setIsPlaying(false) }
    a.onplay = () => { setIsPlaying(true); cancelAnimationFrame(raf.current); raf.current = requestAnimationFrame(tick) }
    a.onerror = () => { setFailed(true); setIsPlaying(false) }
    audio.current = a
    return a
  }, [media.url, tick])

  async function toggle() {
    const a = ensure()
    if (!a.paused) { a.pause(); return }
    if (playing && playing !== a) playing.pause() // one voice note at a time
    playing = a
    a.playbackRate = speed
    setFailed(false)
    try { await a.play() } catch { setFailed(true) }
  }
  function seek(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
    setProgress(ratio)
    const a = ensure()
    try { a.currentTime = (ratio * total) / 1000 } catch { /* not seekable yet */ }
  }
  function cycleSpeed() {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
    setSpeed(next)
    if (audio.current) audio.current.playbackRate = next
  }

  const current = isPlaying || progress > 0 ? progress * total : total
  const accent = mine ? 'bg-[#b9503c]' : 'bg-[#5f7a4d]'
  return <div className="flex w-[15.5rem] max-w-full items-center gap-2.5 py-0.5" role="group" aria-label={`Voice message, ${formatDuration(total)}`}>
    <button type="button" onClick={toggle} aria-label={isPlaying ? 'Pause voice message' : 'Play voice message'} className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white ${mine ? 'bg-[#d9715c] hover:bg-[#c9604b]' : 'bg-[#6c8656] hover:bg-[#5d7649]'}`}>
      <Icon name={isPlaying ? 'pause' : 'play'} className="h-4 w-4 fill-current" />
    </button>
    <div className="min-w-0 flex-1">
      <div
        role="slider" tabIndex={0} aria-label="Seek voice message" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}
        onPointerDown={seek}
        onKeyDown={e => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          const ratio = Math.min(1, Math.max(0, progress + (e.key === 'ArrowRight' ? 0.05 : -0.05)))
          setProgress(ratio)
          try { ensure().currentTime = (ratio * total) / 1000 } catch { /* not seekable yet */ }
        }}
        className="flex h-8 cursor-pointer touch-pan-y items-center gap-[2px]"
      >
        {bars.map((v, i) => <span key={i} className={`min-w-0 flex-1 rounded-full transition-colors ${i / bars.length < progress ? accent : mine ? 'bg-[#e6b8aa]' : 'bg-[#c3ceb6]'}`} style={{ height: `${Math.max(14, v)}%` }} />)}
      </div>
      <div className="mt-0.5 flex items-center justify-between text-[11px] tabular-nums text-[#6c7562]">
        <span>{failed ? 'Couldn’t play. Tap to retry' : formatDuration(current)}</span>
        {isPlaying || progress > 0 ? <button type="button" onClick={cycleSpeed} aria-label={`Playback speed ${speed}x`} className="rounded-full bg-black/5 px-1.5 font-semibold">{speed}x</button> : null}
      </div>
    </div>
  </div>
}
