export type AudioDraft = {
  id: string; ownerId: string; recordId: string; recordRevision: number;
  name: string; mimeType: string; origin: 'microphone' | 'upload';
  createdAt: string; durationSeconds: number; byteSize: number;
  nextSequence: number; ackedSequence: number; stopped: boolean;
};
let database: Promise<IDBDatabase> | null = null
function openDatabase() {
  if (!database) database = new Promise((resolve, reject) => {
    const request = indexedDB.open('assistant-audio-drafts', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('drafts', { keyPath: 'id' }).createIndex('record', ['ownerId', 'recordId'])
      db.createObjectStore('chunks', { keyPath: ['draftId', 'sequence'] }).createIndex('draft', 'draftId')
    }
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); database = null }; resolve(request.result) }
    request.onerror = () => { database = null; reject(request.error) }
    request.onblocked = () => { database = null; reject(new Error('錄音暫存資料庫被其他頁面占用，請關閉舊頁面後重試。')) }
  })
  return database
}
function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error) })
}
function completed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('錄音暫存失敗，請確認儲存空間。')) })
}
export async function listDrafts(ownerId: string, recordId: string): Promise<AudioDraft[]> {
  const db = await openDatabase()
  return result(db.transaction('drafts').objectStore('drafts').index('record').getAll([ownerId, recordId]))
}
export async function getDraft(id: string): Promise<AudioDraft | undefined> {
  const db = await openDatabase()
  return result(db.transaction('drafts').objectStore('drafts').get(id))
}
export async function createDraft(draft: AudioDraft) {
  const db = await openDatabase(), tx = db.transaction('drafts', 'readwrite'), done = completed(tx)
  tx.objectStore('drafts').add(draft)
  await done
}
export async function updateDraft(id: string, patch: Partial<Pick<AudioDraft, 'stopped' | 'durationSeconds' | 'recordRevision'>>) {
  const db = await openDatabase(), tx = db.transaction('drafts', 'readwrite'), done = completed(tx)
  const store = tx.objectStore('drafts')
  const request = store.get(id)
  request.onsuccess = () => { if (request.result) store.put({ ...request.result, ...patch }) }
  await done
}
export async function addDraftChunk(id: string, blob: Blob, durationSeconds: number) {
  const db = await openDatabase(), tx = db.transaction(['drafts', 'chunks'], 'readwrite'), done = completed(tx)
  const drafts = tx.objectStore('drafts'), request = drafts.get(id)
  request.onsuccess = () => {
    const draft = request.result as AudioDraft | undefined
    if (!draft) { tx.abort(); return }
    tx.objectStore('chunks').add({ draftId: id, sequence: draft.nextSequence, blob })
    drafts.put({ ...draft, nextSequence: draft.nextSequence + 1, byteSize: draft.byteSize + blob.size, durationSeconds })
  }
  await done
}
export async function getDraftChunk(id: string, sequence: number): Promise<Blob | undefined> {
  const db = await openDatabase()
  const row = await result(db.transaction('chunks').objectStore('chunks').get([id, sequence]))
  return row?.blob
}
export async function acknowledgeChunk(id: string, sequence: number) {
  const db = await openDatabase(), tx = db.transaction(['drafts', 'chunks'], 'readwrite'), done = completed(tx)
  const store = tx.objectStore('drafts'), request = store.get(id)
  request.onsuccess = () => {
    const draft = request.result as AudioDraft | undefined
    if (!draft || sequence <= draft.ackedSequence) return
    if (sequence !== draft.ackedSequence + 1) { tx.abort(); return }
    tx.objectStore('chunks').delete([id, sequence])
    store.put({ ...draft, ackedSequence: sequence })
  }
  await done
}
export async function deleteDraft(id: string) {
  const db = await openDatabase(), tx = db.transaction(['drafts', 'chunks'], 'readwrite'), done = completed(tx)
  tx.objectStore('drafts').delete(id)
  const cursor = tx.objectStore('chunks').index('draft').openCursor(IDBKeyRange.only(id))
  cursor.onsuccess = () => { const row = cursor.result; if (row) { row.delete(); row.continue() } }
  await done
}
