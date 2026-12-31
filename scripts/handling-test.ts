// Quick handling check: how fast the aircraft responds to stick and power, realistic vs assisted.
import { B777_300ER } from '../src/config/aircraft'
import { MAIN_RUNWAY } from '../src/config/runways'
import { CALM_WIND } from '../src/sim/wind'
import { DT, DEG, FPM } from '../src/sim/constants'
import { attitude } from '../src/sim/math'
import { Simulation, STICK_MAX, type InputFrame } from '../src/sim/simulation'

function run(easy: boolean) {
  const mk = () =>
    new Simulation({ aircraft: B777_300ER, mode: 'landing', challengeId: 'calm', mass: B777_300ER.defaultLandingMass, runway: MAIN_RUNWAY, wind: CALM_WIND, seed: 1, startDistM: 6000, startOffsetM: 0, easy })
  const base = (sim: Simulation): InputFrame => ({ pitch: 0, roll: 0, rudder: 0, throttle: Math.round(sim.initialLever * 1000), brake: 0, flaps: 6, gear: 1, rev: 0 })
  const hdg = (sim: Simulation) => attitude(sim.state.q).yaw / DEG

  // Roll: full right stick 3 s, then release 6 s
  let sim = mk()
  const h0 = hdg(sim)
  let bankAt1 = 0, bankAt3 = 0
  for (let t = 0; t < 9; t += DT) {
    const f = base(sim)
    if (t < 3) f.roll = STICK_MAX
    sim.step(f)
    if (Math.abs(t - 1) < DT / 2) bankAt1 = attitude(sim.state.q).roll / DEG
    if (Math.abs(t - 3) < DT / 2) bankAt3 = attitude(sim.state.q).roll / DEG
  }
  const turned = hdg(sim) - h0
  const bankEnd = attitude(sim.state.q).roll / DEG
  const beta = sim.state.beta / DEG

  // Pitch: full nose up (S) 3 s with full power, then release
  sim = mk()
  let pitch1 = 0, vsMax = 0
  const p0 = attitude(sim.state.q).pitch / DEG
  for (let t = 0; t < 10; t += DT) {
    const f = base(sim)
    f.throttle = 1000
    if (t < 3) f.pitch = STICK_MAX
    sim.step(f)
    if (Math.abs(t - 1) < DT / 2) pitch1 = attitude(sim.state.q).pitch / DEG - p0
    vsMax = Math.max(vsMax, sim.state.vel.y / FPM)
  }
  console.log(`${easy ? 'ASSISTS ' : 'REALISTIC'} bank@1s=${bankAt1.toFixed(1)} bank@3s=${bankAt3.toFixed(1)} heading turned in 9s=${turned.toFixed(1)}° bankAfterRelease=${bankEnd.toFixed(1)} beta=${beta.toFixed(1)} | pitch +${pitch1.toFixed(1)}° in 1s, best climb ${vsMax.toFixed(0)} fpm, ias=${(sim.state.ias / 0.5144).toFixed(0)}kt`)
}
run(false)
run(true)
