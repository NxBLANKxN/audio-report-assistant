import { apiClient } from '@/lib/api'
import { acknowledgeChunk, deleteDraft, getDraft, getDraftChunk } from './audio-drafts'

export const clipUrl = (recordId: string, audioId: string) => `/api/records/${encodeURIComponent(recordId)}/audio/${encodeURIComponent(audioId)}`
/** Idempotent upload: persist locally first, remove bytes only after server ACK. */
export async function uploadDraft(id: string) {
  let draft = await getDraft(id)
  if (!draft) return null
  const clip = await apiClient.audio.begin.mutate({ id: draft.recordId, revision: draft.recordRevision, audioId: draft.id, name: draft.name, mimeType: draft.mimeType, origin: draft.origin })
  if (clip.status === 'complete') {
    const record = await apiClient.records.get.query({ id: draft.recordId })
    await deleteDraft(id)
    return record
  }
  while (draft.ackedSequence + 1 < draft.nextSequence) {
    const sequence = draft.ackedSequence + 1
    const blob = await getDraftChunk(id, sequence)
    if (!blob) throw new Error('本機錄音區塊遺失，請保留伺服器已收到的部分。')
    const response = await fetch(`${clipUrl(draft.recordId, id)}/chunks/${sequence}`, { method: 'POST', body: blob, signal: AbortSignal.timeout(120_000) })
    if (!response.ok) {
      const error = await response.json().catch(() => null)
      throw new Error(error?.error?.message ?? '錄音區塊上傳失敗，已保留本機暫存。')
    }
    await acknowledgeChunk(id, sequence)
    draft = await getDraft(id)
    if (!draft) return null
  }
  if (!draft.stopped) return null
  if (!draft.nextSequence) { await apiClient.audio.delete.mutate({ id: draft.recordId, audioId: id, revision: clip.revision }); await deleteDraft(id); return null }
  const record = await apiClient.audio.finish.mutate({ id: draft.recordId, audioId: id, expectedChunks: draft.nextSequence })
  await deleteDraft(id)
  return record
}
