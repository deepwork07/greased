import { scoreFlight } from '../src/game/scoring'
// Headless flight-model checks. Run with: npm run sim:test
// Flies the landing scenario with a simple autopilot and prints what happens,
// so physics changes can be validated without a browser.

import { B777_300ER } from '../src/config/aircraft'
import { MAIN_RUNWAY } from '../src/config/runways'
import { APPROACH_START_M, LANDING_CHALLENGES, type Challenge } from '../src/config/challenges'
import { DT } from '../src/sim/constants'
import { Simulation, type InputFrame, type ScenarioSetup } from '../src/sim/simulation'
import { getTelemetry } from '../src/sim/telemetry'
import { Assists } from '../src/input/assists'
import { Controls } from '../src/input/controls'
import { CALM_WIND, type WindConfig } from '../src/sim/wind'

let activeChallenge: Challenge | null = null
function setup(wind: WindConfig = CALM_WIND, seed = 1): ScenarioSetup {
  const ch = activeChallenge
  if (ch)
    return {
      aircraft: B777_300ER,
      mode: 'landing',
      challengeId: ch.id,
      mass: B777_300ER.defaultLandingMass,
      runway: ch.runway,
      wind: ch.wind,
      seed,
      startDistM: APPROACH_START_M,
      startOffsetM: 0,
      engineFailAtS: ch.engineFailAtS,
      goAround: ch.goAround,
    }
  return {
    aircraft: B777_300ER,
    mode: 'landing',
    challengeId: 'calm',
    mass: B777_300ER.defaultLandingMass,
    runway: MAIN_RUNWAY,
    wind,
    seed,
    startDistM: APPROACH_START_M,
    startOffsetM: 0,
  }
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
const fmt = (v: number, d = 0) => v.toFixed(d).padStart(7)

function handsOff(seconds: number) {
  const sim = new Simulation(setup({ fromDeg: 270, speedKt: 0, gustKt: 0, turbulence: 0 }))
  const inp: InputFrame = { pitch: 0, roll: 0, rudder: 0, throttle: Math.round(sim.initialLever * 1000), brake: 0, flaps: 6, gear: 1, rev: 0 }
  console.log(`\n== Hands-off trim check (${seconds}s), lever ${(sim.initialLever * 100).toFixed(1)}% ==`)
  console.log('     t     IAS      VS   pitch    bank   alpha     RA   gsDots')
  for (let i = 0; i < seconds / DT; i++) {
    sim.step(inp)
    if (i % 240 === 0) {
      const t = getTelemetry(sim)
      console.log(fmt(sim.state.t, 1), fmt(t.iasKt, 1), fmt(t.vsFpm), fmt(t.pitchDeg, 2), fmt(t.bankDeg, 2), fmt(t.alphaDeg, 2), fmt(t.raFt), fmt(t.gsDots ?? 0, 2))
    }
    if (sim.ended) break
  }
}

/** Simple pilot: track glideslope + localiser, hold Vapp, flare, idle, brake. */
function autoland(wind: WindConfig, label: string, flareFt = 35, flarePitch = 4.5, verbose = true) {
  const sim = new Simulation(setup(wind, 7))
  let throttle = sim.initialLever
  let iSpd = 0
  let flaring = false
  let trimPitch = 2.2
  const inp: InputFrame = { pitch: 0, roll: 0, rudder: 0, throttle: 0, brake: 0, flaps: 6, gear: 1, rev: 0 }
  let lastPrint = -1
  if (verbose) console.log(`\n== Autoland: ${label} ==`)
  while (!sim.ended && sim.state.t < 300) {
    const t = getTelemetry(sim)
    const s = sim.state
    const qDeg = (s.w.x * 180) / Math.PI
    if (!t.onGround && !sim.log.touchdown) {
      const spdErr = t.vappKt - t.iasKt
      iSpd = clamp(iSpd + spdErr * DT * 0.004, -0.3, 0.3)
      throttle = clamp(sim.initialLever + spdErr * 0.03 + iSpd, 0, 1)
      let vsTarget = -t.gsKt * 101.3 * Math.tan((3 * Math.PI) / 180) - (t.gsDots ?? 0) * 200
      if (t.raFt < flareFt) flaring = true
      let pitchTarget: number
      if (flaring) {
        throttle = t.raFt < 25 ? 0 : throttle
        pitchTarget = flarePitch
      } else {
        trimPitch += (vsTarget - t.vsFpm) * 0.00002
        pitchTarget = trimPitch + clamp((vsTarget - t.vsFpm) * 0.004, -3, 3)
      }
      inp.pitch = Math.round(clamp((pitchTarget - t.pitchDeg) * 0.5 - qDeg * 0.4, -1, 1) * 127)
      const bankTarget = clamp(-(t.locDots ?? 0) * 6 - s.vel.x * 1.2, -15, 15)
      inp.roll = Math.round(clamp((bankTarget - t.bankDeg) * 0.08, -1, 1) * 127)
      inp.rudder = t.raFt < 40 ? Math.round(clamp(t.driftDeg * 0.15, -1, 1) * 127) : 0
    } else {
      throttle = 0
      inp.pitch = t.iasKt > 80 ? 0 : -20
      inp.roll = 0
      const yawRateDeg = (-s.w.y * 180) / Math.PI
      const hdgErr = ((t.hdgDeg - 270 + 540) % 360) - 180
      inp.rudder = Math.round(clamp(-s.pos.x * 0.02 - hdgErr * 0.15 - yawRateDeg * 0.5 - s.vel.x * 0.1, -1, 1) * 127)
      inp.brake = sim.state.t - (sim.log.touchdown?.t ?? 0) > 2 ? 100 : 0
      inp.rev = t.iasKt > 60 ? 1 : 0
      if (sim.state.revCmd) throttle = t.iasKt > 60 ? 0.7 : 0
    }
    inp.throttle = Math.round(throttle * 1000)
    sim.step(inp)
    const tt = Math.floor(sim.state.t)
    if (verbose && tt !== lastPrint && (tt % 4 === 0 || (sim.log.touchdown && sim.state.t - sim.log.touchdown.t < 6))) {
      lastPrint = tt
      const t2 = getTelemetry(sim)
      console.log(
        `t=${fmt(sim.state.t, 1)} IAS=${fmt(t2.iasKt, 1)} VS=${fmt(t2.vsFpm)} RA=${fmt(t2.raFt)} pitch=${fmt(t2.pitchDeg, 1)} bank=${fmt(t2.bankDeg, 1)} thr=${fmt(t2.lever * 100)} n=${fmt(t2.engN[0] * 100)} gs=${fmt(t2.gsDots ?? 0, 2)} loc=${fmt(t2.locDots ?? 0, 2)} x=${fmt(s.pos.x, 1)} z=${fmt(s.pos.z)} nz=${fmt(t2.nz, 2)}`,
      )
    }
  }
  const td = sim.log.touchdown
  console.log(`${label}: end=${sim.endReason} ${sim.log.crash ?? ''} td=${td ? `${td.sinkFpm.toFixed(0)}fpm @${td.distFromThrM.toFixed(0)}m off=${td.offsetM.toFixed(1)} ias=${td.iasKt.toFixed(0)} pitch=${td.pitchDeg.toFixed(1)} bank=${td.bankDeg.toFixed(1)} crab=${td.crabDeg.toFixed(1)}` : '-'}`)
  console.log(`  bounces=${sim.log.bounces} peakG=${sim.log.peakG.toFixed(2)} tail=${sim.log.tailStrike} exc=${sim.log.excursion} stop=${sim.log.stopDistM?.toFixed(0)} maxOff=${sim.log.maxRolloutOffsetM.toFixed(1)}`)
  if (verbose) console.log('  events:', sim.events.map((e) => `${e.type}@${e.t.toFixed(1)}${e.value !== undefined ? `(${e.value.toFixed(0)})` : ''}`).join(' '))
  return sim
}

/** Drop test: release at a given sink rate just above the runway. */
function dropTest(sinkFpm: number) {
  const sim = new Simulation(setup({ fromDeg: 270, speedKt: 0, gustKt: 0, turbulence: 0 }))
  const s = sim.state
  // Wheels 5 cm above the runway at the current attitude.
  let lowest = Infinity
  for (const cp of sim.d.contacts) if (cp.kind === 'main') lowest = Math.min(lowest, s.q.rotate(cp.p).y)
  s.pos.y = -lowest + 0.05
  s.pos.z = -400
  s.vel.y = -sinkFpm * 0.00508
  const inp: InputFrame = { pitch: 0, roll: 0, rudder: 0, throttle: 0, brake: 0, flaps: 6, gear: 1, rev: 0 }
  for (let i = 0; i < 6 / DT && !sim.ended; i++) sim.step(inp)
  console.log(`drop ${sinkFpm} fpm -> td=${sim.log.touchdown?.sinkFpm.toFixed(0)} peakG=${sim.log.peakG.toFixed(2)} bounces=${sim.log.bounces} crash=${sim.log.crash ?? '-'} pen=${Math.max(...sim.state.contactPen).toFixed(2)}`)
}

handsOff(20)
autoland(CALM_WIND, 'calm')
autoland({ fromDeg: 230, speedKt: 18, gustKt: 6, turbulence: 0.5 }, 'crosswind 18G24 from left')
console.log('\n== Flare sensitivity ==')
for (const [ft, p] of [[20, 3], [35, 4.5], [50, 5], [35, 9]]) autoland(CALM_WIND, `flare ${ft}ft to ${p}deg`, ft, p, false)
console.log('\n== Challenges (test autopilot, no special handling) ==')
for (const ch of LANDING_CHALLENGES) {
  activeChallenge = ch
  const sim = autoland(ch.wind, ch.name, 35, 4.5, false)
  console.log('  events:', sim.events.filter((e) => !['gearDown', 'gearUp', 'liftoff', 'noseTouch'].includes(e.type)).map((e) => `${e.type}@${e.t.toFixed(0)}`).join(' '))
}
activeChallenge = null

/** A beginner with assists: only steers toward the glideslope / centreline. No throttle, flare, rudder or brakes. */
function beginner(ch: Challenge) {
  activeChallenge = ch
  const sim = new Simulation({ ...setup(ch.wind, 11), easy: true, startOffsetM: 25 })
  const controls = new Controls()
  const assists = new Assists()
  controls.reset(sim.initialLever, sim.state.flapCmd, true)
  assists.reset(true)
  while (!sim.ended && sim.state.t < 720) {
    const t = getTelemetry(sim)
    const q = (sim.state.w.x * 180) / Math.PI
    let pitchTarget = 2 - (t.gsDots ?? 0) * 1.5
    let bankTarget = clamp(-(t.locDots ?? 0) * 8 - sim.state.vel.x * 1.0, -12, 12)
    const g = assists.guide
    if (sim.state.runwayBlocked && !sim.log.goAroundDone) pitchTarget = 10
    else if (g) {
      // Follow the circuit rings: steer at the waypoint, climb/descend toward its height.
      bankTarget = clamp(g.relBearingDeg * 1.5, -30, 30)
      pitchTarget = clamp((g.wp.altM - t.altFt * 0.3048) * 0.08, -4, 8)
    }
    const stickY = sim.log.touchdown ? 0 : clamp((pitchTarget - t.pitchDeg) * 0.25 - q * 0.3, -0.5, 0.5)
    const stickX = sim.log.touchdown ? 0 : clamp((bankTarget - t.bankDeg) * 0.06, -0.6, 0.6)
    controls.touchStick = { x: stickX, y: stickY, active: true }
    if (sim.state.runwayBlocked && !sim.log.goAroundDone && controls.throttle < 1) controls.setThrottle(1)
    if (sim.state.runwayBlocked && !sim.log.goAroundDone && t.vsFpm > 300) controls.gearDown = false
    controls.update(DT, { onGround: sim.state.mainContact || sim.state.noseContact, flapCount: sim.cfg.flaps.length })
    sim.step(assists.apply(sim, controls, DT))
    sim.events.length = 0
  }
  const td = sim.log.touchdown
  console.log(`${ch.name.padEnd(15)} end=${sim.endReason} ${sim.log.crash ?? ''} td=${td ? `${td.sinkFpm.toFixed(0)}fpm @${td.distFromThrM.toFixed(0)}m off=${td.offsetM.toFixed(1)}` : '-'} g=${sim.log.peakG.toFixed(2)} bounces=${sim.log.bounces} tail=${sim.log.tailStrike} exc=${sim.log.excursion} stop=${sim.log.stopDistM?.toFixed(0)} ga=${sim.log.goAroundDone} t=${sim.state.t.toFixed(0)}s SCORE=${scoreFlight(sim).total}`)
}
console.log('\n== Beginner pilot WITH assists ==')
for (const ch of LANDING_CHALLENGES) beginner(ch)
activeChallenge = null
console.log('\n== Drop tests ==')
for (const f of [100, 300, 600, 900, 1200, 1500]) dropTest(f)
