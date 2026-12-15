import { apiClient, errorMessage, type ApiOutputs } from '@/lib/api'

export type LiveDisplay = { status: 'preparing' | 'listening' | 'finishing' | 'finished' | 'failed'; confirmed: string; provisional: string; seconds: number; error?: string }
type Snapshot = ApiOutputs['liveTranscription']['get']
function base64(bytes: Uint8Array) {
  let text = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(text)
}
export async function startLiveTranscription(recordId: string, audioId: string, onUpdate: (state: LiveDisplay) => void) {
  let state: LiveDisplay = { status: 'preparing', confirmed: '', provisional: '', seconds: 0 }
  onUpdate(state)
  const session = await apiClient.liveTranscription.start.mutate({ id: recordId, audioId }, { signal: AbortSignal.timeout(125000) })
  let sequence = 0, after = 0, queued = 0, failed = false, aborted = false, finishing = false
  const lifetime = new AbortController()
  const requestOptions = () => ({ signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(125000)]) })
  let chain = Promise.resolve()
  function receive(snapshot: Snapshot) {
    let confirmed = state.confirmed
    for (const item of snapshot.confirmed) {
      if (item.ordinal === after) { confirmed = (confirmed + item.text).slice(-4000); after++ }
    }
    state = { ...state, confirmed, provisional: snapshot.provisional.map(item => item.text).join(''), seconds: snapshot.seconds, status: snapshot.status === 'finished' ? 'finished' : finishing ? 'finishing' : 'listening' }
    onUpdate(state)
  }
  function fail(cause: unknown) {
    if (failed || aborted) return
    failed = true; lifetime.abort()
    state = { ...state, status: 'failed', provisional: '', error: `${errorMessage(cause)} 錄音仍會保存，可在停止後使用音檔轉錄。` }
    onUpdate(state)
    void apiClient.liveTranscription.cancel.mutate({ id: session.id }).catch(() => {})
  }
  async function send(bytes: Uint8Array, final: boolean) {
    if (failed || aborted) return
    const input = { id: session.id, sequence, pcm: base64(bytes), final, after }
    let snapshot: Snapshot | undefined
    for (let attempt = 0; attempt < 3; attempt++) {
      try { snapshot = await apiClient.liveTranscription.append.mutate(input, requestOptions()); break }
      catch (error) { if (attempt === 2 || aborted) throw error }
    }
    if (!snapshot || aborted) return
    if (snapshot.status === 'failed' || snapshot.status === 'cancelled') throw new Error(snapshot.error ?? '即時工作已停止。')
    sequence++; receive(snapshot)
    while (after < snapshot.count) { snapshot = await apiClient.liveTranscription.get.query({ id: session.id, after }, requestOptions()); receive(snapshot) }
  }
  receive(session)
  return {
    enqueue(bytes: Uint8Array) {
      if (failed || aborted) return
      if (++queued > 6) { fail(new Error('即時辨識積壓超過 30 秒。')); return }
      chain = chain.then(() => send(bytes, false)).catch(fail).finally(() => { queued-- })
    },
    async finish(tail: Uint8Array) {
      if (failed || aborted) return
      finishing = true
      state = { ...state, status: 'finishing' }; onUpdate(state)
      await chain
      try { await send(tail, true) } catch (error) { fail(error) }
    },
    abort() { aborted = true; lifetime.abort(); void apiClient.liveTranscription.cancel.mutate({ id: session.id }).catch(() => {}) },
  }
}
