import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/form-field'

export function pauseOtherAudio(current: HTMLAudioElement) {
  document.querySelectorAll('audio').forEach(element => { if (element !== current) element.pause() })
}

export function AudioPlayer({ src }: { src: string }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => { setFailure(null); audio.current?.load() }, [src])
  return <div className="grid gap-2"><audio ref={audio} controls preload="metadata" className="w-full" src={src} onPlay={event => pauseOtherAudio(event.currentTarget)} onError={() => {
    const code = audio.current?.error?.code
    setFailure(code === 2 ? '音檔載入失敗，請確認連線與登入狀態。' : '此預覽環境無法播放音檔，請用一般瀏覽器開啟系統，或下載音檔確認。')
  }} />{failure && <Notice error>{failure}<Button variant="outline" size="sm" onClick={() => { setFailure(null); audio.current?.load() }}>重新載入</Button></Notice>}</div>
}
