export class NeuralVoice {
  #context
  #worker
  #pending = new Map()
  #cache = new Map()
  #sequence = 0
  #source
  #startedAt = 0
  #rate = 1
  #duration = 0
  #elapsed = 0
  #onStatus

  constructor(onStatus) {
    this.#onStatus = onStatus
  }

  async unlock() {
    const AudioContext = window.AudioContext ?? window.webkitAudioContext
    if (!AudioContext) throw new Error('AudioContext no está disponible.')
    this.#context ??= new AudioContext()
    if (this.#context.state !== 'running') {
      let timeout
      try {
        await Promise.race([
          this.#context.resume(),
          new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error('El navegador no activó el audio. Pulsa Reproducir para reanudar.')), 8_000)
          }),
        ])
      } finally { clearTimeout(timeout) }
    }
    return this.#context
  }

  #createWorker() {
    const worker = new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      if (worker !== this.#worker) return
      if (data.phase || 'progress' in data) {
        if (!this.#pending.size) return
        const status = data.progress >= 100 ? { phase: 'initializing' } : data
        for (const request of this.#pending.values()) {
          this.#armTimeout(request, status.phase === 'initializing' ? 25_000 : 45_000)
        }
        this.#onStatus(status)
        return
      }
      const request = this.#pending.get(data.id)
      if (!request) return
      this.#pending.delete(data.id)
      clearTimeout(request.timeout)
      if (data.error) request.reject(new Error(data.error))
      else if (data.samples instanceof Float32Array && data.samples.length) {
        this.#cache.set(request.text, data.samples)
        if (this.#cache.size > 12) this.#cache.delete(this.#cache.keys().next().value)
        request.resolve(data.samples)
      } else request.reject(new Error('La voz no generó audio.'))
    }
    worker.onerror = event => {
      event.preventDefault()
      if (worker !== this.#worker) return
      this.#resetWorker(new Error('No se pudo iniciar el motor de voz.'))
    }
    return worker
  }

  #armTimeout(request, milliseconds) {
    clearTimeout(request.timeout)
    request.timeout = setTimeout(() => this.#resetWorker(new Error('La voz tardó demasiado en responder.')), milliseconds)
  }

  #resetWorker(error) {
    this.#worker?.terminate()
    this.#worker = undefined
    for (const request of this.#pending.values()) {
      clearTimeout(request.timeout)
      request.reject(error)
    }
    this.#pending.clear()
  }

  generate(text) {
    const cached = this.#cache.get(text)
    if (cached) {
      this.#cache.delete(text)
      this.#cache.set(text, cached)
      return Promise.resolve(cached)
    }
    this.#worker ??= this.#createWorker()
    const id = ++this.#sequence
    return new Promise((resolve, reject) => {
      const request = { resolve, reject, text }
      this.#armTimeout(request, 45_000)
      this.#pending.set(id, request)
      this.#worker.postMessage({ id, text })
    })
  }

  cancel() {
    this.#worker?.postMessage({ cancelBefore: ++this.#sequence })
    for (const request of this.#pending.values()) {
      clearTimeout(request.timeout)
      request.reject(new DOMException('Narración cancelada.', 'AbortError'))
    }
    this.#pending.clear()
  }

  release() {
    this.#resetWorker(new DOMException('Motor de voz liberado.', 'AbortError'))
  }

  play(samples, rate, onEnd) {
    const context = this.#context
    const buffer = context.createBuffer(1, samples.length, 24_000)
    buffer.copyToChannel(samples, 0)
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    source.connect(context.destination)
    this.#source = source
    this.#duration = buffer.duration
    this.#elapsed = 0
    this.#startedAt = context.currentTime
    this.#rate = rate
    source.onended = () => {
      if (this.#source !== source) return
      this.#source = undefined
      onEnd()
    }
    source.start()
  }

  fraction() {
    if (!this.#source) return 0
    return Math.min(1, (this.#elapsed + (this.#context.currentTime - this.#startedAt) * this.#rate) / this.#duration)
  }

  setRate(rate) {
    if (!this.#source) return
    const now = this.#context.currentTime
    this.#elapsed += (now - this.#startedAt) * this.#rate
    this.#startedAt = now
    this.#rate = rate
    this.#source.playbackRate.setValueAtTime(rate, now)
  }

  stop() {
    const source = this.#source
    this.#source = undefined
    source?.stop()
  }
}
