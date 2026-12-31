import { approach, clamp } from '../sim/constants'
import { BRAKE_MAX, STICK_MAX, THROTTLE_MAX, type InputFrame } from '../sim/simulation'

export const THROTTLE_DETENTS = [
  { label: 'IDLE', value: 0 },
  { label: 'CLIMB', value: 0.85 },
  { label: 'TOGA', value: 1 },
]

export interface ControlContext {
  onGround: boolean
  flapCount: number
}

/**
 * Single source of truth for the pilot's controls. Touch widgets and the
 * keyboard both write here; the game reads one quantised InputFrame per tick.
 */
export class Controls {
  // Touch-driven values (set by the touch UI)
  touchStick = { x: 0, y: 0, active: false }
  touchRudder = { value: 0, active: false }
  touchBrake = false

  throttle = 0
  /** True once the pilot has moved the throttle this flight (disengages auto-throttle). */
  manualThrottle = false
  flaps = 0
  gearDown = true
  rev = false

  /** Called on discrete keyboard actions the game handles. */
  onCamera: () => void = () => {}
  onPause: () => void = () => {}

  private keys = new Set<string>()
  private kb = { x: 0, y: 0, rudder: 0 }
  /** Low-passed touch stick so thumb jitter doesn't reach the aircraft. */
  private smooth = { x: 0, y: 0 }
  private ctx: ControlContext = { onGround: false, flapCount: 1 }
  private enabled = false

  constructor() {
    if (typeof window === 'undefined') return // headless tests
    window.addEventListener('keydown', (e) => this.keyDown(e))
    window.addEventListener('keyup', (e) => this.keys.delete(e.code))
    window.addEventListener('blur', () => this.keys.clear())
  }

  reset(throttle: number, flaps: number, gearDown: boolean) {
    this.throttle = throttle
    this.flaps = flaps
    this.gearDown = gearDown
    this.rev = false
    this.manualThrottle = false
    this.smooth = { x: 0, y: 0 }
    this.kb = { x: 0, y: 0, rudder: 0 }
    this.touchStick = { x: 0, y: 0, active: false }
    this.touchRudder = { value: 0, active: false }
    this.touchBrake = false
    this.keys.clear()
  }

  setEnabled(on: boolean) {
    this.enabled = on
    if (!on) this.keys.clear()
  }

  get onGround() {
    return this.ctx.onGround
  }

  // ── Actions shared by touch and keyboard
  /** Pilot throttle input (touch or keys). */
  setThrottle(v: number) {
    this.throttle = clamp(v, 0, 1)
    this.manualThrottle = true
  }
  flapsDown() {
    this.flaps = Math.min(this.flaps + 1, this.ctx.flapCount - 1)
  }
  flapsUp() {
    this.flaps = Math.max(this.flaps - 1, 0)
  }
  /** Returns false when the squat switch blocks retraction. */
  toggleGear() {
    if (this.gearDown && this.ctx.onGround) return false
    this.gearDown = !this.gearDown
    return true
  }
  toggleReverse() {
    if (this.rev) {
      this.rev = false
      this.setThrottle(0)
      return true
    }
    if (!this.ctx.onGround) return false
    this.setThrottle(0)
    this.rev = true
    return true
  }

  private keyDown(e: KeyboardEvent) {
    if (!this.enabled) return
    const k = e.code
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'PageUp', 'PageDown'].includes(k)) e.preventDefault()
    if (e.repeat) {
      this.keys.add(k)
      return
    }
    this.keys.add(k)
    switch (k) {
      case 'KeyF':
        if (e.shiftKey) this.flapsUp()
        else this.flapsDown()
        break
      case 'KeyV':
        this.flapsUp()
        break
      case 'KeyG':
        this.toggleGear()
        break
      case 'KeyR':
        this.toggleReverse()
        break
      case 'KeyC':
        this.onCamera()
        break
      case 'KeyP':
      case 'Escape':
        this.onPause()
        break
    }
  }

  /** Advance keyboard ramps. Call once per sim tick. */
  update(dt: number, ctx: ControlContext) {
    this.ctx = ctx
    if (!ctx.onGround && this.rev) this.rev = false
    const k = this.keys
    const ramp = (cur: number, target: number) => approach(cur, target, (target === 0 ? 4 : 2.2) * dt)
    // S / ↓ = nose up (climb), W / ↑ = nose down. A/D or ←/→ = bank. Q/E = rudder.
    const up = k.has('KeyS') || k.has('ArrowDown')
    const down = k.has('KeyW') || k.has('ArrowUp')
    const ty = (up ? 0.7 : 0) - (down ? 0.7 : 0)
    const tx = (k.has('KeyD') || k.has('ArrowRight') ? 0.8 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 0.8 : 0)
    const tr = (k.has('KeyE') ? 1 : 0) - (k.has('KeyQ') ? 1 : 0)
    this.kb.y = ramp(this.kb.y, ty)
    this.kb.x = ramp(this.kb.x, tx)
    this.kb.rudder = ramp(this.kb.rudder, tr)
    const rate = (k.has('ShiftLeft') || k.has('ShiftRight') ? 0.6 : 0.3) * dt
    if (k.has('Equal') || k.has('NumpadAdd') || k.has('PageUp')) this.setThrottle(this.throttle + rate)
    if (k.has('Minus') || k.has('NumpadSubtract') || k.has('PageDown')) this.setThrottle(this.throttle - rate)
    const a = 1 - Math.exp(-dt / 0.09)
    const ts = this.touchStick
    this.smooth.x += ((ts.active ? ts.x : 0) - this.smooth.x) * a
    this.smooth.y += ((ts.active ? ts.y : 0) - this.smooth.y) * a
  }

  /** The quantised input for this tick. */
  frame(): InputFrame {
    const ts = this.touchStick
    const touching = ts.active || Math.abs(this.smooth.x) + Math.abs(this.smooth.y) > 0.01
    const stickX = touching ? this.smooth.x : this.kb.x
    const stickY = touching ? this.smooth.y : this.kb.y
    const rud = this.touchRudder.active ? this.touchRudder.value : this.kb.rudder
    const brake = (this.touchBrake || this.keys.has('Space')) && this.ctx.onGround
    return {
      pitch: Math.round(clamp(stickY, -1, 1) * STICK_MAX),
      roll: Math.round(clamp(stickX, -1, 1) * STICK_MAX),
      rudder: Math.round(clamp(rud, -1, 1) * STICK_MAX),
      throttle: Math.round(this.throttle * THROTTLE_MAX),
      brake: brake ? BRAKE_MAX : 0,
      flaps: this.flaps,
      gear: this.gearDown ? 1 : 0,
      rev: this.rev ? 1 : 0,
    }
  }
}
