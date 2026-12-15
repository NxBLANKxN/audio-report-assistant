import { useEffect, useRef, useState } from 'react'
import { createSegmentPlayback, type PlaybackState, type AudioSegment } from './segment-playback'

export function useSegmentPlayback() {
  const audio = useRef<HTMLAudioElement>(null)
  const controller = useRef<ReturnType<typeof createSegmentPlayback> | null>(null)
  const [state, setState] = useState<PlaybackState>({ key: null, playing: false })
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    if (!audio.current) return
    const current = createSegmentPlayback(audio.current, setState, setFailure)
    controller.current = current
    const otherPlaying = (event: Event) => { if (event.target !== audio.current) current.stop() }
    document.addEventListener('play', otherPlaying, true)
    return () => { document.removeEventListener('play', otherPlaying, true); current.dispose(); controller.current = null }
  }, [])
  return { audio, state, failure, stop: () => controller.current?.stop(), toggle: (segment: AudioSegment) => { setFailure(null); controller.current?.toggle(segment) } }
}
