import { useEffect, useRef, useState } from 'react'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'

type Question = { title: string; description: string; destructive: boolean }
export function useConfirmation() {
  const [question, setQuestion] = useState<Question | null>(null)
  const resolver = useRef<((value: boolean) => void) | null>(null)
  useEffect(() => () => { resolver.current?.(false); resolver.current = null }, [])
  function finish(value: boolean) {
    const resolve = resolver.current
    resolver.current = null
    setQuestion(null)
    resolve?.(value)
  }
  function confirm(title: string, description: string, destructive = false): Promise<boolean> {
    if (resolver.current) return Promise.resolve(false)
    setQuestion({ title, description, destructive })
    return new Promise(resolve => { resolver.current = resolve })
  }
  const dialog = <AlertDialog open={!!question} onOpenChange={open => { if (!open) finish(false) }}>
    <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{question?.title}</AlertDialogTitle><AlertDialogDescription>{question?.description}</AlertDialogDescription></AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel onClick={() => finish(false)}>取消</AlertDialogCancel><AlertDialogAction variant={question?.destructive ? 'destructive' : 'default'} onClick={() => finish(true)}>確認</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
  return { confirm, dialog }
}
