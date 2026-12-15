import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Notice } from '@/components/form-field'
import { useConfirmation } from '@/hooks/use-confirmation'
import { errorMessage, trpc, type ApiOutputs } from '@/lib/api'

type Props = { record: ApiOutputs['records']['get']; hasDraft: boolean; editorBusy: boolean; onApplying: (value: boolean) => void; onApplied: (record: ApiOutputs['records']['get']) => Promise<void> }
export function LiveTranscriptResults({ record, hasDraft, editorBusy, onApplying, onApplied }: Props) {
  const list = useQuery(trpc.liveTranscription.list.queryOptions({ id: record.id }, { refetchInterval: query => query.state.data?.sessions.some(item => item.status === 'starting' || item.status === 'listening') ? 1000 : false }))
  const apply = useMutation(trpc.liveTranscription.applyResult.mutationOptions())
  const [working, setWorking] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const confirmation = useConfirmation()
  if (!list.error && !list.data?.sessions.length) return null
  async function accept() {
    if (working) return
    setWorking(true); onApplying(true); setFailure(null)
    try {
      if ((hasDraft || record.transcriptText) && !await confirmation.confirm('套用即時逐字稿？', '目前逐字稿將替換為錄音清單中各音檔的即時轉錄結果。')) return
      await onApplied(await apply.mutateAsync({ id: record.id, revision: record.revision }))
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setWorking(false); onApplying(false) }
  }
  return <>{confirmation.dialog}<Card><CardHeader><CardTitle>即時轉錄結果</CardTitle></CardHeader><CardContent className="grid gap-3">
    {list.data?.sessions.map(session => <div key={session.id} className="grid gap-2 rounded-lg border p-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><span className="break-all">{session.name}</span><Badge variant="outline">{{ starting: '準備中', listening: '辨識中', finished: '已完成', failed: '失敗', cancelled: '已取消' }[session.status]}</Badge></div>{session.error && <Notice error>{session.error}</Notice>}</div>)}
    {list.data?.canApply ? <Button className="justify-self-end" disabled={working || editorBusy} onClick={() => void accept()}>套用即時逐字稿</Button> : list.data?.sessions.length ? <Notice>所有音檔完成即時轉錄並儲存後即可套用；未完成的音檔可使用下方音檔轉錄。</Notice> : null}
    {(failure || list.error) && <Notice error>{failure ?? errorMessage(list.error)}<Button variant="outline" size="sm" onClick={() => void list.refetch()}>重新載入</Button></Notice>}
  </CardContent></Card></>
}
