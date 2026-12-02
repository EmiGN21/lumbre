let pdfConnection
let audioConnection

function openDatabase(name, initialize, onClose) {
  return new Promise((resolve, reject) => {
    // Opening without a version keeps both the original library and existing audio intact.
    const request = indexedDB.open(name)
    const timeout = setTimeout(() => fail(new Error('El navegador tardó demasiado en abrir el almacenamiento.')), 15_000)
    let expired = false
    function fail(error) {
      expired = true
      clearTimeout(timeout)
      reject(error)
    }
    request.onupgradeneeded = () => initialize(request.result)
    request.onblocked = () => fail(new Error('Recarga las otras pestañas de Lumbre y vuelve a intentarlo.'))
    request.onerror = () => fail(request.error)
    request.onsuccess = () => {
      clearTimeout(timeout)
      const db = request.result
      if (expired) { db.close(); return }
      db.onclose = onClose
      db.onversionchange = () => { db.close(); onClose() }
      resolve(db)
    }
  })
}

function libraryDb() {
  const reset = () => { pdfConnection = undefined; audioConnection = undefined }
  pdfConnection ??= openDatabase('lumbre-biblioteca', db => db.createObjectStore('pdfs', { keyPath: 'id' }), reset)
    .catch(error => { reset(); throw error })
  return pdfConnection
}

function audioDb() {
  const reset = () => { audioConnection = undefined }
  audioConnection ??= libraryDb().then(db => {
    if (db.objectStoreNames.contains('audioParts') && db.objectStoreNames.contains('audioChunks')) return db
    return openDatabase('lumbre-audio', fresh => {
      fresh.createObjectStore('audioParts', { keyPath: ['bookId', 'chapter'] })
      fresh.createObjectStore('audioChunks', { keyPath: ['bookId', 'chapter', 'start'] })
    }, reset)
  }).catch(error => { reset(); throw error })
  return audioConnection
}

async function storage(connection, names, mode, operation) {
  const db = await connection
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, mode)
    const timer = setTimeout(() => {
      reject(new Error('El navegador no confirmó el guardado. Vuelve a intentarlo.'))
      try { tx.abort() } catch { /* The transaction may have already completed. */ }
    }, 30_000)
    tx.oncomplete = () => { clearTimeout(timer); resolve(request?.result) }
    tx.onabort = () => {
      clearTimeout(timer)
      reject(tx.error ?? new Error('Se interrumpió el guardado. Vuelve a intentarlo.'))
    }
    let request
    try { request = operation(tx) } catch (error) {
      clearTimeout(timer)
      tx.abort()
      reject(error)
    }
  })
}

export function pdfStorage(mode, operation) {
  return storage(libraryDb(), 'pdfs', mode, tx => operation(tx.objectStore('pdfs')))
}

const bookRange = id => IDBKeyRange.bound([id], [id, []])

export async function audioParts(id) {
  const parts = await storage(audioDb(), 'audioParts', 'readonly', tx => tx.objectStore('audioParts').getAll(bookRange(id)))
  return parts.filter(part => part.chapter >= 0)
}

export async function audioChunk(id, chapter, offset) {
  const db = await audioDb()
  return new Promise((resolve, reject) => {
    const range = IDBKeyRange.bound([id, chapter, 0], [id, chapter, offset])
    const request = db.transaction('audioChunks').objectStore('audioChunks').openCursor(range, 'prev')
    request.onsuccess = () => resolve(request.result?.value)
    request.onerror = () => reject(request.error)
  })
}

export function saveAudioChunk(chunk, seconds) {
  const { bookId, chapter, end } = chunk
  // A long audio job must never take a write lock on the PDF library.
  return storage(audioDb(), ['audioParts', 'audioChunks'], 'readwrite', tx => {
    const parts = tx.objectStore('audioParts')
    const retired = parts.getKey([bookId, -1])
    retired.onsuccess = () => {
      if (retired.result !== undefined) { tx.abort(); return }
      const previous = parts.get([bookId, chapter])
      previous.onsuccess = () => {
        if ((previous.result?.end ?? 0) !== chunk.start) { tx.abort(); return }
        tx.objectStore('audioChunks').put(chunk)
        parts.put({ bookId, chapter, end, seconds })
      }
    }
  })
}

export function deleteAudio(id, retire = false) {
  return storage(audioDb(), ['audioParts', 'audioChunks'], 'readwrite', tx => {
    tx.objectStore('audioChunks').delete(bookRange(id))
    const parts = tx.objectStore('audioParts')
    parts.delete(bookRange(id))
    // Reject writes still in flight in another tab after the PDF is removed.
    if (retire) parts.put({ bookId: id, chapter: -1 })
  })
}
