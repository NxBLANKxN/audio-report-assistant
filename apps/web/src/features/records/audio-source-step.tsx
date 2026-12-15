import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowRight, Mic, Square, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { Notice } from '@/components/form-field'
import { useConfirmation } from '@/hooks/use-confirmation'
import { apiClient, errorMessage, queryClient, trpc, type ApiOutputs } from '@/lib/api'
import { useAudioRecorder } from './use-audio-recorder'
import { deleteDraft } from './audio-drafts'
import { clipUrl } from './audio-upload'
import { AudioPlayer } from './audio-player'
import { formatAudioTime } from './audio-time'
import { formatDateTime } from '@/lib/date-time'
import { AudioInputSettings } from './audio-input-settings'
import type { AudioInputSelection } from './audio-inputs'
import { defaultAudioBitrate, type AudioBitrate } from './audio-quality'

type RecordData = ApiOutputs['records']['get']
const sizeLabel = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MiB`
export function SavedAudio({ record }: { record: RecordData }) {
  const clips = useQuery(trpc.audio.list.queryOptions({ id: record.id }))
  return <div className="grid gap-3">{clips.error && <Notice error>{errorMessage(clips.error)}</Notice>}{clips.data?.filter(clip => clip.status === 'complete').map(clip => <div key={clip.id} className="grid min-w-0 gap-3 rounded-xl border p-4"><div className="flex flex-wrap justify-between gap-2"><p className="break-all text-sm">{clip.name}</p><span className="text-xs text-muted-foreground">{formatAudioTime(clip.durationSeconds)}</span></div><AudioPlayer src={clipUrl(record.id, clip.id)} /><a className="justify-self-start text-sm text-primary underline underline-offset-4" href={`${clipUrl(record.id, clip.id)}?download=1`}>下載音檔</a></div>)}</div>
}
export function AudioSourceStep({ record, onDirty, onSaved, onManual }: { record: RecordData; onDirty: (value: boolean) => void; onSaved: (record: RecordData) => Promise<void>; onManual: () => Promise<void> }) {
  const settings = useQuery(trpc.audio.settings.queryOptions())
  const liveSettings = useQuery(trpc.liveTranscription.settings.queryOptions())
  const [liveEnabled, setLiveEnabled] = useState(false)
  const owner = useQuery(trpc.auth.me.queryOptions())
  const clips = useQuery(trpc.audio.list.queryOptions({ id: record.id }, { refetchInterval: 5000 }))
  const [inputSelection, setInputSelection] = useState<AudioInputSelection>({ microphone: true, deviceId: '', systemAudio: false })
  const [bitrate, setBitrate] = useState<AudioBitrate>(defaultAudioBitrate)
  const [deviceBusy, setDeviceBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const livePreview = useRef<HTMLDivElement>(null)
  const confirmation = useConfirmation()
  const capture = useAudioRecorder({ ownerId: owner.data?.id ?? '', recordId: record.id, revision: record.revision, chunkBytes: settings.data?.chunkBytes ?? 8 * 1024 * 1024, onSaved, onRefresh: () => { void queryClient.invalidateQueries({ queryKey: trpc.records.get.queryKey({ id: record.id }) }); void queryClient.invalidateQueries({ queryKey: trpc.audio.list.queryKey({ id: record.id }) }); void queryClient.invalidateQueries({ queryKey: trpc.reports.pathKey() }) } })
  useEffect(() => { if (livePreview.current) livePreview.current.scrollTop = livePreview.current.scrollHeight }, [capture.live?.confirmed, capture.live?.provisional])
  useEffect(() => { onDirty(capture.recording || capture.starting || capture.importing || capture.drafts.length > 0 || capture.liveFinishing) }, [capture.recording, capture.starting, capture.importing, capture.drafts.length, capture.liveFinishing, onDirty])
  const change = useMutation({ mutationFn: async (action: () => Promise<RecordData | null>) => action(), onSuccess: async next => {
    if (next) await onSaved(next)
    await capture.refresh()
    await queryClient.invalidateQueries({ queryKey: trpc.audio.list.queryKey({ id: record.id }) })
    await queryClient.invalidateQueries({ queryKey: trpc.reports.pathKey() })
  } })
  const busy = change.isPending || capture.importing || capture.starting || capture.liveFinishing || deviceBusy
  const localIds = new Set(capture.drafts.map(draft => draft.id))
  const pending = capture.drafts.length > 0 || clips.data?.some(clip => clip.status === 'uploading')
  async function allowSourceChange() {
    return !(record.transcriptConfirmed || record.reportId) || confirmation.confirm('更動錄音來源？', '既有逐字稿將保留並改為待確認，原報告會保留在報告清單。')
  }
  async function start() {
    if (await allowSourceChange()) await capture.start(inputSelection, bitrate, liveEnabled)
  }
  async function remove(id: string) {
    if (!await confirmation.confirm('刪除這段錄音？', '此音段及尚未上傳的本機暫存會刪除；其他音段保留。若已完成儲存，逐字稿會改為待確認，原報告保留。', true)) return
    change.mutate(async () => {
      const latest = await apiClient.audio.list.query({ id: record.id })
      const clip = latest.find(item => item.id === id)
      const next = clip ? await apiClient.audio.delete.mutate({ id: record.id, audioId: id, revision: clip.revision }) : null
      await deleteDraft(id)
      return next
    })
  }
  async function recover(id: string, expectedChunks: number) {
    if (!await confirmation.confirm('保存已收到的部分？', '僅整理伺服器已收到的區塊。若音檔不完整而無法辨識，會保留區塊供重試或刪除。')) return
    change.mutate(() => apiClient.audio.finish.mutate({ id: record.id, audioId: id, expectedChunks }))
  }
  return <>{confirmation.dialog}<Card><CardHeader><CardTitle>錄音清單</CardTitle></CardHeader><CardContent className="grid gap-5">
    <AudioInputSettings value={inputSelection} onChange={setInputSelection} bitrate={bitrate} onBitrateChange={setBitrate} onBusyChange={setDeviceBusy} disabled={busy || capture.recording} level={capture.level} microphoneLabel={capture.inputLabels.microphone} sharedLabel={capture.inputLabels.shared} />
    <div className="flex items-center gap-3"><Checkbox id={`live-${record.id}`} checked={liveEnabled} disabled={busy || capture.recording || !liveSettings.data?.available} onCheckedChange={value => setLiveEnabled(value === true)} /><Label htmlFor={`live-${record.id}`}>即時轉錄</Label></div>
    <div className="flex flex-wrap items-center gap-3">{capture.recording ? <><Button variant="destructive" onClick={capture.stop}><Square />停止錄音</Button><span className="tabular-nums text-sm" role="timer">{formatAudioTime(capture.seconds)} / 24:00:00</span></> : <Button variant="outline" disabled={busy || !settings.data || !owner.data || (!inputSelection.microphone && !inputSelection.systemAudio)} onClick={() => void start()}><Mic />{capture.starting ? capture.live?.status === 'preparing' ? '載入轉錄模型…' : '等待收音授權…' : '新增錄音'}</Button>}{capture.importing && <Badge variant="secondary">匯入中…</Badge>}</div>
    {capture.live && <div className="grid gap-3 rounded-xl border p-4"><div className="flex justify-between gap-2"><Label>即時逐字稿</Label><Badge variant="outline">{{ preparing: '準備中', listening: '辨識中', finishing: '處理尾段', finished: '已完成', failed: '已中斷' }[capture.live.status]}</Badge></div><div ref={livePreview} className="max-h-64 overflow-auto whitespace-pre-wrap text-sm leading-7" aria-live="polite">{capture.live.confirmed}<span className="text-muted-foreground">{capture.live.provisional}</span></div>{capture.live.error && <Notice error>{capture.live.error}</Notice>}</div>}
    <div className="grid gap-2"><Label htmlFor="audio-upload">新增音檔（單段最長 24 小時）</Label><Input id="audio-upload" type="file" accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a,.aac,.webm" disabled={busy || capture.recording || !settings.data || !owner.data} onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void (async () => { if (await allowSourceChange()) await capture.importFile(file) })().catch(error => setFailure(errorMessage(error))) }} /></div>
    <div className="grid gap-3">{capture.drafts.map(draft => <div key={draft.id} className="grid gap-3 rounded-xl border p-4"><div className="flex flex-wrap items-start justify-between gap-2"><p className="min-w-0 break-all text-sm font-medium">{draft.name}</p><Badge variant="outline">{capture.activeId === draft.id ? '錄製中' : capture.recovered.includes(draft.id) ? '中斷待處理' : '儲存中／待重試'}</Badge></div><p className="text-xs text-muted-foreground">{formatAudioTime(draft.durationSeconds)} · {sizeLabel(draft.byteSize)} · {formatDateTime(draft.createdAt)}</p><div className="flex flex-wrap justify-end gap-2"><Button size="sm" variant="outline" disabled={busy || capture.uploading || capture.activeId === draft.id} onClick={() => void capture.retry(draft.id).catch(error => setFailure(errorMessage(error)))}>{capture.recovered.includes(draft.id) ? '保留已錄部分' : '重試儲存'}</Button><Button size="sm" variant="ghost" disabled={busy || capture.uploading || capture.activeId === draft.id} onClick={() => void remove(draft.id)}><Trash2 />刪除</Button></div></div>)}
    {clips.data?.filter(clip => !localIds.has(clip.id)).map(clip => <div key={clip.id} className="grid min-w-0 gap-3 rounded-xl border p-4"><div className="flex flex-wrap justify-between gap-2"><p className="break-all text-sm font-medium">{clip.name}</p><Badge variant={clip.status === 'complete' ? 'secondary' : 'outline'}>{clip.status === 'complete' ? '已儲存' : '未完成'}</Badge></div><p className="text-xs text-muted-foreground">{clip.status === 'complete' ? formatAudioTime(clip.durationSeconds) : `${clip.chunkCount} 個已收到區塊`} · {sizeLabel(clip.byteSize)} · {formatDateTime(clip.createdAt)}</p>{clip.status === 'complete' && <AudioPlayer src={clipUrl(record.id, clip.id)} />}<div className="flex flex-wrap items-center justify-end gap-2">{clip.status === 'complete' ? <a className="mr-auto text-sm text-primary underline underline-offset-4" href={`${clipUrl(record.id, clip.id)}?download=1`}>下載</a> : <Button size="sm" variant="outline" disabled={busy || !clip.chunkCount} onClick={() => void recover(clip.id, clip.chunkCount)}>保存已收到部分</Button>}<Button size="sm" variant="ghost" disabled={busy || capture.recording || capture.uploading} onClick={() => void remove(clip.id)}><Trash2 />刪除</Button></div></div>)}
    {clips.isPending && <Notice>載入錄音中…</Notice>}{clips.data?.length === 0 && !capture.drafts.length && <p className="py-4 text-center text-sm text-muted-foreground">尚無錄音</p>}</div>
    {(failure || change.error || settings.error || clips.error || capture.error) && <Notice error>{failure ?? capture.error ?? errorMessage(change.error ?? settings.error ?? clips.error)}</Notice>}
    <Button variant="outline" className="justify-self-end" disabled={busy || capture.recording || !!pending} onClick={() => void onManual()}>{clips.data?.length ? '確認音檔並繼續' : '使用手動逐字稿'}<ArrowRight /></Button>
  </CardContent></Card></>
}
