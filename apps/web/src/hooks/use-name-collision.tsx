import { useEffect, useRef, useState } from 'react'
import { TRPCClientError } from '@trpc/client'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { formatDateTime } from '@/lib/date-time'
import type { ApiInputs, AppRouter } from '@/lib/api'

type Resolution = NonNullable<ApiInputs['records']['create']['collision']>
type Conflict = NonNullable<NonNullable<TRPCClientError<AppRouter>['data']>['nameConflict']>

/** A cancelled collision leaves the caller's draft intact and performs no retry. */
export function useNameCollision() {
  const [question, setQuestion] = useState<Conflict | null>(null)
  const [targetId, setTargetId] = useState('')
  const resolver = useRef<((value: Resolution | null) => void) | null>(null)
  const running = useRef(false)
  useEffect(() => () => { resolver.current?.(null); resolver.current = null }, [])
  function finish(value: Resolution | null) {
    const resolve = resolver.current
    resolver.current = null
    setQuestion(null)
    resolve?.(value)
  }
  async function run<T,>(attempt: (resolution?: Resolution) => Promise<T>): Promise<T | null> {
    if (running.current) throw new Error('請先完成目前的儲存操作。')
    running.current = true
    let resolution: Resolution | undefined
    try {
      for (;;) {
        try { return await attempt(resolution) }
        catch (error) {
          const conflict = error instanceof TRPCClientError ? (error as TRPCClientError<AppRouter>).data?.nameConflict : undefined
          if (!conflict?.candidates.length) throw error
          setTargetId(conflict.candidates[0].id)
          setQuestion(conflict)
          const choice = await new Promise<Resolution | null>(resolve => { resolver.current = resolve })
          if (!choice) return null
          resolution = choice
        }
      }
    } finally { running.current = false }
  }
  const target = question?.candidates.find(candidate => candidate.id === targetId)
  const dialog = <AlertDialog open={!!question} onOpenChange={open => { if (!open) finish(null) }}>
    <AlertDialogContent className="sm:max-w-md"><AlertDialogHeader><AlertDialogTitle>已有同名{question?.kind === 'record' ? '紀錄' : '報告'}</AlertDialogTitle><AlertDialogDescription>{question?.kind === 'record'
      ? '覆蓋會取代既有逐字稿與進度，舊報告會保留並解除關聯。'
      : '覆蓋會取代報告內容；若屬其他紀錄，原紀錄會退回第 4 步。'}</AlertDialogDescription></AlertDialogHeader>
      <div className="grid min-w-0 gap-2"><Label htmlFor="collision-target">覆蓋對象</Label><NativeSelect id="collision-target" className="w-full" value={targetId} onChange={event => setTargetId(event.target.value)}>{question?.candidates.map(candidate => <NativeSelectOption key={candidate.id} value={candidate.id}>{candidate.title} · {formatDateTime(candidate.updatedAt)} · {candidate.id.slice(0, 8)}</NativeSelectOption>)}</NativeSelect><p className="break-words text-xs leading-6 text-muted-foreground">另存：{question?.suggestedTitle}</p></div>
      <AlertDialogFooter className="flex-wrap"><AlertDialogCancel onClick={() => finish(null)}>取消</AlertDialogCancel><AlertDialogAction variant="outline" onClick={() => finish({ action: 'number' })}>另存編號</AlertDialogAction><AlertDialogAction variant="destructive" disabled={!target} onClick={() => { if (target) finish({ action: 'overwrite', targetId: target.id, targetRevision: target.revision }) }}>覆蓋</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
  return { run, dialog }
}
