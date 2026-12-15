import { useState } from 'react'
import { Download, FileCheck2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Notice } from '@/components/form-field'
import { errorMessage } from '@/lib/api'
import type { ApiOutputs } from '@/lib/api'

export function ReportExport({ report }: { report: ApiOutputs['reports']['get'] }) {
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [downloaded, setDownloaded] = useState(false)
  async function download() {
    setPending(true); setFailure(null); setDownloaded(false)
    try {
      const response = await fetch(`/api/reports/${report.id}/export`, { credentials: 'same-origin' })
      if (!response.ok) throw new Error('無法下載報告，請確認登入狀態後重試。')
      const url = URL.createObjectURL(await response.blob())
      const anchor = document.createElement('a')
      anchor.href = url; anchor.download = `${report.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')}.md`
      document.body.append(anchor); anchor.click(); anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDownloaded(true)
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setPending(false) }
  }
  return <Card className="shadow-sm"><CardHeader><div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary"><FileCheck2 className="size-5" /></span><div><CardTitle>匯出報告</CardTitle></div></div></CardHeader><CardContent className="grid gap-5"><div className="flex flex-wrap justify-between gap-3 rounded-xl border bg-muted/20 p-4"><div><p className="font-medium">{report.title}</p><p className="mt-2 text-xs text-muted-foreground">範本：{report.templateSnapshot.name}</p></div><Badge variant="secondary">Markdown · .md</Badge></div>
    <pre className="max-h-96 overflow-auto rounded-xl border bg-muted/20 p-5 font-mono text-xs leading-7 whitespace-pre-wrap break-words" aria-label="匯出內容">{report.contentMarkdown || '（空白正文）'}</pre>
    {failure && <Notice error>{failure}</Notice>}{downloaded && <Notice>已送出下載。</Notice>}
    <div className="flex flex-wrap items-center justify-between gap-3"><Button disabled={pending} onClick={() => void download()}><Download />{pending ? '下載中…' : '下載 Markdown'}</Button></div>
  </CardContent></Card>
}
