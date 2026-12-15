import { useEffect, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, Notice } from '@/components/form-field'
import { useConfirmation } from '@/hooks/use-confirmation'
import { errorMessage, queryClient, trpc } from '@/lib/api'
import type { ApiOutputs } from '@/lib/api'
import { useNameCollision } from '@/hooks/use-name-collision'

type RecordData = ApiOutputs['records']['get']
type Target = Pick<RecordData, 'id' | 'title' | 'revision' | 'reportId'>
export function RecordActions({ record, canLeave, onUpdated, onDeleted }: {
  record: Target
  canLeave: () => Promise<boolean>
  onUpdated?: (record: RecordData) => void
  onDeleted?: () => void
}) {
  const [editing, setEditing] = useState<Target | null>(null)
  const [title, setTitle] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const [actionFailure, setActionFailure] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const { confirm, dialog } = useConfirmation()
  const collision = useNameCollision()
  const update = useMutation(trpc.records.update.mutationOptions())
  const remove = useMutation(trpc.records.delete.mutationOptions())
  const dirty = !!editing && title !== editing.title
  useEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [dirty])
  async function openEditor() {
    if (!await canLeave()) return
    setActionFailure(null); setFailure(null); setTitle(record.title); setEditing({ ...record })
  }
  async function closeEditor() {
    if (working) return
    if (dirty && !await confirm('放棄編輯？', '名稱尚未儲存。')) return
    setEditing(null); setFailure(null)
  }
  async function save() {
    if (!editing || working) return
    setWorking(true); setFailure(null)
    try {
      const result = await collision.run(choice => update.mutateAsync({ id: editing.id, revision: editing.revision, title, collision: choice }))
      if (!result) return
      await queryClient.cancelQueries({ queryKey: trpc.records.get.queryKey({ id: result.id }) })
      queryClient.setQueryData(trpc.records.get.queryKey({ id: result.id }), result)
      const { transcriptText: _text, ...summary } = result
      queryClient.setQueryData(trpc.records.list.queryKey(), items => items ? [summary, ...items.filter(item => item.id !== editing.id && item.id !== result.id)] : items)
      onUpdated?.(result); setEditing(null)
      if (editing.id !== result.id) {
        await queryClient.cancelQueries({ queryKey: trpc.records.get.queryKey({ id: editing.id }) })
        queryClient.removeQueries({ queryKey: trpc.records.get.queryKey({ id: editing.id }) })
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.records.list.queryKey() }),
        queryClient.invalidateQueries({ queryKey: trpc.reports.pathKey() }),
      ])
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setWorking(false) }
  }
  async function deleteRecord() {
    if (!await canLeave()) return
    const target = { ...record }
    const message = target.reportId ? '紀錄與逐字稿將永久刪除，報告會保留。' : '紀錄與逐字稿將永久刪除。'
    if (!await confirm(`刪除「${target.title}」？`, message, true)) return
    setWorking(true); setActionFailure(null)
    try {
      const result = await remove.mutateAsync({ id: target.id, revision: target.revision })
      await queryClient.cancelQueries({ queryKey: trpc.records.get.queryKey({ id: target.id }) })
      queryClient.setQueryData(trpc.records.list.queryKey(), items => items?.filter(item => item.id !== target.id))
      onDeleted?.()
      queryClient.removeQueries({ queryKey: trpc.records.get.queryKey({ id: target.id }) })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.records.list.queryKey() }),
        queryClient.invalidateQueries({ queryKey: trpc.reports.list.queryKey() }),
        ...(result.reportId ? [queryClient.invalidateQueries({ queryKey: trpc.reports.get.queryKey({ id: result.reportId }) })] : []),
      ])
    } catch (error) { setActionFailure(errorMessage(error)) }
    finally { setWorking(false) }
  }
  return <>{dialog}{collision.dialog}<div className="inline-flex flex-wrap items-center justify-end gap-1">
    <Button type="button" variant="ghost" size="icon" aria-label={`編輯紀錄：${record.title}`} title="編輯" disabled={working} onClick={() => void openEditor()}><Pencil /></Button>
    <Button type="button" variant="ghost" size="icon" className="text-destructive hover:text-destructive" aria-label={`刪除紀錄：${record.title}`} title="刪除" disabled={working} onClick={() => void deleteRecord()}><Trash2 /></Button>
    {actionFailure && <div className="w-full text-left"><Notice error>{actionFailure}</Notice></div>}
  </div><Dialog open={!!editing} onOpenChange={open => { if (!open) void closeEditor() }}><DialogContent showCloseButton={!working}>
    <DialogHeader><DialogTitle>編輯紀錄</DialogTitle><DialogDescription className="sr-only">修改紀錄名稱</DialogDescription></DialogHeader>
    <form onSubmit={event => { event.preventDefault(); void save() }}><fieldset disabled={working} className="grid min-w-0 gap-5">
      <Field label="紀錄名稱" required maxLength={200} value={title} autoFocus onChange={event => setTitle(event.target.value)} />
      {failure && <Notice error>{failure}</Notice>}
      <DialogFooter><Button type="button" variant="outline" disabled={working} onClick={() => void closeEditor()}>取消</Button><Button type="submit" disabled={working || !title.trim()}>{working ? '儲存中…' : '儲存'}</Button></DialogFooter>
    </fieldset></form>
  </DialogContent></Dialog></>
}
