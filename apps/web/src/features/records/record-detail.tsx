import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Check, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Notice } from '@/components/form-field'
import { ReportEditor } from '@/features/reports/report-editor'
import { ReportExport } from '@/features/reports/report-export'
import { errorMessage, queryClient, trpc } from '@/lib/api'
import type { ApiOutputs } from '@/lib/api'
import { stepLabel, workflowSteps } from './workflow-steps'
import { RecordActions } from './record-actions'
import { useNameCollision } from '@/hooks/use-name-collision'
import { formatDateTime } from '@/lib/date-time'
import { AudioSourceStep } from './audio-source-step'
import { TranscriptStep } from './transcript-step'

type RecordData = ApiOutputs['records']['get']
type Props = { record: RecordData; onDirty: (dirty: boolean) => void; canLeave: () => Promise<boolean>; onBack: () => void; onOpenTemplates: () => void; onDeleted: () => void; onSelectedRecord: (id: string) => void }
export function RecordDetail({ record, onDirty, canLeave, onBack, onOpenTemplates, onDeleted, onSelectedRecord }: Props) {
  const [failure, setFailure] = useState<string | null>(null)
  async function accept(next: RecordData) {
    onDirty(false)
    queryClient.setQueryData(trpc.records.get.queryKey({ id: next.id }), next)
    await queryClient.invalidateQueries({ queryKey: trpc.records.list.queryKey() })
  }
  const manual = useMutation(trpc.records.chooseManual.mutationOptions({ onSuccess: accept }))
  const setStep = useMutation(trpc.records.setStep.mutationOptions({ onSuccess: accept }))
  const report = useQuery(trpc.reports.get.queryOptions({ id: record.reportId ?? '' }, { enabled: !!record.reportId }))
  async function go(step: number, alreadySaved = false) {
    if (step === record.currentStep || (!alreadySaved && !await canLeave())) return
    setFailure(null)
    const latest = queryClient.getQueryData(trpc.records.get.queryKey({ id: record.id })) ?? record
    try { await setStep.mutateAsync({ id: latest.id, revision: latest.revision, step }) }
    catch (error) { setFailure(errorMessage(error)) }
  }
  async function chooseManual() {
    setFailure(null)
    try { await manual.mutateAsync({ id: record.id, revision: record.revision }) }
    catch (error) { setFailure(errorMessage(error)) }
  }
  return <div className="grid gap-6">
    <div className="flex flex-wrap items-center justify-between gap-3"><Button variant="ghost" onClick={onBack}><ArrowLeft />返回紀錄清單</Button><div className="flex items-center gap-2"><Badge variant="secondary">已儲存</Badge><RecordActions record={record} canLeave={canLeave} onUpdated={next => { onDirty(false); onSelectedRecord(next.id) }} onDeleted={() => { onDirty(false); onDeleted() }} /></div></div>
    <div><h1 className="text-2xl font-semibold tracking-tight break-words sm:text-3xl">{record.title}</h1></div>
    <ol className="grid grid-cols-3 gap-2 rounded-2xl border bg-card p-3 sm:grid-cols-6" aria-label="紀錄處理步驟">{workflowSteps.map((label, index) => {
      const step = index + 1
      const current = record.currentStep === step
      const finished = step === 1 || step < record.currentStep
      return <li key={label}><Button variant={current ? 'secondary' : 'ghost'} className="h-auto w-full flex-col gap-2 px-1 py-3 text-xs" disabled={step === 1 || step > record.availableStep || (step > 2 && record.pendingAudioCount > 0) || manual.isPending || setStep.isPending} aria-current={current ? 'step' : undefined} onClick={() => void go(step)}><span className={`grid size-7 place-items-center rounded-full border ${current ? 'border-primary bg-primary text-primary-foreground' : finished ? 'border-primary/20 bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}>{finished ? <Check className="size-3.5" /> : step}</span>{label}</Button></li>
    })}</ol>
    {failure && <Notice error>{failure}</Notice>}
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_260px]">
      <div className="min-w-0">
        {record.currentStep === 2 && <AudioSourceStep key={record.id} record={record} onDirty={onDirty} onSaved={accept} onManual={chooseManual} />}
        {record.currentStep === 3 && <TranscriptStep key={`${record.id}-${record.revision}`} record={record} onDirty={onDirty} onSaved={accept} />}
        {record.currentStep === 4 && <TemplateStep record={record} onCreated={accept} onOpenTemplates={onOpenTemplates} onContinue={() => go(5)} onReviewTranscript={() => go(3)} />}
        {(record.currentStep === 5 || record.currentStep === 6) && report.isPending && <Notice>載入報告中…</Notice>}
        {(record.currentStep === 5 || record.currentStep === 6) && report.error && <Notice error>{errorMessage(report.error)}<Button variant="outline" onClick={() => void report.refetch()}>重試</Button></Notice>}
        {record.currentStep === 5 && report.data && <ReportEditor key={report.data.id} initial={report.data} onDirty={onDirty} onContinue={() => go(6, true)} onDeleted={() => { void queryClient.invalidateQueries({ queryKey: trpc.records.get.queryKey({ id: record.id }) }) }} />}
        {record.currentStep === 6 && report.data && <div className="grid gap-4"><ReportExport key={`${report.data.id}-${report.data.revision}`} report={report.data} /><Button variant="outline" className="justify-self-start" onClick={() => void go(5)}><ArrowLeft />返回編輯報告</Button></div>}
      </div>
      <Card className="shadow-none"><CardHeader><CardTitle className="text-sm">紀錄摘要</CardTitle></CardHeader><CardContent className="grid gap-4 text-xs"><dl className="grid gap-4"><div><dt className="text-muted-foreground">目前步驟</dt><dd className="mt-1.5 font-medium">{record.currentStep} / 6 · {stepLabel(record.currentStep)}</dd></div><div><dt className="text-muted-foreground">內容來源</dt><dd className="mt-1.5">{record.audioCount ? `${record.audioCount} 段音訊` : record.sourceType === 'manual' ? '手動逐字稿' : '尚未選擇'}</dd></div><div><dt className="text-muted-foreground">逐字稿</dt><dd className="mt-1.5">{record.transcriptConfirmed ? record.transcriptText.trim() ? '已確認' : '本次略過' : '待確認'}</dd></div><div><dt className="text-muted-foreground">建立時間</dt><dd className="mt-1.5">{formatDateTime(record.createdAt)}</dd></div><div><dt className="text-muted-foreground">更新時間</dt><dd className="mt-1.5">{formatDateTime(record.updatedAt)}</dd></div></dl></CardContent></Card>
    </div>
  </div>
}

function TemplateStep({ record, onCreated, onOpenTemplates, onContinue, onReviewTranscript }: { record: RecordData; onCreated: (record: RecordData) => Promise<void>; onOpenTemplates: () => void; onContinue: () => Promise<void>; onReviewTranscript: () => Promise<void> }) {
  const templates = useQuery(trpc.templates.list.queryOptions())
  const [templateId, setTemplateId] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const create = useMutation(trpc.records.createReport.mutationOptions())
  const [working, setWorking] = useState(false)
  const collision = useNameCollision()
  const selected = templates.data?.find(template => template.id === templateId)
  async function submit() {
    if (working) return
    setFailure(null); setWorking(true)
    try {
      const result = await collision.run(choice => create.mutateAsync({ id: record.id, revision: record.revision, templateId, collision: choice }))
      if (!result) return
      queryClient.setQueryData(trpc.reports.get.queryKey({ id: result.report.id }), result.report)
      await onCreated(result.record)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.reports.list.queryKey() }),
        queryClient.invalidateQueries({ queryKey: trpc.records.pathKey() }),
      ])
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setWorking(false) }
  }
  if (record.reportId) return <Card><CardHeader><CardTitle>這筆紀錄已建立報告</CardTitle></CardHeader><CardContent className="grid gap-5"><Notice>此紀錄已有報告，請接續編輯。</Notice><Button className="justify-self-end" onClick={() => void onContinue()}>接續編輯既有報告<ArrowRight /></Button></CardContent></Card>
  if (!record.transcriptConfirmed) return <Card><CardHeader><CardTitle>選擇範本</CardTitle></CardHeader><CardContent className="grid gap-4"><Notice>逐字稿有未確認的變更，請先確認。</Notice><Button className="justify-self-end" onClick={() => void onReviewTranscript()}>確認逐字稿<ArrowRight /></Button></CardContent></Card>
  return <>{collision.dialog}<Card className="shadow-sm"><CardHeader><CardTitle>選擇這次報告的範本</CardTitle></CardHeader><CardContent><form onSubmit={event => { event.preventDefault(); void submit() }}><fieldset className="grid min-w-0 gap-5" disabled={working}>
    {templates.isPending && <Notice>載入範本中…</Notice>}{templates.error && <Notice error>{errorMessage(templates.error)}</Notice>}
    <div className="grid gap-2"><Label htmlFor="workflow-template">報告範本</Label><NativeSelect className="w-full" id="workflow-template" required value={templateId} onChange={event => setTemplateId(event.target.value)}><NativeSelectOption value="">請選擇範本</NativeSelectOption>{templates.data?.map(template => <NativeSelectOption key={template.id} value={template.id}>{template.name}</NativeSelectOption>)}</NativeSelect></div>
    {selected && <div className="rounded-xl border bg-muted/20 p-5"><p className="font-medium">{selected.name}</p><p className="mt-2 text-xs leading-6 text-muted-foreground">{selected.description || '此範本尚無說明。'}</p><ul className="mt-4 grid gap-2 text-sm">{selected.sections.map((section, index) => <li key={section.key} className="flex gap-3"><span className="text-muted-foreground">{String(index + 1).padStart(2, '0')}</span>{section.heading}</li>)}</ul></div>}
    {templates.data?.length === 0 && <Notice>請先建立範本。</Notice>}
    
    {failure && <Notice error>{failure}</Notice>}<div className="flex flex-wrap justify-between gap-3"><Button type="button" variant="outline" onClick={onOpenTemplates} disabled={working}><FileText />管理範本</Button><Button type="submit" disabled={working || !selected}>建立報告並繼續<ArrowRight /></Button></div>
  </fieldset></form></CardContent></Card></>
}
