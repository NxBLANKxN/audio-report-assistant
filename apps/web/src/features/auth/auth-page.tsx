import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { ArrowRight, AudioLines } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, Notice } from '@/components/form-field'
import { apiClient, errorMessage, queryClient, trpc } from '@/lib/api'

export function AuthPage() {
  const [register, setRegister] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const auth = useMutation({
    mutationFn: (input: { username: string; password: string }) => register ? apiClient.auth.register.mutate(input) : apiClient.auth.login.mutate(input),
    onSuccess: user => { setPassword(''); queryClient.clear(); queryClient.setQueryData(trpc.auth.me.queryKey(), user) },
  })
  return <main className="auth-surface relative isolate grid min-h-dvh place-items-center overflow-hidden px-4 py-8 sm:p-8">
    <svg aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 -z-10 h-32 w-full -translate-y-1/2 text-primary/15 sm:h-56" viewBox="0 0 1440 200" preserveAspectRatio="none" fill="none">
      <path d="M0 100h148l26-24 24 48 30-71 27 97 29-50h872l28-39 28 77 26-60 24 22h178" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      <path d="M0 132h165l27-15 29 24 28-9h930l27-18 26 29 26-11h182" stroke="currentColor" vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="grid w-full max-w-md gap-5 sm:gap-7"><div className="flex items-center justify-center gap-3"><span className="grid size-11 place-items-center rounded-xl bg-primary text-primary-foreground shadow-md shadow-primary/20"><AudioLines className="size-6" /></span><span className="font-semibold">AI助理系統</span></div><Card className="rounded-2xl shadow-xl shadow-primary/10 ring-primary/15 [--card-spacing:--spacing(5)] sm:[--card-spacing:--spacing(7)]"><CardHeader><CardTitle className="text-2xl">{register ? '註冊' : '登入'}</CardTitle></CardHeader><CardContent><form onSubmit={event => { event.preventDefault(); auth.mutate({ username, password }) }}><fieldset disabled={auth.isPending} className="grid min-w-0 gap-5"><Field label="使用者名稱" value={username} onChange={event => setUsername(event.target.value)} autoComplete="username" required minLength={3} maxLength={32} pattern="[a-zA-Z0-9_]+" hint={register ? '3–32 個英文字母、數字或底線。' : undefined} /><Field label="密碼" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={register ? 'new-password' : 'current-password'} required minLength={12} maxLength={128} hint={register ? '至少 12 個字元。' : undefined} />{auth.error && <Notice error>{errorMessage(auth.error)}</Notice>}<Button type="submit" size="lg" className="w-full">{auth.isPending ? '處理中…' : register ? '建立帳號' : '登入'}<ArrowRight /></Button><Button type="button" variant="ghost" onClick={() => { setRegister(!register); auth.reset(); setPassword('') }}>{register ? '返回登入' : '建立帳號'}</Button></fieldset></form></CardContent></Card></div></main>
}
