import { expect, test } from 'bun:test'
import { openAudioInputs, type AudioInputSelection } from '../../web/src/features/records/audio-inputs'

// Browser API doubles exercise source selection and resource ownership, not
// physical device/audio compatibility. No microphone or sharing prompt opens.
class Track extends EventTarget {
  kind: string; label: string; readyState = 'live'; stops = 0
  constructor(kind: string, label: string) { super(); this.kind = kind; this.label = label }
  stop() { this.stops++; this.readyState = 'ended' }
  end() { this.readyState = 'ended'; this.dispatchEvent(new Event('ended')) }
}
class Stream {
  tracks: Track[]
  constructor(tracks: Track[]) { this.tracks = tracks }
  getTracks() { return this.tracks }
  getAudioTracks() { return this.tracks.filter(track => track.kind === 'audio') }
  getVideoTracks() { return this.tracks.filter(track => track.kind === 'video') }
}
class Node {
  targets: Node[] = []; disconnected = 0; gain = { value: 1 }; fftSize = 256; amplitude = 0
  connect(target: Node) { this.targets.push(target); return target }
  disconnect() { this.disconnected++ }
  getFloatTimeDomainData(data: Float32Array) { data.fill(this.amplitude) }
}
function setup() {
  const microphone = new Track('audio', '外接麥克風'), shared = new Track('audio', '分頁聲音'), video = new Track('video', '分享的分頁'), output = new Track('audio', '混合輸出')
  const micStream = new Stream([microphone]), displayStream = new Stream([shared, video])
  const speaker = new Node(), destination = Object.assign(new Node(), { stream: new Stream([output]) }), analyser = new Node(), gains: Node[] = [], sources: Stream[] = []
  const calls: string[] = [], constraints: unknown[] = []
  const context = {
    state: 'suspended', closes: 0, destination: speaker,
    async resume() { calls.push('resume'); this.state = 'running' },
    async close() { this.closes++; this.state = 'closed' },
    createMediaStreamDestination: () => destination,
    createAnalyser: () => analyser,
    createGain: () => { const gain = new Node(); gains.push(gain); return gain },
    createMediaStreamSource: (stream: Stream) => { sources.push(stream); return new Node() },
  }
  const media = {
    getUserMedia: async (input: unknown) => { calls.push('microphone'); constraints.push(input); return micStream },
    getDisplayMedia: async (input: unknown) => { calls.push('display'); constraints.push(input); return displayStream },
  }
  const environment = { mediaDevices: media, createContext: () => context, createStream: (tracks: Track[]) => new Stream(tracks) } as unknown as NonNullable<Parameters<typeof openAudioInputs>[3]>
  const ended: string[] = []
  const selection: AudioInputSelection = { microphone: true, systemAudio: false, deviceId: '' }
  const start = (options: Partial<AudioInputSelection> = {}, cancelled = () => false) => openAudioInputs({ ...selection, ...options }, message => ended.push(message), cancelled, environment)
  return { start, microphone, shared, video, output, analyser, destination, speaker, gains, sources, calls, constraints, context, media, displayStream, micStream, ended }
}

test('只錄麥克風：指定 exact 裝置，無分享提示，不連接喇叭，停止釋放全部資源', async () => {
  const fixture = setup(), session = await fixture.start({ deviceId: 'usb-mic' })
  expect(fixture.calls).toEqual(['resume', 'microphone'])
  expect(fixture.constraints).toEqual([{ audio: { deviceId: { exact: 'usb-mic' } } }])
  expect(session.microphoneLabel).toBe('外接麥克風'); expect(session.sharedLabel).toBeNull()
  expect(session.stream.getVideoTracks()).toHaveLength(0)
  expect(fixture.gains[0].gain.value).toBe(1)
  expect(fixture.analyser.targets).toEqual([fixture.destination])
  session.close(); session.close()
  expect(fixture.microphone.stops).toBe(1); expect(fixture.output.stops).toBe(1); expect(fixture.context.closes).toBe(1)
  expect(fixture.ended).toHaveLength(0); expect(session.readLevel()).toBe(0)
})

test('只錄系統：不取得麥克風，要求分享音訊但錄製串流完全沒有影片', async () => {
  const fixture = setup(), session = await fixture.start({ microphone: false, systemAudio: true })
  expect(fixture.calls).toEqual(['resume', 'display'])
  expect(fixture.constraints[0]).toMatchObject({ video: true, audio: true, systemAudio: 'include', windowAudio: 'system' })
  expect(fixture.sources.every(stream => stream.getVideoTracks().length === 0)).toBe(true)
  expect(session.stream.getAudioTracks()).toHaveLength(1); expect(session.stream.getVideoTracks()).toHaveLength(0)
  expect(session.microphoneLabel).toBeNull(); expect(session.sharedLabel).toBe('分享的分頁')
  session.close(); expect(fixture.shared.stops).toBe(1); expect(fixture.video.stops).toBe(1); expect(fixture.microphone.stops).toBe(0)
})

test('混合收音：分享選擇先於麥克風授權，兩路有音量餘裕並共用音訊輸出', async () => {
  const fixture = setup(), session = await fixture.start({ systemAudio: true })
  expect(fixture.calls).toEqual(['resume', 'display', 'microphone'])
  expect(fixture.sources).toHaveLength(2); expect(fixture.gains.map(node => node.gain.value)).toEqual([0.5, 0.5])
  expect(fixture.gains.every(node => node.targets[0] === fixture.analyser)).toBe(true)
  expect(fixture.analyser.targets).not.toContain(fixture.speaker)
  fixture.analyser.amplitude = 0; expect(session.readLevel()).toBe(0)
  fixture.analyser.amplitude = 0.1; expect(session.readLevel()).toBeGreaterThan(0)
  fixture.analyser.amplitude = 2; expect(session.readLevel()).toBe(1)
  session.close(); expect(fixture.gains.every(node => node.disconnected === 1)).toBe(true)
})

test('未選來源拒絕且不請求權限；所選裝置不存在時不偷偷改用預設麥克風', async () => {
  const fixture = setup()
  await expect(fixture.start({ microphone: false })).rejects.toThrow('至少選擇')
  expect(fixture.calls).toHaveLength(0)
  fixture.media.getUserMedia = async () => { throw new DOMException('device missing', 'OverconstrainedError') }
  await expect(fixture.start({ deviceId: 'missing' })).rejects.toThrow('device missing')
  expect(fixture.context.closes).toBe(1)
})

test('分享未提供音軌時拒絕，不退回只錄麥克風並釋放影片', async () => {
  const fixture = setup(); fixture.displayStream.tracks = [fixture.video]
  await expect(fixture.start({ systemAudio: true })).rejects.toThrow('未取得分享音訊')
  expect(fixture.calls).not.toContain('microphone'); expect(fixture.video.stops).toBe(1); expect(fixture.context.closes).toBe(1)
})

test('取消分享授權及混合收音的麥克風授權失敗都釋放已取得來源', async () => {
  const cancelled = setup()
  cancelled.media.getDisplayMedia = async () => { throw new DOMException('cancelled', 'NotAllowedError') }
  await expect(cancelled.start({ systemAudio: true })).rejects.toThrow('cancelled')
  expect(cancelled.context.closes).toBe(1); expect(cancelled.calls).not.toContain('microphone')
  const rejected = setup()
  rejected.media.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError') }
  await expect(rejected.start({ systemAudio: true })).rejects.toThrow('denied')
  expect(rejected.video.stops).toBe(1); expect(rejected.shared.stops).toBe(1); expect(rejected.context.closes).toBe(1)
})

test('等待授權時離開頁面，稍後取得的來源也會釋放', async () => {
  const fixture = setup()
  let grant: (stream: Stream) => void = () => {}
  fixture.media.getDisplayMedia = () => new Promise(resolve => { grant = resolve })
  let cancelled = false
  const pending = fixture.start({ systemAudio: true }, () => cancelled)
  cancelled = true; grant(fixture.displayStream)
  await expect(pending).rejects.toThrow('已取消')
  expect(fixture.video.stops).toBe(1); expect(fixture.shared.stops).toBe(1); expect(fixture.context.closes).toBe(1)
})

test('停止分享或麥克風中斷只通知一次；主動清理後不再觸發中斷', async () => {
  const fixture = setup(), session = await fixture.start({ systemAudio: true })
  fixture.video.end(); fixture.shared.end(); fixture.microphone.end()
  expect(fixture.ended).toHaveLength(1); expect(fixture.ended[0]).toContain('分享來源已停止')
  session.close(); fixture.output.end(); expect(fixture.ended).toHaveLength(1)
  const mic = setup(), micSession = await mic.start()
  mic.microphone.end(); expect(mic.ended[0]).toContain('麥克風已中斷')
  micSession.close()
})

test('音訊處理啟動失敗不產生靜音錄音，已取得的來源全部釋放', async () => {
  const fixture = setup(); fixture.context.resume = async () => { throw new Error('blocked') }
  await expect(fixture.start({ systemAudio: true })).rejects.toThrow('音訊處理未能啟動')
  expect(fixture.microphone.stops).toBe(1); expect(fixture.shared.stops).toBe(1); expect(fixture.video.stops).toBe(1)
})

test('瀏覽器缺少分享 API 時明確拒絕，仍可另外選擇只錄麥克風', async () => {
  const fixture = setup()
  Reflect.deleteProperty(fixture.media, 'getDisplayMedia')
  await expect(fixture.start({ systemAudio: true })).rejects.toThrow('不支援分頁／系統收音')
  expect(fixture.calls).toHaveLength(0)
  const microphone = await fixture.start()
  expect(fixture.calls).toEqual(['resume', 'microphone'])
  microphone.close()
})
