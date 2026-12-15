export type PcmCapture = { start: () => void; stop: () => Promise<Uint8Array>; dispose: () => void }
export async function createPcmCapture(context: AudioContext, stream: MediaStream, onChunk: (bytes: Uint8Array) => void): Promise<PcmCapture> {
  if (!context.audioWorklet || typeof AudioWorkletNode === 'undefined') throw new Error('此瀏覽器不支援即時音訊處理，請使用一般錄音後轉錄。')
  await context.audioWorklet.addModule('/audio-worklet.js')
  const source = context.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(context, 'pcm-capture', { channelCount: 1, channelCountMode: 'explicit', numberOfInputs: 1, numberOfOutputs: 1 })
  source.connect(node); node.connect(context.destination)
  let disposed = false, stopping: Promise<Uint8Array> | null = null
  let resolveStop: ((bytes: Uint8Array) => void) | null = null
  node.port.onmessage = ({ data }: MessageEvent<{ type: string; pcm: ArrayBuffer }>) => {
    if (disposed) return
    if (data.type === 'chunk') onChunk(new Uint8Array(data.pcm))
    else if (data.type === 'stopped') resolveStop?.(new Uint8Array(data.pcm))
  }
  function dispose() { disposed = true; source.disconnect(); node.disconnect(); node.port.close() }
  return {
    start() { node.port.postMessage('start') },
    stop() {
      if (stopping) return stopping
      stopping = new Promise<Uint8Array>((resolve, reject) => {
        const timer = window.setTimeout(() => { dispose(); reject(new Error('即時音訊尾段未能送出，請使用保存的錄音轉錄。')) }, 3000)
        resolveStop = bytes => { window.clearTimeout(timer); dispose(); resolve(bytes) }
        node.port.postMessage('stop')
      })
      return stopping
    },
    dispose,
  }
}
