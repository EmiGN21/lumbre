import { audioChunk } from './library-store.js'

export class AudioPreparation {
  worker = null
  status = ''
  timer
  queued = false

  constructor(onChange) {
    this.onChange = onChange
  }

  start(job) {
    if (this.worker) return
    this.status = 'Preparando Dora…'
    try {
      const worker = new Worker(new URL('./voice-worker.js', import.meta.url), { type: 'module' })
      this.worker = worker
      worker.onmessage = ({ data }) => {
        if (this.worker !== worker) return
        if (data.prepareQueued) {
          this.queued = true
          this.status = 'Esperando un turno para preparar audio…'
        }
        if (data.prepareAccepted) {
          this.queued = false
          this.status = 'Preparando Dora…'
        }
        this.armTimeout()
        if (data.prepared) return this.stop('Preparación terminada.', true)
        if (data.prepareError) return this.stop(data.prepareError, true)
        if (data.phase === 'download') this.status = 'Descargando Dora · ' + data.progress + ' %'
        if (data.phase === 'initializing') this.status = 'Preparando Dora…'
        if (data.phase === 'synthesizing') this.status = 'Generando y guardando audio…'
        this.onChange(data.checkpoint, false, data.prepareAccepted)
      }
      worker.onerror = event => {
        event.preventDefault()
        if (this.worker !== worker) return
        this.stop('Se interrumpió la preparación. Puedes reanudarla.', true)
      }
      worker.postMessage({ prepare: job })
      this.armTimeout()
      this.onChange()
    } catch {
      this.stop('No se pudo iniciar la preparación. Puedes reintentar.', true)
    }
  }

  armTimeout() {
    clearTimeout(this.timer)
    if (this.worker && !this.queued && !document.hidden) {
      this.timer = setTimeout(() => this.stop('Dora dejó de responder. Puedes reanudar desde el audio guardado.', true), 120_000)
    }
  }

  stop(status = '', ended = false) {
    clearTimeout(this.timer)
    this.worker?.terminate()
    this.worker = null
    this.queued = false
    this.status = status
    this.onChange(undefined, ended)
  }
}

// Schedule several chunks on the same clock so storage reads do not leave gaps.
export function playSavedAudio(context, { bookId, chapter, offset, rate, onPosition, onEdge, onError }) {
  const scheduled = []
  let nextOffset = offset
  let nextTime = 0
  let stopped = false
  let reading = false
  let frame

  function stop() {
    stopped = true
    cancelAnimationFrame(frame)
    for (const { source } of scheduled) {
      source.onended = null
      source.stop()
      source.disconnect()
    }
    scheduled.length = 0
  }

  function tick() {
    if (stopped) return
    const item = scheduled[0]
    if (item && context.currentTime >= item.time) {
      const progress = Math.min(1, (context.currentTime - item.time) * rate / item.duration)
      onPosition(item.start + (item.end - item.start) * progress)
    }
    frame = requestAnimationFrame(tick)
  }

  async function fill() {
    if (stopped || reading) return
    reading = true
    try {
      while (!stopped && scheduled.length < 3) {
        const chunk = await audioChunk(bookId, chapter, nextOffset)
        if (stopped) return
        if (!chunk || nextOffset >= chunk.end) {
          if (!scheduled.length) {
            stop()
            onEdge(nextOffset)
          }
          break
        }
        const start = nextOffset
        nextOffset = chunk.end
        if (!chunk.pcm.length) continue
        const buffer = context.createBuffer(1, chunk.pcm.length, 24_000)
        const samples = buffer.getChannelData(0)
        for (let i = 0; i < samples.length; i++) samples[i] = chunk.pcm[i] / 32767
        const offsetSeconds = buffer.duration * (start - chunk.start) / (chunk.end - chunk.start)
        const duration = buffer.duration - offsetSeconds
        const source = context.createBufferSource()
        source.buffer = buffer
        source.playbackRate.value = rate
        source.connect(context.destination)
        const time = Math.max(context.currentTime + 0.015, nextTime)
        nextTime = time + duration / rate
        scheduled.push({ source, time, duration, start, end: chunk.end })
        source.onended = () => {
          source.disconnect()
          if (stopped) return
          scheduled.shift()
          onPosition(chunk.end, true)
          void fill()
        }
        source.start(time, offsetSeconds)
      }
    } catch (error) {
      stop()
      onError(error)
    } finally {
      reading = false
    }
  }

  void fill()
  tick()
  return stop
}
