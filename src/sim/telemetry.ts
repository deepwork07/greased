import { DEG, FPM, FT, G, KT, RAD, RHO0, clamp } from './constants'
import { V3, attitude } from './math'
import type { Simulation } from './simulation'

export interface Telemetry {
  iasKt: number
  gsKt: number
  altFt: number
  /** Height of the lowest main wheel above the runway. */
  raFt: number
  vsFpm: number
  pitchDeg: number
  bankDeg: number
  hdgDeg: number
  trackDeg: number
  /** Flight path angle relative to the ground. */
  fpaDeg: number
  driftDeg: number
  alphaDeg: number
  nz: number
  /** + = aircraft above the glideslope. null when not receivable. */
  gsDots: number | null
  /** + = aircraft right of the centreline. */
  locDots: number | null
  distToThrM: number
  onGround: boolean
  stallWarn: boolean
  stalled: boolean
  sinkRateWarn: boolean
  pullUp: boolean
  lever: number
  engN: number[]
  revCmd: boolean
  revPos: number
  flapIdx: number
  flapPos: number
  flapLabel: string
  gearPos: number
  gearCmd: boolean
  spoilerPos: number
  brake: number
  windFromDeg: number
  windKt: number
  /** Wind direction relative to the nose, deg (0 = headwind, 90 = from the right). */
  windRelDeg: number
  headwindKt: number
  /** + = from the right. */
  crosswindKt: number
  vappKt: number
  vsKt: number
  vfeKt: number
  overspeedFlaps: boolean
  engineFailed: boolean
  windshear: boolean
  runwayBlocked: boolean
  goAroundDone: boolean
}

const _r = new V3()

export function getTelemetry(sim: Simulation): Telemetry {
  const s = sim.state
  const d = sim.d
  const c = sim.cfg
  const rwy = sim.rwy
  const att = attitude(s.q)

  let ra = Infinity
  for (const cp of d.contacts) {
    if (cp.kind !== 'main') continue
    s.q.rotate(cp.p, _r)
    ra = Math.min(ra, s.pos.y + _r.y - rwy.elevationM)
  }
  if (s.gearPos < 1) ra = s.pos.y - c.cgHeight - rwy.elevationM

  const gs = Math.hypot(s.vel.x, s.vel.z)
  const track = gs > 1 ? Math.atan2(s.vel.x, -s.vel.z) : att.yaw
  const fpa = Math.atan2(s.vel.y, Math.max(gs, 1))

  // ILS
  let gsDots: number | null = null
  let locDots: number | null = null
  const gsDist = s.pos.z + rwy.glideslopeOriginM
  if (gsDist > 60 && !s.mainContact) {
    const ang = Math.atan2(Math.max(ra, 0) + 3, gsDist) * RAD
    gsDots = clamp((ang - rwy.glideslopeDeg) / 0.35, -2.5, 2.5)
  }
  const locDist = s.pos.z + rwy.length + 300
  if (locDist > 100) locDots = clamp((Math.atan2(s.pos.x, locDist) * RAD) / 0.86, -2.5, 2.5)

  const vs = s.vel.y / FPM
  const onGround = s.mainContact || s.noseContact
  const raFt = Math.max(0, ra / FT)
  const sinkRateWarn = !onGround && raFt < 1500 && raFt > 30 && (vs < -1500 || (raFt < 400 && vs < -1100))
  const pullUp = !onGround && raFt < 1200 && raFt > 30 && (vs < -2000 || (raFt < 300 && vs < -1600))

  const windKt = Math.hypot(s.wind.x, s.wind.z) / KT
  const windFromWorld = Math.atan2(-s.wind.x, s.wind.z) // direction the wind comes from, relative to runway axis
  const windRel = windFromWorld - att.yaw
  const flapIdx = Math.round(s.flapPos)
  const fl = sim.flapCoeffs(s.flapPos)
  const rho = RHO0
  const vs1g = Math.sqrt((2 * d.mass * G) / (rho * c.wingArea * fl.CLmax))
  const vfe = c.flaps[Math.ceil(s.flapPos - 0.01)]?.maxSpeedKt ?? 999

  return {
    iasKt: s.ias / KT,
    gsKt: gs / KT,
    altFt: (s.pos.y - c.cgHeight) / FT,
    raFt,
    vsFpm: vs,
    pitchDeg: att.pitch * RAD,
    bankDeg: att.roll * RAD,
    hdgDeg: (rwy.headingDeg + att.yaw * RAD + 720) % 360,
    trackDeg: (rwy.headingDeg + track * RAD + 720) % 360,
    fpaDeg: fpa * RAD,
    driftDeg: (track - att.yaw) * RAD,
    alphaDeg: s.alpha * RAD,
    nz: s.nz,
    gsDots,
    locDots,
    distToThrM: s.pos.z,
    onGround,
    stallWarn: !onGround && s.alpha > s.alphaStall - 2.5 * DEG && s.ias > 15,
    stalled: !onGround && s.stallDepth > 0,
    sinkRateWarn,
    pullUp,
    lever: s.lever,
    engN: s.engN,
    revCmd: s.revCmd,
    revPos: s.revPos,
    flapIdx,
    flapPos: s.flapPos,
    flapLabel: c.flaps[s.flapCmd].label,
    gearPos: s.gearPos,
    gearCmd: s.gearCmd,
    spoilerPos: s.spoilerPos,
    brake: s.brake,
    windFromDeg: (rwy.headingDeg + windFromWorld * RAD + 720) % 360,
    windKt,
    windRelDeg: windRel * RAD,
    headwindKt: windKt * Math.cos(windRel),
    crosswindKt: windKt * Math.sin(windRel),
    vappKt: d.vApp / KT,
    vsKt: vs1g / KT,
    vfeKt: vfe,
    overspeedFlaps: s.flapPos > 0.05 && s.ias / KT > vfe + 3,
    engineFailed: s.engFailed.some(Boolean),
    windshear: sim.wind.shear > 4.5 && !onGround,
    runwayBlocked: s.runwayBlocked,
    goAroundDone: sim.log.goAroundDone,
  }
}
