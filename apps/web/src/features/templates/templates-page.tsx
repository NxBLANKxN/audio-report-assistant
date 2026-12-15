import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, FilePlus2, Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Field, Notice, TextField } from '@/components/form-field'
import { useConfirmation } from '@/hooks/use-confirmation'
import { errorMessage, queryClient, trpc } from '@/lib/api'
import type { ApiOutputs } from '@/lib/api'

type Template = ApiOutputs['templates']['get']
type Section = Template['sections'][number]
type Props = { onDirty: (dirty: boolean) => void; canLeave: () => Promise<boolean> }
const newSection = (): Section => ({ key: crypto.randomUUID(), heading: '', defaultContentMarkdown: '', generationInstruction: '' })
export function TemplatesPage({ onDirty, canLeave }: Props) {
  const templates = useQuery(trpc.templates.list.queryOptions())
  const [editing, setEditing] = useState<Template | 'new' | null>(null)
  async function select(value: Template | 'new') {
    if (value === 'new' && editing === 'new') return
    if (value !== 'new' && editing && editing !== 'new' && value.id === editing.id) return
    if (await canLeave()) { onDirty(false); setEditing(value) }
  }
  return <div className="grid gap-7"><header className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight">報告範本</h1></div><Button size="lg" onClick={() => void select('new')}><Plus />新增範本</Button></header>{templates.error && <Notice error>{errorMessage(templates.error)}<Button variant="outline" onClick={() => void templates.refetch()}>重試</Button></Notice>}<div className="grid items-start gap-6 xl:grid-cols-[240px_minmax(0,1fr)]"><aside className="grid gap-2 sm:grid-cols-2 xl:grid-cols-1" aria-label="範本清單">{templates.isPending && <Notice>載入中…</Notice>}{templates.data?.length === 0 && <Card><CardContent className="grid justify-items-center gap-3 py-6 text-center"><FilePlus2 className="size-6 text-muted-foreground" /><p className="text-sm">尚未建立範本</p></CardContent></Card>}{templates.data?.map(template => <Button key={template.id} variant={editing !== 'new' && editing?.id === template.id ? 'secondary' : 'outline'} aria-pressed={editing !== 'new' && editing?.id === template.id} className="h-auto min-w-0 justify-start px-4 py-4 text-left whitespace-normal" onClick={() => void select(template)}><span className="grid min-w-0 gap-2"><span className="break-words">{template.name}</span><span className="text-xs font-normal text-muted-foreground">{template.sections.length} 個章節</span></span></Button>)}</aside>{editing ? <TemplateEditor key={editing === 'new' ? 'new' : `${editing.id}-${editing.revision}`} template={editing === 'new' ? null : editing} onDirty={onDirty} onSaved={setEditing} onDeleted={() => setEditing(null)} /> : <Card className="min-h-80 justify-center border-dashed shadow-none"><CardContent className="grid justify-items-center gap-4 p-8 text-center"><FilePlus2 className="size-8 text-primary/60" /><h2 className="font-medium">選擇或新增範本</h2></CardContent></Card>}</div></div>
}
function TemplateEditor({ template, onDirty, onSaved, onDeleted }: { template: Template | null; onDirty: Props['onDirty']; onSaved: (template: Template) => void; onDeleted: () => void }) {
  const [name, setName] = useState(template?.name ?? '')
  const [description, setDescription] = useState(template?.description ?? '')
  const [sections, setSections] = useState<Section[]>(template?.sections ?? [{ ...newSection(), heading: '摘要' }])
  const [failure, setFailure] = useState<string | null>(null)
  const { confirm, dialog } = useConfirmation()
  const create = useMutation(trpc.templates.create.mutationOptions())
  const update = useMutation(trpc.templates.update.mutationOptions())
  const remove = useMutation(trpc.templates.delete.mutationOptions())
  const pending = create.isPending || update.isPending || remove.isPending
  const change = () => { onDirty(true); setFailure(null) }
  const editSection = (index: number, value: Partial<Section>) => { change(); setSections(sections.map((section, position) => position === index ? { ...section, ...value } : section)) }
  function move(index: number, delta: number) { change(); const next = [...sections]; [next[index], next[index + delta]] = [next[index + delta], next[index]]; setSections(next) }
  async function save() {
    try {
      const input = { name, description, sections }
      const result = template ? await update.mutateAsync({ ...input, id: template.id, revision: template.revision }) : await create.mutateAsync(input)
      onDirty(false); onSaved(result)
      await queryClient.invalidateQueries({ queryKey: trpc.templates.list.queryKey() })
    } catch (error) { setFailure(errorMessage(error)) }
  }
  async function deleteTemplate() {
    if (!template || !await confirm('刪除此範本？', '範本及未儲存的編輯將被刪除，既有報告會保留範本快照。', true)) return
    try {
      await remove.mutateAsync({ id: template.id, revision: template.revision })
      onDirty(false); onDeleted()
      await queryClient.invalidateQueries({ queryKey: trpc.templates.list.queryKey() })
    } catch (error) { setFailure(errorMessage(error)) }
  }
  return <>{dialog}<Card className="shadow-sm"><CardHeader><div className="flex flex-wrap justify-between gap-3"><CardTitle>{template ? '編輯範本' : '新增範本'}</CardTitle><Badge variant="secondary">{template ? '已儲存' : '尚未儲存'}</Badge></div></CardHeader><CardContent><form onSubmit={event => { event.preventDefault(); void save() }}><fieldset disabled={pending} className="grid min-w-0 gap-6"><Field label="範本名稱" value={name} maxLength={100} required onChange={event => { change(); setName(event.target.value) }} placeholder="例如：會議紀錄" /><TextField label="說明" value={description} maxLength={1000} rows={2} onChange={event => { change(); setDescription(event.target.value) }} placeholder="這個範本適合什麼情境？" /><Separator /><div className="flex items-center justify-between"><h2 className="text-sm font-medium">報告章節</h2><Badge variant="outline">{sections.length} / 30</Badge></div>{sections.map((section, index) => <Card key={section.key} className="bg-muted/15 shadow-none"><CardHeader><div className="flex items-center justify-between"><CardTitle className="text-sm">章節 {String(index + 1).padStart(2, '0')}</CardTitle><div className="flex gap-1"><Button type="button" variant="ghost" size="icon" aria-label={`章節 ${index + 1} 上移`} disabled={pending || index === 0} onClick={() => move(index, -1)}><ArrowUp /></Button><Button type="button" variant="ghost" size="icon" aria-label={`章節 ${index + 1} 下移`} disabled={pending || index === sections.length - 1} onClick={() => move(index, 1)}><ArrowDown /></Button><Button type="button" variant="ghost" size="icon" aria-label={`刪除章節 ${index + 1}`} disabled={pending || sections.length === 1} onClick={() => { change(); setSections(sections.filter((_, position) => position !== index)) }}><Trash2 /></Button></div></div></CardHeader><CardContent className="grid gap-4"><Field label="章節標題" value={section.heading} required maxLength={200} onChange={event => editSection(index, { heading: event.target.value })} /><TextField label="預填內容（Markdown）" value={section.defaultContentMarkdown} maxLength={10000} rows={3} onChange={event => editSection(index, { defaultContentMarkdown: event.target.value })} /><TextField label="AI 生成要求" value={section.generationInstruction} maxLength={2000} rows={2} onChange={event => editSection(index, { generationInstruction: event.target.value })} hint="不會匯出至報告正文。" /></CardContent></Card>)}<Button type="button" variant="outline" disabled={pending || sections.length >= 30} onClick={() => { change(); setSections([...sections, newSection()]) }}><Plus />新增章節</Button>{failure && <Notice error>{failure}</Notice>}<Separator /><div className="flex flex-wrap justify-between gap-3"><Button type="submit" disabled={pending}><Save />{pending ? '處理中…' : '儲存範本'}</Button>{template && <Button type="button" variant="destructive" disabled={pending} onClick={() => void deleteTemplate()}><Trash2 />刪除範本</Button>}</div></fieldset></form></CardContent></Card></>
}
