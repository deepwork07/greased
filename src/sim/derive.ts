import type { AircraftConfig } from '../config/aircraft'
import { DEG, G, KT, RHO0 } from './constants'
import { V3 } from './math'

export type ContactKind = 'nose' | 'main' | 'tail' | 'engine' | 'wingtip' | 'belly'

export interface ContactPoint {
  name: string
  kind: ContactKind
  /** Body-frame position of the contact (wheel bottom at full extension). */
  p: V3
  /** Linear stiffness (used for hard structure contacts). */
  k: number
  cComp: number
  cReb: number
  stroke: number
  /** Oleo: static load at MLW, static compression, air-column length, orifice coefficient, structural limit (N). */
  oleo?: { fStatic: number; sStatic: number; airLen: number; c2: number; fLimit: number }
}

/** Progressive air-spring force of an oleo strut at compression s. */
export function oleoSpring(o: NonNullable<ContactPoint['oleo']>, s: number) {
  const n = 1.3
  const ratio = (l: number) => Math.pow(o.airLen / Math.max(o.airLen - l, o.airLen * 0.04), n) - 1
  return (o.fStatic * ratio(s)) / ratio(o.sStatic)
}

/** Everything the sim and renderer need that is computed from the config. */
export interface DerivedAircraft {
  cfg: AircraftConfig
  mass: number
  /** Body-axis inertia: x = pitch, y = yaw, z = roll (kg·m²). */
  inertia: V3
  inducedK: number
  contacts: ContactPoint[]
  noseZ: number
  tailZ: number
  wingY: number
  wingRootLEZ: number
  tanSweepLE: number
  enginePos: V3[]
  eyePos: V3
  flapCLmax: number[]
  /** 1-g stall and approach speeds at the current mass, m/s. */
  vsLanding: number
  vApp: number
}

export function deriveAircraft(cfg: AircraftConfig, mass: number): DerivedAircraft {
  const b = cfg.span
  const H = cfg.cgHeight
  const lambda = cfg.tipChord / cfg.rootChord
  const tanSweepLE = Math.tan(cfg.sweepDeg * DEG) + (0.25 * (cfg.rootChord - cfg.tipChord)) / (b / 2)
  const yMac = (b / 6) * ((1 + 2 * lambda) / (1 + lambda))
  const macGeo = (2 / 3) * cfg.rootChord * ((1 + lambda + lambda * lambda) / (1 + lambda))
  // Wing placed so the CG sits at 25 % MAC.
  const wingRootLEZ = -(yMac * tanSweepLE) - 0.25 * macGeo
  const wingY = -cfg.fuselageDiameter * 0.32
  const noseZ = -cfg.cgFromNose
  const tailZ = cfg.length - cfg.cgFromNose
  const wingLEZ = (x: number) => wingRootLEZ + Math.abs(x) * tanSweepLE

  const enginePos = cfg.engineX.map(
    (x) => new V3(x, -H + cfg.engineGroundClearance + cfg.nacelleDiameter / 2, wingLEZ(x) - cfg.nacelleLength * 0.3),
  )

  // ── Landing gear springs, sized from MLW static loads ──
  const refW = cfg.mlw * G
  const g = cfg.gear
  const noseFrac = cfg.cgToMainGear / cfg.wheelbase
  const nMain = 2
  const mainLoad = (refW * (1 - noseFrac)) / nMain
  const noseLoad = refW * noseFrac
  // Oleo-pneumatic struts: soft near full extension, stiffening toward the end
  // of the stroke, orifice damping ~ v² in compression, heavy rebound damping.
  const spring = (load: number, staticComp: number, stroke: number, fLimit: number) => {
    const k = load / staticComp
    const c = 2 * g.dampingRatio * Math.sqrt(k * (load / G))
    return {
      k,
      cComp: c * 0.25,
      cReb: c * g.reboundFactor,
      stroke,
      oleo: { fStatic: load, sStatic: staticComp, airLen: stroke * 1.25, c2: load * 0.1, fLimit },
    }
  }
  const sm = spring(mainLoad, g.mainStaticCompression, g.mainStroke, refW * 1.5)
  const sn = spring(noseLoad, g.noseStaticCompression, g.noseStroke, refW * 0.5)
  const hard = { k: refW / 0.08, cComp: refW / 0.5, cReb: refW / 0.5, stroke: 0 }

  const contacts: ContactPoint[] = [
    { name: 'nose', kind: 'nose', p: new V3(0, -(H + g.noseStaticCompression), cfg.cgToMainGear - cfg.wheelbase), ...sn },
    { name: 'mainL', kind: 'main', p: new V3(-cfg.mainGearTrack / 2, -(H + g.mainStaticCompression), cfg.cgToMainGear), ...sm },
    { name: 'mainR', kind: 'main', p: new V3(cfg.mainGearTrack / 2, -(H + g.mainStaticCompression), cfg.cgToMainGear), ...sm },
    {
      name: 'tail',
      kind: 'tail',
      p: new V3(0, -H + (cfg.tailStrikeArm - cfg.cgToMainGear) * Math.tan(cfg.tailStrikePitchDeg * DEG), cfg.tailStrikeArm),
      ...hard,
    },
    ...enginePos.map((e, i) => ({ name: `engine${i + 1}`, kind: 'engine' as const, p: new V3(e.x, e.y - cfg.nacelleDiameter / 2, e.z), ...hard })),
    ...[-1, 1].map((s) => ({
      name: s < 0 ? 'wingtipL' : 'wingtipR',
      kind: 'wingtip' as const,
      p: new V3((s * b) / 2, wingY + (b / 2) * Math.tan(cfg.dihedralDeg * DEG), wingLEZ(b / 2) + cfg.tipChord * 0.5),
      ...hard,
    })),
    ...[noseZ * 0.7, 0, tailZ * 0.45].map((z, i) => ({
      name: `belly${i}`,
      kind: 'belly' as const,
      p: new V3(0, -cfg.fuselageDiameter / 2, z),
      ...hard,
    })),
  ]

  const h = cfg.handling
  const inertia = new V3(
    mass * ((cfg.length * h.radiusPitch) / 2) ** 2,
    mass * ((((b + cfg.length) / 2) * h.radiusYaw) / 2) ** 2,
    mass * ((b * h.radiusRoll) / 2) ** 2,
  )
  const AR = (b * b) / cfg.wingArea

  // CLmax for landing flaps comes from the published stall speed at MLW.
  const vsRef = cfg.stallSpeedLandingKt * KT
  const clmaxLanding = (2 * cfg.mlw * G) / (RHO0 * cfg.wingArea * vsRef * vsRef)
  const massRatio = Math.sqrt(mass / cfg.mlw)

  return {
    cfg,
    mass,
    inertia,
    inducedK: 1 / (Math.PI * AR * cfg.aero.oswald),
    contacts,
    noseZ,
    tailZ,
    wingY,
    wingRootLEZ,
    tanSweepLE,
    enginePos,
    eyePos: new V3(-0.55, cfg.fuselageDiameter * 0.22, noseZ + cfg.length * 0.055),
    flapCLmax: cfg.flaps.map((f) => f.clmaxRatio * clmaxLanding),
    vsLanding: vsRef * massRatio,
    vApp: cfg.approachSpeedKt * KT * massRatio,
  }
}
