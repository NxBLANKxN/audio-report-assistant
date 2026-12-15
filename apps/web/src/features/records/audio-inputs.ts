export type AudioInputSelection = { microphone: boolean; deviceId: string; systemAudio: boolean }
export type AudioInputs = {
  stream: MediaStream;
  context: AudioContext;
  microphoneLabel: string | null;
  sharedLabel: string | null;
  readLevel: () => number;
  close: () => void;
}
type Environment = {
  mediaDevices: Pick<MediaDevices, 'getUserMedia' | 'getDisplayMedia'>;
  createContext: () => AudioContext;
  createStream: (tracks: MediaStreamTrack[]) => MediaStream;
}
type SharingOptions = DisplayMediaStreamOptions & { systemAudio: 'include'; windowAudio: 'system'; selfBrowserSurface: 'exclude' }

/** One owner for every source track and the audio-only mix. Never monitor to speakers. */
export async function openAudioInputs(selection: AudioInputSelection, onEnded: (message: string) => void, cancelled: () => boolean, environment?: Environment): Promise<AudioInputs> {
  if (!selection.microphone && !selection.systemAudio) throw new Error('請至少選擇一種收音來源。')
  const env = environment ?? { mediaDevices: navigator.mediaDevices, createContext: () => new AudioContext(), createStream: tracks => new MediaStream(tracks) }
  if (selection.microphone && !env.mediaDevices?.getUserMedia) throw new Error('此環境不支援麥克風收音，請使用 HTTPS 或 localhost。')
  if (selection.systemAudio && !env.mediaDevices?.getDisplayMedia) throw new Error('此瀏覽器不支援分頁／系統收音，請改用支援的桌面瀏覽器。')
  const streams: MediaStream[] = [], nodes: AudioNode[] = []
  const listeners: Array<() => void> = []
  let context: AudioContext | null = null
  let destination: MediaStreamAudioDestinationNode | null = null
  let closed = false
  let interruptionReported = false
  function close() {
    if (closed) return
    closed = true
    listeners.forEach(remove => remove())
    streams.forEach(stream => stream.getTracks().forEach(track => track.stop()))
    destination?.stream.getTracks().forEach(track => track.stop())
    nodes.forEach(node => node.disconnect())
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }
  function keep(stream: MediaStream, message: string) {
    streams.push(stream)
    if (cancelled()) throw new Error('收音操作已取消。')
    for (const track of stream.getTracks()) {
      const ended = () => {
        if (!closed && !interruptionReported) {
          interruptionReported = true
          onEnded(stream.getVideoTracks().length ? '分享來源已停止，正在保存已收到的錄音。' : '麥克風已中斷，正在保存已收到的錄音。')
        }
      }
      track.addEventListener('ended', ended)
      listeners.push(() => track.removeEventListener('ended', ended))
    }
    if (!stream.getAudioTracks().some(track => track.readyState === 'live')) throw new Error(message)
    return stream
  }
  try {
    // Both calls happen before the first await to preserve the click's user
    // activation for the sharing picker and Web Audio playback policy.
    context = env.createContext()
    const resumed = context.resume().then(() => null, error => error as unknown)
    const sharing: SharingOptions = { video: true, audio: true, systemAudio: 'include', windowAudio: 'system', selfBrowserSurface: 'exclude' }
    const display = selection.systemAudio ? await env.mediaDevices.getDisplayMedia(sharing) : null
    const shared = display ? keep(display, '未取得分享音訊，請在瀏覽器分享視窗勾選分享音訊，或改選可分享聲音的來源。') : null
    const microphone = selection.microphone ? keep(await env.mediaDevices.getUserMedia({ audio: selection.deviceId ? { deviceId: { exact: selection.deviceId } } : true }), '麥克風已中斷。') : null
    const resumeError = await resumed
    if (resumeError || context.state !== 'running') throw new Error('音訊處理未能啟動，請重新按新增錄音並允許收音。')
    if (cancelled()) throw new Error('收音操作已取消。')
    const sources = [microphone, shared].filter((stream): stream is MediaStream => !!stream)
    if (sources.some(stream => stream.getTracks().some(track => track.readyState === 'ended'))) throw new Error('收音來源已中斷，請重新選擇。')
    destination = context.createMediaStreamDestination()
    const analyser = context.createAnalyser()
    analyser.fftSize = 256
    analyser.connect(destination)
    nodes.push(analyser)
    for (const stream of sources) {
      const source = context.createMediaStreamSource(env.createStream(stream.getAudioTracks()))
      const gain = context.createGain()
      // Reserve headroom when both sources reach full scale at the same time.
      gain.gain.value = 1 / sources.length
      source.connect(gain); gain.connect(analyser)
      nodes.push(source, gain)
    }
    const samples = new Float32Array(analyser.fftSize)
    return {
      stream: destination.stream,
      context,
      microphoneLabel: microphone?.getAudioTracks()[0]?.label || null,
      sharedLabel: shared?.getVideoTracks()[0]?.label || shared?.getAudioTracks()[0]?.label || null,
      readLevel: () => {
        if (closed) return 0
        analyser.getFloatTimeDomainData(samples)
        const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)
        return Math.min(1, Math.max(0, (20 * Math.log10(Math.max(rms, 0.000001)) + 60) / 60))
      },
      close,
    }
  } catch (error) { close(); throw error }
}
