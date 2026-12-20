import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { TRPCClientError } from '@trpc/client'
import { Check, Download, LoaderCircle, RefreshCw, Sparkles, X } from 'lucide-react'
import { Notice, TextField } from '@/components/form-field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { apiClient, errorMessage, queryClient, trpc, type ApiOutputs } from '@/lib/api'

type Candidate = ApiOutputs['reports']['generate']
type Props = {
  report: ApiOutputs['reports']['get']
  content: string
  changed: boolean
  busy: boolean
  onEdit: (value: string) => void
  onStart: () => void
  onApply: (draft: Candidate) => Promise<void>
}

// Mounted for one saved report ID and revision. Drafts never go into the report query cache.
export function ReportBody({ report, content, changed, busy, onEdit, onStart, onApply }: Props) {
  const settings = useQuery(trpc.reports.aiSettings.queryOptions())
  const source = useQuery(trpc.records.get.queryOptions(
    { id: report.recordId ?? '' }, { enabled: !!report.recordId && !!settings.data?.configured },
  ))
  const active = useRef<AbortController | null>(null)
  const applying = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const [draft, setDraft] = useState<Candidate | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [reloading, setReloading] = useState(false)
  const preview = changed ? null : draft
  const stale = conflict || !!(preview && source.data && source.data.revision > preview.sourceRecordRevision)

  // Changing the title/text or leaving this report invalidates even a late response.
  useEffect(() => {
    if (changed) {
      setWaiting(false); setFailure(null); setDraft(null)
    }
    return () => {
      active.current?.abort()
      active.current = null
    }
  }, [changed])

  function unavailable() {
    if (settings.isPending) return '正在檢查 AI 設定…'
    if (settings.error) return '無法取得 AI 設定，仍可手動編輯及匯出。'
    if (!settings.data.configured) return '尚未設定 AI 服務，仍可手動編輯及匯出。'
    if (!report.recordId) return '這份報告沒有連結轉錄紀錄，仍可手動編輯及匯出。'
    if (source.isPending) return '正在檢查逐字稿…'
    if (source.error) return '無法讀取來源紀錄，請重新載入。'
    if (!source.data.transcriptConfirmed || !source.data.transcriptText.trim()) return '請先回到第三步，填寫並確認逐字稿。'
    if (changed) return '請先儲存目前的修改，再使用 AI 整理。'
    return null
  }
  const blocked = unavailable()
  function handleFailure(error: unknown) {
    if (error instanceof TRPCClientError && ['CONFLICT', 'NOT_FOUND'].includes(error.data?.code)) setConflict(true)
    setFailure(errorMessage(error))
  }

  async function generate() {
    if (busy || blocked || stale || draft || active.current || reloading) return
    const controller = new AbortController()
    active.current = controller
    onStart(); setFailure(null); setWaiting(true)
    try {
      const result = await apiClient.reports.generate.mutate(
        { id: report.id, revision: report.revision }, { signal: controller.signal },
      )
      if (active.current !== controller) return
      if (result.sourceRevision !== report.revision || result.sourceRecordId !== report.recordId) {
        setConflict(true)
        return
      }
      setDraft(result)
    } catch (error) {
      if (active.current === controller) handleFailure(error)
    } finally {
      if (active.current === controller) {
        active.current = null
        setWaiting(false)
      }
    }
  }

  function stop() {
    active.current?.abort()
    active.current = null
    setWaiting(false)
  }

  async function apply() {
    if (busy || !preview || stale || applying.current || reloading) return
    applying.current = true
    setFailure(null)
    try { await onApply(preview) }
    catch (error) { handleFailure(error) }
    finally { applying.current = false }
  }

  async function reload() {
    if (changed || busy || waiting || reloading) return
    setReloading(true)
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.reports.get.queryKey({ id: report.id }) }, { throwOnError: true }),
        queryClient.invalidateQueries({ queryKey: trpc.reports.list.queryKey() }),
        settings.refetch({ throwOnError: true }),
        report.recordId && settings.data?.configured && source.refetch({ throwOnError: true }),
      ])
      setDraft(null); setConflict(false); setFailure(null)
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setReloading(false) }
  }

  const canReload = stale || settings.isError || source.isError
  return <section aria-label="報告整理與正文" className="@container grid min-w-0 gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 p-4">
      <div className="min-w-0 flex-1 basis-60 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <Sparkles className="size-4 text-primary" aria-hidden />
          <h3 className="text-sm font-medium">AI 報告整理</h3>
          <Badge variant="outline">{waiting ? '整理中' : stale ? '來源已變更' : preview ? '預覽中' : settings.data?.configured ? '已設定' : settings.isPending ? '檢查中' : settings.error ? '無法讀取' : '未設定'}</Badge>
        </div>
        <p role="status" className="text-xs leading-5 text-foreground/75">
          {waiting ? '正在整理逐字稿。修改原稿或離開頁面會停止等待，原稿仍會保留。'
            : stale ? '報告或逐字稿已變更。請先複製要保留的文字，再重新載入。'
            : preview ? '請核對人名、決議與期限。套用後將取代正文，修改原稿或離開此頁會放棄草稿。'
            : blocked ?? '按下「AI 整理」會將逐字稿（含講者）、範本及原稿送至已設定的 AI 服務。先預覽，確認後才儲存。'}
        </p>
      </div>
      {waiting ? <Button type="button" variant="outline" onClick={stop}><LoaderCircle className="animate-spin" />停止等待</Button>
        : canReload ? <Button type="button" variant="outline" disabled={busy || changed || reloading} onClick={() => void reload()}><RefreshCw />重新載入</Button>
        : preview ? <a href={`/api/reports/${report.id}/export`} download className="inline-flex items-center gap-1.5 text-sm text-primary underline underline-offset-4"><Download className="size-4" />下載原稿</a>
        : <Button type="button" disabled={busy || !!blocked || reloading} onClick={() => void generate()}><Sparkles />AI 整理</Button>}
    </div>
    {failure && <Notice error>{failure}</Notice>}
    <div className={preview ? 'grid min-w-0 items-start gap-4 @2xl:grid-cols-2' : 'min-w-0'}>
      <TextField label={preview ? '已儲存原稿（Markdown）' : '報告正文（Markdown）'}
        className="h-96 min-h-48 field-sizing-fixed font-mono text-sm leading-7"
        value={content} maxLength={200000} rows={18} onChange={event => onEdit(event.target.value)} />
      {preview && <div className="grid min-w-0 gap-2">
        <h4 className="text-sm leading-none font-medium text-primary">AI 草稿</h4>
        <pre aria-label="AI 草稿" tabIndex={0} className="h-96 overflow-auto rounded-lg border border-primary/25 bg-primary/5 px-2.5 py-2 font-mono text-sm leading-7 whitespace-pre-wrap [overflow-wrap:anywhere]">{preview.candidateMarkdown}</pre>
      </div>}
    </div>
    {preview && source.data && !stale && <details className="rounded-lg border px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">核對原始逐字稿與講者</summary>
      <pre aria-label="來源逐字稿" tabIndex={0} className="mt-2 max-h-64 overflow-auto text-sm leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">
        {source.data.transcriptSegments.length
          ? source.data.transcriptSegments.map(s => s.speaker ? s.speaker + '：' + s.text : s.text).join('\n')
          : source.data.transcriptText}
      </pre>
    </details>}
    {preview && <div className="flex flex-wrap items-center justify-end gap-2">
      <Button type="button" variant="outline" disabled={busy || reloading} onClick={() => { setDraft(null); setFailure(null) }}><X />放棄草稿</Button>
      <Button type="button" disabled={busy || stale || reloading} onClick={() => void apply()}><Check />套用並儲存</Button>
    </div>}
  </section>
}
