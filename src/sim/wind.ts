import { DEG, KT, clamp } from './constants'
import { V3 } from './math'
import type { Rng } from './rng'

export interface WindConfig {
  /** Direction the wind blows FROM, degrees magnetic. */
  fromDeg: number
  speedKt: number
  /** Gust amplitude above the mean, kt. */
  gustKt: number
  /** 0 = smooth air, 1 = moderate turbulence. */
  turbulence: number
  /** Optional microburst centred on the extended centreline, `z` metres before the threshold. */
  microburst?: { z: number; radius: number; outflowMs: number; downdraftMs: number }
}

export const CALM_WIND: WindConfig = { fromDeg: 270, speedKt: 4, gustKt: 0, turbulence: 0.15 }

/** Converts a compass direction into a world-space horizontal unit vector. */
export function headingToWorld(headingDeg: number, runwayHeadingDeg: number, out = new V3()) {
  const d = (headingDeg - runwayHeadingDeg) * DEG
  return out.set(Math.sin(d), 0, -Math.cos(d))
}

/**
 * Mean wind with a boundary-layer profile, plus gusts and turbulence as
 * first-order Gauss-Markov processes driven by the seeded RNG.
 */
export class Wind {
  readonly cfg: WindConfig
  private rng: Rng
  private mean = new V3()
  private gust = 0
  private turb = new V3()
  readonly current = new V3()

  constructor(cfg: WindConfig, runwayHeadingDeg: number, rng: Rng) {
    this.cfg = cfg
    this.rng = rng
    headingToWorld(cfg.fromDeg + 180, runwayHeadingDeg, this.mean).scale(cfg.speedKt * KT)
  }

  /** Mean wind at a height above ground (no gusts). Reported winds are at 10 m. */
  meanAt(heightM: number, out = new V3()) {
    const f = clamp(Math.pow(Math.max(heightM, 1) / 10, 0.14), 0.6, 1.3)
    return out.copy(this.mean).scale(f)
  }

  /** Microburst component at a world position (radial outflow + central downdraft). */
  microburstAt(pos: V3, heightM: number, out = new V3()) {
    out.set(0, 0, 0)
    const mb = this.cfg.microburst
    if (!mb) return out
    const dx = pos.x
    const dz = pos.z - mb.z
    const r = Math.sqrt(dx * dx + dz * dz)
    const q = r / mb.radius
    const outflow = mb.outflowMs * q * Math.exp(0.5 * (1 - q * q)) * clamp(1.4 - heightM / 600, 0.3, 1)
    if (r > 1) out.set((dx / r) * outflow, 0, (dz / r) * outflow)
    out.y = -mb.downdraftMs * Math.exp(-q * q) * clamp(heightM / 120, 0.15, 1)
    return out
  }

  /** Magnitude of the current microburst effect (m/s), for the windshear warning. */
  shear = 0
  private mbTmp = new V3()

  update(dt: number, heightM: number, pos?: V3) {
    const c = this.cfg
    // Gusts: slow, along the mean wind direction.
    const tauG = 4
    const sigG = c.gustKt * KT * 0.6
    this.gust += (-this.gust / tauG) * dt + sigG * Math.sqrt((2 * dt) / tauG) * this.rng.gauss()
    // Turbulence: faster, all axes, weaker vertically near the ground.
    const tauT = 1.2
    const sigT = c.turbulence * 1.8
    const k = Math.sqrt((2 * dt) / tauT)
    const vertFactor = clamp(heightM / 150, 0.25, 1)
    this.turb.x += (-this.turb.x / tauT) * dt + sigT * k * this.rng.gauss()
    this.turb.y += (-this.turb.y / tauT) * dt + sigT * vertFactor * k * this.rng.gauss()
    this.turb.z += (-this.turb.z / tauT) * dt + sigT * k * this.rng.gauss()

    this.meanAt(heightM, this.current)
    const ml = this.mean.len()
    if (ml > 0.01) this.current.addScaled(this.mean, Math.max(this.gust, -0.5 * c.gustKt * KT) / ml)
    this.current.add(this.turb)
    if (pos && this.cfg.microburst) {
      const mb = this.microburstAt(pos, heightM, this.mbTmp)
      this.shear = mb.len()
      this.current.add(mb)
    }
    return this.current
  }
}
