// GREASED flight model. Fixed 120 Hz step, deterministic for a given seed and
// input sequence, no DOM / Three.js dependencies.

import { BLOCKER } from '../config/circuit'
import type { AircraftConfig } from '../config/aircraft'
import { GRASS, SURFACES, isPaved, type RunwayDef } from '../config/runways'
import { DEG, DT, FPM, G, RHO0, approach, clamp, lerp } from './constants'
import { deriveAircraft, oleoSpring, type DerivedAircraft } from './derive'
import { Quat, V3, attitude, cross } from './math'
import { Rng } from './rng'
import { Wind, type WindConfig } from './wind'

export type FlightMode = 'landing' | 'takeoff'

export interface ScenarioSetup {
  aircraft: AircraftConfig
  mode: FlightMode
  challengeId: string
  mass: number
  runway: RunwayDef
  wind: WindConfig
  seed: number
  /** Landing: distance before the threshold at start (m). */
  startDistM: number
  /** Landing: lateral offset from the extended centreline (m). */
  startOffsetM: number
  /** Seconds after start when engine 1 (left) fails. */
  engineFailAtS?: number
  /** The runway is blocked on short final; the pilot must go around and fly it again. */
  goAround?: boolean
  /** Pilot assists: wings auto-level, stall protection, auto rudder for engine-out, tougher gear. */
  easy?: boolean
}

/** One tick of player input, quantised to integers so a replay is exact. */
export interface InputFrame {
  pitch: number // -127..127, + = nose up (stick back)
  roll: number // -127..127, + = right
  rudder: number // -127..127, + = right pedal
  throttle: number // 0..1000
  brake: number // 0..100
  flaps: number // detent index
  gear: number // 1 = down
  rev: number // 1 = reverse requested
}
export const STICK_MAX = 127
export const THROTTLE_MAX = 1000
export const BRAKE_MAX = 100

export type SimEventType =
  | 'mainTouch'
  | 'noseTouch'
  | 'liftoff'
  | 'bounce'
  | 'tailStrike'
  | 'crash'
  | 'stopped'
  | 'gearDown'
  | 'gearUp'
  | 'excursion'
  | 'engineFail'
  | 'runwayBlocked'
  | 'goAroundFlown'
  | 'runwayClear'
export interface SimEvent {
  type: SimEventType
  t: number
  value?: number
  text?: string
}

export type EndReason = 'stopped' | 'crash' | 'flewAway' | 'timeout'

export interface TouchdownRecord {
  t: number
  sinkFpm: number
  iasKt: number
  gsKt: number
  /** Metres past the threshold. */
  distFromThrM: number
  /** Metres right (+) / left (-) of the centreline. */
  offsetM: number
  pitchDeg: number
  bankDeg: number
  /** Nose heading minus ground track, deg. */
  crabDeg: number
  noseFirst: boolean
}

/** Everything scoring needs, collected tick by tick inside the sim. */
export interface FlightLog {
  touchdown: TouchdownRecord | null
  peakG: number
  bounces: number
  hardLanding: boolean
  tailStrike: boolean
  excursion: boolean
  undershoot: boolean
  maxRolloutOffsetM: number
  stopDistM: number | null
  crash: string | null
  /** Go-around challenge: climbed away successfully from the blocked runway. */
  goAroundDone: boolean
}

export interface FbwState {
  pitchTrim: number
  rollTrim: number
  pitchHold: number
  bankHold: number
  /** 0 = flight law, 1 = ground (direct) law. */
  groundBlend: number
}

export interface SimState {
  t: number
  tick: number
  pos: V3
  vel: V3
  q: Quat
  /** Body angular velocity: x = pitch up, y = yaw LEFT, z = roll LEFT (rad/s). */
  w: V3
  lever: number
  engN: number[]
  engFailed: boolean[]
  revCmd: boolean
  revPos: number
  flapCmd: number
  flapPos: number
  gearCmd: boolean
  gearPos: number
  spoilerCmd: boolean
  spoilerPos: number
  brake: number
  steerDeg: number
  elev: number
  ail: number
  rud: number
  fbw: FbwState
  /** Compression / penetration per contact point (m). */
  contactPen: number[]
  mainContact: boolean
  noseContact: boolean
  noseContactPrev: boolean
  mainContactTime: number
  airTime: number
  // Cached aero values for telemetry.
  alpha: number
  beta: number
  tas: number
  ias: number
  alphaStall: number
  stallDepth: number
  nz: number
  wind: V3
  runwayBlocked: boolean
}

const FWD = new V3(0, 0, -1)

export function airDensity(altM: number) {
  return RHO0 * Math.pow(Math.max(0.2, 1 - 2.2558e-5 * altM), 4.2559)
}

export class Simulation {
  readonly setup: ScenarioSetup
  readonly cfg: AircraftConfig
  readonly d: DerivedAircraft
  readonly rwy: RunwayDef
  readonly wind: Wind
  readonly state: SimState
  readonly prevPos = new V3()
  readonly prevQ = new Quat()
  readonly log: FlightLog
  readonly events: SimEvent[] = []
  ended = false
  endReason: EndReason | null = null
  initialLever = 0

  private rng: Rng
  private stopTimer = 0
  private lastLiftoffT = 0
  // scratch
  private tA = new V3()
  private tB = new V3()
  private tC = new V3()
  private fBody = new V3()
  private mBody = new V3()
  private fWorld = new V3()
  private goAroundT = 0
  private mWorld = new V3()

  constructor(setup: ScenarioSetup) {
    this.setup = setup
    this.cfg = setup.aircraft
    this.rwy = setup.runway
    this.d = deriveAircraft(setup.aircraft, setup.mass)
    this.rng = new Rng(setup.seed)
    this.wind = new Wind(setup.wind, setup.runway.headingDeg, new Rng(setup.seed ^ 0x9e3779b9))
    const n = this.cfg.engineCount
    this.state = {
      t: 0,
      tick: 0,
      pos: new V3(),
      vel: new V3(),
      q: new Quat(),
      w: new V3(),
      lever: 0,
      engN: new Array(n).fill(0),
      engFailed: new Array(n).fill(false),
      revCmd: false,
      revPos: 0,
      flapCmd: 0,
      flapPos: 0,
      gearCmd: true,
      gearPos: 1,
      spoilerCmd: false,
      spoilerPos: 0,
      brake: 0,
      steerDeg: 0,
      elev: 0,
      ail: 0,
      rud: 0,
      fbw: { pitchTrim: 0, rollTrim: 0, pitchHold: 0, bankHold: 0, groundBlend: 0 },
      contactPen: new Array(this.d.contacts.length).fill(0),
      mainContact: false,
      noseContact: false,
      noseContactPrev: false,
      mainContactTime: 0,
      airTime: 0,
      alpha: 0,
      beta: 0,
      tas: 0,
      ias: 0,
      alphaStall: 0.25,
      stallDepth: 0,
      nz: 1,
      wind: new V3(),
      runwayBlocked: false,
    }
    this.log = {
      touchdown: null,
      peakG: 1,
      bounces: 0,
      hardLanding: false,
      tailStrike: false,
      excursion: false,
      undershoot: false,
      maxRolloutOffsetM: 0,
      stopDistM: null,
      crash: null,
      goAroundDone: false,
    }
    if (setup.mode === 'landing') this.initApproach()
    this.prevPos.copy(this.state.pos)
    this.prevQ.copy(this.state.q)
  }

  // ───────────────────────────────────────────── helpers

  flapCoeffs(flapPos: number) {
    const f = this.cfg.flaps
    const i0 = Math.min(Math.floor(flapPos), f.length - 1)
    const i1 = Math.min(i0 + 1, f.length - 1)
    const t = flapPos - i0
    return {
      dCL0: lerp(f[i0].dCL0, f[i1].dCL0, t),
      dCD: lerp(f[i0].dCD, f[i1].dCD, t),
      CLmax: lerp(this.d.flapCLmax[i0], this.d.flapCLmax[i1], t),
      frac: flapPos / (f.length - 1),
    }
  }

  /** Thrust of one engine (N, + forward) given spool state and airspeed. */
  private engineThrust(n: number, tas: number, rho: number, revPos: number) {
    const c = this.cfg
    const lapse = Math.max(0.6, 1 - 0.0022 * tas) * (rho / RHO0)
    const mag = c.thrustPerEngine * (this.setup.easy ? 1.3 : 1) * (c.idleThrustFrac + (1 - c.idleThrustFrac) * Math.pow(n, 1.6)) * lapse
    return mag * (1 - revPos * (1 + c.reverseThrustFrac))
  }

  private emit(type: SimEventType, value?: number, text?: string) {
    this.events.push({ type, t: this.state.t, value, text })
  }

  private crash(reason: string) {
    if (this.ended) return
    this.log.crash = reason
    this.emit('crash', 0, reason)
    this.end('crash')
  }

  private end(reason: EndReason) {
    this.ended = true
    this.endReason = reason
  }

  // ───────────────────────────────────────────── scenario setup

  /** Places the aircraft stabilised on the glideslope: trimmed, flaps and gear down. */
  private initApproach() {
    const s = this.state
    const d = this.d
    const c = this.cfg
    const a = c.aero
    const rwy = this.rwy
    const gs = rwy.glideslopeDeg * DEG
    const dist = this.setup.startDistM
    s.pos.set(this.setup.startOffsetM, (dist + rwy.glideslopeOriginM) * Math.tan(gs) + 3, dist)
    s.w.set(0, 0, 0)
    s.revCmd = false
    s.revPos = 0
    s.spoilerCmd = false
    s.spoilerPos = 0
    s.fbw.groundBlend = 0
    s.fbw.rollTrim = 0
    s.flapCmd = s.flapPos = c.landingFlapIndex
    s.gearCmd = true
    s.gearPos = 1

    const wind = this.wind.meanAt(s.pos.y)
    const u = new V3(0, -Math.sin(gs), -Math.cos(gs))
    const vApp = d.vApp
    const uw = u.dot(wind)
    const gsMag = uw + Math.sqrt(Math.max(0, uw * uw - wind.dot(wind) + vApp * vApp))
    s.vel.copy(u).scale(gsMag)
    const va = s.vel.clone().sub(wind)
    const yaw = Math.atan2(va.x, -va.z)
    const gammaAir = Math.asin(va.y / va.len())

    const rho = airDensity(s.pos.y)
    const qbar = 0.5 * rho * vApp * vApp
    const fl = this.flapCoeffs(s.flapPos)
    const W = d.mass * G
    const CL = (W * Math.cos(gammaAir)) / (qbar * c.wingArea)
    const alpha = (CL - (a.CL0 + fl.dCL0)) / a.CLa
    s.q = Quat.fromYawPitchRoll(yaw, alpha + gammaAir, 0)

    const CD = a.CD0 + fl.dCD + a.CDgear + d.inducedK * CL * CL
    const Treq = qbar * c.wingArea * CD + W * Math.sin(gammaAir)
    const lapse = Math.max(0.6, 1 - 0.0022 * vApp) * (rho / RHO0)
    const frac = Treq / (c.engineCount * c.thrustPerEngine * lapse)
    const n = clamp(Math.pow(Math.max(0, (frac - c.idleThrustFrac) / (1 - c.idleThrustFrac)), 1 / 1.6), 0, 1)
    s.engN.fill(n)
    s.lever = n
    this.initialLever = n

    let thrustPitch = 0
    for (const e of d.enginePos) thrustPitch += -e.y * (Treq / c.engineCount)
    const Cm = a.Cm0 + a.Cma * alpha + a.CmFlap * fl.frac
    s.fbw.pitchTrim = clamp(-(Cm + thrustPitch / (qbar * c.wingArea * c.mac)) / a.Cmde, -1, 1)
    s.fbw.pitchHold = alpha + gammaAir
    s.fbw.bankHold = 0
    s.tas = s.ias = vApp
    s.alpha = alpha
    this.lastLiftoffT = -10
  }

  // ───────────────────────────────────────────── main step

  step(inp: InputFrame) {
    if (this.ended) return
    const s = this.state
    const d = this.d
    const c = this.cfg
    const a = c.aero
    const h = c.handling
    const dt = DT
    this.prevPos.copy(s.pos)
    this.prevQ.copy(s.q)
    s.tick++
    s.t = s.tick * dt

    // ── Pilot inputs and lever logic
    const stickP = clamp(inp.pitch / STICK_MAX, -1, 1)
    const stickR = clamp(inp.roll / STICK_MAX, -1, 1)
    const pedal = clamp(inp.rudder / STICK_MAX, -1, 1)
    s.lever = clamp(inp.throttle / THROTTLE_MAX, 0, 1)
    s.brake = clamp(inp.brake / BRAKE_MAX, 0, 1)
    s.flapCmd = clamp(Math.round(inp.flaps), 0, c.flaps.length - 1)
    if (inp.gear) s.gearCmd = true
    else if (!s.mainContact) s.gearCmd = false // squat switch locks the lever on the ground
    if (!inp.rev) s.revCmd = false
    else if (!s.revCmd && s.mainContact && s.lever < 0.06) s.revCmd = true

    // ── Challenge events
    if (this.setup.engineFailAtS !== undefined && !s.engFailed[0] && s.t >= this.setup.engineFailAtS) {
      s.engFailed[0] = true
      this.emit('engineFail')
    }

    // ── Systems
    s.flapPos = approach(s.flapPos, s.flapCmd, dt / c.flapTimePerDetent)
    const prevGear = s.gearPos
    s.gearPos = approach(s.gearPos, s.gearCmd ? 1 : 0, dt / c.gear.transitTime)
    if (prevGear < 1 && s.gearPos === 1) this.emit('gearDown')
    if (prevGear > 0 && s.gearPos === 0) this.emit('gearUp')
    s.revPos = approach(s.revPos, s.revCmd ? 1 : 0, dt / 2)
    const engTarget = s.revCmd ? (s.revPos > 0.98 ? s.lever : 0) : s.revPos > 0.02 ? 0 : s.lever
    for (let i = 0; i < s.engN.length; i++) {
      const n = s.engN[i]
      if (s.engFailed[i]) {
        s.engN[i] = approach(n, 0, dt * 0.2)
      } else if (engTarget > n) {
        const tau = c.spoolUpTime * 0.22 * (1.5 - n) * (this.setup.easy ? 0.35 : 1)
        s.engN[i] = Math.min(engTarget, n + Math.min((engTarget - n) / tau, this.setup.easy ? 1 : 0.35) * dt)
      } else {
        const tau = c.spoolDownTime * 0.3
        s.engN[i] = Math.max(engTarget, n + ((engTarget - n) / tau) * dt)
      }
    }
    // Auto ground spoilers (armed): deploy on wheel spin-up with idle thrust.
    if (s.mainContact && s.mainContactTime > 0.25 && s.lever < 0.12) s.spoilerCmd = true
    if (s.lever > 0.5 || (!s.mainContact && s.airTime > 1.5)) s.spoilerCmd = false
    s.spoilerPos = approach(s.spoilerPos, s.spoilerCmd ? 1 : 0, dt / 0.8)

    // ── Air data
    const heightAgl = Math.max(s.pos.y - this.rwy.elevationM, 0.5)
    const wind = this.wind.update(dt, heightAgl, s.pos)
    s.wind.copy(wind)
    const vAir = this.tA.copy(s.vel).sub(wind)
    const vb = s.q.invRotate(vAir, this.tB)
    const V = vb.len()
    const rho = airDensity(s.pos.y)
    const qbar = 0.5 * rho * V * V
    let alpha = 0
    let beta = 0
    if (V > 2) {
      alpha = Math.atan2(-vb.y, -vb.z)
      beta = Math.asin(clamp(vb.x / V, -1, 1))
    }
    s.alpha = alpha
    s.beta = beta
    s.tas = V
    s.ias = V * Math.sqrt(rho / RHO0)

    const att = attitude(s.q)
    const pR = -s.w.z // roll rate, right +
    const qR = s.w.x // pitch rate, up +
    const rR = -s.w.y // yaw rate, right +

    // ── Fly-by-wire: rate command / attitude hold in the air, direct law on the ground
    const fbw = s.fbw
    const gb = fbw.groundBlend
    const S = c.wingArea
    const b = c.span
    const qbarC = Math.max(qbar, 600)
    const V20 = Math.max(V, 20)

    // Pitch
    // Assists on → "arcade" handling: snappier pitch and roll, so it feels light and responsive.
    const easy = !!this.setup.easy
    const maxQ = h.maxPitchRateDeg * DEG * (easy ? 2.3 : 1)
    let qCmd: number
    if (Math.abs(stickP) > 0.03 || gb > 0.5) {
      qCmd = stickP * maxQ
      fbw.pitchHold = att.pitch
    } else {
      qCmd = clamp((easy ? 1.4 : 0.6) * (fbw.pitchHold - att.pitch), -maxQ * 0.5, maxQ * 0.5)
    }
    const absRoll = Math.min(Math.abs(att.roll), 60 * DEG)
    qCmd += (G / V20) * Math.sin(absRoll) * Math.tan(absRoll) // 1-g turn compensation
    if (this.setup.easy && gb < 0.5) {
      // Stall protection: refuse to pitch up past a safe angle of attack.
      const margin = s.alphaStall - 3 * DEG - alpha
      if (margin < 0 && qCmd > margin * 2) qCmd = margin * 2
    }
    if (att.pitch > 25 * DEG && qCmd > 0) qCmd = 0
    if (att.pitch < -15 * DEG && qCmd < 0) qCmd = 0
    const kpP = 1 / (h.pitchTau * (easy ? 0.45 : 1))
    const kiP = (kpP * kpP) / 4
    const scaleP = d.inertia.x / (qbarC * S * c.mac * a.Cmde)
    const errQ = qCmd - qR
    fbw.pitchTrim = clamp(fbw.pitchTrim + scaleP * kiP * errQ * dt * (1 - gb), -1, 1)
    const elevAir = fbw.pitchTrim + scaleP * kpP * errQ
    // Ground law: direct stick plus pitch-rate damping, so the nose lowers
    // smoothly after touchdown and rotation on takeoff is rate-limited.
    const elevDirect = clamp(stickP - (this.setup.easy ? 12 : 5) * qR, -1, 1)
    if (gb > 0) fbw.pitchTrim += (elevDirect - scaleP * kpP * errQ - fbw.pitchTrim) * gb // bumpless
    s.elev = clamp(lerp(elevAir, elevDirect, gb), -1, 1)

    // Roll
    const maxP = h.maxRollRateDeg * DEG * (easy ? 2.4 : 1)
    let pCmd: number
    if (Math.abs(stickR) > 0.04 || gb > 0.5) {
      pCmd = stickR * maxP
      fbw.bankHold = att.roll
    } else {
      if (this.setup.easy) fbw.bankHold = approach(fbw.bankHold, 0, 10 * DEG * dt) // wings level by themselves
      if (Math.abs(fbw.bankHold) > 33 * DEG) fbw.bankHold = approach(fbw.bankHold, Math.sign(fbw.bankHold) * 33 * DEG, 4 * DEG * dt)
      pCmd = clamp((easy ? 2 : 1) * (fbw.bankHold - att.roll), -maxP * 0.5, maxP * 0.5)
    }
    const bankLim = (easy ? 35 : 60) * DEG
    if (easy) pCmd = clamp(pCmd, (-bankLim - att.roll) * 2.5, (bankLim - att.roll) * 2.5) // soft bank stop
    else {
      if (att.roll > bankLim && pCmd > 0) pCmd = 0
      if (att.roll < -bankLim && pCmd < 0) pCmd = 0
    }
    const kpR = 1 / (h.rollTau * (easy ? 0.45 : 1))
    const kiR = (kpR * kpR) / 4
    const scaleR = d.inertia.z / (qbarC * S * b * a.Clda)
    const errP = pCmd - pR
    fbw.rollTrim = clamp(fbw.rollTrim + scaleR * kiR * errP * dt * (1 - gb), -1, 1)
    const ailAir = fbw.rollTrim + scaleR * kpR * errP
    if (gb > 0) fbw.rollTrim += (stickR - scaleR * kpR * errP - fbw.rollTrim) * gb
    s.ail = clamp(lerp(ailAir, stickR, gb), -1, 1)

    // Yaw: rudder is direct. With assists, thrust-asymmetry compensation adds rudder.
    s.rud = pedal
    if (this.setup.easy && s.engFailed.some(Boolean) && V > 30) {
      let myThrust = 0
      for (let i = 0; i < d.enginePos.length; i++) myThrust += d.enginePos[i].x * this.engineThrust(s.engN[i], V, rho, s.revPos)
      s.rud = clamp(pedal + myThrust / (qbar * S * b * a.Cndr), -1, 1)
    }

    // ── Aerodynamic coefficients
    const fl = this.flapCoeffs(s.flapPos)
    const CL0 = a.CL0 + fl.dCL0 - a.dCLspoiler * s.spoilerPos
    const CLmax = fl.CLmax - a.dCLspoiler * s.spoilerPos * 0.8
    const alphaStall = (CLmax - CL0) / a.CLa
    s.alphaStall = alphaStall
    let CL: number
    let stallDepth = 0
    if (alpha <= alphaStall) {
      CL = CL0 + a.CLa * alpha
    } else {
      stallDepth = alpha - alphaStall
      CL = Math.max(CLmax - 2.5 * stallDepth, 1.15 * Math.sin(2 * alpha))
    }
    CL = Math.max(CL, -1.0)
    s.stallDepth = stallDepth
    // Ground effect (McCormick): less induced drag, a bit more lift.
    const hw = Math.max(0.5, heightAgl + d.wingY)
    const rge = (16 * hw) / b
    const phiGE = (rge * rge) / (1 + rge * rge)
    CL *= 1 + a.groundEffectLift * (1 - phiGE)
    const CD =
      a.CD0 +
      fl.dCD +
      s.gearPos * a.CDgear +
      s.spoilerPos * a.CDspoiler +
      d.inducedK * phiGE * CL * CL +
      stallDepth * 1.2 +
      0.5 * beta * beta
    const CY = a.CYb * beta + a.CYdr * s.rud

    const qhat = (qR * c.mac) / (2 * V20)
    const phat = (pR * b) / (2 * V20)
    const rhat = (rR * b) / (2 * V20)
    const alphaM = clamp(alpha, -0.35, 0.5)
    const Cm = a.Cm0 + a.Cma * alphaM + a.Cmq * qhat + a.Cmde * s.elev + a.CmFlap * fl.frac - 0.6 * stallDepth
    let Cl = a.Clb * beta + a.Clp * phat + a.Clr * rhat + a.Clda * s.ail + a.Cldr * s.rud
    if (stallDepth > 0) Cl += stallDepth * 0.25 * this.rng.gauss() // wing drop / buffet
    const Cn = a.Cnb * beta + a.Cnr * rhat + a.Cndr * s.rud + a.Cnp * phat

    // ── Forces & moments in body axes
    const F = this.fBody.set(0, 0, 0)
    const M = this.mBody.set(0, 0, 0)
    if (V > 2) {
      const qS = qbar * S
      const dAir = this.tC.copy(vb).scale(1 / V)
      // lift direction = right × airflow
      let ly = -dAir.z
      let lz = dAir.y
      const ll = Math.sqrt(ly * ly + lz * lz) || 1
      ly /= ll
      lz /= ll
      F.x += -qS * CD * dAir.x + qS * CY
      F.y += qS * CL * ly - qS * CD * dAir.y
      F.z += qS * CL * lz - qS * CD * dAir.z
      M.x += qS * c.mac * Cm
      M.y += -qS * b * Cn
      M.z += -qS * b * Cl
    }
    // Thrust
    for (let i = 0; i < d.enginePos.length; i++) {
      const T = this.engineThrust(s.engN[i], V, rho, s.revPos)
      const e = d.enginePos[i]
      F.z -= T
      // r × (0,0,-T)
      M.x += -e.y * T
      M.y += e.x * T
    }

    // ── Ground contact (world frame)
    const Fw = this.fWorld.set(0, 0, 0)
    const Mw = this.mWorld.set(0, 0, 0)
    const fwd = s.q.rotate(FWD, this.tA)
    let fx = fwd.x
    let fz = fwd.z
    const fl2 = Math.sqrt(fx * fx + fz * fz) || 1
    fx /= fl2
    fz /= fl2
    const gsMs = Math.sqrt(s.vel.x * s.vel.x + s.vel.z * s.vel.z)
    s.steerDeg = pedal * lerp(c.gear.lowSpeedSteerDeg, c.gear.pedalSteerDeg, clamp(gsMs / 25, 0, 1))
    let mainNow = false
    let noseNow = false
    let mainOffPaved = false
    const rW = this.tB
    const vP = this.tC
    const tmp = new V3()
    for (let i = 0; i < d.contacts.length; i++) {
      const cp = d.contacts[i]
      const isGear = cp.kind === 'nose' || cp.kind === 'main'
      s.contactPen[i] = 0
      if (isGear && s.gearPos < 0.999) continue
      s.q.rotate(cp.p, rW)
      const pen = this.rwy.elevationM - (s.pos.y + rW.y)
      if (pen <= 0) continue
      cross(s.w, cp.p, tmp)
      s.q.rotate(tmp, vP).add(s.vel)
      const vy = vP.y
      let Fn: number
      if (cp.oleo) {
        const damp = vy < 0 ? -cp.cComp * vy + cp.oleo.c2 * vy * vy : -cp.cReb * vy
        Fn = oleoSpring(cp.oleo, pen) + damp
      } else Fn = cp.k * pen + (vy < 0 ? -cp.cComp * vy : -cp.cReb * vy)
      if (isGear && pen > cp.stroke) Fn += cp.k * 25 * (pen - cp.stroke) // bottomed out
      const tough = this.setup.easy ? 1.6 : 1
      if (cp.oleo && (pen > cp.stroke + 0.08 * tough || Fn > cp.oleo.fLimit * tough)) {
        if (!this.log.touchdown) this.recordTouchdown(cp.kind === 'nose')
        this.crash(cp.kind === 'nose' ? 'Nose gear collapsed' : 'Main gear collapsed')
        return
      }
      Fn = Math.max(0, Fn)
      s.contactPen[i] = pen

      if (!isGear) {
        if (cp.kind === 'tail') {
          if (!this.log.tailStrike) {
            this.log.tailStrike = true
            this.emit('tailStrike')
          }
          if (vy < -3 || pen > 0.6) {
            this.crash('Tail strike: fuselage breached')
            return
          }
        } else {
          const what = cp.kind === 'engine' ? 'Engine pod strike' : cp.kind === 'wingtip' ? 'Wingtip strike' : s.gearPos < 1 ? 'Gear-up landing' : 'Fuselage hit the ground'
          this.crash(what)
          return
        }
      }

      const px = s.pos.x + rW.x
      const pz = s.pos.z + rW.z
      const paved = isPaved(this.rwy, px, pz)
      const surf = paved ? SURFACES[this.rwy.surface] : GRASS
      let wx = fx
      let wz = fz
      if (cp.kind === 'nose') {
        const st = s.steerDeg * DEG
        const cs = Math.cos(st)
        const sn = Math.sin(st)
        wx = fx * cs - fz * sn
        wz = fz * cs + fx * sn
      }
      const rx = -wz
      const rz = wx
      const vLong = vP.x * wx + vP.z * wz
      const vLat = vP.x * rx + vP.z * rz
      let muLong = surf.rollMu
      let muLat = surf.latMu
      if (cp.kind === 'main') {
        muLong += s.brake * Math.min(c.gear.maxBrakeMu, surf.brakeMu)
        mainNow = true
        if (!paved) mainOffPaved = true
      } else if (cp.kind === 'nose') noseNow = true
      else muLong = muLat = 0.45
      const FLong = -muLong * Fn * clamp(vLong / 0.3, -1, 1)
      const FLat = -muLat * Fn * clamp(vLat / 0.25, -1, 1)
      tmp.set(wx * FLong + rx * FLat, Fn, wz * FLong + rz * FLat)
      Fw.add(tmp)
      Mw.add(cross(rW, tmp, vP))
    }

    // ── Integrate (semi-implicit Euler)
    const m = d.mass
    const Ftot = s.q.rotate(F, this.tA).add(Fw)
    const up = s.q.rotate(new V3(0, 1, 0), this.tC)
    s.nz = Ftot.dot(up) / (m * G)
    s.vel.addScaled(Ftot, dt / m)
    if (this.setup.easy && !mainNow && !noseNow && V > 40) {
      // Arcade turning: banking turns the flight path ~2x quicker than a real heavy jet.
      const vh = Math.hypot(s.vel.x, s.vel.z)
      if (vh > 1) {
        const a = 1.0 * G * Math.tan(clamp(att.roll, -40 * DEG, 40 * DEG)) // on top of the real lift turn
        const vx = s.vel.x
        s.vel.x += (-s.vel.z / vh) * a * dt
        s.vel.z += (vx / vh) * a * dt
      }
    }
    s.vel.y -= G * dt
    s.pos.addScaled(s.vel, dt)

    const Mg = s.q.invRotate(Mw, this.tB)
    M.add(Mg)
    const I = d.inertia
    const w = s.w
    const gx = w.y * (I.z * w.z) - w.z * (I.y * w.y)
    const gy = w.z * (I.x * w.x) - w.x * (I.z * w.z)
    const gz = w.x * (I.y * w.y) - w.y * (I.x * w.x)
    w.x += ((M.x - gx) / I.x) * dt
    w.y += ((M.y - gy) / I.y) * dt
    w.z += ((M.z - gz) / I.z) * dt
    if (this.setup.easy && !mainNow && !noseNow && V > 40) {
      // Arcade coordination: the nose follows the (boosted) turn so the jet never slides sideways.
      // Pilot rudder still adds on top.
      const turnRate = (2 * G * Math.tan(clamp(att.roll, -40 * DEG, 40 * DEG))) / V // right +
      const wyTarget = -turnRate * Math.cos(att.roll) - 2.5 * beta - pedal * 3 * DEG
      w.y += (wyTarget - w.y) * (1 - Math.exp(-dt / 0.35))
    }
    s.q.integrate(w, dt)

    if (s.pos.y < this.rwy.elevationM - 8) {
      this.crash('Impact with terrain')
      return
    }

    // ── Bookkeeping
    const wasMain = s.mainContact
    s.mainContact = mainNow
    s.noseContact = noseNow
    if (mainNow) {
      s.mainContactTime += dt
      s.airTime = 0
    } else {
      s.airTime += dt
      s.mainContactTime = 0
    }
    fbw.groundBlend = mainNow ? Math.min(1, gb + dt / 0.6) : Math.max(0, gb - dt / 0.25)

    this.track(wasMain, mainNow, noseNow, mainOffPaved, gsMs)
  }

  // ───────────────────────────────────────────── flight log / end conditions

  private recordTouchdown(noseNow: boolean) {
    const s = this.state
    const log = this.log
    const sinkFpm = -s.vel.y / FPM
    const att = attitude(s.q)
    const gsMs = Math.hypot(s.vel.x, s.vel.z)
    const track = Math.atan2(s.vel.x, -s.vel.z)
    log.touchdown = {
      t: s.t,
      sinkFpm,
      iasKt: s.ias / 0.514444,
      gsKt: gsMs / 0.514444,
      distFromThrM: -s.pos.z,
      offsetM: s.pos.x,
      pitchDeg: att.pitch / DEG,
      bankDeg: att.roll / DEG,
      crabDeg: (att.yaw - track) / DEG,
      noseFirst: s.noseContact || noseNow,
    }
    if (-s.pos.z < 0) log.undershoot = true
    if (sinkFpm > this.cfg.gear.hardLandingFpm) log.hardLanding = true
    this.emit('mainTouch', sinkFpm)
  }

  private track(wasMain: boolean, mainNow: boolean, noseNow: boolean, mainOffPaved: boolean, gsMs: number) {
    const s = this.state
    const log = this.log
    const c = this.cfg

    if (!wasMain && mainNow) {
      const sinkFpm = -s.vel.y / FPM
      const airborneFor = s.t - this.lastLiftoffT
      if (!log.touchdown) {
        this.recordTouchdown(noseNow)
      } else if (airborneFor > 0.3) {
        log.bounces++
        if (sinkFpm > c.gear.hardLandingFpm) log.hardLanding = true
        this.emit('bounce', sinkFpm)
      }
      if (sinkFpm > c.gear.crashSinkFpm * (this.setup.easy ? 1.6 : 1)) {
        this.crash(`Gear collapsed: touchdown at ${Math.round(sinkFpm)} ft/min`)
        return
      }
    }
    if (wasMain && !mainNow) {
      this.lastLiftoffT = s.t
      this.emit('liftoff')
    }
    if (noseNow && !s.noseContactPrev) this.emit('noseTouch', -s.vel.y / FPM)
    s.noseContactPrev = noseNow

    if (log.touchdown) {
      if (s.t - log.touchdown.t < 2.5) log.peakG = Math.max(log.peakG, s.nz)
      if (mainNow) log.maxRolloutOffsetM = Math.max(log.maxRolloutOffsetM, Math.abs(s.pos.x))
    }
    if (mainOffPaved && !log.excursion) {
      log.excursion = true
      this.emit('excursion')
    }

    // Go-around challenge: an airliner taxis onto the runway on short final. Climb away (800 ft),
    // fly the circuit, and it clears the runway 30 s later so you can come back and land.
    if (this.setup.goAround) {
      const agl = s.pos.y - c.cgHeight - this.rwy.elevationM
      if (!log.goAroundDone && !s.runwayBlocked && s.pos.z > 0 && agl < 400 * 0.3048 && s.t > 3) {
        s.runwayBlocked = true
        this.emit('runwayBlocked')
      }
      if (s.runwayBlocked) {
        if (mainNow) {
          this.crash('Landed on a blocked runway')
          return
        }
        if (Math.hypot(s.pos.x - BLOCKER.x, s.pos.z - BLOCKER.z) < BLOCKER.radius && agl < BLOCKER.height) {
          this.crash('Hit the aircraft on the runway')
          return
        }
      }
      if (s.runwayBlocked && !log.goAroundDone && agl > 800 * 0.3048 && s.vel.y > 0) {
        log.goAroundDone = true
        this.goAroundT = s.t
        this.emit('goAroundFlown')
      }
      if (s.runwayBlocked && log.goAroundDone && s.t - this.goAroundT > 30) {
        s.runwayBlocked = false
        this.emit('runwayClear')
      }
    }

    // End conditions
    if (log.touchdown && mainNow && gsMs < 0.5) {
      this.stopTimer += DT
      if (this.stopTimer > 1) {
        log.stopDistM = -s.pos.z
        this.emit('stopped')
        this.end('stopped')
        return
      }
    } else this.stopTimer = 0
    const far = this.setup.goAround
      ? Math.abs(s.pos.x) > 12000 || s.pos.z < -this.rwy.length - 8000 || s.pos.z > 15000
      : s.pos.z < -this.rwy.length - 4000 || s.pos.z > 15000
    if (!mainNow && s.t > 5 && (s.pos.y > 1500 || far)) {
      this.end('flewAway')
      return
    }
    if (s.t > (this.setup.goAround ? 720 : 420)) this.end('timeout')
  }
}
