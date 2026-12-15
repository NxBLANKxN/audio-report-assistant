import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Notice } from '@/components/form-field'
import { errorMessage } from '@/lib/api'
import type { AudioInputSelection } from './audio-inputs'
import { audioQualities, type AudioBitrate } from './audio-quality'

export function AudioInputSettings({ value, onChange, bitrate, onBitrateChange, disabled, level, microphoneLabel, sharedLabel, onBusyChange }: {
  value: AudioInputSelection; onChange: (value: AudioInputSelection) => void; disabled: boolean;
  bitrate: AudioBitrate; onBitrateChange: (bitrate: AudioBitrate) => void;
  level: number; microphoneLabel: string | null; sharedLabel: string | null;
  onBusyChange: (busy: boolean) => void;
}) {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [failure, setFailure] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const systemSupported = typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media?.enumerateDevices) return
    let alive = true
    const refresh = () => { void media.enumerateDevices().then(items => { if (alive) setDevices(items.filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default')) }).catch(error => { if (alive) setFailure(errorMessage(error)) }) }
    refresh(); media.addEventListener('devicechange', refresh)
    return () => { alive = false; media.removeEventListener('devicechange', refresh) }
  }, [microphoneLabel])
  async function requestDevices() {
    setLoading(true); onBusyChange(true); setFailure(null)
    let permission: MediaStream | null = null
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('此環境不支援麥克風，請使用 HTTPS 或 localhost。')
      permission = await navigator.mediaDevices.getUserMedia({ audio: true })
      setDevices((await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput' && device.deviceId && device.deviceId !== 'default'))
    } catch (error) { setFailure(errorMessage(error)) }
    finally { permission?.getTracks().forEach(track => track.stop()); setLoading(false); onBusyChange(false) }
  }
  return <fieldset disabled={disabled || loading} className="grid min-w-0 gap-4 rounded-xl border p-4"><legend className="px-1 text-sm font-medium">錄音設定</legend>
    <div className="grid gap-2"><Label htmlFor="capture-quality">音質</Label><NativeSelect id="capture-quality" className="w-full" value={bitrate} onChange={event => {
      const quality = audioQualities.find(option => option.bitsPerSecond === Number(event.target.value))
      if (quality) onBitrateChange(quality.bitsPerSecond)
    }}>{audioQualities.map(quality => <NativeSelectOption key={quality.bitsPerSecond} value={quality.bitsPerSecond}>{quality.label}</NativeSelectOption>)}</NativeSelect></div>
    <div className="flex items-center gap-3"><Checkbox id="capture-microphone" checked={value.microphone} onCheckedChange={checked => onChange({ ...value, microphone: checked === true })} /><Label htmlFor="capture-microphone">麥克風</Label></div>
    {value.microphone && <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]"><div className="grid gap-2"><Label htmlFor="capture-device">輸入裝置</Label><NativeSelect id="capture-device" className="w-full" value={value.deviceId} onChange={event => onChange({ ...value, deviceId: event.target.value })}><NativeSelectOption value="">系統預設麥克風</NativeSelectOption>{value.deviceId && !devices.some(device => device.deviceId === value.deviceId) && <NativeSelectOption value={value.deviceId}>原選擇的裝置目前無法使用</NativeSelectOption>}{devices.map((device, index) => <NativeSelectOption key={device.deviceId} value={device.deviceId}>{device.label || `麥克風 ${index + 1}`}</NativeSelectOption>)}</NativeSelect></div><Button type="button" variant="outline" className="self-end" onClick={() => void requestDevices()}>{loading ? '取得裝置中…' : '授權並重新整理'}</Button></div>}
    <div className="flex items-center gap-3"><Checkbox id="capture-system" checked={value.systemAudio} disabled={!systemSupported || disabled || loading} onCheckedChange={checked => onChange({ ...value, systemAudio: checked === true })} /><Label htmlFor="capture-system">分頁／系統聲音</Label></div>
    {value.systemAudio && <p className="text-xs leading-6 text-muted-foreground">請在瀏覽器分享視窗勾選分享音訊。可用來源依瀏覽器與系統而定；只儲存聲音。</p>}
    {!systemSupported && <p className="text-xs text-muted-foreground">此環境未提供分頁／系統收音。</p>}
    {(microphoneLabel || sharedLabel) && <div className="grid gap-2 text-xs text-muted-foreground">{microphoneLabel && <p className="break-all">麥克風：{microphoneLabel}</p>}{sharedLabel && <p className="break-all">分享來源：{sharedLabel}</p>}<div className="flex items-center gap-3"><Label htmlFor="capture-level" className="text-xs">音量</Label><meter id="capture-level" aria-label="錄製音量" className="h-3 flex-1" min={0} max={1} value={level} /></div></div>}
    {!value.microphone && !value.systemAudio && <p className="text-xs text-muted-foreground">請至少選擇一種收音來源。</p>}{failure && <Notice error>{failure}</Notice>}
  </fieldset>
}
