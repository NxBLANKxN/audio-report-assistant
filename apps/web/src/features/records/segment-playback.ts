export type AudioSegment = { key: string; src: string; startSeconds: number; endSeconds: number }
export type PlaybackState = { key: string | null; playing: boolean }

/** One media element serves all transcript rows; no audio files are copied. */
export function createSegmentPlayback(audio: HTMLAudioElement, onState: (state: PlaybackState) => void, onError: (message: string) => void) {
  let selected: AudioSegment | null = null
  let requested = false
  let loading = false
  let generation = 0
  let timer: ReturnType<typeof setInterval> | undefined
  function clearTimer() { if (timer !== undefined) clearInterval(timer); timer = undefined }
  function pause() {
    generation++; requested = false; loading = false; clearTimer()
    audio.pause()
    onState({ key: selected?.key ?? null, playing: false })
  }
  function stop() { selected = null; pause() }
  function failed(message: string) { stop(); onError(message) }
  function boundary() {
    if (selected && requested && !loading && audio.currentTime >= selected.endSeconds) {
      const end = selected.endSeconds
      pause()
      audio.currentTime = end
    }
  }
  function play() {
    if (!selected || !requested) return
    loading = false
    const current = generation
    try {
      if (Number.isFinite(audio.duration) && audio.duration < selected.endSeconds - 0.5) throw new Error('Audio duration mismatch')
      if (audio.currentTime < selected.startSeconds || audio.currentTime >= selected.endSeconds) audio.currentTime = selected.startSeconds
      timer = setInterval(boundary, 50)
      void audio.play().catch(() => { if (current === generation) failed('無法播放這個區段，請確認音檔與瀏覽器播放權限後重試。') })
    } catch { failed('無法定位音檔區段，請重新載入音檔後重試。') }
  }
  function metadata() { if (loading && requested) play() }
  function paused() { if (requested && !loading) pause() }
  function ended() { pause() }
  function mediaError() { failed('音檔載入失敗，請確認連線、登入狀態及音檔是否仍存在。') }
  audio.addEventListener('loadedmetadata', metadata)
  audio.addEventListener('timeupdate', boundary)
  audio.addEventListener('pause', paused)
  audio.addEventListener('ended', ended)
  audio.addEventListener('error', mediaError)
  return {
    toggle(target: AudioSegment) {
      if (selected?.key === target.key && requested) { pause(); return }
      const resume = selected?.key === target.key
      const sameSource = selected?.src === target.src
      pause()
      if (!Number.isFinite(target.startSeconds) || !Number.isFinite(target.endSeconds) || target.startSeconds < 0 || target.endSeconds <= target.startSeconds) { failed('區段時間不正確，請重新載入逐字稿。'); return }
      selected = target; requested = true
      onState({ key: target.key, playing: true })
      if (!sameSource || audio.readyState < 1) {
        loading = true
        audio.src = target.src
        audio.load()
      } else {
        if (!resume) audio.currentTime = target.startSeconds
        play()
      }
    },
    stop,
    dispose() {
      stop()
      audio.removeEventListener('loadedmetadata', metadata)
      audio.removeEventListener('timeupdate', boundary)
      audio.removeEventListener('pause', paused)
      audio.removeEventListener('ended', ended)
      audio.removeEventListener('error', mediaError)
      audio.removeAttribute('src'); audio.load()
    },
  }
}
