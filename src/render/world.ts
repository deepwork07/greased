import * as THREE from 'three'
import { Sky } from 'three/examples/jsm/objects/Sky.js'
import type { Environment } from '../config/challenges'
import type { RunwayDef } from '../config/runways'
import { Scenery, makeLayout, type Layout } from './scenery'
import { BLOCKER } from '../config/circuit'
import { AirportDetails } from './airportDetails'
import { TerminalArea } from './terminalArea'
import { asphaltTexture, cloudTexture, designatorTexture, grassTexture, lightSprite, patchworkTexture } from './textures'

const GROUND_SIZE = 60000

/** Merges many flat rectangles (x0..x1, z0..z1) into one geometry at height y. */
class QuadBatch {
  private pos: number[] = []
  add(x0: number, x1: number, z0: number, z1: number, y = 0) {
    this.pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0)
  }
  build() {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    const n = new Float32Array(this.pos.length)
    for (let i = 1; i < n.length; i += 3) n[i] = 1
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3))
    return g
  }
}

/**
 * Point lights drawn as constant-size sprites that fade with distance at a
 * rate tied to visibility, so runway lights glow through fog but vanish in it.
 */
/** Cheap sky: horizon → zenith gradient with a soft sun glow (used on phones). */
function gradientSky(horizon: number, zenith: number, sunDir: THREE.Vector3, boost = 1) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uHorizon: { value: new THREE.Color(horizon) }, uZenith: { value: new THREE.Color(zenith) }, uSun: { value: sunDir.clone() }, uBoost: { value: boost } },
    vertexShader: `varying vec3 vDir; void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uHorizon; uniform vec3 uZenith; uniform vec3 uSun; uniform float uBoost; varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float t = pow(clamp(d.y, 0.0, 1.0), 0.45);
        vec3 c = mix(uHorizon, uZenith, t);
        float sd = max(dot(d, normalize(uSun)), 0.0);
        c += vec3(1.0, 0.95, 0.85) * (pow(sd, 64.0) * 0.6 + pow(sd, 1200.0) * 2.0);
        gl_FragColor = vec4(c * uBoost, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(40000, 32, 16), m)
  mesh.frustumCulled = false
  return mesh
}

class LightBatch {
  pos: number[] = []
  col: number[] = []
  add(x: number, y: number, z: number, color: THREE.ColorRepresentation) {
    const c = new THREE.Color(color)
    this.pos.push(x, y, z)
    this.col.push(c.r, c.g, c.b)
  }
  build(size: number, sprite: THREE.Texture, fade: number, intensity: number) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('lcolor', new THREE.Float32BufferAttribute(this.col, 3))
    const m = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: sprite },
        uSize: { value: size },
        uFade: { value: fade },
        uIntensity: { value: intensity },
        uPixelRatio: { value: Math.min(devicePixelRatio, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 lcolor;
        uniform float uSize; uniform float uFade; uniform float uPixelRatio;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = -mv.z;
          vAlpha = exp(-d / uFade);
          vColor = lcolor;
          gl_PointSize = uSize * uPixelRatio * (0.55 + 0.45 * vAlpha);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform float uIntensity;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          float a = texture2D(uMap, gl_PointCoord).r * vAlpha * uIntensity;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor * a, 1.0);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
    return new THREE.Points(g, m)
  }
}

/** Rain streaks in a box that travels with the camera. */
class Rain {
  readonly mesh: THREE.LineSegments
  private rel: Float32Array
  private count: number
  private box = new THREE.Vector3(70, 40, 70)

  constructor(intensity: number, mobile: boolean) {
    this.count = Math.round((mobile ? 900 : 1800) * intensity)
    this.rel = new Float32Array(this.count * 3)
    for (let i = 0; i < this.count; i++) {
      this.rel[i * 3] = (Math.random() - 0.5) * this.box.x
      this.rel[i * 3 + 1] = (Math.random() - 0.5) * this.box.y
      this.rel[i * 3 + 2] = (Math.random() - 0.5) * this.box.z
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.count * 6), 3))
    this.mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xc8d2dc, transparent: true, opacity: 0.18 + 0.2 * intensity, fog: false }))
    this.mesh.frustumCulled = false
  }

  update(dt: number, camPos: THREE.Vector3, vel: THREE.Vector3) {
    // Drops fall at 9 m/s; relative to us they also stream back at our speed.
    const rx = -vel.x
    const ry = -9 - vel.y
    const rz = -vel.z
    const sp = Math.hypot(rx, ry, rz) || 1
    const len = Math.min(3, 0.4 + sp * 0.03)
    const pos = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute
    const arr = pos.array as Float32Array
    const b = this.box
    const wrap = (v: number, s: number) => ((((v + s / 2) % s) + s) % s) - s / 2
    for (let i = 0; i < this.count; i++) {
      const k = i * 3
      this.rel[k] = wrap(this.rel[k] + rx * dt, b.x)
      this.rel[k + 1] = wrap(this.rel[k + 1] + ry * dt, b.y)
      this.rel[k + 2] = wrap(this.rel[k + 2] + rz * dt, b.z)
      const x = this.rel[k]
      const y = this.rel[k + 1]
      const z = this.rel[k + 2]
      arr[i * 6] = x
      arr[i * 6 + 1] = y
      arr[i * 6 + 2] = z
      arr[i * 6 + 3] = x - (rx / sp) * len
      arr[i * 6 + 4] = y - (ry / sp) * len
      arr[i * 6 + 5] = z - (rz / sp) * len
    }
    pos.needsUpdate = true
    this.mesh.position.copy(camPos)
  }
}

interface Look {
  sunElevDeg: number
  sunColor: number
  sunIntensity: number
  hemiSky: number
  hemiGround: number
  hemiIntensity: number
  horizon: number
  exposure: number
  lightIntensity: number
  envIntensity: number
}

function lookFor(env: Environment): Look {
  const base: Record<Environment['time'], Look> = {
    day: { sunElevDeg: 38, sunColor: 0xfff3e0, sunIntensity: 2.6, hemiSky: 0xcfe3ff, hemiGround: 0x5b6b45, hemiIntensity: 0.9, horizon: 0xa9bfd3, exposure: 0.45, lightIntensity: 0.45, envIntensity: 0.7 },
    dusk: { sunElevDeg: 4, sunColor: 0xffa860, sunIntensity: 1.7, hemiSky: 0xffc9a0, hemiGround: 0x3a3a30, hemiIntensity: 0.5, horizon: 0xd6a283, exposure: 0.62, lightIntensity: 0.9, envIntensity: 0.6 },
    night: { sunElevDeg: 50, sunColor: 0x8fa8ff, sunIntensity: 0.22, hemiSky: 0x243450, hemiGround: 0x0c0c0c, hemiIntensity: 0.18, horizon: 0x0a1020, exposure: 0.75, lightIntensity: 1.35, envIntensity: 0.15 },
  }
  const l = { ...base[env.time] }
  if (env.overcast) {
    l.sunIntensity *= 0.25
    l.hemiIntensity *= 1.35
    l.envIntensity *= 0.6
    l.lightIntensity = Math.max(l.lightIntensity, 0.85)
    if (env.time === 'day') l.horizon = 0x98a3ad
    if (env.time === 'dusk') l.horizon = 0x8c7c7a
  }
  if (env.visibilityM !== null && env.visibilityM < 2000) l.lightIntensity = Math.max(l.lightIntensity, 1.1)
  return l
}

export class World {
  readonly scene = new THREE.Scene()
  readonly sun: THREE.DirectionalLight
  readonly sunDir = new THREE.Vector3()
  readonly exposure: number
  readonly landingLight: THREE.SpotLight | null = null
  private papi: THREE.Points
  private papiAngles = [2.5, 2.833, 3.167, 3.5] // outer → inner
  private papiPos: THREE.Vector3[] = []
  private rwy: RunwayDef
  private rain: Rain | null = null
  private truck: THREE.Group
  private truckLight: THREE.Mesh
  private guideRing: THREE.Group
  private details: AirportDetails
  private clouds: THREE.Mesh | null = null
  private scenery: Scenery | null = null
  private layout: Layout
  private envTex: THREE.Texture

  constructor(renderer: THREE.WebGLRenderer, rwy: RunwayDef, env: Environment, mobile: boolean) {
    this.rwy = rwy
    const scene = this.scene
    const L = rwy.length
    const W = rwy.width
    const look = lookFor(env)
    this.exposure = look.exposure
    const night = env.time === 'night'
    const fade = env.visibilityM !== null ? env.visibilityM * 1.6 : night ? 30000 : 14000
    this.layout = makeLayout(L)

    // ── Sky, sun / moon, fog
    const sky = new Sky()
    sky.scale.setScalar(45000)
    const su = sky.material.uniforms
    su['rayleigh'].value = env.time === 'dusk' ? 2.2 : 1.2
    su['mieCoefficient'].value = env.time === 'dusk' ? 0.008 : 0.006
    su['mieDirectionalG'].value = 0.82
    const elev = THREE.MathUtils.degToRad(look.sunElevDeg)
    const azim = THREE.MathUtils.degToRad(env.time === 'dusk' ? 25 : -35)
    this.sunDir.setFromSphericalCoords(1, Math.PI / 2 - elev, azim + Math.PI)
    su['sunPosition'].value.copy(this.sunDir)

    // Phones: the Sky shader ray-marches volumetric clouds per pixel, which is too heavy for mobile
    // GPUs (the browser drops the WebGL context → black screen). Use a cheap gradient dome instead.
    const skyDome: THREE.Object3D = mobile ? gradientSky(look.horizon, env.time === 'dusk' ? 0x6f86b8 : 0x5b93dc, this.sunDir, 2.4) : sky
    const pmrem = new THREE.PMREMGenerator(renderer)
    const envScene = new THREE.Scene()
    if (env.overcast || night) envScene.background = new THREE.Color(look.horizon)
    else envScene.add(mobile ? gradientSky(look.horizon, 0x5b93dc, this.sunDir, 9) : sky.clone())
    this.envTex = pmrem.fromScene(envScene, 0, 1, 50000).texture
    scene.environment = this.envTex
    scene.environmentIntensity = look.envIntensity
    pmrem.dispose()

    const skyVisible = !env.overcast && !night && (env.visibilityM === null || env.visibilityM > 3000)
    // A solid background behind the sky dome too, so nothing can ever show through as black.
    scene.background = new THREE.Color(look.horizon)
    if (skyVisible) scene.add(skyDome)
    if (night) this.addStars()

    const vis = env.visibilityM
    scene.fog = vis !== null ? new THREE.Fog(look.horizon, Math.min(40, vis * 0.04), vis) : new THREE.Fog(look.horizon, 3000, night ? 25000 : 40000)

    this.sun = new THREE.DirectionalLight(look.sunColor, look.sunIntensity)
    this.sun.castShadow = !mobile && !env.overcast && !night // phones render no shadow maps
    this.sun.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048)
    const sc = this.sun.shadow.camera
    sc.left = sc.bottom = -50
    sc.right = sc.top = 50
    sc.near = 10
    sc.far = 1500
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.05
    scene.add(this.sun, this.sun.target)
    scene.add(new THREE.HemisphereLight(look.hemiSky, look.hemiGround, look.hemiIntensity))

    // Phones always get the landing light (dimmed in clear daylight), so every challenge uses the
    // same, known-good lighting shader setup on mobile GPUs.
    const needSpot = env.time !== 'day' || env.overcast || (vis !== null && vis < 3000)
    if (needSpot || mobile) {
      const spot = new THREE.SpotLight(0xfff4e0, needSpot ? (night ? 9 : 4) : 0.6, 1400, 0.32, 0.6, 0)
      scene.add(spot, spot.target)
      ;(this as { landingLight: THREE.SpotLight | null }).landingLight = spot
    }

    // ── Clouds (scattered layer in clear weather)
    if ((env.time === 'dusk' && !env.overcast) || (mobile && skyVisible)) {
      const ct = cloudTexture()
      ct.repeat.set(9, 9)
      const cm = new THREE.MeshBasicMaterial({ map: ct, transparent: true, depthWrite: false, opacity: env.time === 'dusk' ? 0.75 : 0.5, color: env.time === 'dusk' ? 0xffc6a0 : 0xffffff, side: THREE.DoubleSide })
      this.clouds = new THREE.Mesh(new THREE.PlaneGeometry(50000, 50000), cm)
      this.clouds.rotation.x = -Math.PI / 2
      this.clouds.position.set(0, 2200, -L / 2)
      scene.add(this.clouds)
    }

    // ── Ground: farmland patchwork modulating a tiling grass texture
    const grass = grassTexture(renderer)
    grass.repeat.set(GROUND_SIZE / 90, GROUND_SIZE / 90)
    const patch = patchworkTexture(GROUND_SIZE, { x0: -260, x1: 300, z0: -L - 700, z1: 900 }, this.layout)
    const groundMat = new THREE.MeshLambertMaterial({ map: grass, color: env.rain > 0 ? 0xc8d0c0 : 0xffffff })
    groundMat.onBeforeCompile = (sh) => {
      sh.uniforms.patchMap = { value: patch }
      sh.uniforms.patchScale = { value: 1 / GROUND_SIZE }
      sh.uniforms.airZ0 = { value: -L - 700 }
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vWXZ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWXZ = (modelMatrix * vec4(transformed, 1.0)).xz;')
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D patchMap;\nuniform float patchScale;\nuniform float airZ0;\nvarying vec2 vWXZ;')
        .replace(
          '#include <map_fragment>',
          '#include <map_fragment>\nvec3 pc = texture2D(patchMap, vec2(vWXZ.x * patchScale + 0.5, 0.5 - vWXZ.y * patchScale)).rgb;\ndiffuseColor.rgb *= pc * 1.5;\n' +
            // fine grass detail up close
            'diffuseColor.rgb *= 0.62 + 1.5 * texture2D(map, vWXZ / 9.0).g;\n' +
            // mowing stripes on the airfield grass
            'if (vWXZ.x > -260.0 && vWXZ.x < 300.0 && vWXZ.y > airZ0 && vWXZ.y < 900.0) diffuseColor.rgb *= 1.0 + 0.025 * sign(sin(vWXZ.x * 0.16));',
        )
    }
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE), groundMat)
    ground.rotation.x = -Math.PI / 2
    ground.receiveShadow = true
    scene.add(ground)

    // ── Runway surfaces (wet = darker and reflective)
    const wet = rwy.surface === 'wet'
    const asphalt = asphaltTexture(renderer)
    asphalt.repeat.set(1, (L + 120) / 45)
    const shoulder = new THREE.Mesh(
      new THREE.PlaneGeometry(W + 2 * rwy.shoulder, L + 120),
      new THREE.MeshStandardMaterial({ color: wet ? 0x7c8088 : 0xb9bab4, map: asphalt, roughness: wet ? 0.3 : 0.95, metalness: wet ? 0.3 : 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    )
    shoulder.rotation.x = -Math.PI / 2
    shoulder.position.set(0, 0.02, -L / 2)
    shoulder.receiveShadow = true
    scene.add(shoulder)
    const runwayMat = new THREE.MeshStandardMaterial({
      map: asphalt,
      color: wet ? 0x8a9096 : 0xffffff,
      roughness: wet ? 0.22 : 0.92,
      metalness: wet ? 0.35 : 0,
      envMapIntensity: wet ? 1.6 : 1,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    })
    const runway = new THREE.Mesh(new THREE.PlaneGeometry(W, L + 120), runwayMat)
    runway.rotation.x = -Math.PI / 2
    runway.position.set(0, 0.04, -L / 2)
    runway.receiveShadow = true
    scene.add(runway)

    // ── Markings (ICAO), both ends
    const q = new QuadBatch()
    const markEnd = (sign: 1 | -1, zThr: number) => {
      const z = (d: number) => zThr - sign * d
      const quad = (x0: number, x1: number, d0: number, d1: number) => q.add(x0, x1, Math.min(z(d0), z(d1)), Math.max(z(d0), z(d1)), 0.06)
      const n = 12
      const gap = (W - 3 - n * 1.8) / n
      for (let i = 0; i < n; i++) {
        const side = i < n / 2 ? -1 : 1
        const k = i < n / 2 ? i : i - n / 2
        const xIn = 1.8 + k * (1.8 + gap)
        const x0 = side < 0 ? -xIn - 1.8 : xIn
        quad(x0, x0 + 1.8, 6, 36)
      }
      const tdz: [number, number][] = [
        [150, 3],
        [300, 3],
        [600, 2],
        [750, 2],
        [900, 1],
      ]
      for (const [d, count] of tdz) {
        if (d > L / 2 - 100) continue
        for (const s of [-1, 1]) {
          for (let k = 0; k < count; k++) {
            const xIn = 9 + k * 3.3
            const x0 = s < 0 ? -xIn - 1.8 : xIn
            quad(x0, x0 + 1.8, d, d + 22.5)
          }
        }
      }
      for (const s of [-1, 1]) {
        const x0 = s < 0 ? -18 : 9
        quad(x0, x0 + 9, rwy.aimPointM, rwy.aimPointM + 50)
      }
    }
    markEnd(1, 0)
    markEnd(-1, -L)
    q.add(-W / 2, -W / 2 + 0.9, -L, 0, 0.06)
    q.add(W / 2 - 0.9, W / 2, -L, 0, 0.06)
    for (let d = 80; d < L - 80 - 30; d += 50) q.add(-0.45, 0.45, -d - 30, -d, 0.06)
    const markMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ec, roughness: wet ? 0.4 : 0.75, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 })
    const marks = new THREE.Mesh(q.build(), markMat)
    marks.receiveShadow = true
    scene.add(marks)

    const addNumber = (text: string, zCenter: number, flip: boolean) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 20),
        new THREE.MeshStandardMaterial({ map: designatorTexture(text), transparent: true, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, depthWrite: false }),
      )
      m.rotation.x = -Math.PI / 2
      if (flip) m.rotation.z = Math.PI
      m.position.set(0, 0.07, zCenter)
      scene.add(m)
    }
    addNumber(rwy.designator, -58, false)
    addNumber(rwy.oppositeDesignator, -L + 58, true)

    // ── Lights
    const sprite = lightSprite()
    const li = look.lightIntensity
    const sz = night ? 1.25 : 1
    const edge = new LightBatch()
    for (let d = 0; d <= L; d += 60) {
      const col = d > L - 600 ? 0xffd27a : 0xfff6e0
      edge.add(-W / 2 - 1.5, 0.5, -d, col)
      edge.add(W / 2 + 1.5, 0.5, -d, col)
    }
    for (let i = 0; i < 14; i++) {
      const x = -W / 2 - 3 + (i * (W + 6)) / 13
      edge.add(x, 0.4, 1, 0x3dff7a)
      edge.add(x, 0.4, -L - 1, 0xff3030)
    }
    const cl = new LightBatch()
    for (let d = 15; d < L; d += 15) {
      const rem = L - d
      const col = rem < 300 ? 0xff3030 : rem < 900 ? ((d / 15) % 2 ? 0xff3030 : 0xffffff) : 0xffffff
      cl.add(0.6, 0.1, -d, col)
    }
    for (let d = 60; d <= Math.min(900, L / 2); d += 30) for (const s of [-1, 1]) for (let k = 0; k < 3; k++) cl.add(s * (9 + k * 1.5), 0.1, -d, 0xffffff)
    const app = new LightBatch()
    for (let d = 30; d <= 900; d += 30) for (let k = -2; k <= 2; k++) app.add(k * 1.05, 0.6 + d * 0.002, d, 0xfff3d8)
    for (let k = -15; k <= 15; k++) if (Math.abs(k) > 2) app.add(k * 1.05, 1.2, 300, 0xfff3d8)
    scene.add(edge.build(4.5 * sz, sprite, fade, li), cl.build(env.time === 'day' && !env.overcast ? 2.4 : 3.2 * sz, sprite, fade, li * 0.9), app.build(env.time === 'day' && !env.overcast ? 2.4 : 3.8 * sz, sprite, fade, li * (env.time === 'day' && !env.overcast ? 0.3 : 1)))

    // PAPI: 4 units left of the runway, inner unit nearest the edge
    const pb = new LightBatch()
    for (let i = 0; i < 4; i++) {
      const p = new THREE.Vector3(-W / 2 - 15 - (3 - i) * 9, 1, -rwy.glideslopeOriginM)
      this.papiPos.push(p)
      pb.add(p.x, p.y, p.z, 0xffffff)
    }
    this.papi = pb.build(9 * sz, sprite, fade, Math.max(li, 0.9) * 1.3)
    scene.add(this.papi)
    const boxMat = new THREE.MeshLambertMaterial({ color: 0x2a2a2a })
    for (const p of this.papiPos) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1.2), boxMat)
      b.position.set(p.x, 0.5, p.z + 1)
      scene.add(b)
    }

    if (night) this.addCityLights(sprite, fade)
    if (env.rain > 0) {
      this.rain = new Rain(env.rain, mobile)
      scene.add(this.rain.mesh)
    }

    // Vehicle that blocks the runway in the go-around challenge
    this.truck = new THREE.Group()
    const body = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 9), new THREE.MeshStandardMaterial({ color: 0xffc400, roughness: 0.5 }))
    body.position.y = 1.8
    this.truck.add(body)
    this.truckLight = new THREE.Mesh(new THREE.SphereGeometry(0.6, 10, 8), new THREE.MeshBasicMaterial({ color: 0xff8800 }))
    this.truckLight.position.y = 3.8
    this.truck.add(this.truckLight)
    // Follow-me truck leading the blocking jet across the runway
    this.setBlockedPose(new THREE.Vector3(BLOCKER.x, 0, BLOCKER.z), BLOCKER.yaw)
    this.truck.visible = false

    // Circuit ring (go-around lap): a big magenta hoop with a beam down to the ground
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff4fe8, transparent: true, opacity: 0.85, fog: false })
    this.guideRing = new THREE.Group()
    this.guideRing.add(new THREE.Mesh(new THREE.TorusGeometry(70, 2.6, 8, 56), ringMat))
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(1.5, 1.5, 1, 6),
      new THREE.MeshBasicMaterial({ color: 0xff4fe8, transparent: true, opacity: 0.35, fog: false, depthWrite: false }),
    )
    beam.name = 'beam'
    this.guideRing.add(beam)
    this.guideRing.visible = false
    scene.add(this.guideRing)
    scene.add(this.truck)

    this.addScenery(night)
    this.scenery = new Scenery(this.layout, L, {
      mobile,
      night,
      birds: !night && env.rain < 0.5 && (env.visibilityM ?? 1e9) > 1500,
      horizon: look.horizon,
    })
    scene.add(this.scenery.group)
    this.details = new AirportDetails(L, W, { night, mobile })
    scene.add(this.details.group)
    const terminal = new TerminalArea(L, W, { night, mobile, aniso: renderer.capabilities.getMaxAnisotropy() })
    scene.add(terminal.group)
    if (terminal.lights.length) {
      const lb = new LightBatch()
      for (const l of terminal.lights) lb.add(l.x, l.y, l.z, l.color)
      scene.add(lb.build(1.6, sprite, fade, 1))
    }
  }

  /** Wind at the surface, for the windsock. */
  setWind(w: { x: number; y: number; z: number }) {
    this.details.setWind(w)
  }

  private addStars() {
    const n = 1800
    const pos = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      const u = Math.random()
      const th = Math.random() * Math.PI * 2
      const y = 0.05 + u * 0.95
      const r = Math.sqrt(1 - y * y)
      pos.set([Math.cos(th) * r * 30000, y * 30000, Math.sin(th) * r * 30000], i * 3)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 1.6, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 }))
    this.scene.add(stars)
  }

  private addCityLights(sprite: THREE.Texture, fade: number) {
    const lb = new LightBatch()
    let s = 7
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
    // Lights sit on the towns and cities of the scenery layout.
    for (const t of this.layout.towns) {
      const cx = t.x
      const cz = t.z
      const n = Math.round((t.kind === 'city' ? 900 : t.kind === 'town' ? 260 : 90) * (0.7 + r() * 0.5))
      const rad = t.r
      for (let i = 0; i < n; i++) {
        const a = r() * Math.PI * 2
        const d = Math.sqrt(r()) * rad
        lb.add(cx + Math.cos(a) * d, 2, cz + Math.sin(a) * d, r() < 0.8 ? 0xffc77a : 0xf0f4ff)
      }
    }
    this.scene.add(lb.build(2.2, sprite, fade, 0.9))
  }

  private addScenery(night: boolean) {
    const L = this.rwy.length
    const bMat = new THREE.MeshStandardMaterial({ color: 0xd7d9dc, roughness: 0.8, emissive: night ? 0x1a1408 : 0x000000 })
    const dMat = new THREE.MeshStandardMaterial({ color: 0x6b7178, roughness: 0.6, metalness: 0.2, emissive: night ? 0x302410 : 0x000000 })
    const addBox = (x: number, z: number, w: number, d: number, h: number, mat: THREE.Material, y = h / 2) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
      m.position.set(x, y, z)
      m.receiveShadow = true
      this.scene.add(m)
    }
    const glass = new THREE.MeshStandardMaterial({ color: 0x24384f, roughness: 0.08, metalness: 0.85, emissive: night ? 0x6b5020 : 0x000000 })
    // Hangars with arched roofs
    for (let i = 0; i < 3; i++) {
      const z = -L * 0.1 - i * 110
      addBox(320, z, 80, 90, 14, i % 2 ? bMat : dMat)
      const arch = new THREE.Mesh(new THREE.CylinderGeometry(46, 46, 80, 20, 1, false, -1.05, 2.1), new THREE.MeshStandardMaterial({ color: 0xa9b0b8, roughness: 0.4, metalness: 0.6 }))
      arch.rotation.z = Math.PI / 2
      arch.position.set(320, 14 - 46 * Math.cos(1.05), z)
      this.scene.add(arch)
    }
    // Control tower
    const tx = 255
    const tz = -L * 0.66
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(4, 5.5, 50, 16), bMat)
    shaft.position.set(tx, 25, tz)
    this.scene.add(shaft)
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(9, 7, 7, 10), glass)
    cab.position.set(tx, 53.5, tz)
    this.scene.add(cab)
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(10, 10, 1.6, 10), dMat)
    cap.position.set(tx, 57.8, tz)
    this.scene.add(cap)
    // Fuel farm
    for (let i = 0; i < 4; i++) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 11, 20), bMat)
      tank.position.set(400 + (i % 2) * 24, 5.5, -L * 0.8 - Math.floor(i / 2) * 24)
      this.scene.add(tank)
    }
    const twy = new THREE.Mesh(
      new THREE.PlaneGeometry(23, L),
      new THREE.MeshLambertMaterial({ color: 0x55585b, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    )
    twy.rotation.x = -Math.PI / 2
    twy.position.set(190, 0.02, -L / 2)
    this.scene.add(twy)

  }

  setBlocked(b: boolean) {
    this.truck.visible = b
  }

  /** Places the follow-me truck just ahead of the blocking jet's nose. */
  setBlockedPose(pos: THREE.Vector3, yaw: number) {
    this.truck.position.set(pos.x - Math.sin(yaw) * 52, 0, pos.z - Math.cos(yaw) * 52)
    this.truck.rotation.y = yaw
  }

  /** Shows the next circuit ring, turned to face the aircraft. */
  setGuide(wp: { x: number; z: number; altM: number } | null, acPos: THREE.Vector3) {
    this.guideRing.visible = !!wp
    if (!wp) return
    const y = this.rwy.elevationM + wp.altM
    this.guideRing.position.set(wp.x, y, wp.z)
    const ring = this.guideRing.children[0]
    ring.lookAt(acPos.x, y, acPos.z)
    const beam = this.guideRing.getObjectByName('beam')!
    beam.scale.y = y - 72
    beam.position.y = -72 - (y - 72) / 2
    // Pulse so it catches the eye.
    const d = Math.hypot(acPos.x - wp.x, acPos.z - wp.z)
    ring.scale.setScalar(1 + Math.max(0, (d - 1000) / 2500))
  }

  /** Per-frame: shadow and landing light follow the aircraft, PAPI colours, rain. */
  update(dt: number, time: number, acPos: THREE.Vector3, acQuat: THREE.Quaternion, acVel: THREE.Vector3, eye: THREE.Vector3, camPos: THREE.Vector3) {
    const h = Math.max(acPos.y, 0)
    const ground = acPos.clone().addScaledVector(this.sunDir, -h / Math.max(this.sunDir.y, 0.2))
    this.sun.target.position.copy(ground)
    this.sun.position.copy(ground).addScaledVector(this.sunDir, 600)
    this.sun.target.updateMatrixWorld()

    if (this.landingLight) {
      const nose = new THREE.Vector3(0, -2, -30).applyQuaternion(acQuat).add(acPos)
      const aim = new THREE.Vector3(0, -90, -700).applyQuaternion(acQuat).add(acPos)
      this.landingLight.position.copy(nose)
      this.landingLight.target.position.copy(aim)
      this.landingLight.target.updateMatrixWorld()
    }

    const colors = this.papi.geometry.getAttribute('lcolor') as THREE.BufferAttribute
    for (let i = 0; i < 4; i++) {
      const p = this.papiPos[i]
      const dist = Math.hypot(eye.x - p.x, eye.z - p.z)
      const ang = THREE.MathUtils.radToDeg(Math.atan2(eye.y - p.y, dist))
      const white = ang > this.papiAngles[i]
      colors.setXYZ(i, 1, white ? 1 : 0.12, white ? 1 : 0.1)
    }
    colors.needsUpdate = true

    if (this.rain) this.rain.update(dt, camPos, acVel)
    this.scenery?.update(time)
    this.details.update(dt)
    if (this.clouds) (this.clouds.material as THREE.MeshBasicMaterial).map!.offset.x = time * 0.0006
    this.truckLight.visible = time % 0.8 < 0.4
  }

  dispose() {
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      mesh.geometry?.dispose()
      const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : []
      for (const mat of mats) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose()
        const u = (mat as THREE.ShaderMaterial).uniforms
        if (u) for (const x of Object.values(u)) if (x.value instanceof THREE.Texture) x.value.dispose()
        mat.dispose()
      }
    })
    this.envTex.dispose()
  }
}
