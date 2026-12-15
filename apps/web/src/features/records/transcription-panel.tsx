import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Progress } from '@/components/ui/progress'
import { Notice } from '@/components/form-field'
import { useConfirmation } from '@/hooks/use-confirmation'
import { errorMessage, queryClient, trpc, type ApiOutputs } from '@/lib/api'

type RecordData = ApiOutputs['records']['get']
const labels = { queued: '排隊中', running: '轉錄中', succeeded: '轉錄完成', failed: '轉錄失敗', cancelled: '已取消' }
export function TranscriptionPanel({ record, hasDraft, editorBusy, onApplying, onApplied }: { record: RecordData; hasDraft: boolean; editorBusy: boolean; onApplying: (value: boolean) => void; onApplied: (record: RecordData) => Promise<void> }) {
  const [language, setLanguage] = useState<'zh' | 'auto'>('zh')
  const [failure, setFailure] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const confirmation = useConfirmation()
  const settings = useQuery(trpc.transcription.settings.queryOptions())
  const latest = useQuery(trpc.transcription.latest.queryOptions({ id: record.id }, { refetchInterval: query => ['queued', 'running'].includes(query.state.data?.status ?? '') ? 1000 : false }))
  const job = latest.data
  const result = useQuery(trpc.transcription.result.queryOptions({ id: job?.id ?? '' }, { enabled: job?.status === 'succeeded' }))
  const start = useMutation(trpc.transcription.start.mutationOptions({ onSuccess: async next => {
    queryClient.setQueryData(trpc.transcription.latest.queryKey({ id: record.id }), next)
    await latest.refetch()
  } }))
  const cancel = useMutation(trpc.transcription.cancel.mutationOptions({ onSuccess: async () => { await latest.refetch() } }))
  const apply = useMutation(trpc.transcription.applyResult.mutationOptions())
  const active = job?.status === 'queued' || job?.status === 'running'
  const busy = working || start.isPending || cancel.isPending || editorBusy
  async function begin() {
    setFailure(null)
    try { await start.mutateAsync({ id: record.id, revision: record.revision, language }) }
    catch (error) { setFailure(errorMessage(error)) }
  }
  async function stop() {
    if (!job) return
    setFailure(null)
    try { await cancel.mutateAsync({ id: job.id }) }
    catch (error) { setFailure(errorMessage(error)) }
  }
  async function accept() {
    if (!job || working) return
    setWorking(true); onApplying(true); setFailure(null)
    try {
      if ((hasDraft || record.transcriptText) && !await confirmation.confirm('套用轉錄結果？', '目前逐字稿將替換為這次的繁體轉錄結果。')) return
      await onApplied(await apply.mutateAsync({ id: job.id, revision: record.revision }))
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setWorking(false); onApplying(false) }
  }
  return <>{confirmation.dialog}<Card><CardHeader><CardTitle>自動轉錄 <Badge variant="outline">繁體中文</Badge></CardTitle></CardHeader><CardContent className="grid gap-4">
    <div className="flex flex-wrap items-end gap-3"><div className="grid gap-2"><Label htmlFor="transcription-language">語音語言</Label><NativeSelect id="transcription-language" value={language} disabled={busy || active} onChange={event => setLanguage(event.target.value === 'auto' ? 'auto' : 'zh')}><NativeSelectOption value="zh">中文</NativeSelectOption><NativeSelectOption value="auto">自動偵測</NativeSelectOption></NativeSelect></div><Button disabled={busy || active || !settings.data?.available || record.pendingAudioCount > 0 || !record.audioCount} onClick={() => void begin()}>{job ? '重新轉錄' : '開始轉錄'}</Button>{active && <Button variant="outline" disabled={busy} onClick={() => void stop()}>取消轉錄</Button>}</div>
    {!record.audioCount && <Notice>請先新增音檔，或直接手動輸入逐字稿。</Notice>}{settings.data?.available === false && <Notice error>轉錄服務尚未啟用，請檢查後端設定。</Notice>}
    {job && <div className="grid gap-3"><div className="flex justify-between text-sm"><span>{labels[job.status]}</span>{active && <span>{Math.floor(job.progress * 100)}%</span>}</div>{active && <Progress value={job.progress * 100} />}{job.error && <Notice error>{job.error}</Notice>}</div>}
    {job?.status === 'succeeded' && result.data && <div className="grid gap-3"><p className="text-xs text-muted-foreground">{result.data.result.segments.length} 個時間區段</p>{result.data.result.segments.length ? <><details className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer">預覽轉錄結果</summary><pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap font-sans leading-7">{result.data.result.text.slice(0, 4000)}{result.data.result.text.length > 4000 ? '…' : ''}</pre></details><Button className="justify-self-end" disabled={busy} onClick={() => void accept()}>套用轉錄結果</Button></> : <Notice>未辨識到文字，可重新轉錄或手動輸入。</Notice>}</div>}
    {(failure || latest.error || settings.error || (job?.status === 'succeeded' && result.error)) && <Notice error>{failure ?? errorMessage(latest.error ?? settings.error ?? result.error)}<Button variant="outline" size="sm" onClick={() => { setFailure(null); void latest.refetch(); void settings.refetch(); if (job?.status === 'succeeded') void result.refetch() }}>重新載入</Button></Notice>}
  </CardContent></Card></>
}
