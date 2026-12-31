import type { AircraftConfig } from '../config/aircraft'
import { clamp } from '../sim/constants'
import type { Telemetry } from '../sim/telemetry'

/**
 * All sound is synthesised with WebAudio, so there are no asset downloads.
 * Engine = fan buzz (saw) + compressor whine (sine) + jet roar (band-passed noise).
 */
export class AudioEngine {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private noise!: AudioBuffer
  private eng!: { roarF: BiquadFilterNode; roarG: GainNode; fan: OscillatorNode; fanG: GainNode; whine: OscillatorNode; whineG: GainNode; lp: BiquadFilterNode }
  private wind!: { f: BiquadFilterNode; g: GainNode }
  private rumble!: { f: BiquadFilterNode; g: GainNode }
  private shaker!: { g: GainNode }
  private cfg: AircraftConfig | null = null
  private cockpit = false
  private muted = false
  private lastSpeech = 0

  /** Must be called from a user gesture (tap/click) to unlock audio on mobile. */
  init() {
    if (this.ctx) {
      void this.ctx.resume()
      return
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = (this.ctx = new AC())
    this.master = ctx.createGain()
    this.master.gain.value = 0.8
    this.master.connect(ctx.destination)

    const len = ctx.sampleRate * 2
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate)
    const data = this.noise.getChannelData(0)
    let b = 0
    for (let i = 0; i < len; i++) {
      // slightly pinked noise
      const w = Math.random() * 2 - 1
      b = 0.97 * b + 0.03 * w
      data[i] = w * 0.5 + b * 3
    }

    const noiseSrc = () => {
      const s = ctx.createBufferSource()
      s.buffer = this.noise
      s.loop = true
      s.loopStart = Math.random()
      s.start(0, Math.random() * 1.5)
      return s
    }

    // Engine
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 8000
    lp.connect(this.master)
    const roarF = ctx.createBiquadFilter()
    roarF.type = 'bandpass'
    roarF.Q.value = 0.6
    const roarG = ctx.createGain()
    roarG.gain.value = 0
    noiseSrc().connect(roarF).connect(roarG).connect(lp)
    const fan = ctx.createOscillator()
    fan.type = 'sawtooth'
    const fanF = ctx.createBiquadFilter()
    fanF.type = 'lowpass'
    fanF.frequency.value = 600
    const fanG = ctx.createGain()
    fanG.gain.value = 0
    fan.connect(fanF).connect(fanG).connect(lp)
    fan.start()
    const whine = ctx.createOscillator()
    whine.type = 'sine'
    const whineG = ctx.createGain()
    whineG.gain.value = 0
    whine.connect(whineG).connect(lp)
    whine.start()
    this.eng = { roarF, roarG, fan, fanG, whine, whineG, lp }

    // Wind
    const wf = ctx.createBiquadFilter()
    wf.type = 'lowpass'
    const wg = ctx.createGain()
    wg.gain.value = 0
    noiseSrc().connect(wf).connect(wg).connect(this.master)
    this.wind = { f: wf, g: wg }

    // Runway rumble
    const rf = ctx.createBiquadFilter()
    rf.type = 'lowpass'
    rf.frequency.value = 110
    const rg = ctx.createGain()
    rg.gain.value = 0
    noiseSrc().connect(rf).connect(rg).connect(this.master)
    this.rumble = { f: rf, g: rg }

    // Stick shaker: 20 Hz rattle
    const so = ctx.createOscillator()
    so.type = 'square'
    so.frequency.value = 22
    const sf = ctx.createBiquadFilter()
    sf.type = 'lowpass'
    sf.frequency.value = 300
    const sg = ctx.createGain()
    sg.gain.value = 0
    so.connect(sf).connect(sg).connect(this.master)
    so.start()
    this.shaker = { g: sg }

    // Unlock speech on iOS
    try {
      const u = new SpeechSynthesisUtterance(' ')
      u.volume = 0
      speechSynthesis.speak(u)
    } catch {
      /* no speech */
    }
  }

  setAircraft(cfg: AircraftConfig) {
    this.cfg = cfg
  }

  setView(cockpit: boolean) {
    this.cockpit = cockpit
  }

  setPaused(p: boolean) {
    if (!this.ctx) return
    if (p) void this.ctx.suspend()
    else void this.ctx.resume()
  }

  toggleMute() {
    this.muted = !this.muted
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, this.ctx.currentTime, 0.05)
    return this.muted
  }

  silence() {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    for (const g of [this.eng.roarG, this.eng.fanG, this.eng.whineG, this.wind.g, this.rumble.g, this.shaker.g]) g.gain.setTargetAtTime(0, now, 0.3)
    speechSynthesis.cancel()
  }

  update(t: Telemetry) {
    const ctx = this.ctx
    if (!ctx || !this.cfg) return
    const now = ctx.currentTime
    const k = 0.08
    const n = t.engN.reduce((a, b) => a + b, 0) / Math.max(1, t.engN.length)
    const snd = this.cfg.sound
    const cockpit = this.cockpit
    const vol = cockpit ? 0.45 : 1
    this.eng.lp.frequency.setTargetAtTime(cockpit ? 1400 : 9000, now, 0.2)
    this.eng.roarF.frequency.setTargetAtTime(250 + 1100 * n, now, k)
    this.eng.roarG.gain.setTargetAtTime(vol * snd.roar * (0.05 + 0.5 * n * n + 0.25 * t.revPos * n), now, k)
    this.eng.fan.frequency.setTargetAtTime(snd.fanHz * (1 + 2.6 * n), now, k)
    this.eng.fanG.gain.setTargetAtTime(vol * (0.04 + 0.09 * n), now, k)
    this.eng.whine.frequency.setTargetAtTime(snd.whineHz * (0.65 + 0.7 * n), now, k)
    this.eng.whineG.gain.setTargetAtTime(vol * (0.012 + 0.02 * n), now, k)

    const v = t.iasKt
    this.wind.f.frequency.setTargetAtTime(250 + v * 7, now, 0.2)
    this.wind.g.gain.setTargetAtTime(clamp((v / 170) ** 2, 0, 1.2) * (cockpit ? 0.28 : 0.18), now, 0.2)

    const gs = t.onGround ? t.gsKt : 0
    this.rumble.g.gain.setTargetAtTime(clamp(gs / 140, 0, 1) * 0.9 + (gs > 2 ? 0.05 : 0), now, 0.05)
    this.rumble.f.frequency.setTargetAtTime(60 + gs * 0.8, now, 0.1)

    this.shaker.g.gain.setTargetAtTime(t.stallWarn ? 0.35 : 0, now, 0.03)
  }

  /** Main-gear touchdown: low thump + tyre chirp, scaled by sink rate. */
  touchdown(sinkFpm: number) {
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    const amp = clamp(0.25 + sinkFpm / 500, 0.25, 1.6)
    const o = ctx.createOscillator()
    o.frequency.setValueAtTime(70, now)
    o.frequency.exponentialRampToValueAtTime(35, now + 0.35)
    const g = ctx.createGain()
    g.gain.setValueAtTime(amp, now)
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.45)
    o.connect(g).connect(this.master)
    o.start(now)
    o.stop(now + 0.5)
    const s = ctx.createBufferSource()
    s.buffer = this.noise
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = 1800
    f.Q.value = 2
    const sg = ctx.createGain()
    sg.gain.setValueAtTime(0.5 * amp, now)
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.3)
    s.connect(f).connect(sg).connect(this.master)
    s.start(now, Math.random())
    s.stop(now + 0.35)
  }

  clunk(amp = 0.4) {
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    const o = ctx.createOscillator()
    o.type = 'triangle'
    o.frequency.setValueAtTime(120, now)
    o.frequency.exponentialRampToValueAtTime(50, now + 0.15)
    const g = ctx.createGain()
    g.gain.setValueAtTime(amp, now)
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.2)
    o.connect(g).connect(this.master)
    o.start(now)
    o.stop(now + 0.25)
  }

  crash() {
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    const s = ctx.createBufferSource()
    s.buffer = this.noise
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = 900
    const g = ctx.createGain()
    g.gain.setValueAtTime(1.8, now)
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.2)
    s.connect(f).connect(g).connect(this.master)
    s.start(now)
    s.stop(now + 2.3)
    this.silence()
  }

  /** Synthetic-voice callout ("Fifty", "Pull up"...). */
  say(text: string, urgent = false) {
    if (this.muted || !('speechSynthesis' in window)) return
    const now = performance.now()
    if (!urgent && now - this.lastSpeech < 350) speechSynthesis.cancel()
    if (urgent) speechSynthesis.cancel()
    this.lastSpeech = now
    const u = new SpeechSynthesisUtterance(text)
    u.rate = 1.15
    u.pitch = 0.8
    u.volume = 1
    const voices = speechSynthesis.getVoices()
    const en = voices.find((v) => /en[-_](US|GB)/i.test(v.lang) && /male|david|daniel|alex|fred/i.test(v.name)) ?? voices.find((v) => /^en/i.test(v.lang))
    if (en) u.voice = en
    speechSynthesis.speak(u)
  }
}
