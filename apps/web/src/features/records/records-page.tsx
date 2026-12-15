import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, AudioLines, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Skeleton } from '@/components/ui/skeleton'
import { Field, Notice } from '@/components/form-field'
import { errorMessage, queryClient, trpc } from '@/lib/api'
import { RecordDetail } from './record-detail'
import { RecordActions } from './record-actions'
import { stepLabel } from './workflow-steps'
import { useNameCollision } from '@/hooks/use-name-collision'
import { formatDateTime } from '@/lib/date-time'

type Props = { onDirty: (dirty: boolean) => void; canLeave: () => Promise<boolean>; onOpenTemplates: () => void }
export function RecordsPage({ onDirty, canLeave, onOpenTemplates }: Props) {
  const records = useQuery(trpc.records.list.queryOptions())
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detailVersion, setDetailVersion] = useState(0)
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')
  const [search, setSearch] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const collision = useNameCollision()
  const create = useMutation(trpc.records.create.mutationOptions())
  const record = useQuery(trpc.records.get.queryOptions({ id: selectedId ?? '' }, { enabled: !!selectedId }))
  async function show(id: string | null, isNew = false) {
    if (!await canLeave()) return
    onDirty(false); setSelectedId(id); setCreating(isNew); setTitle(''); setFailure(null)
  }
  async function submit() {
    if (saving) return
    setFailure(null); setSaving(true)
    try {
      const result = await collision.run(choice => create.mutateAsync({ title, collision: choice }))
      if (!result) return
      queryClient.setQueryData(trpc.records.get.queryKey({ id: result.id }), result)
      onDirty(false); setSelectedId(result.id); setCreating(false)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: trpc.records.list.queryKey() }),
        queryClient.invalidateQueries({ queryKey: trpc.reports.pathKey() }),
      ])
    } catch (error) { setFailure(errorMessage(error)) }
    finally { setSaving(false) }
  }
  if (selectedId) return <>{record.isPending && <Skeleton className="h-96 w-full" />}{record.error && <div className="grid gap-4"><Notice error>{errorMessage(record.error)}</Notice><div className="flex gap-3"><Button variant="outline" onClick={() => void show(null)}><ArrowLeft />返回清單</Button><Button onClick={() => void record.refetch()}>重新載入</Button></div></div>}{record.data && <RecordDetail key={`${record.data.id}-${detailVersion}`} record={record.data} onDirty={onDirty} canLeave={canLeave} onBack={() => void show(null)} onOpenTemplates={onOpenTemplates} onDeleted={() => { onDirty(false); setSelectedId(null) }} onSelectedRecord={id => { setSelectedId(id); setDetailVersion(version => version + 1) }} />}</>
  if (creating) return <>{collision.dialog}<div className="mx-auto grid max-w-2xl gap-6"><Button variant="ghost" className="justify-self-start" onClick={() => void show(null)}><ArrowLeft />返回紀錄清單</Button><Card className="shadow-sm"><CardHeader><Badge variant="outline">1 / 6</Badge><CardTitle className="mt-3 text-xl">建立一筆新的轉錄紀錄</CardTitle></CardHeader><CardContent><form onSubmit={event => { event.preventDefault(); void submit() }}><fieldset disabled={saving} className="grid min-w-0 gap-6"><Field label="紀錄名稱" required maxLength={200} value={title} placeholder="例如：產品需求討論會議" onChange={event => { setTitle(event.target.value); onDirty(!!event.target.value) }} />{failure && <Notice error>{failure}</Notice>}<Button type="submit" disabled={saving || !title.trim()} className="justify-self-end">建立並選擇來源<ArrowRight /></Button></fieldset></form></CardContent></Card></div></>
  const filtered = records.data?.filter(item => item.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())) ?? []
  return <div className="grid gap-7"><header className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight">轉錄紀錄</h1></div><Button size="lg" onClick={() => void show(null, true)}><Plus />新增轉錄紀錄</Button></header>
    <Card className="shadow-sm"><CardHeader className="gap-4 sm:flex sm:flex-row sm:items-center sm:justify-between"><CardTitle>我的紀錄</CardTitle><div className="relative w-full sm:w-64"><Search className="pointer-events-none absolute top-2 left-2.5 size-4 text-muted-foreground" /><Input aria-label="搜尋紀錄名稱" className="pl-9" placeholder="搜尋紀錄名稱…" value={search} onChange={event => setSearch(event.target.value)} /></div></CardHeader><CardContent>
      {records.error && <Notice error>{errorMessage(records.error)}<Button variant="outline" onClick={() => void records.refetch()}>重新載入</Button></Notice>}
      {records.isPending ? <div className="grid gap-3"><Skeleton className="h-12" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div> : !records.error && filtered.length ? <Table><TableHeader><TableRow><TableHead>紀錄名稱</TableHead><TableHead>目前進度</TableHead><TableHead className="hidden md:table-cell">更新時間</TableHead><TableHead className="text-right">操作</TableHead></TableRow></TableHeader><TableBody>{filtered.map(item => <TableRow key={item.id}><TableCell className="max-w-64 font-medium whitespace-normal break-words">{item.title}<p className="mt-1 text-xs font-normal text-muted-foreground">{item.audioCount ? `${item.audioCount} 段音訊` : item.sourceType === 'manual' ? '手動逐字稿' : '等待選擇來源'}</p><p className="mt-1 text-xs font-normal text-muted-foreground md:hidden">{formatDateTime(item.updatedAt)}</p></TableCell><TableCell><Badge variant={item.currentStep === 6 ? 'default' : 'secondary'}>{stepLabel(item.currentStep)}</Badge></TableCell><TableCell className="hidden text-xs text-muted-foreground md:table-cell">{formatDateTime(item.updatedAt)}</TableCell><TableCell className="text-right"><div className="flex flex-wrap items-center justify-end gap-1"><Button variant="ghost" onClick={() => void show(item.id)}>繼續<ArrowRight /></Button><RecordActions record={item} canLeave={canLeave} /></div></TableCell></TableRow>)}</TableBody></Table> : !records.error && <div className="grid justify-items-center gap-3 py-16 text-center"><span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-primary"><AudioLines className="size-6" /></span><h2 className="mt-2 font-medium">{search ? '找不到符合的紀錄' : '建立你的第一筆紀錄'}</h2>{search && <p className="text-sm text-muted-foreground">試試其他名稱。</p>}{!search && <Button className="mt-2" onClick={() => void show(null, true)}><Plus />新增轉錄紀錄</Button>}</div>}
    </CardContent></Card>
  </div>
}
