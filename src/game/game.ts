import { PARKED_GATES, PHONE_PARKED_GATES, STAND_NOSE_X, gateZ } from '../config/airport'
import { isMobile } from '../util/device'
import * as THREE from 'three'
import { AudioEngine } from '../audio/audio'
import { Hud } from '../hud/hud'
import { Assists } from '../input/assists'
import { Controls } from '../input/controls'
import { AircraftModel } from '../render/aircraftModel'
import { CameraRig } from '../render/cameraRig'
import { World } from '../render/world'
import type { Challenge } from '../config/challenges'
import { BLOCKER } from '../config/circuit'
import { DT } from '../sim/constants'
import { Simulation, type ScenarioSetup, type SimEvent } from '../sim/simulation'
import { getTelemetry, type Telemetry } from '../sim/telemetry'
import { TouchControls } from '../ui/touchControls'

export type GamePhase = 'idle' | 'flying' | 'paused' | 'ended'

const CALLOUTS = [500, 100, 50, 30, 10]
const CALLOUT_WORDS: Record<number, string> = { 500: 'Five hundred', 100: 'One hundred', 50: 'Fifty', 30: 'Thirty', 10: 'Ten' }

export interface GameCallbacks {
  onEnd: (sim: Simulation) => void
  onPause: () => void
  onError?: (msg: string) => void
}

export class Game {
  readonly renderer: THREE.WebGLRenderer
  readonly controls = new Controls()
  readonly assists = new Assists()
  readonly audio = new AudioEngine()
  readonly hud: Hud
  phase: GamePhase = 'idle'
  sim: Simulation | null = null

  private world: World | null = null
  private worldKey = ''
  private fpvScreen = { x: 0, y: 0, visible: false }
  private tmpV = new THREE.Vector3()
  private velV = new THREE.Vector3()
  private model: AircraftModel | null = null
  /** Airliner that taxis onto the runway in the go-around challenge. */
  private blocker: AircraftModel | null = null
  private blockerExit = 0
  private blockerEnter = 0
  /** Dev only: force the gear animation position for screenshots. */
  debugGear: number | null = null
  private rig: CameraRig
  private container: HTMLElement
  private cb: GameCallbacks
  private acc = 0
  private last = 0
  private clock = 0
  private endTimer = 0
  private calledOut = new Set<number>()
  private lastRa = Infinity
  private warnSpoken = 0
  private touchUi: TouchControls | null = null
  private mobile: boolean
  private interpPos = new THREE.Vector3()
  private interpQuat = new THREE.Quaternion()
  private qa = new THREE.Quaternion()
  private qb = new THREE.Quaternion()
  private fps = { frames: 0, t: 0, value: 60 }

  constructor(container: HTMLElement, cb: GameCallbacks) {
    this.container = container
    this.cb = cb
    this.mobile = isMobile
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    // Phones: lower render resolution and no real-time shadows keep it smooth and avoid running out of GPU memory.
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.mobile ? 1.25 : 2))
    this.renderer.setSize(innerWidth, innerHeight)
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 0.45
    this.renderer.shadowMap.enabled = !this.mobile
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.domElement.className = 'gl'
    container.appendChild(this.renderer.domElement)
    this.rig = new CameraRig(innerWidth / innerHeight)
    // Report shader compile failures on screen instead of silently drawing nothing.
    this.renderer.debug.onShaderError = (gl, program, vs, fs) => {
      const log = (gl.getShaderInfoLog(fs) || gl.getShaderInfoLog(vs) || gl.getProgramInfoLog(program) || 'unknown').trim().split('\n')[0]
      this.cb.onError?.(`Graphics error on this phone: ${log.slice(0, 160)}`)
    }
    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault()
      this.cb.onError?.('The graphics stopped (the phone ran low on memory). Tap to reload.')
    })
    this.hud = new Hud(container)
    this.controls.onCamera = () => this.toggleView()
    this.controls.onPause = () => this.cb.onPause()
    addEventListener('resize', () => this.resize())
    requestAnimationFrame((t) => this.frame(t))
  }

  private resize() {
    this.renderer.setSize(innerWidth, innerHeight)
    this.rig.setAspect(innerWidth / innerHeight)
  }

  /** Jets parked nose-in at the terminal gates (matches the terminal layout in World). */
  private addParkedJets(sim: Simulation, challenge: Challenge) {
    const L = sim.rwy.length
    const night = challenge.env.time !== 'day'
    for (const gate of this.mobile ? PHONE_PARKED_GATES : PARKED_GATES) {
      const z = gateZ(L, gate)
      const jet = new AircraftModel(sim.d, { night, maxAniso: this.renderer.capabilities.getMaxAnisotropy() })
      const mainY = Math.min(...sim.d.contacts.filter((c) => c.kind === 'main').map((c) => c.p.y))
      jet.group.position.set(STAND_NOSE_X + sim.d.noseZ, -mainY - 0.4, z)
      jet.group.rotation.y = -Math.PI / 2
      jet.update(0.5, { gearPos: 1, contactPen: sim.d.contacts.map(() => 0.4) })
      this.world!.scene.add(jet.group)
    }
  }

  /** Dev only: run the simulation ahead (for automated screenshots). */
  debugAdvance(seconds: number, opts: { lapStarted?: boolean } = {}) {
    const sim = this.sim
    if (!sim) return
    if (opts.lapStarted) sim.log.goAroundDone = true
    for (let t = 0; t < seconds && !sim.ended; t += DT) {
      this.controls.update(DT, { onGround: sim.state.mainContact || sim.state.noseContact, flapCount: sim.cfg.flaps.length })
      sim.step(this.assists.apply(sim, this.controls, DT))
    }
    sim.prevPos.copy(sim.state.pos)
    sim.prevQ.copy(sim.state.q)
    const tel = getTelemetry(sim)
    while (sim.events.length) this.handleEvent(sim.events.shift()!, tel)
    if (this.blockerEnter > 0) this.blockerEnter = 8.999
  }

  /** Dev only: view the aircraft from an angle (degrees from behind) for screenshots. */
  debugOrbit(deg: number) {
    this.rig.orbitDeg = deg
  }

  toggleView() {
    const next = this.rig.mode === 'chase' ? 'cockpit' : 'chase'
    this.rig.setMode(next)
    this.model?.setExteriorVisible(next === 'chase')
    this.audio.setView(next === 'cockpit')
  }

  start(setup: ScenarioSetup, challenge: Challenge) {
    const sim = (this.sim = new Simulation(setup))
    const key = `${challenge.id}|${setup.runway.length}|${setup.runway.surface}`
    if (!this.world || key !== this.worldKey) {
      if (this.world) {
        this.world.scene.remove(this.rig.camera)
        this.world.dispose()
      }
      this.world = new World(this.renderer, setup.runway, challenge.env, this.mobile)
      this.world.scene.add(this.rig.camera)
      this.renderer.toneMappingExposure = this.world.exposure
      this.worldKey = key
      this.model = null
      this.addParkedJets(sim, challenge)
    }
    this.world.setBlocked(false)
    if (this.blocker) this.world.scene.remove(this.blocker.group)
    this.blocker = null
    this.blockerExit = 0
    this.blockerEnter = 0
    if (challenge.goAround) {
      this.blocker = new AircraftModel(sim.d, { night: challenge.env.time !== 'day', maxAniso: this.renderer.capabilities.getMaxAnisotropy() })
      const mainY = Math.min(...sim.d.contacts.filter((c) => c.kind === 'main').map((c) => c.p.y))
      this.blocker.group.position.set(BLOCKER.x, -mainY - 0.4, BLOCKER.z)
      this.blocker.group.rotation.y = BLOCKER.yaw
      this.blocker.update(0, { gearPos: 1, contactPen: sim.d.contacts.map(() => 0.4) })
      this.blocker.group.visible = false
      this.world.scene.add(this.blocker.group)
    }
    this.assists.onWaypoint = (_passed, next) => {
      if (next) {
        this.hud.flash(next.name, '#ff5cf0', 3, this.clock, next.hint)
        this.audio.say(next.name === 'FINAL' ? 'Turn final' : `Next, ${next.name.toLowerCase()}`)
      } else {
        this.hud.flash('ON FINAL', '#46e88a', 3, this.clock, 'Follow the diamonds down and land')
        this.audio.say('Cleared to land')
      }
    }
    if (this.model) this.world.scene.remove(this.model.group)
    this.model = new AircraftModel(sim.d, { night: challenge.env.time !== 'day' || (challenge.env.visibilityM ?? 1e9) < 2000, maxAniso: this.renderer.capabilities.getMaxAnisotropy() })
    this.world.scene.add(this.model.group)
    this.model.setExteriorVisible(this.rig.mode === 'chase')

    if (!this.touchUi) {
      this.touchUi = new TouchControls(this.container, this.controls, setup.aircraft.flaps.map((f) => f.label))
      this.touchUi.onCamera = () => this.toggleView()
      this.touchUi.onPause = () => this.cb.onPause()
    }
    this.touchUi.root.style.display = ''
    this.controls.reset(sim.initialLever, sim.state.flapCmd, sim.state.gearCmd)
    this.controls.setEnabled(true)
    this.assists.reset(!!setup.easy)
    this.audio.setAircraft(setup.aircraft)
    this.rig.reset()
    this.hud.clearMessages()
    this.calledOut.clear()
    this.lastRa = Infinity
    this.acc = 0
    this.endTimer = 0
    this.phase = 'flying'
    this.audio.setPaused(false)
  }

  /** Compiles every shader of the new scene without freezing the page (call right after start). */
  async warmUp() {
    if (!this.world) return
    try {
      await this.renderer.compileAsync(this.world.scene, this.rig.camera)
    } catch {
      /* older browsers: shaders compile on the first frame instead */
    }
  }

  pause(p: boolean) {
    if (this.phase === 'ended' || this.phase === 'idle') return
    this.phase = p ? 'paused' : 'flying'
    this.controls.setEnabled(!p)
    this.audio.setPaused(p)
  }

  stop() {
    this.phase = 'idle'
    this.controls.setEnabled(false)
    this.audio.silence()
    if (this.touchUi) this.touchUi.root.style.display = 'none'
    this.hud.clear()
  }

  /** One-line diagnostics for the ?debug overlay. */
  debugInfo() {
    const gl = this.renderer.getContext()
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    const i = this.renderer.info
    return `${gpu} | mobile ${this.mobile} | ${innerWidth}x${innerHeight}@${this.renderer.getPixelRatio()} | fps ${this.fps.value.toFixed(0)} | calls ${i.render.calls} | tris ${(i.render.triangles / 1000).toFixed(0)}k | programs ${i.programs?.length ?? '?'} | tex ${i.memory.textures} | lost ${gl.isContextLost()} | phase ${this.phase}`
  }

  get fpsValue() {
    return this.fps.value
  }

  private handleEvent(e: SimEvent, tel: Telemetry) {
    const now = this.clock
    switch (e.type) {
      case 'mainTouch': {
        const v = e.value ?? 0
        this.audio.touchdown(v)
        this.rig.shake(0.15 + v / 600)
        const [label, color] =
          v < 120 ? ['GREASED IT!', '#46e88a'] : v < 240 ? ['SMOOTH', '#46e88a'] : v < 400 ? ['FIRM', '#ffd83a'] : v < 600 ? ['HARD', '#ffb627'] : ['VERY HARD', '#ff3b3b']
        this.hud.flash(label, color, 3.5, now, `${Math.round(v)} ft/min · ${tel.nz.toFixed(2)} g`)
        break
      }
      case 'bounce':
        this.audio.touchdown(e.value ?? 0)
        this.rig.shake(0.2)
        this.hud.flash('BOUNCE', '#ffb627', 2, now)
        break
      case 'noseTouch':
        this.audio.clunk(0.5)
        break
      case 'tailStrike':
        this.hud.flash('TAIL STRIKE', '#ff3b3b', 3, now)
        this.rig.shake(0.6)
        break
      case 'excursion':
        this.hud.flash('RUNWAY EXCURSION', '#ff3b3b', 3, now)
        break
      case 'gearDown':
      case 'gearUp':
        this.audio.clunk(0.35)
        break
      case 'crash':
        this.audio.crash()
        this.rig.shake(1.5)
        this.hud.flash('CRASH', '#ff3b3b', 5, now, e.text)
        break
      case 'engineFail':
        this.audio.clunk(0.8)
        this.rig.shake(0.3)
        this.hud.flash('ENGINE FAILURE', '#ff3b3b', 4, now, 'Left engine: use rudder to keep straight')
        this.audio.say('Engine failure', true)
        break
      case 'runwayBlocked':
        this.world?.setBlocked(true)
        if (this.blocker) {
          this.blocker.group.visible = true
          this.blockerEnter = 0.001
        }
        this.hud.flash('RUNWAY BLOCKED', '#ff3b3b', 5, now, 'GO AROUND: TOGA, pitch up, gear up')
        this.audio.say('Go around! Runway blocked', true)
        break
      case 'goAroundFlown':
        this.calledOut.clear()
        this.lastRa = Infinity
        this.hud.flash('GOOD GO-AROUND', '#46e88a', 4, now, 'Follow the magenta rings around and land')
        this.audio.say('Good go around. Follow the rings')
        break
      case 'runwayClear':
        this.blockerExit = 0.001
        this.hud.flash('RUNWAY CLEAR', '#46e88a', 3, now, 'The other jet is taxiing off')
        break
      case 'stopped':
        this.hud.flash('STOPPED', '#46e88a', 3, now)
        break
      default:
    }
  }

  private callouts(t: Telemetry) {
    const ra = t.raFt
    if (!t.onGround && t.vsFpm < 0) {
      for (const h of CALLOUTS) {
        if (this.lastRa > h && ra <= h && !this.calledOut.has(h)) {
          this.calledOut.add(h)
          this.audio.say(CALLOUT_WORDS[h])
        }
      }
    }
    this.lastRa = ra
    if ((t.pullUp || t.sinkRateWarn) && this.clock - this.warnSpoken > 2.2) {
      this.warnSpoken = this.clock
      this.audio.say(t.pullUp ? 'Pull up! Pull up!' : 'Sink rate', true)
    }
  }

  private frame(nowMs: number) {
    requestAnimationFrame((t) => this.frame(t))
    const dt = Math.min((nowMs - this.last) / 1000, 0.1)
    this.last = nowMs
    if (!this.sim || !this.world || !this.model || this.phase === 'idle') return
    this.fps.frames++
    this.fps.t += dt
    if (this.fps.t > 1) {
      this.fps.value = this.fps.frames / this.fps.t
      this.fps.frames = 0
      this.fps.t = 0
    }
    const sim = this.sim

    if (this.phase === 'flying' || this.phase === 'ended') {
      this.clock += dt
      if (!sim.ended) {
        this.acc += dt
        let steps = 0
        while (this.acc >= DT && steps < 30) {
          this.controls.update(DT, { onGround: sim.state.mainContact || sim.state.noseContact, flapCount: sim.cfg.flaps.length })
          sim.step(this.assists.apply(sim, this.controls, DT))
          this.acc -= DT
          steps++
          if (sim.ended) break
        }
      } else {
        this.acc = 0
        this.endTimer += dt
        if (this.phase === 'flying') {
          this.phase = 'ended'
          this.controls.setEnabled(false)
        }
        if (this.endTimer > (sim.endReason === 'crash' ? 3 : 2.2) && this.endTimer - dt <= (sim.endReason === 'crash' ? 3 : 2.2)) {
          this.audio.silence()
          this.cb.onEnd(sim)
        }
      }
    }

    const tel = getTelemetry(sim)
    while (sim.events.length) this.handleEvent(sim.events.shift()!, tel)

    // Interpolate between the last two physics states.
    const alpha = sim.ended ? 1 : this.acc / DT
    const s = sim.state
    this.interpPos.set(
      sim.prevPos.x + (s.pos.x - sim.prevPos.x) * alpha,
      sim.prevPos.y + (s.pos.y - sim.prevPos.y) * alpha,
      sim.prevPos.z + (s.pos.z - sim.prevPos.z) * alpha,
    )
    this.qa.set(sim.prevQ.x, sim.prevQ.y, sim.prevQ.z, sim.prevQ.w)
    this.qb.set(s.q.x, s.q.y, s.q.z, s.q.w)
    this.interpQuat.slerpQuaternions(this.qa, this.qb, alpha)

    this.model.group.position.copy(this.interpPos)
    this.model.group.quaternion.copy(this.interpQuat)
    this.model.update(this.clock, { gearPos: this.debugGear ?? s.gearPos, contactPen: s.contactPen, flapPos: s.flapPos, spoilerPos: s.spoilerPos, revPos: s.revPos, engN: s.engN })
    this.model.setCastShadow(s.pos.y - sim.rwy.elevationM < 45)

    const rumble = tel.onGround ? Math.min(tel.gsKt / 160, 1) * 0.12 : tel.stallWarn ? 0.15 : 0
    this.rig.update(dt, this.interpPos, this.interpQuat, sim.d, rumble)
    this.velV.set(s.vel.x, s.vel.y, s.vel.z)
    if (this.blocker && this.blockerEnter > 0 && this.blockerEnter < 9) {
      // Roll onto the runway from the taxiway over ~9 s.
      this.blockerEnter = Math.min(9, this.blockerEnter + dt)
      const u = 1 - this.blockerEnter / 9
      const back = 85 * u * u
      const p = this.blocker.group.position
      p.x = BLOCKER.x + Math.sin(BLOCKER.yaw) * back
      p.z = BLOCKER.z + Math.cos(BLOCKER.yaw) * back
      this.world.setBlockedPose(p, BLOCKER.yaw)
    }
    if (this.blocker && this.blockerExit > 0) {
      // Taxi the other jet off the runway, then hide it.
      this.blockerExit += dt
      const v = Math.min(this.blockerExit * 2, 12)
      const yaw = this.blocker.group.rotation.y
      this.blocker.group.position.x -= Math.sin(yaw) * v * dt
      this.blocker.group.position.z -= Math.cos(yaw) * v * dt
      this.world.setBlockedPose(this.blocker.group.position, yaw)
      if (this.blockerExit > 40) {
        this.blocker.group.visible = false
        this.world.setBlocked(false)
      }
    }
    if (this.blocker?.group.visible) this.blocker.update(this.clock, { gearPos: 1, contactPen: sim.d.contacts.map(() => 0.4), engN: [0.2, 0.2] })
    this.world.setGuide(this.assists.guide?.wp ?? null, this.interpPos)
    this.world.setWind(sim.state.wind)
    this.world.update(dt, this.clock, this.interpPos, this.interpQuat, this.velV, this.rig.eyeWorld, this.rig.camera.position)

    // Flight-path marker: where the aircraft is actually going, projected on screen.
    const spd = this.velV.length()
    this.fpvScreen.visible = false
    if (spd > 20) {
      this.tmpV.copy(this.velV).multiplyScalar(1200 / spd).add(this.interpPos)
      this.rig.camera.updateMatrixWorld()
      this.tmpV.project(this.rig.camera)
      if (this.tmpV.z < 1 && Math.abs(this.tmpV.x) < 1.2 && Math.abs(this.tmpV.y) < 1.2) {
        this.fpvScreen.x = ((this.tmpV.x + 1) / 2) * innerWidth
        this.fpvScreen.y = ((1 - this.tmpV.y) / 2) * innerHeight
        this.fpvScreen.visible = true
      }
    }

    if (this.phase === 'flying') {
      this.callouts(tel)
      this.audio.update(tel)
    }
    this.touchUi?.update(tel)
    this.hud.draw(tel, this.clock, this.fpvScreen, { autoThrottle: this.assists.enabled && this.assists.autoThrottle, autoBrake: this.assists.autoBraking }, this.assists.guide)
    this.renderer.render(this.world.scene, this.rig.camera)
  }
}
