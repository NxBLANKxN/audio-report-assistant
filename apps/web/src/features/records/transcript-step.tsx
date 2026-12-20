import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, Save, Play, Pause } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Notice, TextField, Field } from '@/components/form-field'
import { errorMessage, trpc, type ApiOutputs } from '@/lib/api'
import { useConfirmation } from '@/hooks/use-confirmation'
import { SpeakerPanel } from './speaker-panel'
import { SavedAudio } from './audio-source-step'
import { TranscriptionPanel } from './transcription-panel'
import { formatAudioTime } from './audio-time'
import { clipUrl } from './audio-upload'
import { pauseOtherAudio } from './audio-player'
import { useSegmentPlayback } from './use-segment-playback'
import { LiveTranscriptResults } from './live-transcript-results'

type RecordData = ApiOutputs['records']['get']
type Segment = RecordData['transcriptSegments'][number]
const pageSize = 20
export function TranscriptStep({ record, onDirty, onSaved }: { record: RecordData; onDirty: (value: boolean) => void; onSaved: (record: RecordData) => Promise<void> }) {
  const [segments, setSegments] = useState(record.transcriptSegments)
  const [manualText, setManualText] = useState(record.transcriptText)
  const [page, setPage] = useState(0)
  const [changed, setChanged] = useState(false)
  const [applying, setApplying] = useState(false)
  const [skip, setSkip] = useState(record.transcriptConfirmed && !record.transcriptText.trim())
  const [failure, setFailure] = useState<string | null>(null)
  const playback = useSegmentPlayback()
  const save = useMutation(trpc.records.saveTranscript.mutationOptions())
  const confirmation = useConfirmation()
  const text = segments.length ? segments.map(segment => segment.text).join('\n') : manualText
  const pages = Math.max(1, Math.ceil(segments.length / pageSize))
  const busy = applying || save.isPending
  function markDirty() { setChanged(true); onDirty(true) }
  function edit(index: number, patch: Partial<Pick<Segment, 'text' | 'speaker'>>) {
    setSegments(current => current.map((segment, at) => at === index ? { ...segment, ...patch } : segment))
    markDirty()
  }
  async function manual() {
    if (!await confirmation.confirm('改用全文編輯？', '儲存後將保留全文，移除逐段時間與講者資料。')) return
    playback.stop()
    setManualText(text); setSegments([]); markDirty()
  }
  async function submit(confirm: boolean) {
    playback.stop()
    setFailure(null)
    try { await onSaved(await save.mutateAsync({ id: record.id, revision: record.revision, text, confirm, segments: segments.map(segment => ({ ...segment, speaker: segment.speaker?.trim() || null })) })) }
    catch (error) { setFailure(errorMessage(error)) }
  }
  return <div className="grid gap-4">{confirmation.dialog}<LiveTranscriptResults record={record} hasDraft={changed} editorBusy={busy} onApplying={value => { if (value) playback.stop(); setApplying(value) }} onApplied={onSaved} /><TranscriptionPanel record={record} hasDraft={changed} editorBusy={busy} onApplying={value => { if (value) playback.stop(); setApplying(value) }} onApplied={onSaved} />
    <Card><CardHeader><CardTitle>確認逐字稿</CardTitle></CardHeader><CardContent className="grid gap-5"><SavedAudio record={record} /><audio ref={playback.audio} preload="none" onPlay={event => pauseOtherAudio(event.currentTarget)} />{playback.failure && <Notice error>{playback.failure}</Notice>}
      <form onSubmit={event => { event.preventDefault(); void submit(true) }}><fieldset disabled={busy} className="grid min-w-0 gap-5">
        {segments.length ? <>
          <SpeakerPanel record={record} segments={segments} busy={busy} onApply={next => {
            setSegments(next); setPage(0); markDirty()
          }} /><div className="flex flex-wrap justify-between gap-2"><p className="text-sm">{segments.length} 個時間區段</p><Button type="button" variant="outline" onClick={() => void manual()}>改用全文編輯</Button></div><div className="grid gap-4">{segments.slice(page * pageSize, (page + 1) * pageSize).map((segment, offset) => {
          const index = page * pageSize + offset
          const key = `${segment.audioId}-${index}`
          const playing = playback.state.key === key && playback.state.playing
          return <div key={`${segment.audioId}-${index}`} className="grid gap-3 rounded-xl border p-4"><div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span className="break-all">{segment.audioName}</span><span className="tabular-nums">{formatAudioTime(segment.startSeconds)}–{formatAudioTime(segment.endSeconds)}</span></div><Button type="button" size="sm" variant="outline" className="justify-self-start" aria-label={`${playing ? '暫停' : '播放'}區段 ${index + 1}`} aria-pressed={playing} onClick={() => playback.toggle({ key, src: clipUrl(record.id, segment.audioId), startSeconds: segment.startSeconds, endSeconds: segment.endSeconds })}>{playing ? <Pause /> : <Play />}{playing ? '暫停' : '播放區段'}</Button><Field label="講者" value={segment.speaker ?? ''} maxLength={60} placeholder="未辨識" onChange={event => edit(index, { speaker: event.target.value || null })} /><TextField label="內容" value={segment.text} maxLength={10000} rows={3} onChange={event => edit(index, { text: event.target.value })} /></div>
        })}</div><div className="flex items-center justify-between gap-3"><Button type="button" variant="outline" disabled={busy || page === 0} onClick={() => { playback.stop(); setPage(current => current - 1) }}>上一頁</Button><span className="text-xs text-muted-foreground">{page + 1} / {pages}</span><Button type="button" variant="outline" disabled={busy || page + 1 === pages} onClick={() => { playback.stop(); setPage(current => current + 1) }}>下一頁</Button></div></> : <TextField label="逐字稿內容" value={manualText} maxLength={2000000} rows={15} className="min-h-72 leading-7" placeholder="貼上或輸入逐字稿…" onChange={event => { setManualText(event.target.value); markDirty() }} />}
        {!text.trim() && <div className="flex items-center gap-3 rounded-lg border p-4"><Checkbox id={`skip-${record.id}`} checked={skip} onCheckedChange={value => { setSkip(value === true); markDirty() }} /><Label htmlFor={`skip-${record.id}`}>略過逐字稿</Label></div>}
        {record.reportId && <Notice>修改逐字稿不會自動更新報告。</Notice>}{failure && <Notice error>{failure}</Notice>}
        <div className="flex flex-wrap justify-between gap-3"><Button type="button" variant="outline" disabled={busy} onClick={() => void submit(false)}><Save />儲存草稿</Button><Button type="submit" disabled={busy || (!text.trim() && !skip)}>確認並繼續<ArrowRight /></Button></div>
      </fieldset></form><a className="justify-self-start text-sm text-primary underline underline-offset-4" href={`/api/records/${encodeURIComponent(record.id)}/transcript/export`}>下載已儲存 TXT</a>
    </CardContent></Card></div>
}
