import { useEffect, useRef, useState } from 'react'
import { useIsMutating, useMutation, useQuery } from '@tanstack/react-query'
import { AudioLines, FileText, LayoutTemplate, LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Notice } from '@/components/form-field'
import { AuthPage } from '@/features/auth/auth-page'
import { TemplatesPage } from '@/features/templates/templates-page'
import { ReportsPage } from '@/features/reports/reports-page'
import { RecordsPage } from '@/features/records/records-page'
import { useConfirmation } from '@/hooks/use-confirmation'
import { errorMessage, queryClient, trpc } from '@/lib/api'

type Page = 'records' | 'templates' | 'reports'
const navigation = [
  { id: 'records', name: '轉錄紀錄', icon: AudioLines },
  { id: 'templates', name: '報告範本', icon: LayoutTemplate },
  { id: 'reports', name: '所有報告', icon: FileText },
] as const
function App() {
  const me = useQuery(trpc.auth.me.queryOptions())
  const [page, setPage] = useState<Page>('records')
  const [dirty, setDirtyState] = useState(false)
  const dirtyRef = useRef(false)
  const mutationsPending = useIsMutating()
  const { confirm, dialog } = useConfirmation()
  function onDirty(value: boolean) { dirtyRef.current = value; setDirtyState(value) }
  const logout = useMutation(trpc.auth.logout.mutationOptions({ onSuccess: () => {
    onDirty(false); setPage('records'); queryClient.clear(); queryClient.setQueryData(trpc.auth.me.queryKey(), null)
  } }))
  useEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [dirty])
  async function canLeave() {
    if (queryClient.isMutating()) return false
    return !dirtyRef.current || await confirm('有尚未儲存的內容', '離開後將放棄目前的編輯，確定繼續嗎？')
  }
  async function navigate(next: Page) {
    if (next === page || !await canLeave()) return
    onDirty(false); setPage(next)
  }
  if (me.isPending) return <main className="grid min-h-dvh place-content-center justify-items-center gap-4"><AudioLines className="size-7 animate-pulse text-primary" /><p className="text-sm text-muted-foreground">開啟你的工作空間…</p></main>
  if (me.error) return <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-4 p-6"><Notice error>無法連線至後端：{errorMessage(me.error)}</Notice><Button onClick={() => void me.refetch()}>重新連線</Button><p className="text-xs text-muted-foreground">請確認後端已啟動；若提示資料庫版本，需先完成備份與 migration。</p></main>
  if (!me.data) return <AuthPage />
  return <>{dialog}<div className="workspace-surface min-h-dvh lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
    <aside className="flex flex-col gap-6 border-b bg-card p-5 lg:sticky lg:top-0 lg:h-dvh lg:border-r lg:border-b-0 lg:py-8">
      <div className="workspace-brand flex items-center gap-3 rounded-xl px-2 py-2"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm shadow-primary/20"><AudioLines className="size-5" /></span><div><p className="font-semibold tracking-tight">AI助理系統</p></div></div>
      <div className="grid gap-3"><nav className="flex flex-wrap gap-1 lg:grid" aria-label="主要導覽">{navigation.map(item => <Button key={item.id} variant={page === item.id ? 'secondary' : 'ghost'} className="justify-start gap-3 aria-[current=page]:bg-primary/10 aria-[current=page]:text-primary lg:w-full" aria-current={page === item.id ? 'page' : undefined} disabled={mutationsPending > 0} onClick={() => void navigate(item.id)}><item.icon className="size-4" />{item.name}</Button>)}</nav></div>
      
      <div className="lg:mt-auto"><Separator className="mb-4 hidden lg:block" /><div className="flex items-center gap-3"><Avatar size="sm"><AvatarFallback>{me.data.username[0].toUpperCase()}</AvatarFallback></Avatar><span className="min-w-0 flex-1 truncate text-sm">{me.data.username}</span><Button variant="ghost" size="icon" disabled={mutationsPending > 0} aria-label="登出" onClick={() => { void (async () => { if (await canLeave()) logout.mutate() })() }}><LogOut /></Button></div>{logout.error && <div className="mt-3"><Notice error>{errorMessage(logout.error)}</Notice></div>}</div>
    </aside>
    <main className="min-w-0 px-4 pb-10 sm:px-7 xl:px-10"><div className="mx-auto max-w-7xl"><header className="mb-4 flex min-h-4 items-center justify-end pt-4 text-xs lg:mb-6 lg:min-h-12">{(mutationsPending > 0 || dirty) && <Badge variant="outline">{mutationsPending ? '處理中…' : '尚未儲存'}</Badge>}</header>
      {page === 'records' && <RecordsPage onDirty={onDirty} canLeave={canLeave} onOpenTemplates={() => void navigate('templates')} />}
      {page === 'templates' && <TemplatesPage onDirty={onDirty} canLeave={canLeave} />}
      {page === 'reports' && <ReportsPage onDirty={onDirty} canLeave={canLeave} />}
    </div></main>
  </div></>
}
export default App
