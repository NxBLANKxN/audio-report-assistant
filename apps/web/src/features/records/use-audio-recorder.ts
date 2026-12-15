import { useEffect, useRef, useState } from 'react'
import { apiClient, errorMessage } from '@/lib/api'
import { addDraftChunk, createDraft, getDraft, listDrafts, updateDraft, type AudioDraft } from './audio-drafts'
import { MAX_RECORDING_SECONDS } from './audio-time'
import { uploadDraft } from './audio-upload'
import { openAudioInputs, type AudioInputs, type AudioInputSelection } from './audio-inputs'
import { defaultAudioBitrate, type AudioBitrate } from './audio-quality'
import { createPcmCapture, type PcmCapture } from './pcm-capture'
import { startLiveTranscription, type LiveDisplay } from './live-transcription-client'
import type { ApiOutputs } from '@/lib/api'

type Options = { ownerId: string; recordId: string; revision: number; chunkBytes: number; onSaved: (record: ApiOutputs['records']['get']) => Promise<void>; onRefresh: () => void }
/** Disk-backed capture: only individual recorder events and upload chunks stay in JS memory. */
export function useAudioRecorder(options: Options) {
  const [live, setLive] = useState<LiveDisplay | null>(null)
  const liveClient = useRef<Awaited<ReturnType<typeof startLiveTranscription>> | null>(null)
  const pcmCapture = useRef<PcmCapture | null>(null)
  const finalizing = useRef<{ tap: PcmCapture; client: Awaited<ReturnType<typeof startLiveTranscription>> } | null>(null)
  const [liveFinishing, setLiveFinishing] = useState(false)
  const [drafts, setDrafts] = useState<AudioDraft[]>([])
  const [recording, setRecording] = useState(false)
  const [starting, setStarting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const [inputLabels, setInputLabels] = useState<{ microphone: string | null; shared: string | null }>({ microphone: null, shared: null })
  const [error, setError] = useState<string | null>(null)
  const [recovered, setRecovered] = useState<string[]>([])
  const context = useRef(options); context.current = options
  const alive = useRef(true), syncing = useRef(false), recovering = useRef(new Set<string>())
  const recorder = useRef<MediaRecorder | null>(null), inputs = useRef<AudioInputs | null>(null)
  const attempt = useRef(0)
  const activeId = useRef<string | null>(null), startedAt = useRef(0)
  const writes = useRef<Promise<void>>(Promise.resolve())
  const failedWrites = useRef(new Set<string>())
  const preparing = useRef(false)
  async function refresh() {
    const next = await listDrafts(context.current.ownerId, context.current.recordId)
    if (alive.current) setDrafts(next)
    return next
  }
  async function sync(onlyId?: string) {
    if (syncing.current) return
    syncing.current = true
    if (alive.current) setUploading(true)
    try {
      for (const draft of await refresh()) {
        if ((onlyId && draft.id !== onlyId) || recovering.current.has(draft.id)) continue
        try {
          const record = await uploadDraft(draft.id)
          if (alive.current) { if (record) await context.current.onSaved(record); context.current.onRefresh(); setError(null) }
        } catch (cause) { if (alive.current) setError(`上傳暫停，錄音暫存仍保留：${errorMessage(cause)}`) }
      }
    } catch (cause) { if (alive.current) setError(errorMessage(cause)) }
    finally { syncing.current = false; if (alive.current) { setUploading(false); void refresh() } }
  }
  useEffect(() => {
    alive.current = true
    let cancelled = false
    void listDrafts(options.ownerId, options.recordId).then(async saved => {
      if (cancelled) return
      for (const draft of saved.filter(item => !item.stopped)) {
        recovering.current.add(draft.id)
        await updateDraft(draft.id, { stopped: true })
      }
      if (!cancelled) { setRecovered([...recovering.current]); await refresh() }
    }).catch(cause => { if (!cancelled) setError(`本機暫存無法使用：${errorMessage(cause)}`) })
    const retry = () => { void sync() }
    const timer = window.setInterval(retry, 5000)
    window.addEventListener('online', retry)
    return () => {
      cancelled = true; alive.current = false; attempt.current++
      window.clearInterval(timer); window.removeEventListener('online', retry)
      if (recorder.current?.state === 'recording') recorder.current.stop()
      liveClient.current?.abort(); pcmCapture.current?.dispose()
      finalizing.current?.client.abort(); finalizing.current?.tap.dispose()
      inputs.current?.close()
    }
    // This hook is mounted with a record-specific key. Mutable callbacks live in context.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.ownerId, options.recordId])
  useEffect(() => {
    if (!recording) return
    const tick = () => {
      const elapsed = Math.min(MAX_RECORDING_SECONDS, (performance.now() - startedAt.current) / 1000)
      setSeconds(elapsed)
      if (elapsed >= MAX_RECORDING_SECONDS && recorder.current?.state === 'recording') recorder.current.stop()
    }
    const timer = window.setInterval(tick, 500)
    const meter = window.setInterval(() => setLevel(inputs.current?.readLevel() ?? 0), 200)
    const limit = window.setTimeout(tick, MAX_RECORDING_SECONDS * 1000)
    return () => { window.clearInterval(timer); window.clearInterval(meter); window.clearTimeout(limit) }
  }, [recording])
  function makeDraft(name: string, mimeType: string, origin: AudioDraft['origin']): AudioDraft {
    return { id: crypto.randomUUID(), ownerId: context.current.ownerId, recordId: context.current.recordId, recordRevision: context.current.revision, name, mimeType, origin, createdAt: new Date().toISOString(), durationSeconds: 0, byteSize: 0, nextSequence: 0, ackedSequence: -1, stopped: false }
  }
  function persist(id: string, blob: Blob, elapsed: number) {
    writes.current = writes.current.then(async () => {
      if (failedWrites.current.has(id)) return
      for (let offset = 0; offset < blob.size; offset += context.current.chunkBytes) await addDraftChunk(id, blob.slice(offset, offset + context.current.chunkBytes, blob.type), elapsed)
      await refresh(); void sync()
    }).catch(cause => {
      failedWrites.current.add(id)
      if (alive.current) setError(`本機儲存失敗，已停止錄音；已儲存部分仍保留：${errorMessage(cause)}`)
      recovering.current.add(id)
      if (alive.current) setRecovered([...recovering.current])
      if (recorder.current?.state === 'recording') recorder.current.stop()
    })
  }
  async function start(selection: AudioInputSelection, bitrate: AudioBitrate = defaultAudioBitrate, liveEnabled = false) {
    if (preparing.current || starting || recording || importing || liveFinishing || activeId.current) return
    if (typeof MediaRecorder === 'undefined') { setError('此環境不支援錄音，請用 Chrome／Edge／Safari 開啟 HTTPS 或 localhost，並允許麥克風。'); return }
    preparing.current = true
    setStarting(true); setError(null); setLive(null)
    liveClient.current = null; pcmCapture.current = null
    try {
      const currentAttempt = ++attempt.current
      let ended = false
      const acquired = await openAudioInputs(selection, message => {
        ended = true
        if (alive.current) setError(message)
        if (recorder.current?.state === 'recording') recorder.current.stop()
      }, () => !alive.current || currentAttempt !== attempt.current)
      if (!alive.current || currentAttempt !== attempt.current || ended) { acquired.close(); return }
      inputs.current = acquired
      setInputLabels({ microphone: acquired.microphoneLabel, shared: acquired.sharedLabel })
      const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find(value => MediaRecorder.isTypeSupported(value))
      const next = new MediaRecorder(acquired.stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: bitrate })
      const mimeType = next.mimeType || type || 'audio/webm'
      const extension = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm'
      const sourceName = selection.microphone && selection.systemAudio ? '麥克風與系統' : selection.systemAudio ? '分頁系統' : '麥克風'
      const draft = makeDraft(`${sourceName}-${new Date().toISOString().replace(/[:.]/g, '-')}.${extension}`, mimeType, 'microphone')
      await createDraft(draft)
      if (!alive.current || ended || currentAttempt !== attempt.current) { acquired.close(); await updateDraft(draft.id, { stopped: true }); return }
      if (liveEnabled) {
        try {
          pcmCapture.current = await createPcmCapture(acquired.context, acquired.stream, bytes => liveClient.current?.enqueue(bytes))
          await apiClient.audio.begin.mutate({ id: draft.recordId, revision: draft.recordRevision, audioId: draft.id, name: draft.name, mimeType: draft.mimeType, origin: draft.origin })
          liveClient.current = await startLiveTranscription(draft.recordId, draft.id, state => { if (alive.current) setLive(state) })
        } catch (cause) {
          pcmCapture.current?.dispose(); pcmCapture.current = null
          if (alive.current) setLive({ status: 'failed', confirmed: '', provisional: '', seconds: 0, error: `即時轉錄無法啟動：${errorMessage(cause)} 將繼續一般錄音。` })
        }
      }
      if (!alive.current || ended || currentAttempt !== attempt.current) {
        liveClient.current?.abort(); pcmCapture.current?.dispose(); acquired.close()
        await updateDraft(draft.id, { stopped: true }); return
      }
      activeId.current = draft.id; recorder.current = next; writes.current = Promise.resolve()
      next.ondataavailable = event => { if (event.data.size) persist(draft.id, event.data, Math.min(MAX_RECORDING_SECONDS, (performance.now() - startedAt.current) / 1000)) }
      next.onerror = () => {
        if (alive.current) setError('錄音已中斷，正在保存已收到的部分。')
        if (next.state !== 'inactive') next.stop()
        acquired.close()
      }
      next.onstop = () => {
        const tap = pcmCapture.current, client = liveClient.current
        pcmCapture.current = null; liveClient.current = null
        if (tap && client && alive.current) {
          finalizing.current = { tap, client }
          setLiveFinishing(true)
          void tap.stop().then(async tail => {
            acquired.close()
            await client.finish(tail)
          }).catch(cause => {
            client.abort(); acquired.close()
            if (alive.current) setLive(previous => previous ? { ...previous, status: 'failed', provisional: '', error: errorMessage(cause) } : null)
          }).finally(() => { finalizing.current = null; if (alive.current) setLiveFinishing(false) })
        } else { tap?.dispose(); client?.abort(); acquired.close() }
        if (alive.current) { setRecording(false); setLevel(0); setInputLabels({ microphone: null, shared: null }) }
        // stop fires after the last dataavailable; finish only after disk writes.
        void writes.current.then(async () => {
          await updateDraft(draft.id, { stopped: true, durationSeconds: Math.min(MAX_RECORDING_SECONDS, (performance.now() - startedAt.current) / 1000) })
          activeId.current = null
          await refresh(); void sync()
        }).catch(cause => { activeId.current = null; if (alive.current) setError(errorMessage(cause)) })
        next.ondataavailable = null; next.onerror = null; next.onstop = null
      }
      startedAt.current = performance.now(); next.start(5000); pcmCapture.current?.start()
      setSeconds(0); setRecording(true); await refresh(); void sync()
    } catch (cause) {
      liveClient.current?.abort(); pcmCapture.current?.dispose()
      inputs.current?.close()
      activeId.current = null
      if (alive.current) { setLevel(0); setInputLabels({ microphone: null, shared: null }) }
      if (alive.current) setError(`無法開始錄音：${errorMessage(cause)}`)
    } finally { preparing.current = false; if (alive.current) setStarting(false) }
  }
  async function importFile(file: File) {
    if (preparing.current || recording || starting || importing || activeId.current) return
    if (!file.size) { setError('不能上傳空音檔。'); return }
    preparing.current = true
    setImporting(true); setError(null)
    const draft = makeDraft(file.name, file.type || 'application/octet-stream', 'upload')
    try {
      await createDraft(draft)
      for (let offset = 0; offset < file.size; offset += context.current.chunkBytes) {
        if (!alive.current) throw new Error('檔案匯入已中斷，重新開啟後可處理已保存部分。')
        await addDraftChunk(draft.id, file.slice(offset, offset + context.current.chunkBytes), 0)
        await refresh(); void sync()
      }
      await updateDraft(draft.id, { stopped: true }); await refresh(); void sync()
    } catch (cause) {
      recovering.current.add(draft.id)
      if (alive.current) { setRecovered([...recovering.current]); setError(`音檔匯入中斷：${errorMessage(cause)}`) }
    } finally { preparing.current = false; if (alive.current) setImporting(false) }
  }
  async function retry(id: string) {
    recovering.current.delete(id); setRecovered([...recovering.current])
    const draft = await getDraft(id)
    if (draft && id !== activeId.current) {
      const latest = await apiClient.records.get.query({ id: draft.recordId })
      await updateDraft(id, { stopped: true, recordRevision: latest.revision })
    }
    await sync(id)
  }
  return { live, liveFinishing, drafts, recovered, recording, starting, importing, uploading, seconds, level, inputLabels, error, refresh, retry, start, importFile, activeId: activeId.current, stop: () => { if (recorder.current?.state === 'recording') recorder.current.stop() } }
}
