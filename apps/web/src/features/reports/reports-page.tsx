import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Notice } from '@/components/form-field'
import { errorMessage, trpc } from '@/lib/api'
import { ReportEditor } from './report-editor'
import { ReportExport } from './report-export'
import { formatDateTime } from '@/lib/date-time'

export function ReportsPage({ onDirty, canLeave }: { onDirty: (dirty: boolean) => void; canLeave: () => Promise<boolean> }) {
  const reports = useQuery(trpc.reports.list.queryOptions())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const report = useQuery(trpc.reports.get.queryOptions({ id: selectedId ?? '' }, { enabled: !!selectedId }))
  async function select(id: string) {
    if (id === selectedId || !await canLeave()) return
    onDirty(false); setSelectedId(id); setExporting(false)
  }
  return <div className="grid gap-7"><header><h1 className="text-3xl font-semibold tracking-tight">所有報告</h1></header>{reports.error && <Notice error>{errorMessage(reports.error)}</Notice>}<div className="grid items-start gap-6 xl:grid-cols-[240px_minmax(0,1fr)]"><aside className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1" aria-label="報告清單">{reports.isPending && <Notice>載入中…</Notice>}{reports.data?.map(item => <Button key={item.id} className="h-auto min-w-0 justify-start px-4 py-4 text-left whitespace-normal" variant={selectedId === item.id ? 'secondary' : 'outline'} aria-pressed={selectedId === item.id} onClick={() => void select(item.id)}><span className="grid min-w-0 gap-2"><span className="break-words">{item.title}</span><span className="text-xs font-normal text-muted-foreground">{formatDateTime(item.updatedAt)}</span></span></Button>)}</aside><div className="grid min-w-0 gap-4">{!selectedId && <Card className="min-h-80 justify-center border-dashed shadow-none"><CardContent className="grid justify-items-center gap-4 p-8 text-center"><FileText className="size-8 text-primary/60" /><h2 className="font-medium">選擇報告</h2></CardContent></Card>}{selectedId && report.isPending && <Notice>載入報告中…</Notice>}{report.error && <Notice error>{errorMessage(report.error)}</Notice>}{report.data && selectedId && (exporting ? <><ReportExport key={`${report.data.id}-${report.data.revision}`} report={report.data} /><Button variant="outline" className="justify-self-start" onClick={() => setExporting(false)}>返回編輯</Button></> : <ReportEditor key={report.data.id} initial={report.data} onDirty={onDirty} onDeleted={() => setSelectedId(null)} onReplaced={next => setSelectedId(next.id)} onContinue={async () => { setExporting(true) }} />)}</div></div></div>
}
