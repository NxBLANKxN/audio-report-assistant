import { useId } from 'react'
import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription } from '@/components/ui/alert'

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }
export function Field({ label, hint, id, ...props }: FieldProps) {
  const generated = useId()
  const inputId = id ?? generated
  return <div className="grid gap-2">
    <Label htmlFor={inputId}>{label}</Label>
    <Input id={inputId} aria-describedby={hint ? `${inputId}-hint` : undefined} {...props} />
    {hint && <p className="text-xs leading-5 text-muted-foreground" id={`${inputId}-hint`}>{hint}</p>}
  </div>
}

type TextFieldProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }
export function TextField({ label, hint, id, ...props }: TextFieldProps) {
  const generated = useId()
  const inputId = id ?? generated
  return <div className="grid gap-2">
    <Label htmlFor={inputId}>{label}</Label>
    <Textarea id={inputId} aria-describedby={hint ? `${inputId}-hint` : undefined} {...props} />
    {hint && <p className="text-xs leading-5 text-muted-foreground" id={`${inputId}-hint`}>{hint}</p>}
  </div>
}

export function Notice({ children, error = false }: { children: React.ReactNode; error?: boolean }) {
  return <Alert variant={error ? 'destructive' : 'default'} role={error ? 'alert' : 'status'}><AlertDescription className="break-words leading-6">{children}</AlertDescription></Alert>
}
