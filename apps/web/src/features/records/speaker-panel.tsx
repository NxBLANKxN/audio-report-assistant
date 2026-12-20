import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { UsersRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Field, Notice } from '@/components/form-field'
import { errorMessage, trpc, type ApiOutputs } from '@/lib/api'
import { formatAudioTime } from './audio-time'

type RecordData = ApiOutputs['records']['get']
type Segments = RecordData['transcriptSegments']
type Props = {
  record: RecordData
  segments: Segments
  busy: boolean
  onApply: (next: Segments) => void
}
const speakerLabel = (id: number) => '講者 ' + String.fromCharCode(65 + id)

// One instance per transcript revision. Analysis reads timestamps only, so unsaved
// text edits can be preserved while assigning labels to the corresponding rows.
export function SpeakerPanel({ record, segments, busy, onApply }: Props) {
  const settings = useQuery(trpc.speakers.settings.queryOptions())
  const analyze = useMutation(trpc.speakers.analyze.mutationOptions())
  const [count, setCount] = useState(0)
  const [names, setNames] = useState<Record<number, string>>({})
  const [replace, setReplace] = useState(false)
  const [applied, setApplied] = useState(false)
  const hasLabels = segments.some(s => !!s.speaker?.trim())
  const preview = analyze.data
  const results = new Map<number, { index: number; total: number }>()
  let unknown = 0
  let changes = 0
  const getName = (id: number) => names[id]?.trim() || speakerLabel(id)
  const changedLabel = (index: number, id: number | null) => {
    const old = segments[index].speaker
    return id === null || (old?.trim() && !replace) ? old : getName(id)
  }
  if (preview) {
    preview.labels.forEach((id, index) => {
      if (id === null) { unknown++; return }
      const group = results.get(id)
      if (group) group.total++
      else results.set(id, { index, total: 1 })
      if (changedLabel(index, id) !== segments[index].speaker) changes++
    })
  }
  function apply() {
    if (!preview || preview.revision !== record.revision || preview.labels.length !== segments.length) return
    onApply(segments.map((s, index) => ({ ...s, speaker: changedLabel(index, preview.labels[index]) })))
    analyze.reset()
    setApplied(true)
  }
  const pending = busy || analyze.isPending
  return <section className="grid gap-3 rounded-xl border bg-muted/25 p-4" aria-label="自動區分講者">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="flex items-center gap-2 text-sm font-medium"><UsersRound className="size-4" />自動區分講者</h3>
      {!preview && <div className="flex flex-wrap items-center gap-2">
        <NativeSelect aria-label="講者人數" value={count} disabled={pending} onChange={e => setCount(Number(e.target.value))}>
          <NativeSelectOption value={0}>自動估計人數</NativeSelectOption>
          {Array.from({ length: 8 }, (_, i) => <NativeSelectOption key={i + 1} value={i + 1}>{i + 1} 人</NativeSelectOption>)}
        </NativeSelect>
        <Button type="button" variant="outline" disabled={pending || !settings.data?.available} onClick={() => {
          setApplied(false); setReplace(false); setNames({})
          analyze.mutate({ id: record.id, revision: record.revision, numSpeakers: count })
        }}>{analyze.isPending ? '分析中…' : '分析講者'}</Button>
      </div>}
    </div>
    {settings.isError ? <Notice error>無法取得講者分析設定，可先手動填寫。<Button type="button" variant="link" onClick={() => void settings.refetch()}>重試</Button></Notice>
      : settings.data && !settings.data.available ? <p className="text-xs leading-5 text-muted-foreground">請依 README 啟用本機講者模型，或直接在下方填寫講者。</p>
      : !preview && <p className="text-xs leading-5 text-muted-foreground" role="status">{analyze.isPending
        ? '正在本機比對音訊，請稍候。離開此頁會捨棄本次預覽。'
        : '依聲音為每個時間區段建議一名講者。每次最多 60 分鐘，重疊發言請回聽確認。'}</p>}
    {analyze.error && <Notice error>{errorMessage(analyze.error)}</Notice>}
    {applied && <Notice>標記已套用到下方逐字稿，請檢查後儲存草稿或確認並繼續。</Notice>}
    {preview && <>
      <p className="text-xs leading-5" role="status">辨識出 {results.size} 位講者。可核對發言片段並統一命名。{unknown > 0 && `另有 ${unknown} 段無法判斷，將保留原標記。`}</p>
      {[...results].map(([id, row]) => {
        const segment = segments[row.index]
        return <div key={id} className="grid items-center gap-3 border-t pt-3 sm:grid-cols-[11rem_minmax(0,1fr)]">
          <Field label={speakerLabel(id) + '（' + row.total + ' 段）'} maxLength={60} placeholder={speakerLabel(id)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault() }}
            value={names[id] ?? ''} onChange={e => setNames({ ...names, [id]: e.target.value })} />
          <div className="min-w-0"><p className="truncate text-xs text-muted-foreground">{formatAudioTime(segment.startSeconds)} · {segment.audioName}</p>
            <p className="mt-1 line-clamp-2 text-sm break-words">{segment.text}</p></div>
        </div>
      })}
      {hasLabels && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />取代已填寫的講者（預設只填空白）</label>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => analyze.reset()}>放棄標記</Button>
        <Button type="button" onClick={apply} disabled={pending || !changes}>套用講者標記（{changes} 段）</Button>
      </div>
    </>}
  </section>
}
