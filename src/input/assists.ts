// Pilot assists that act like a helpful co-pilot on the controls. They run in
// the input layer (they produce input, not physics), so a recorded input
// replay still reproduces the flight exactly.

import { DEG, FPM, FT, KT, clamp } from '../sim/constants'
import { V3, attitude } from '../sim/math'
import { BRAKE_MAX, STICK_MAX, type InputFrame, type Simulation } from '../sim/simulation'
import type { Controls } from './controls'
import { CIRCUIT, WAYPOINT_RADIUS, type Waypoint } from '../config/circuit'

export interface Guide {
  wp: Waypoint
  index: number
  distM: number
  /** Bearing to the waypoint relative to the aircraft's track (deg, right +). */
  relBearingDeg: number
  /** World bearing to the waypoint (rad, right of the landing direction +). */
  bearing: number
}

const _r = new V3()

export class Assists {
  enabled = true
  /** Auto-throttle state; switched off as soon as the pilot moves the throttle. */
  autoThrottle = true
  autoBraking = false
  private atI = 0
  /** Circuit guidance after a go-around (null when not flying the circuit). */
  guide: Guide | null = null
  private wpIndex = -1
  /** Fired when a waypoint is passed (for the HUD / audio). */
  onWaypoint: (passed: Waypoint, next: Waypoint | null) => void = () => {}

  reset(enabled: boolean) {
    this.enabled = enabled
    this.autoThrottle = enabled
    this.autoBraking = false
    this.atI = 0
    this.guide = null
    this.wpIndex = -1
  }

  /** Circuit navigation: works with or without assists. */
  private navigate(sim: Simulation, controls: Controls): void {
    const s = sim.state
    if (sim.log.goAroundDone && this.wpIndex < 0 && !sim.log.touchdown) {
      this.wpIndex = 0
      if (this.enabled) {
        // Co-pilot takes the thrust levers again for the lap.
        this.autoThrottle = true
        controls.manualThrottle = false
        this.atI = 0
      }
    }
    if (this.wpIndex < 0 || this.wpIndex >= CIRCUIT.length || sim.log.touchdown) {
      this.guide = null
      return
    }
    const wp = CIRCUIT[this.wpIndex]
    const dx = wp.x - s.pos.x
    const dz = wp.z - s.pos.z
    const dist = Math.hypot(dx, dz)
    if (dist < WAYPOINT_RADIUS) {
      this.wpIndex++
      const next = CIRCUIT[this.wpIndex] ?? null
      if (this.enabled && (wp.name === 'BASE' || !next)) {
        controls.gearDown = true // co-pilot: gear and landing flaps for the approach
        controls.flaps = sim.cfg.landingFlapIndex
      }
      this.onWaypoint(wp, next)
      return this.navigate(sim, controls)
    }
    const bearing = Math.atan2(dx, -dz)
    const track = Math.atan2(s.vel.x, -s.vel.z)
    let rel = bearing - track
    rel = Math.atan2(Math.sin(rel), Math.cos(rel))
    this.guide = { wp, index: this.wpIndex, distM: dist, relBearingDeg: rel / DEG, bearing }
  }

  /** Mutates `controls` (auto-throttle) and returns the assisted input frame. */
  apply(sim: Simulation, controls: Controls, dt: number): InputFrame {
    if (controls.manualThrottle) this.autoThrottle = false
    const s = sim.state
    this.navigate(sim, controls)
    if (!this.enabled) return controls.frame()

    // Height of the lowest main wheel.
    let ra = Infinity
    for (const cp of sim.d.contacts) {
      if (cp.kind !== 'main') continue
      s.q.rotate(cp.p, _r)
      ra = Math.min(ra, s.pos.y + _r.y - sim.rwy.elevationM)
    }
    const raFt = ra / FT
    const onGround = s.mainContact || s.noseContact
    const vs = s.vel.y / FPM
    const att = attitude(s.q)
    const touchedDown = sim.log.touchdown !== null

    // ── Auto-throttle: hold approach speed, idle just before touchdown.
    if (this.autoThrottle) {
      if (touchedDown || onGround || raFt < 25) {
        controls.throttle = Math.max(0, controls.throttle - 0.35 * dt)
      } else {
        // Fly the lap a little faster; approach speed once the circuit is done.
        const vTarget = sim.d.vApp + (this.guide && this.guide.wp.name !== 'FINAL' ? 15 * KT : 0)
        const err = (vTarget - s.ias) / KT
        this.atI = clamp(this.atI + err * 0.006 * dt, -0.4, 0.4)
        // Feed-forward on flight-path angle: climbing needs power right away, descending steeply needs less.
        const V = Math.max(s.tas, 40)
        const gammaErr = s.vel.y / V + 3 * DEG
        const target = clamp(sim.initialLever + err * 0.04 + this.atI + gammaErr * 1.8, 0, 1)
        controls.throttle += clamp(target - controls.throttle, -0.5 * dt, 0.6 * dt)
      }
    }

    const f = controls.frame()
    let pitch = f.pitch / STICK_MAX
    let rudder = f.rudder / STICK_MAX

    // ── Flare help: near the ground, ease the sink rate down to a gentle touch.
    if (!onGround && !touchedDown && raFt < 90 && raFt > 0.3) {
      if (raFt < 45 && pitch < 0) pitch *= raFt / 45 // fade out nose-down input close to the runway
      const allowedSink = 130 + raFt * 6 // ft/min: 670 at 90 ft → ~130 at the wheels
      const excess = -vs - allowedSink
      const qDeg = (s.w.x * 180) / Math.PI
      if (excess > 0 && att.pitch < 6.5 * DEG) pitch = Math.max(pitch, 0) + clamp(excess / 260 - qDeg * 0.25, 0, 1)
      // Anti-float: sinking far slower than needed (or climbing) → ease the nose down a little.
      else if (excess < -180 && raFt < 40 && att.pitch > 1 * DEG) pitch = Math.min(pitch, clamp((excess + 180) / 900, -0.25, 0))
    }
    // ── Tail-strike protection near the ground.
    if (raFt < 15 && att.pitch > 7 * DEG) pitch = Math.min(pitch, -(att.pitch - 7 * DEG) * 12)

    // ── On the runway: keep straight down the centreline, auto-brake.
    this.autoBraking = false
    if (onGround && touchedDown) {
      if (Math.abs(rudder) < 0.1) {
        const yawRate = -s.w.y
        rudder += clamp(-s.pos.x * 0.03 - att.yaw * 4 - yawRate * 2 - s.vel.x * 0.05, -0.7, 0.7)
      }
      const gs = Math.hypot(s.vel.x, s.vel.z)
      if (f.brake === 0 && s.lever < 0.1 && s.mainContactTime > 1 && gs > 0.05) {
        f.brake = Math.round(BRAKE_MAX * 0.65)
        this.autoBraking = true
      }
    }

    f.pitch = Math.round(clamp(pitch, -1, 1) * STICK_MAX)
    f.rudder = Math.round(clamp(rudder, -1, 1) * STICK_MAX)
    return f
  }
}
