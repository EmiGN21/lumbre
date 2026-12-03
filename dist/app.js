import { NeuralVoice } from './neural-voice.js'
import { audioParts, deleteAudio, pdfStorage } from './library-store.js'
import { AudioPreparation, playSavedAudio } from './prepared-audio.js'
import { speechChunk } from './speech-chunk.js'

const $ = (selector, parent = document) => parent.querySelector(selector)
const $$ = (selector, parent = document) => [...parent.querySelectorAll(selector)]

const drawings = {
  flame: '<path d="M12 2c1 5-5 7-5 12-1-1-2-2-2-4-4 6 0 12 7 12 6 0 9-5 7-10-1 2-2 3-3 3 0-5-1-9-4-13Z" fill="currentColor" stroke="none"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2 6-6 2 2-6z"/>',
  library: '<path d="M4 4h4v16H4zM9 4h4v16H9zM15 6l3-1 4 14-3 1z"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
  play: '<path d="m8 5 11 7-11 7z"/>',
  pause: '<path d="M9 5v14M15 5v14" stroke-width="2.5"/>',
  previous: '<path d="M6 5v14m12-13L8 12l10 6z"/>',
  next: '<path d="M18 5v14M6 6l10 6-10 6z"/>',
  rewind: '<path d="M5 7V3m0 4h4m-4 0a8.5 8.5 0 1 1-1.3 7"/><path d="M9 11h1v6m3-6h3m-3 0v3h3v3h-3" stroke-width="1.1"/>',
  forward: '<path d="M19 7V3m0 4h-4m4 0a8.5 8.5 0 1 0 1.3 7"/><path d="M9 11h1v6m3-6h3m-3 0v3h3v3h-3" stroke-width="1.1"/>',
  moon: '<path d="M20.5 14.5A9 9 0 0 1 9.5 3.5a9 9 0 1 0 11 11Z"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.1M4 12h.1M4 18h.1"/>',
  close: '<path d="m6 6 12 12m0-12L6 18"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M5 16v4h14v-4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  bookmark: '<path d="M7 4h10v16l-5-4-5 4z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v6m4-6v6"/>',
  text: '<path d="M4 5h16M4 10h16M4 15h16M4 20h10"/>',
  install: '<path d="M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5"/>',
}

function icon(name) {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + drawings[name] + '</svg>'
}

function renderIcons(root) {
  for (const node of $$('[data-icon]', root)) node.innerHTML = icon(node.dataset.icon)
}

function escape(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem('lumbre.' + key)) ?? fallback } catch { return fallback }
}

let storageWarned = false
function save(key, value) {
  try { localStorage.setItem('lumbre.' + key, JSON.stringify(value)) } catch {
    if (!storageWarned) {
      storageWarned = true
      notify('El navegador bloqueó el almacenamiento. Los cambios se perderán al cerrar la página.')
    }
  }
}

const audio = $('#audio')
const dock = $('#dock')
const seek = $('#seek')
const search = $('#search')
const bookDialog = $('#book-dialog')
const importDialog = $('#import-dialog')
const downloadDialog = $('#download-dialog')
const progress = load('progress', {})
const saved = new Set(load('saved', []))
let catalog = []
let pdfs = []
let filter = 'Todos'
let catalogError = false
let loading = true
let current = null
let detailId = ''
let speed = Number(load('speed', 1)) || 1
let lastSave = 0
let sleepTimer
let toastTimer
let utterance
let speechPlaying = false
let selectedFile
let localAudioUrl
let voiceMode = load('voice', 'auto')
if (!['auto', 'system', 'system-en', 'neural'].includes(voiceMode)) voiceMode = 'auto'
let neuralSession
let neuralFrame
let readerPart
let readerLines = []
let activeLine = -1
let installPrompt
let preparedJob = load('prepared-job', null)
let preparedBook = load('prepared-playback', '')
let preparedSession
let wakeLock
let requestingWakeLock = false
const preparedParts = new Map()
const preparedPanel = $('#prepared-panel')
const prepare = new AudioPreparation((checkpoint, ended, accepted) => {
  if (checkpoint) recordPreparedPart(checkpoint)
  if (accepted) save('prepared-job', preparedJob)
  if (ended && preparedJob?.running) {
    preparedJob.running = false
    if (load('prepared-job', null)?.id === preparedJob.id) save('prepared-job', preparedJob)
    if (prepare.status === 'Preparación terminada.') notify('El audio preparado ya está guardado.')
  }
  renderPrepared()
  if (ended) void updateWakeLock()
})
const neural = new NeuralVoice(({ phase, progress }) => {
  if (!neuralSession?.waiting) return
  if (phase === 'download' && Number.isFinite(progress)) {
    playerError('Descargando la voz natural… ' + Math.floor(progress) + '% · Solo la primera vez')
  } else if (phase === 'initializing') playerError('Preparando la voz natural… La descarga ya terminó.')
  else if (phase === 'synthesizing') playerError('Generando la narración…')
})

$('#speed').value = String(speed).replace(/^0\./, '.')
$('#voice').value = voiceMode
renderIcons(document)

function notify(message) {
  const notice = $('#notice')
  notice.textContent = message
  notice.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { notice.hidden = true }, 3700)
}

function playerError(message = '') {
  const feedback = $('#player-error')
  $('#voice-fallback').hidden = !message || !neuralSession?.waiting || !spanishVoice()
  if (feedback.textContent === message) return
  feedback.textContent = message
  feedback.hidden = !message
}

function formatTime(seconds) {
  const whole = Math.max(0, Math.floor(seconds || 0))
  const hours = Math.floor(whole / 3600)
  const minute = Math.floor(whole % 3600 / 60)
  const sec = String(whole % 60).padStart(2, '0')
  return hours ? hours + ':' + String(minute).padStart(2, '0') + ':' + sec : minute + ':' + sec
}

function readingLength(seconds) {
  const mins = Math.max(1, Math.round(seconds / 60))
  return [Math.floor(mins / 60) ? Math.floor(mins / 60) + ' h' : '', mins % 60 ? mins % 60 + ' min' : ''].filter(Boolean).join(' ')
}

function findBook(id) { return [...catalog, ...pdfs].find(book => book.id === id) }
function theme(book) { return book.type === 'pdf' || book.imported ? 'pdf' : book.id }
function playableProgress(book) { return progress[book.id] && !progress[book.id].finished }
function playLabel(book) { return playableProgress(book) ? 'Continuar' : 'Escuchar' }

function art(book) {
  const cover = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(book.cover || '') ? book.cover : ''
  const symbol = cover ? '<img class="book-cover" src="' + cover + '" alt="">' : book.type === 'pdf' || book.imported ? icon('file') : ''
  return '<span class="art ' + theme(book) + (cover ? ' has-cover' : '') + '" aria-hidden="true">' + symbol + (cover ? '' : '<span class="art-title">' + escape(book.title) + '</span>') + '</span>'
}

function overall(book) {
  const state = progress[book.id]
  if (!state) return 0
  if (state.finished) return 100
  const chapter = book.chapters[state.chapter]
  if (!chapter) return 0
  const heard = book.chapters.slice(0, state.chapter).reduce((sum, part) => sum + part.duration, 0)
  const ratio = book.type === 'pdf' ? state.position / chapter.text.length : state.position / chapter.duration
  return Math.min(100, (heard + chapter.duration * Math.min(1, ratio)) / book.duration * 100)
}

function bookCard(book) {
  const percent = overall(book)
  const meta = book.type === 'pdf' ? (book.format || 'PDF') + ' · ' + book.chapters.length + ' secciones' : book.imported ? 'Audio · ' + readingLength(book.duration) : book.author + ' · ' + readingLength(book.duration)
  return '<article class="book"><button class="book-link" data-action="details" data-book="' + book.id + '">' + art(book) +
    '<span class="book-name">' + escape(book.title) + '</span><span class="book-meta">' + escape(meta) + '</span></button>' +
    '<button class="card-play" data-action="play-book" data-book="' + book.id + '" aria-label="' + escape(playLabel(book) + ' ' + book.title) + '">' + icon('play') + '</button>' +
    (percent > 0 ? '<div class="card-progress" role="progressbar" aria-label="Progreso de escucha" aria-valuenow="' + Math.round(percent) + '"><span style="width:' + percent + '%"></span></div>' : '') + '</article>'
}

function normalize(text) {
  return text.toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '')
}

function renderShelf() {
  const library = location.hash === '#biblioteca'
  const reading = location.hash === '#lectura'
  const query = normalize(search.value.trim())
  for (const link of $$('[data-view]')) {
    if (link.dataset.view === (reading ? 'lectura' : library ? 'biblioteca' : 'explorar')) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  $('#reading').hidden = !reading
  $('#shelf').hidden = reading
  $('#credits').hidden = reading
  $('.search').hidden = reading
  $('.topbar').classList.toggle('reader-topbar', reading)
  $('[data-action="read-current"]', dock).setAttribute('aria-pressed', String(reading))
  $('#home').hidden = reading || library || !!query
  if (reading) {
    renderReader()
    return
  }
  const title = library ? 'Mi biblioteca' : query ? 'Resultados de búsqueda' : 'Catálogo'
  $('#shelf-title').textContent = title
  let entries = library ? [...pdfs.slice().reverse(), ...catalog.filter(book => saved.has(book.id) || progress[book.id])] : catalog
  if (!library && query) entries = [...catalog, ...pdfs]
  entries = entries.filter(book => (!query && !library && filter !== 'Todos' ? book.genre === filter : true) &&
    (!query || normalize(book.title + ' ' + book.author + ' ' + book.genre).includes(query)))

  const filters = $('#filters')
  const options = ['Todos', ...new Set(catalog.map(book => book.genre))]
  const optionsKey = (library || query || !catalog.length) ? '' : options.join('|')
  if (filters.dataset.options !== optionsKey) {
    filters.dataset.options = optionsKey
    filters.innerHTML = optionsKey ? options.map(value => '<button class="filter" data-action="filter" data-filter="' + value + '">' + value + '</button>').join('') : ''
  }
  for (const button of $$('[data-filter]', filters)) button.setAttribute('aria-pressed', String(button.dataset.filter === filter))

  const list = $('#books')
  $('#shelf-count').textContent = entries.length ? entries.length + (entries.length === 1 ? ' título' : ' títulos') : ''
  if (entries.length) list.innerHTML = entries.map(bookCard).join('')
  else if (loading) list.innerHTML = '<p class="muted">Cargando audiolibros…</p>'
  else if (query) list.innerHTML = '<div class="empty"><h3>Sin resultados</h3><p>Prueba con otro título, autor o género.</p><button class="button outline" data-action="clear-search">Borrar búsqueda</button></div>'
  else if (library) list.innerHTML = '<div class="empty"><h3>Tu biblioteca está vacía</h3><p>Importa un libro o audio, o empieza a escuchar el catálogo.</p><button class="button primary" data-action="import">' + icon('plus') + ' Importar archivo</button></div>'
  else if (catalogError) list.innerHTML = '<div class="empty"><h3>El catálogo no cargó</h3><p>Vuelve a intentarlo en unos segundos.</p><button class="button outline" data-action="retry">Reintentar</button></div>'
  const featured = findBook('quijote')
  $('[data-book="quijote"][data-action="play-book"]', $('#home')).disabled = !featured
  $('#hero-action').textContent = featured && playableProgress(featured) ? 'Continuar escucha' : 'Escuchar ahora'
}

function unreadPdfNotice(pages) {
  if (!pages?.length) return ''
  if (pages.length === 1) return 'No se pudo leer la página ' + pages[0] + '.'
  const list = pages.slice(0, 8).join(', ')
  return 'No se pudieron leer las páginas ' + list + (pages.length > 8 ? ' y ' + (pages.length - 8) + ' más.' : '.')
}

function showDetails(book) {
  if (!book) return
  detailId = book.id
  const state = progress[book.id]
  const bookmarked = saved.has(book.id)
  const pdf = book.type === 'pdf'
  const localAudio = book.type === 'audio' && book.imported
  const resume = playableProgress(book) ? 'Continuar' : 'Escuchar'
  const meta = pdf ? (book.format || 'PDF') + ' · Lectura en voz alta' : localAudio ? 'Audio importado · ' + readingLength(book.duration) : [book.author, book.tag, readingLength(book.duration)].filter(Boolean).join(' · ')
  const description = pdf ? 'Sigue el texto en la pestaña Lectura o escúchalo en español.' : localAudio ? 'Escucha tu archivo de audio.' : book.description
  const secondary = pdf || localAudio
    ? '<button class="button outline" data-action="delete-pdf">' + icon('trash') + ' Eliminar archivo</button>'
    : '<button class="button outline" data-action="bookmark" aria-pressed="' + bookmarked + '">' + icon(bookmarked ? 'check' : 'bookmark') + (bookmarked ? ' Guardado' : ' Guardar') + '</button>'
  const source = pdf || localAudio ? '' : '<a class="source" href="' + book.source + '" target="_blank" rel="noopener">Edición y narradores en LibriVox</a>'
  const read = pdf ? '<button class="button outline" data-action="read-book" data-book="' + book.id + '">' + icon('text') + ' Leer</button>' +
    '<button class="button outline" data-action="prepare-open">' + icon('install') + ' Descargar audio</button>' : ''
  const chapters = book.chapters.map((part, i) => {
    const selected = current?.book.id === book.id ? current.chapter === i : state?.chapter === i && !state?.finished
    const extra = !pdf && part.reader ? '<br><small>' + escape(part.reader) + '</small>' : ''
    const duration = formatTime(part.duration)
    return '<li><button class="chapter" type="button" data-action="chapter" data-chapter="' + i + '"' + (selected ? ' aria-current="true"' : '') +
      '><small>' + String(i + 1).padStart(2, '0') + '</small><span>' + escape(part.title) + extra + '</span><small>' + (pdf ? '≈ ' : '') + duration + '</small></button></li>'
  }).join('')
  const unread = pdf && book.unreadPages?.length ? '<p class="muted">' + escape(unreadPdfNotice(book.unreadPages)) + '</p>' : ''
  $('#detail-body').innerHTML = '<div class="detail-head">' + art(book) + '<div><h2 id="detail-title">' + escape(book.title) + '</h2><p class="muted">' + escape(meta) +
    '</p><p>' + escape(description) + '</p>' + unread + '<div class="detail-actions"><button class="button primary" data-action="play-book" data-book="' + book.id + '">' + icon('play') + ' ' + resume +
    '</button>' + read + secondary + '</div>' + source + '</div></div><h3 class="chapter-heading">' + (pdf ? 'Secciones' : 'Capítulos') + '</h3><ol class="chapters">' + chapters + '</ol>'
  if (!bookDialog.open) {
    bookDialog.showModal()
    bookDialog.scrollTop = 0
  }
}

function activePart() { return current?.book.chapters[current.chapter] }
function speaking() { return current?.book.type === 'pdf' }
function isPlaying() { return current && (speaking() ? speechPlaying : !audio.paused) }
function partDuration() { return current && !speaking() && current.ready && Number.isFinite(audio.duration) ? audio.duration : activePart()?.duration ?? 0 }
function shownPosition() {
  const part = activePart()
  if (!part) return 0
  return speaking() ? current.position / part.text.length * part.duration : current.position
}

function renderReader() {
  const part = activePart()
  const container = $('#reader-text')
  const empty = $('#reader-empty')
  const hasText = !!part?.text
  $('#reading-title').textContent = hasText ? current.book.title : 'Lectura'
  $('#reading-meta').textContent = hasText ? part.title : ''
  $('#reading-actions').hidden = !hasText
  renderPrepared()
  empty.hidden = hasText
  if (!hasText) {
    readerPart = undefined
    readerLines = []
    container.replaceChildren()
    const hint = current ? 'Este capítulo de LibriVox no tiene texto sincronizado. Puedes usar Lectura con tus PDF importados.' :
      'Abre un PDF de tu biblioteca para seguir el texto mientras lo escuchas.'
    empty.innerHTML = '<h3>' + (current ? 'Texto sincronizado para tus PDF' : 'Elige un PDF para empezar') +
      '</h3><p>' + hint + '</p><a class="button primary" href="#biblioteca">Ir a mi biblioteca</a> ' +
      '<button class="button outline" data-action="import">Importar PDF</button>'
    return
  }
  if (readerPart === part) {
    updateReader()
    return
  }
  readerPart = part
  readerLines = []
  activeLine = -1
  const lines = document.createDocumentFragment()
  const text = part.text
  for (let start = 0; start < text.length;) {
    const fragment = speechChunk(text, start)
    if (fragment.trim()) {
      const line = document.createElement('button')
      line.type = 'button'
      line.className = 'reader-line'
      line.dataset.action = 'read-from'
      line.dataset.offset = start
      line.textContent = fragment.trim()
      lines.append(line)
      readerLines.push({ start, element: line })
    }
    start += fragment.length
  }
  container.replaceChildren(lines)
  container.scrollTop = 0
  updateReader()
}

function lineIndex(position) {
  let left = 0
  let right = readerLines.length
  while (left < right) {
    const middle = (left + right) >>> 1
    if (readerLines[middle].start <= position) left = middle + 1
    else right = middle
  }
  return left - 1
}

function updateReader() {
  if ($('#reading').hidden || !speaking() || readerPart !== activePart()) return
  const index = lineIndex(neuralSession?.offset ?? current.position)
  if (index < 0 || index === activeLine) return
  readerLines[activeLine]?.element.removeAttribute('aria-current')
  activeLine = index
  const line = readerLines[index].element
  line.setAttribute('aria-current', 'true')
  const container = $('#reader-text')
  const desired = line.offsetTop - Math.max(8, (container.clientHeight - line.offsetHeight) * .43)
  container.scrollTo({ top: desired, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
}

function openReader(book) {
  if (book?.type === 'pdf' && current?.book.id !== book.id) {
    const savedPosition = progress[book.id]
    const chapter = savedPosition?.finished ? 0 : savedPosition?.chapter ?? 0
    openPart(book, chapter, savedPosition?.finished ? 0 : savedPosition?.position ?? 0, false)
  }
  if (bookDialog.open) bookDialog.close()
  search.value = ''
  location.hash = 'lectura'
  renderShelf()
  $('#reading-title').focus({ preventScroll: true })
}

function updateTimeline() {
  const duration = partDuration()
  const position = shownPosition()
  seek.max = duration || 1
  seek.value = position
  seek.setAttribute('aria-valuetext', (speaking() ? 'Tiempo aproximado ' : '') + formatTime(position) + ' de ' + formatTime(duration))
  $('#elapsed').textContent = formatTime(position)
  $('#total').textContent = (speaking() ? '≈ ' : '') + formatTime(duration)
  updateReader()
}

function updatePlayer() {
  if (!current) return
  const part = activePart()
  const toggle = $('[data-action="toggle"]', dock)
  const action = isPlaying() ? 'pause' : 'play'
  if (toggle.dataset.icon !== action) {
    toggle.dataset.icon = action
    toggle.innerHTML = icon(action)
  }
  toggle.setAttribute('aria-label', isPlaying() ? 'Pausar' : 'Reproducir')
  $('[data-action="previous"]', dock).disabled = current.chapter < 1
  $('[data-action="next"]', dock).disabled = current.chapter >= current.book.chapters.length - 1
  $('#now-title').textContent = current.book.title
  $('#now-chapter').textContent = part.title
  $('#dock-art').className = 'mini-art ' + theme(current.book)
  $('#dock-art').style.backgroundImage = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(current.book.cover || '') ? 'url("' + current.book.cover + '")' : ''
  dock.hidden = false
  updateTimeline()
}

function persist(force = false) {
  if (!current || !current.started || (!force && Date.now() - lastSave < 900)) return
  progress[current.book.id] = { chapter: current.chapter, position: current.position, finished: current.finished }
  save('progress', progress)
  save('recent', current.book.id)
  lastSave = Date.now()
}

function stopSpeech() {
  utterance = undefined
  neuralSession?.release?.()
  neuralSession = undefined
  cancelAnimationFrame(neuralFrame)
  neural.stop()
  neural.cancel()
  preparedSession?.stop?.()
  preparedSession = undefined
  speechPlaying = false
  window.speechSynthesis?.cancel()
}

function halt() {
  if (!current) return
  if (speaking()) {
    stopSpeech()
    playerError()
  }
  else audio.pause()
  persist(true)
  updatePlayer()
}

function openPart(book, index, position = 0, play = true) {
  halt()
  if (localAudioUrl) { URL.revokeObjectURL(localAudioUrl); localAudioUrl = undefined }
  const part = book.chapters[index]
  if (!part) return
  current = { book, chapter: index, position: Math.min(speakingLimit(book, part), Math.max(0, position)), ready: false, started: play || !!progress[book.id], finished: false }
  if (book.type === 'pdf') void refreshPrepared(book)
  playerError()
  if (book.type === 'audio') {
    if (book.imported && book.file) {
      localAudioUrl = URL.createObjectURL(book.file)
      part.url = localAudioUrl
    }
    audio.src = part.url
    audio.playbackRate = speed
  }
  if (play) start()
  persist(true)
  updatePlayer()
  renderShelf()
}

function speakingLimit(book, part) {
  return book.type === 'pdf' ? Math.max(0, part.text.length - 1) : part.duration
}

function playBook(book, chapter) {
  if (!book) return
  const previous = progress[book.id]
  if (bookDialog.open) bookDialog.close()
  if (chapter === undefined && current?.book.id === book.id && !current.finished) {
    if (!isPlaying()) start()
    return
  }
  if (chapter !== undefined) openPart(book, chapter, chapter === previous?.chapter && !previous.finished ? previous.position : 0)
  else if (previous && !previous.finished) openPart(book, previous.chapter, previous.position)
  else openPart(book, 0)
}

function start() {
  if (!current) return
  if (current.finished) {
    openPart(current.book, 0)
    return
  }
  current.started = true
  playerError()
  if (speaking()) startNarration()
  else {
    const request = current
    if (audio.error) audio.load()
    audio.play().catch(error => {
      if (current === request && error.name !== 'AbortError') playerError('No se pudo reproducir el audio. Comprueba tu conexión e inténtalo de nuevo.')
    })
  }
  persist(true)
  updatePlayer()
}

function spanishVoice(language = 'es') {
  const quality = voice => Number(/natural|neural|online|enhanced|premium|mejorada/i.test(voice.name)) * 4 +
    Number(language === 'es' && /^es[-_]MX$/i.test(voice.lang)) * 2 + Number(!!voice.default)
  return window.speechSynthesis?.getVoices().filter(voice => new RegExp('^' + language + '(?:-|_|$)', 'i').test(voice.lang))
    .sort((a, b) => quality(b) - quality(a))[0]
}

function startNarration() {
  stopSpeech()
  if (preparedBook === current.book.id) void startPreparedPlayback()
  else if (voiceMode === 'system' || voiceMode === 'system-en' || ((voiceMode === 'auto' || prepare.worker) && spanishVoice())) startSpeech()
  else if (prepare.worker) playerError('Dora está preparando audio. Escucha la parte guardada desde Lectura.')
  else startNeural()
}

async function startNeural() {
  const text = activePart().text
  const position = Math.floor(current.position)
  const wordPrefix = /[\p{L}\p{M}\p{N}]+$/u.exec(text.slice(Math.max(0, position - 220), position))
  const insideWord = /^[\p{L}\p{M}\p{N}]/u.test(text.slice(position))
  const session = { offset: insideWord && wordPrefix ? position - wordPrefix[0].length : position, waiting: true }
  neuralSession = session
  speechPlaying = true
  const requestPart = current
  const generate = (offset, limit = 90) => {
    const phrase = speechChunk(text, offset, limit)
    const samples = phrase.trim() ? neural.generate(phrase.trim()) : Promise.resolve(null)
    samples.catch(() => {})
    return { phrase, samples }
  }
  try {
    await neural.unlock()
    if (neuralSession !== session) return
    let segment = generate(session.offset, 70)
    while (neuralSession === session && session.offset < text.length) {
      const offset = session.offset
      const end = offset + segment.phrase.length
      session.waiting = true
      playerError('Preparando la narración…')
      updateReader()
      const samples = await segment.samples
      if (neuralSession !== session) return
      session.waiting = false
      const next = end < text.length ? generate(end) : null
      if (samples) {
        await neural.unlock()
        if (neuralSession !== session) return
        playerError()
        await new Promise(resolve => {
          session.release = resolve
          neural.play(samples, speed, resolve)
          const tick = () => {
            if (neuralSession !== session) return
            current.position = offset + Math.floor(neural.fraction() * segment.phrase.length)
            updateTimeline()
            persist()
            neuralFrame = requestAnimationFrame(tick)
          }
          neuralFrame = requestAnimationFrame(tick)
        })
        cancelAnimationFrame(neuralFrame)
        if (neuralSession !== session) return
      }
      current.position = end
      persist(true)
      session.offset = end
      segment = next
    }
    if (neuralSession === session) finishPart()
  } catch (error) {
    if (neuralSession !== session || current !== requestPart) return
    console.warn('Lumbre: voz natural', error)
    useAvailableVoice()
  }
}

function useAvailableVoice() {
  stopSpeech()
  if (spanishVoice()) {
    voiceMode = 'system'
    $('#voice').value = 'system'
    startSpeech()
    playerError('Continuamos con una voz disponible. Puedes volver a elegir Dora en Lectura.')
  } else playerError('No se pudo preparar la voz natural. Activa una voz en español en tu dispositivo o vuelve a intentarlo.')
  updatePlayer()
}

function recordPreparedPart(part) {
  if (!preparedParts.has(part.bookId)) preparedParts.set(part.bookId, new Map())
  const chapters = preparedParts.get(part.bookId)
  if ((chapters.get(part.chapter)?.end ?? 0) <= part.end) chapters.set(part.chapter, part)
}

async function refreshPrepared(book) {
  try {
    for (const part of await audioParts(book.id)) recordPreparedPart(part)
    renderPrepared()
  } catch (error) { console.warn('Lumbre: audio guardado', error) }
}

function preparedPercent(book, first, last) {
  const parts = preparedParts.get(book.id)
  let ready = 0
  let total = 0
  for (let chapter = first; chapter <= last; chapter++) {
    const length = book.chapters[chapter].text.length
    total += length
    ready += Math.min(length, parts?.get(chapter)?.end ?? 0)
  }
  return total ? Math.floor(ready * 100 / total) : 0
}

function renderPrepared() {
  const jobBook = preparedJob && findBook(preparedJob.bookId)
  document.title = prepare.worker && jobBook
    ? preparedPercent(jobBook, preparedJob.first, preparedJob.last) + ' % · Lumbre'
    : 'Lumbre — Audiolibros en español'
  if (!speaking()) { preparedPanel.hidden = true; return }

  const { book, chapter } = current
  const ready = preparedParts.get(book.id)?.get(chapter)
  const bookPercent = preparedPercent(book, 0, book.chapters.length - 1)
  const partPercent = preparedPercent(book, chapter, chapter)
  const ownJob = preparedJob?.bookId === book.id
  const running = !!prepare.worker
  preparedPanel.hidden = !running && !preparedParts.get(book.id)?.size && !(ownJob && prepare.status)
  $('#prepared-book-progress').value = bookPercent
  $('#prepared-part-progress').value = partPercent
  $('#prepared-book-percent').textContent = bookPercent + ' %'
  $('#prepared-part-percent').textContent = partPercent + ' %'
  if (running && ownJob) $('#prepared-summary').textContent = 'Preparando audio · ' + bookPercent + ' % del libro'
  else if (bookPercent || ready?.seconds) $('#prepared-summary').textContent = 'Audio guardado · ' + bookPercent + ' % del libro'
  else $('#prepared-summary').textContent = 'Audio guardado'
  const feedback = running && !ownJob && jobBook ? 'Preparando «' + jobBook.title + '».' : ownJob ? prepare.status : ''
  const duration = ready?.seconds ? formatTime(Math.ceil(ready.seconds)) + ' de audio listo en esta sección.' : ''
  const message = [feedback, duration].filter(Boolean).join(' ')
  if ($('#prepared-status').textContent !== message) $('#prepared-status').textContent = message

  const partButton = $('[data-action="prepare-part"]')
  partButton.disabled = running || partPercent === 100
  partButton.textContent = partPercent === 100 ? 'Sección lista' : ready?.end ? 'Reanudar sección' : 'Descargar sección'
  const bookButton = $('[data-action="prepare-book"]')
  bookButton.hidden = book.chapters.length === 1
  bookButton.disabled = running || bookPercent === 100
  bookButton.textContent = bookPercent === 100 ? 'Libro listo' : bookPercent ? 'Reanudar libro completo' : 'Descargar libro completo'
  $('[data-action="prepare-pause"]').hidden = !running
  const play = $('[data-action="play-prepared"]')
  play.hidden = !ready?.seconds
  play.textContent = partPercent === 100 ? 'Escuchar audio guardado' : 'Escuchar parte guardada'
  const remove = $('[data-action="delete-prepared"]')
  remove.hidden = !preparedParts.get(book.id)?.size
  remove.disabled = running && ownJob
  $('#prepared-wake-label').hidden = !running || !navigator.wakeLock
  const savedOption = $('#voice option[value="saved"]')
  savedOption.hidden = !(ready?.seconds || preparedBook === book.id)
  $('#voice').value = preparedBook === book.id ? 'saved' : voiceMode
}

function startPreparation(wholeBook) {
  if (!speaking() || prepare.worker) return
  if (downloadDialog.open) downloadDialog.close()
  const { book, chapter } = current
  if (neuralSession) halt()
  neural.release()
  preparedJob = {
    id: crypto.randomUUID(),
    bookId: book.id,
    first: wholeBook ? 0 : chapter,
    last: wholeBook ? book.chapters.length - 1 : chapter,
    running: true,
  }
  navigator.storage?.persist?.().catch(() => {})
  prepare.start(preparedJob)
  void updateWakeLock()
}

function pausePreparation(message = 'Preparación en pausa.') {
  prepare.stop(message, true)
}

let wakeRequested = false
async function updateWakeLock() {
  if (!prepare.worker || document.hidden || !wakeRequested) {
    const lock = wakeLock
    wakeLock = undefined
    if (lock && !lock.released) await lock.release().catch(() => {})
    return
  }
  if (!navigator.wakeLock || requestingWakeLock || (wakeLock && !wakeLock.released)) return
  requestingWakeLock = true
  try {
    wakeLock = await navigator.wakeLock.request('screen')
    if (!prepare.worker || document.hidden || !wakeRequested) await updateWakeLock()
  } catch {
    wakeRequested = false
    $('#prepared-wake').checked = false
    notify('El navegador no pudo mantener activa la pantalla.')
  } finally { requestingWakeLock = false }
}

function selectPrepared(restartAtStart = false) {
  if (!speaking()) return
  const ready = preparedParts.get(current.book.id)?.get(current.chapter)
  if (!ready?.seconds) return
  if (restartAtStart && current.position >= ready.end) current.position = 0
  preparedBook = current.book.id
  save('prepared-playback', preparedBook)
  renderPrepared()
  if (restartAtStart || isPlaying()) start()
}

async function startPreparedPlayback() {
  const request = current
  const session = {}
  preparedSession = session
  speechPlaying = true
  const onError = error => {
    if (preparedSession !== session) return
    console.warn('Lumbre: audio guardado', error)
    stopSpeech()
    updatePlayer()
    playerError('No se pudo reproducir el audio guardado. Vuelve a intentarlo.')
  }
  try {
    const context = await neural.unlock()
    if (preparedSession !== session) return
    session.stop = playSavedAudio(context, {
      bookId: request.book.id,
      chapter: request.chapter,
      offset: Math.floor(request.position),
      rate: speed,
      onPosition(position, checkpoint) {
        request.position = position
        updateTimeline()
        persist(checkpoint)
      },
      onEdge(position) {
        request.position = position
        if (position >= activePart().text.length) return finishPart()
        stopSpeech()
        persist(true)
        updatePlayer()
        playerError('Llegaste al final del audio guardado. Puedes seguir cuando haya más audio listo.')
      },
      onError,
    })
  } catch (error) { onError(error) }
}

async function clearPrepared(book, removeBook = false) {
  if (preparedJob?.bookId === book.id) {
    pausePreparation('')
    preparedJob = null
    if (load('prepared-job', null)?.bookId === book.id) save('prepared-job', null)
  }
  if (current?.book.id === book.id && preparedSession) halt()
  await deleteAudio(book.id, removeBook)
  preparedParts.delete(book.id)
  if (preparedBook === book.id) {
    preparedBook = ''
    save('prepared-playback', preparedBook)
  }
  renderPrepared()
}

function startSpeech() {
  const voice = spanishVoice(voiceMode === 'system-en' ? 'en' : 'es')
  if (!voice || !window.SpeechSynthesisUtterance) {
    playerError('Activa una voz de ' + (voiceMode === 'system-en' ? 'inglés' : 'español') + ' en los ajustes del dispositivo y vuelve a pulsar Reproducir.')
    return
  }
  speechPlaying = true
  const text = activePart().text
  const offset = Math.floor(current.position)
  const phrase = speechChunk(text, offset)
  if (!phrase.trim()) {
    finishPart()
    return
  }
  const nextUtterance = new SpeechSynthesisUtterance(phrase)
  utterance = nextUtterance
  nextUtterance.voice = voice
  nextUtterance.lang = voice.lang
  nextUtterance.rate = speed
  nextUtterance.onboundary = event => {
    if (utterance !== nextUtterance) return
    current.position = offset + event.charIndex
    updateTimeline()
    persist()
  }
  nextUtterance.onend = () => {
    if (utterance !== nextUtterance) return
    current.position = offset + phrase.length
    persist(true)
    if (current.position >= text.length) finishPart()
    else startSpeech()
  }
  nextUtterance.onerror = () => {
    if (utterance !== nextUtterance) return
    stopSpeech()
    updatePlayer()
    playerError('La lectura en voz alta se interrumpió. Pulsa Reproducir para reanudar.')
  }
  window.speechSynthesis.speak(nextUtterance)
}

function positionAt(seconds) {
  if (!current) return
  const duration = partDuration()
  const position = Math.min(Math.max(0, duration - 0.15), Math.max(0, seconds))
  if (speaking()) {
    const wasPlaying = speechPlaying
    const text = activePart().text
    const index = Math.floor(position / duration * text.length)
    const ready = preparedBook === current.book.id ? preparedParts.get(current.book.id)?.get(current.chapter) : null
    if (ready && index >= ready.end && ready.end < text.length) {
      updateTimeline()
      playerError('Esa parte del audio todavía se está preparando.')
      return
    }
    current.position = index > 0 ? text.lastIndexOf(' ', index - 1) + 1 : 0
    if (wasPlaying) startNarration()
  } else {
    current.position = position
    if (current.ready) audio.currentTime = position
  }
  current.started = true
  current.finished = false
  updateTimeline()
  persist(true)
}

function readFrom(offset) {
  if (!speaking() || !Number.isInteger(offset) || offset < 0 || offset >= activePart().text.length) return
  if (preparedBook === current.book.id && offset >= (preparedParts.get(current.book.id)?.get(current.chapter)?.end ?? 0)) {
    playerError('Esa parte del audio todavía no está guardada.')
    return
  }
  current.position = offset
  current.finished = false
  start()
}

function relativeChapter(direction) {
  if (!current) return
  const index = current.chapter + direction
  if (current.book.chapters[index]) openPart(current.book, index)
}

function finishPart() {
  if (!current) return
  if (current.book.chapters[current.chapter + 1]) {
    relativeChapter(1)
    return
  }
  if (speaking()) stopSpeech()
  current.finished = true
  persist(true)
  updatePlayer()
  renderShelf()
  notify('Terminaste ' + current.book.title + '.')
}

function isCurrentAudio() {
  return current && !speaking() && audio.currentSrc === activePart().url
}

audio.addEventListener('loadedmetadata', () => {
  if (!isCurrentAudio()) return
  current.ready = true
  audio.playbackRate = speed
  if (current.position) audio.currentTime = Math.min(current.position, Math.max(0, audio.duration - 0.15))
  updateTimeline()
})
audio.addEventListener('timeupdate', () => {
  if (!isCurrentAudio() || !current.ready || current.finished) return
  current.position = audio.currentTime
  updateTimeline()
  persist()
})
audio.addEventListener('playing', () => { if (isCurrentAudio()) { playerError(); updatePlayer() } })
audio.addEventListener('pause', () => { if (isCurrentAudio()) { persist(true); updatePlayer(); renderShelf() } })
audio.addEventListener('ended', () => { if (isCurrentAudio()) finishPart() })
audio.addEventListener('error', () => {
  if (isCurrentAudio() && current.started) playerError('No se pudo cargar este capítulo. Comprueba tu conexión o elige otro capítulo.')
})
seek.addEventListener('input', () => positionAt(Number(seek.value)))
$('#speed').addEventListener('change', event => {
  speed = Number(event.target.value)
  save('speed', speed)
  audio.playbackRate = speed
  if (speechPlaying && !neuralSession) startNarration()
  else if (neuralSession) neural.setRate(speed)
})

$('#voice').addEventListener('change', event => {
  if (event.target.value === 'saved') return selectPrepared()
  const playing = speechPlaying
  if (current?.book.id === preparedBook) {
    preparedBook = ''
    save('prepared-playback', preparedBook)
  }
  voiceMode = event.target.value
  save('voice', voiceMode)
  playerError()
  if (playing) startNarration()
  updatePlayer()
})

$('#prepared-wake').addEventListener('change', event => {
  wakeRequested = event.target.checked
  void updateWakeLock()
})
document.addEventListener('visibilitychange', () => {
  prepare.armTimeout()
  if (!document.hidden && speaking()) void refreshPrepared(current.book)
  void updateWakeLock()
})

function setSleep(minutes) {
  clearTimeout(sleepTimer)
  const control = $('.sleep')
  control.open = false
  control.toggleAttribute('data-active', !!minutes)
  if (minutes) {
    sleepTimer = setTimeout(() => {
      halt()
      control.removeAttribute('data-active')
      notify('Temporizador terminado. La reproducción se pausó.')
    }, minutes * 60_000)
  }
  notify(minutes ? 'La reproducción se pausará en ' + minutes + ' minutos.' : 'Temporizador desactivado.')
}

function importFeedback(message, error = false) {
  const status = $('#import-status')
  status.hidden = !message
  status.textContent = message
  status.toggleAttribute('data-error', error)
}

function audioDuration(file) {
  return new Promise((resolve, reject) => {
    const media = document.createElement('audio')
    const url = URL.createObjectURL(file)
    const timer = setTimeout(() => finish(new Error('El navegador tardó demasiado en leer el audio.')), 20_000)
    function finish(error) {
      clearTimeout(timer)
      media.removeAttribute('src')
      media.load()
      URL.revokeObjectURL(url)
      if (error) reject(error)
      else resolve(duration)
    }
    let duration
    media.onloadedmetadata = () => {
      duration = media.duration
      if (!Number.isFinite(duration) || duration <= 0) return finish(new Error('El audio no tiene una duración válida.'))
      finish()
    }
    media.onerror = () => finish(new Error('El navegador no puede reproducir este formato de audio.'))
    media.preload = 'metadata'
    media.src = url
  })
}

function chooseFile(file) {
  selectedFile = file
  $('#file-label').textContent = file?.name ?? 'Seleccionar un archivo'
  $('#pdf-title').value = file?.name.replace(/\.(pdf|epub|mp3|m4a|m4b|mp4|aac|wav|ogg|opus|flac)$/i, '').slice(0, 120) ?? ''
  importFeedback('')
}

function openImport() {
  if (!importDialog.open) importDialog.showModal()
}

$('#file').addEventListener('change', event => chooseFile(event.target.files[0]))
const dropzone = $('#dropzone')
dropzone.addEventListener('dragover', event => { event.preventDefault(); dropzone.classList.add('drag') })
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'))
dropzone.addEventListener('drop', event => {
  event.preventDefault()
  dropzone.classList.remove('drag')
  if ($('#import-submit').disabled || !event.dataTransfer.files.length) return
  $('#file').files = event.dataTransfer.files
  chooseFile(event.dataTransfer.files[0])
})

$('#import-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (!selectedFile || !/\.(pdf|epub|mp3|m4a|m4b|mp4|aac|wav|ogg|opus|flac)$/i.test(selectedFile.name)) return importFeedback('Elige un PDF, EPUB o archivo de audio compatible.', true)
  const audioFile = /\.(mp3|m4a|m4b|mp4|aac|wav|ogg|opus|flac)$/i.test(selectedFile.name)
  const limit = audioFile ? 250 : 40
  if (selectedFile.size > limit * 1024 * 1024) return importFeedback('El archivo supera el límite de ' + limit + ' MB.', true)
  const submit = $('#import-submit')
  submit.disabled = true
  $('#file').disabled = true
  $('#pdf-title').readOnly = true
  importFeedback('Abriendo el documento…')
  try {
    const format = selectedFile.name.split('.').pop().toLowerCase()
    const title = $('#pdf-title').value.trim() || selectedFile.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'Archivo importado'
    let book
    if (audioFile) {
      const duration = await audioDuration(selectedFile)
      book = { id: 'audio-' + crypto.randomUUID(), title, author: '', type: 'audio', imported: true, genre: 'Audio', file: selectedFile, chapters: [{ title: 'Audio completo', duration }], duration }
    } else {
      const content = format === 'epub'
        ? await (await import('./epub-import.js')).extractEpub(selectedFile)
        : await (await import('./pdf-import.js')).extractPdf(selectedFile, (page, total, phase) => importFeedback((phase === 'ocr' ? 'Reconociendo texto de la página ' : 'Leyendo página ') + page + ' de ' + total + '…'), { ocr: $('#import-ocr').checked })
      const { chapters, cover } = content
      book = { id: 'pdf-' + crypto.randomUUID(), title, author: '', type: 'pdf', format: format.toUpperCase(), genre: format.toUpperCase(), cover, chapters, duration: chapters.reduce((sum, chapter) => sum + chapter.duration, 0) }
    }
    await pdfStorage('readwrite', store => store.add(book))
    pdfs.push(book)
    $('#import-form').reset()
    chooseFile(undefined)
    importDialog.close()
    search.value = ''
    location.hash = 'biblioteca'
    renderShelf()
    showDetails(book)
    notify('Archivo agregado a tu biblioteca.')
  } catch (error) {
    importFeedback(error instanceof Error && error.message ? error.message : 'No se pudo importar el PDF. Comprueba el archivo y el espacio del navegador.', true)
  } finally {
    $('#file').disabled = false
    $('#pdf-title').readOnly = false
    submit.disabled = false
  }
})

async function removePdf(book, button) {
  if (!book || !window.confirm('¿Eliminar «' + book.title + '» y su progreso de esta biblioteca?')) return
  button.disabled = true
  try {
    await pdfStorage('readwrite', store => store.delete(book.id))
    if (book.type === 'pdf') await clearPrepared(book, true).catch(error => console.warn('Lumbre: al borrar audio', error))
    if (current?.book.id === book.id) {
      halt()
      current = null
      dock.hidden = true
    }
    if (load('recent', '') === book.id) save('recent', '')
    pdfs = pdfs.filter(item => item.id !== book.id)
    delete progress[book.id]
    save('progress', progress)
    bookDialog.close()
    renderShelf()
    notify('Archivo eliminado.')
  } catch {
    notify('No se pudo eliminar el PDF. Vuelve a intentarlo.')
    button.disabled = false
  }
}

document.addEventListener('click', event => {
  const target = event.target.closest('[data-action]')
  if (!target) return
  const book = findBook(target.dataset.book ?? detailId)
  const action = target.dataset.action
  switch (action) {
    case 'filter': filter = target.dataset.filter; renderShelf(); break
    case 'details': showDetails(book); break
    case 'details-current': showDetails(current?.book); break
    case 'read-book': openReader(book); break
    case 'read-current': openReader(current?.book); break
    case 'prepare-open':
      openReader(book)
      if (speaking() && !downloadDialog.open) {
        renderPrepared()
        downloadDialog.showModal()
      }
      break
    case 'download-audio':
      if (speaking() && !downloadDialog.open) {
        renderPrepared()
        downloadDialog.showModal()
      }
      break
    case 'prepare-part': startPreparation(false); break
    case 'prepare-book': startPreparation(true); break
    case 'prepare-pause': pausePreparation(); break
    case 'play-prepared': selectPrepared(true); break
    case 'delete-prepared':
      if (speaking() && window.confirm('¿Borrar el audio guardado de este PDF?')) {
        clearPrepared(current.book).catch(() => notify('No se pudo borrar el audio guardado.'))
      }
      break
    case 'read-from': readFrom(Number(target.dataset.offset)); break
    case 'play-book': playBook(book); break
    case 'chapter': playBook(book, Number(target.dataset.chapter)); break
    case 'toggle':
      if (isPlaying()) { halt(); renderShelf() } else start()
      break
    case 'previous': relativeChapter(-1); break
    case 'next': relativeChapter(1); break
    case 'rewind': positionAt(shownPosition() - 15); break
    case 'forward': positionAt(shownPosition() + 15); break
    case 'import': openImport(); break
    case 'close': target.closest('dialog').close(); break
    case 'sleep': setSleep(Number(target.dataset.minutes)); break
    case 'clear-search': search.value = ''; renderShelf(); search.focus(); break
    case 'retry': loadCatalog(); break
    case 'install': installApp(); break
    case 'voice-fallback': useAvailableVoice(); break
    case 'bookmark':
      if (saved.has(book.id)) saved.delete(book.id)
      else saved.add(book.id)
      save('saved', [...saved])
      target.setAttribute('aria-pressed', String(saved.has(book.id)))
      target.innerHTML = icon(saved.has(book.id) ? 'check' : 'bookmark') + (saved.has(book.id) ? ' Guardado' : ' Guardar')
      renderShelf()
      break
    case 'delete-pdf': removePdf(book, target); break
  }
})

search.addEventListener('input', renderShelf)
$('.search').addEventListener('submit', event => event.preventDefault())
document.addEventListener('keydown', event => {
  if (event.key === '/' && !document.querySelector('dialog[open]') && !event.target.closest('input,textarea,[contenteditable]')) {
    if (search.closest('form').hidden) return
    event.preventDefault()
    search.focus()
  }
})
for (const nav of $$('[data-view], .brand')) nav.addEventListener('click', () => {
  search.value = ''
  filter = 'Todos'
  renderShelf()
})
window.addEventListener('hashchange', () => { renderShelf(); window.scrollTo(0, 0) })
window.addEventListener('pagehide', () => { persist(true); if (speaking()) stopSpeech() })
window.addEventListener('pageshow', event => { if (event.persisted) updatePlayer() })
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(true) })
window.speechSynthesis?.getVoices()

function showInstallButtons() {
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  for (const button of $$('[data-action="install"]')) button.hidden = installed || !(mobile || installPrompt)
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault()
  installPrompt = event
  showInstallButtons()
})
window.addEventListener('appinstalled', () => {
  installPrompt = undefined
  for (const button of $$('[data-action="install"]')) button.hidden = true
})
showInstallButtons()

async function installApp() {
  if (!installPrompt) {
    $('#install-dialog').showModal()
    return
  }
  const prompt = installPrompt
  installPrompt = undefined
  try { await prompt.prompt() } catch { $('#install-dialog').showModal() }
  showInstallButtons()
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Lumbre: instalación', error))
}

async function loadCatalog() {
  loading = true
  renderShelf()
  try {
    const response = await fetch(new URL('./catalog.json', import.meta.url))
    if (!response.ok) throw new Error('Catálogo no disponible')
    catalog = await response.json()
    catalogError = false
  } catch {
    catalogError = true
  } finally {
    loading = false
    renderShelf()
  }
}

await Promise.all([
  loadCatalog(),
  pdfStorage('readonly', store => store.getAll()).then(books => { pdfs = books; renderShelf() }).catch(() => {
    notify('No se pudo abrir la biblioteca de PDF. Si tienes Lumbre abierto en otra pestaña, ciérrala o recárgala.')
  }),
])
const recent = findBook(load('recent', ''))
const previous = recent && progress[recent.id]
if (!current && previous && !previous.finished && recent.chapters[previous.chapter]) {
  openPart(recent, previous.chapter, previous.position, false)
}
const pendingBook = preparedJob && findBook(preparedJob.bookId)
if (!current && pendingBook && location.hash === '#lectura') {
  openPart(pendingBook, preparedJob.first, 0, false)
}
if (preparedJob?.running && pendingBook?.chapters[preparedJob.first] && pendingBook.chapters[preparedJob.last]) {
  await refreshPrepared(pendingBook)
  prepare.start(preparedJob)
}
