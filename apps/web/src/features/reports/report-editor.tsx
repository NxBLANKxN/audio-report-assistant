import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ReportBody } from './report-body'
import { Separator } from '@/components/ui/separator'
import { Field, Notice } from '@/components/form-field'
import { useConfirmation } from '@/hooks/use-confirmation'
import { errorMessage, queryClient, trpc } from '@/lib/api'
import type { ApiOutputs } from '@/lib/api'
import { useNameCollision } from '@/hooks/use-name-collision'
import { formatDateTime } from '@/lib/date-time'

type Report = ApiOutputs['reports']['get']
export function ReportEditor({ initial, onDirty, onDeleted, onContinue, onReplaced }: {
  initial: Report; onDirty: (dirty: boolean) => void; onDeleted: () => void; onContinue?: () => Promise<void>; onReplaced?: (report: Report) => void
}) {
  const [baseline, setBaseline] = useState(initial)
  const [title, setTitle] = useState(initial.title)
  const [content, setContent] = useState(initial.contentMarkdown)
  const [message, setMessage] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [continuing, setContinuing] = useState(false)
  const { confirm, dialog } = useConfirmation()
  const collision = useNameCollision()
  const update = useMutation(trpc.reports.update.mutationOptions())
  const remove = useMutation(trpc.reports.delete.mutationOptions())
  const pending = update.isPending || remove.isPending || continuing
  const changed = title !== baseline.title || content !== baseline.contentMarkdown
  useEffect(() => {
    // Refresh a clean editor after association changes, without replacing drafts.
    if (initial.id === baseline.id && initial.revision > baseline.revision && !changed && !pending) {
      setBaseline(initial); setTitle(initial.title); setContent(initial.contentMarkdown)
    }
  }, [initial, baseline.id, baseline.revision, changed, pending])
  function edit(nextTitle: string, nextContent: string) {
    setTitle(nextTitle); setContent(nextContent); setMessage(null); setFailure(null)
    onDirty(nextTitle !== baseline.title || nextContent !== baseline.contentMarkdown)
  }
  async function acceptSaved(result: Report) {
    setBaseline(result); setTitle(result.title); setContent(result.contentMarkdown); onDirty(false)
    queryClient.setQueryData(trpc.reports.get.queryKey({ id: result.id }), result)
    if (result.id !== baseline.id) onReplaced?.(result)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: trpc.reports.list.queryKey() }),
      queryClient.invalidateQueries({ queryKey: trpc.records.pathKey() }),
    ])
    if (result.id !== baseline.id) {
      await queryClient.cancelQueries({ queryKey: trpc.reports.get.queryKey({ id: baseline.id }) })
      queryClient.removeQueries({ queryKey: trpc.reports.get.queryKey({ id: baseline.id }) })
    }
  }
  function clearFeedback() {
    setFailure(null); setMessage(null)
  }
  async function applyDraft(draft: ApiOutputs['reports']['generate']) {
    if (pending || changed || baseline.revision !== draft.sourceRevision || baseline.recordId !== draft.sourceRecordId) {
      throw new Error('原稿或來源已有變動，請重新整理。')
    }
    clearFeedback()
    // A draft applies to the exact saved report and transcript it was based on.
    // Never enter the manual rename / collision retry flow here.
    const result = await update.mutateAsync({
      id: baseline.id, revision: draft.sourceRevision, title: baseline.title,
      contentMarkdown: draft.candidateMarkdown,
      aiSource: { recordId: draft.sourceRecordId, recordRevision: draft.sourceRecordRevision },
    })
    await acceptSaved(result)
    setMessage('已套用 AI 草稿並儲存報告。')
  }
  async function submit(next = false) {
    setFailure(null); setMessage(null); setContinuing(true)
    try {
      const result = changed
        ? await collision.run(choice => update.mutateAsync({ id: baseline.id, revision: baseline.revision, title, contentMarkdown: content, collision: choice }))
        : baseline
      if (!result) return
      await acceptSaved(result)
      if (next && onContinue) await onContinue()
      else setMessage('報告已儲存。')
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setContinuing(false) }
  }
  async function deleteReport() {
    if (!await confirm('刪除報告？', baseline.recordId ? '報告將永久刪除，轉錄紀錄會退回第 4 步。' : '報告與未儲存的編輯將永久刪除。', true)) return
    try {
      const result = await remove.mutateAsync({ id: baseline.id, revision: baseline.revision })
      const linkedRecord = result.record
      if (linkedRecord) {
        await queryClient.cancelQueries({ queryKey: trpc.records.get.queryKey({ id: linkedRecord.id }) })
        queryClient.setQueryData(trpc.records.get.queryKey({ id: linkedRecord.id }), linkedRecord)
        queryClient.setQueryData(trpc.records.list.queryKey(), items => items?.map(item => item.id === linkedRecord.id
          ? { ...item, currentStep: 4, availableStep: linkedRecord.availableStep, revision: linkedRecord.revision, reportId: null, updatedAt: linkedRecord.updatedAt } : item))
      }
      onDirty(false); onDeleted()
      queryClient.removeQueries({ queryKey: trpc.reports.get.queryKey({ id: baseline.id }) })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.reports.list.queryKey() }),
        queryClient.invalidateQueries({ queryKey: trpc.records.list.queryKey() }),
      ])
    } catch (error) { setFailure(errorMessage(error)) }
  }
  return <>{dialog}{collision.dialog}<Card className="shadow-sm"><CardHeader><div className="flex flex-wrap items-center justify-between gap-3"><CardTitle>編輯報告</CardTitle><Badge variant="secondary">{changed ? '有未儲存內容' : '已儲存'}</Badge></div><p className="text-xs text-muted-foreground">範本：{baseline.templateSnapshot.name}{!baseline.templateId && '（原範本已刪除，快照保留）'}</p><p className="text-xs text-muted-foreground">更新：{formatDateTime(baseline.updatedAt)}</p></CardHeader>
    <CardContent><form onSubmit={event => { event.preventDefault(); void submit() }}><fieldset disabled={pending} className="grid min-w-0 gap-6">
      <Field label="報告標題" value={title} required maxLength={200} onChange={event => edit(event.target.value, content)} />
      <ReportBody
        key={`${baseline.id}-${baseline.revision}`}
        report={baseline} content={content} changed={changed} busy={pending}
        onEdit={value => edit(title, value)} onStart={clearFeedback} onApply={applyDraft}
      />
      {failure && <Notice error>{failure}</Notice>}{message && <Notice>{message}</Notice>}
      <Separator /><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap gap-2"><Button type="submit" disabled={pending}><Save />{pending ? '處理中…' : '儲存報告'}</Button>{onContinue && <Button type="button" variant="outline" disabled={pending || !title.trim()} onClick={() => void submit(true)}>儲存並前往匯出<ArrowRight /></Button>}</div><Button type="button" variant="destructive" disabled={pending} onClick={() => void deleteReport()}><Trash2 />刪除報告</Button></div>
    </fieldset></form></CardContent></Card></>
}
