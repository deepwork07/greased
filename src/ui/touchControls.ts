import { THROTTLE_DETENTS, type Controls } from '../input/controls'
import { clamp } from '../sim/constants'
import type { Telemetry } from '../sim/telemetry'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, html?: string) {
  const e = document.createElement(tag)
  e.className = cls
  if (html !== undefined) e.innerHTML = html
  parent?.appendChild(e)
  return e
}

/** Press-and-hold helper: each element tracks its own pointer (multi-touch safe). */
function press(target: HTMLElement, down: () => void, up?: () => void, repeat?: () => void) {
  let timer = 0
  let pid = -1
  target.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    pid = e.pointerId
    target.setPointerCapture(pid)
    target.classList.add('pressed')
    down()
    if (repeat) {
      timer = window.setTimeout(function tick() {
        repeat()
        timer = window.setTimeout(tick, 90)
      }, 380)
    }
  })
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pid) return
    pid = -1
    target.classList.remove('pressed')
    clearTimeout(timer)
    up?.()
  }
  target.addEventListener('pointerup', end)
  target.addEventListener('pointercancel', end)
  target.addEventListener('lostpointercapture', end)
}

/** Joystick shaping: fine near the centre, full authority at the edge. */
const shape = (v: number) => 0.35 * v + 0.65 * v * v * v

export class TouchControls {
  readonly root: HTMLElement
  private c: Controls
  private flapLabels: string[]
  private thrHandle: HTMLElement
  private thrFill: HTMLElement
  private thrN1: HTMLElement
  private thrPct: HTMLElement
  private thrRevTag: HTMLElement
  private flapValue: HTMLElement
  private flapActual: HTMLElement
  private gearBtn: HTMLElement
  private gearLights: HTMLElement
  private revBtn: HTMLElement
  private brakeBtn: HTMLElement
  private stickBase: HTMLElement
  private stickKnob: HTMLElement
  private rudderKnob: HTMLElement
  private last: Record<string, string> = {}
  onCamera: () => void = () => {}
  onPause: () => void = () => {}

  constructor(parent: HTMLElement, controls: Controls, flapLabels: string[]) {
    this.c = controls
    this.flapLabels = flapLabels
    const root = (this.root = el('div', 'tc', parent))

    // ── Throttle (left thumb)
    const thr = el('div', 'tc-throttle', root)
    const readout = el('div', 'tc-thr-readout', thr)
    this.thrPct = el('span', 'tc-thr-pct', readout, '0')
    el('small', '', readout, '%')
    this.thrRevTag = el('div', 'tc-thr-rev', readout, 'REV')
    const plus = el('button', 'tc-btn tc-thr-step', thr, '+')
    const track = el('div', 'tc-thr-track', thr)
    this.thrN1 = el('div', 'tc-thr-n1', track)
    this.thrFill = el('div', 'tc-thr-fill', track)
    for (const d of THROTTLE_DETENTS) {
      const det = el('div', 'tc-detent', track, `<span>${d.label}</span>`)
      det.style.bottom = `${d.value * 100}%`
    }
    this.thrHandle = el('div', 'tc-thr-handle', track)
    const minus = el('button', 'tc-btn tc-thr-step', thr, '−')

    const step = (dir: number) => {
      const v = this.c.throttle
      const next = dir > 0 ? Math.floor(v * 20 + 1e-6) / 20 + 0.05 : Math.ceil(v * 20 - 1e-6) / 20 - 0.05
      this.c.setThrottle(next)
      this.c.setThrottle(Math.round(this.c.throttle * 100) / 100)
    }
    press(plus, () => step(1), undefined, () => step(1))
    press(minus, () => step(-1), undefined, () => step(-1))

    // Relative drag on the track so touching it never jumps the power.
    let tPid = -1
    let startY = 0
    let startV = 0
    track.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      tPid = e.pointerId
      track.setPointerCapture(tPid)
      startY = e.clientY
      startV = this.c.throttle
      track.classList.add('pressed')
    })
    track.addEventListener('pointermove', (e) => {
      if (e.pointerId !== tPid) return
      const h = track.getBoundingClientRect().height
      let v = clamp(startV - (e.clientY - startY) / h, 0, 1)
      for (const d of THROTTLE_DETENTS) if (Math.abs(v - d.value) < 0.03) v = d.value
      this.c.setThrottle(v)
    })
    const tEnd = (e: PointerEvent) => {
      if (e.pointerId !== tPid) return
      tPid = -1
      track.classList.remove('pressed')
    }
    track.addEventListener('pointerup', tEnd)
    track.addEventListener('pointercancel', tEnd)

    // ── Levers column
    const col = el('div', 'tc-levers', root)
    const flaps = el('div', 'tc-flaps', col)
    const fUp = el('button', 'tc-btn tc-small', flaps, '▲')
    const fBox = el('div', 'tc-flap-box', flaps)
    el('div', 'tc-cap', fBox, 'FLAPS')
    this.flapValue = el('div', 'tc-flap-val', fBox, '0')
    this.flapActual = el('div', 'tc-flap-act', fBox, '')
    const fDn = el('button', 'tc-btn tc-small', flaps, '▼')
    press(fUp, () => this.c.flapsUp())
    press(fDn, () => this.c.flapsDown())

    this.gearBtn = el('button', 'tc-btn tc-gear', col)
    el('div', 'tc-cap', this.gearBtn, 'GEAR')
    this.gearLights = el('div', 'tc-gear-lights', this.gearBtn, '<i></i><i></i><i></i>')
    press(this.gearBtn, () => {
      if (!this.c.toggleGear()) this.flash(this.gearBtn)
    })

    this.revBtn = el('button', 'tc-btn tc-rev', col, 'REV')
    press(this.revBtn, () => {
      if (!this.c.toggleReverse()) this.flash(this.revBtn)
    })

    // ── Rudder slider (bottom centre)
    const rud = el('div', 'tc-rudder', root)
    el('div', 'tc-rudder-cap', rud, '◀ RUDDER ▶')
    const rTrack = el('div', 'tc-rudder-track', rud)
    el('div', 'tc-rudder-mid', rTrack)
    this.rudderKnob = el('div', 'tc-rudder-knob', rTrack)
    let rPid = -1
    let rStart = 0
    rTrack.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      rPid = e.pointerId
      rTrack.setPointerCapture(rPid)
      rStart = e.clientX
      this.c.touchRudder = { value: 0, active: true }
    })
    rTrack.addEventListener('pointermove', (e) => {
      if (e.pointerId !== rPid) return
      const w = rTrack.getBoundingClientRect().width / 2
      this.c.touchRudder.value = clamp((e.clientX - rStart) / w, -1, 1)
    })
    const rEnd = (e: PointerEvent) => {
      if (e.pointerId !== rPid) return
      rPid = -1
      this.c.touchRudder = { value: 0, active: false }
    }
    rTrack.addEventListener('pointerup', rEnd)
    rTrack.addEventListener('pointercancel', rEnd)

    // ── Brake (big red, ground only)
    this.brakeBtn = el('button', 'tc-brake disabled', root, 'BRAKE')
    press(
      this.brakeBtn,
      () => {
        this.c.touchBrake = this.c.onGround
      },
      () => {
        this.c.touchBrake = false
      },
    )

    // ── Joystick (right thumb), floating inside its zone
    const zone = el('div', 'tc-stick-zone', root)
    this.stickBase = el('div', 'tc-stick-base', zone)
    el('div', 'tc-stick-cross', this.stickBase)
    this.stickKnob = el('div', 'tc-stick-knob', this.stickBase)
    let sPid = -1
    let cx = 0
    let cy = 0
    const setKnob = (x: number, y: number) => {
      this.stickKnob.style.transform = `translate(${x * 50}%, ${y * 50}%)`
    }
    zone.addEventListener('pointerdown', (e) => {
      if (sPid !== -1) return
      e.preventDefault()
      sPid = e.pointerId
      zone.setPointerCapture(sPid)
      const zr = zone.getBoundingClientRect()
      const br = this.stickBase.getBoundingClientRect()
      const r = br.width / 2
      // Re-centre the base under the thumb (kept inside the zone).
      cx = clamp(e.clientX, zr.left + r, zr.right - r)
      cy = clamp(e.clientY, zr.top + r, zr.bottom - r)
      this.stickBase.style.left = `${cx - zr.left - r}px`
      this.stickBase.style.top = `${cy - zr.top - r}px`
      this.stickBase.classList.add('active')
      this.c.touchStick = { x: 0, y: 0, active: true }
    })
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== sPid) return
      const r = this.stickBase.getBoundingClientRect().width / 2
      let dx = (e.clientX - cx) / r
      let dy = (e.clientY - cy) / r
      const m = Math.hypot(dx, dy)
      if (m > 1) {
        dx /= m
        dy /= m
      }
      setKnob(dx, dy)
      // Thumb toward you (down) = stick back = nose up.
      this.c.touchStick = { x: shape(dx), y: shape(dy), active: true }
    })
    const sEnd = (e: PointerEvent) => {
      if (e.pointerId !== sPid) return
      sPid = -1
      setKnob(0, 0)
      this.stickBase.classList.remove('active')
      this.stickBase.style.left = ''
      this.stickBase.style.top = ''
      this.c.touchStick = { x: 0, y: 0, active: false }
    }
    zone.addEventListener('pointerup', sEnd)
    zone.addEventListener('pointercancel', sEnd)

    // ── Top-right utility buttons
    const util = el('div', 'tc-util', root)
    const cam = el('button', 'tc-btn tc-small', util, 'CAM')
    const pause = el('button', 'tc-btn tc-small', util, '❚❚')
    press(cam, () => this.onCamera())
    press(pause, () => this.onPause())
  }

  private flash(e: HTMLElement) {
    e.classList.remove('deny')
    void e.offsetWidth
    e.classList.add('deny')
  }

  private set(key: string, value: string, apply: () => void) {
    if (this.last[key] === value) return
    this.last[key] = value
    apply()
  }

  /** Mirror sim state into the widgets. Cheap: only touches the DOM on change. */
  update(t: Telemetry) {
    const c = this.c
    const thr = c.throttle
    const pct = Math.round(thr * 100)
    this.set('thr', String(pct), () => {
      this.thrPct.textContent = String(pct)
      this.thrHandle.style.bottom = `${thr * 100}%`
      this.thrFill.style.height = `${thr * 100}%`
    })
    const n = t.engN.reduce((a, b) => a + b, 0) / Math.max(1, t.engN.length)
    this.set('n1', (n * 100).toFixed(0), () => (this.thrN1.style.height = `${n * 100}%`))
    this.set('rev', `${t.revCmd}${t.revPos > 0.98}`, () => {
      this.thrRevTag.className = 'tc-thr-rev' + (t.revCmd ? (t.revPos > 0.98 ? ' on' : ' transit') : '')
      this.revBtn.classList.toggle('on', t.revCmd)
    })
    this.set('revEn', String(t.onGround), () => {
      this.revBtn.classList.toggle('disabled', !t.onGround)
      this.brakeBtn.classList.toggle('disabled', !t.onGround)
      if (!t.onGround) this.c.touchBrake = false
    })
    this.set('brakeOn', String(t.brake > 0), () => this.brakeBtn.classList.toggle('on', t.brake > 0))
    const flapCmd = this.flapLabels[c.flaps]
    const moving = Math.abs(t.flapPos - c.flaps) > 0.02
    this.set('flap', `${flapCmd}${moving}`, () => {
      this.flapValue.textContent = flapCmd
      this.flapActual.textContent = moving ? 'MOVING' : ''
    })
    const gearState = t.gearPos >= 1 ? 'down' : t.gearPos <= 0 ? 'up' : 'transit'
    this.set('gear', `${gearState}${c.gearDown}`, () => {
      this.gearLights.className = `tc-gear-lights ${gearState}`
      this.gearBtn.classList.toggle('lever-up', !c.gearDown)
    })
    this.set('rudK', this.c.touchRudder.value.toFixed(2), () => {
      this.rudderKnob.style.left = `${50 + this.c.touchRudder.value * 50}%`
    })
  }
}
