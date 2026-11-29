import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NeuralVoice } from '../dist/neural-voice.js'

function setup(t) {
  const workers = []
  class Worker {
    messages = []
    constructor() { workers.push(this) }
    postMessage(data) { this.messages.push(data) }
    terminate() { this.terminated = true }
    reply(data) { this.onmessage({ data }) }
  }
  const previous = globalThis.Worker
  globalThis.Worker = Worker
  t.after(() => { if (previous) globalThis.Worker = previous; else delete globalThis.Worker })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const statuses = []
  const voice = new NeuralVoice(status => statuses.push(status))
  return { voice, workers, statuses }
}

test('download completion enters preparation and a stalled engine times out', async t => {
  const { voice, workers, statuses } = setup(t)
  const result = voice.generate('Hola, mundo.')
  const rejected = assert.rejects(result, /tardó demasiado/)
  workers[0].reply({ phase: 'download', progress: 100 })
  assert.equal(statuses.at(-1).phase, 'initializing')
  assert.equal(workers[0].terminated, undefined)
  t.mock.timers.tick(25_000)
  await rejected
  assert.equal(workers[0].terminated, true)
})

test('pausing discards pending work without unloading the model', async t => {
  const { voice, workers } = setup(t)
  const first = voice.generate('Primera frase.')
  const rejected = assert.rejects(first, { name: 'AbortError' })
  voice.cancel()
  await rejected
  assert.equal(workers[0].terminated, undefined)
  assert.ok(workers[0].messages.at(-1).cancelBefore > workers[0].messages[0].id)
  const next = voice.generate('Nueva frase.')
  const id = workers[0].messages.at(-1).id
  workers[0].reply({ id: 1, error: 'Resultado antiguo.' })
  workers[0].reply({ id, samples: new Float32Array([0, .5, 0]) })
  assert.equal((await next).length, 3)
  assert.equal(workers.length, 1)
})

test('replaying a generated phrase uses the audio cache', async t => {
  const { voice, workers } = setup(t)
  const first = voice.generate('Una frase para volver a escuchar.')
  workers[0].reply({ id: workers[0].messages[0].id, samples: new Float32Array([0, .25, 0]) })
  const samples = await first
  const sent = workers[0].messages.length
  assert.equal(await voice.generate('Una frase para volver a escuchar.'), samples)
  assert.equal(workers[0].messages.length, sent)
})

test('empty audio is rejected instead of silently skipping the text', async t => {
  const { voice, workers } = setup(t)
  const result = voice.generate('No omitir este texto.')
  const rejected = assert.rejects(result, /no generó audio/)
  workers[0].reply({ id: workers[0].messages[0].id, samples: new Float32Array() })
  await rejected
})

test('a browser that never resumes audio does not leave playback waiting forever', async t => {
  const { voice } = setup(t)
  const previous = globalThis.window
  globalThis.window = { AudioContext: class {
    state = 'suspended'
    resume() { return new Promise(() => {}) }
  } }
  t.after(() => { if (previous) globalThis.window = previous; else delete globalThis.window })
  const rejected = assert.rejects(voice.unlock(), /navegador no activó el audio/)
  t.mock.timers.tick(8_000)
  await rejected
})
