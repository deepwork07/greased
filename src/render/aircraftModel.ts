import * as THREE from 'three'
import type { DerivedAircraft } from '../sim/derive'
import { makeLivery } from './livery'

const DEG = Math.PI / 180
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** What the model animates from the simulation. */
export interface AnimState {
  gearPos: number
  contactPen: number[]
  /** Continuous flap detent index (0 = UP). */
  flapPos?: number
  spoilerPos?: number
  revPos?: number
  engN?: number[]
}

type V3t = [number, number, number]

// ─────────────────────────────────────────────────────────── airfoil lofting

/** NACA 4-digit half-thickness for thickness ratio 1 (closed trailing edge). */
const yt = (x: number) => 5 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4)

/** Airfoil path: trailing edge (upper) → leading edge → trailing edge (lower), cosine spaced. */
function airfoilPath(n: number) {
  const pts: { u: number; s: 1 | -1 }[] = []
  for (let i = n; i >= 0; i--) pts.push({ u: 0.5 * (1 - Math.cos((Math.PI * i) / n)), s: 1 })
  for (let i = 1; i <= n; i++) pts.push({ u: 0.5 * (1 - Math.cos((Math.PI * i) / n)), s: -1 })
  return pts
}

interface Sec {
  chord: number
  t: number
  camber: number
  /** UV v coordinate (span fraction). */
  v: number
  /** Maps chord fraction u and offset v (metres, along the thickness direction) to a point. */
  at: (u: number, off: number) => V3t
}

/** Lofts airfoil sections into a smooth surface with a closed tip. `flip` reverses the winding. */
function loft(secs: Sec[], flip: boolean, n = 14) {
  const path = airfoilPath(n)
  const P = path.length
  const pos: number[] = []
  const uv: number[] = []
  for (const sec of secs) {
    for (const p of path) {
      const off = sec.chord * (sec.camber * 4 * p.u * (1 - p.u) + p.s * sec.t * yt(p.u))
      pos.push(...sec.at(p.u, off))
      uv.push(p.u, sec.v)
    }
  }
  const idx: number[] = []
  const tri = (a: number, b: number, c: number) => (flip ? idx.push(a, c, b) : idx.push(a, b, c))
  for (let i = 0; i < secs.length - 1; i++) {
    for (let k = 0; k < P - 1; k++) {
      const a = i * P + k
      const b = (i + 1) * P + k
      tri(a, b, a + 1)
      tri(b, b + 1, a + 1)
    }
  }
  // Tip cap with its own vertices (so its normals stay flat).
  const last = secs[secs.length - 1]
  const base = pos.length / 3
  const tip = (secs.length - 1) * P
  let cx = 0
  let cy = 0
  let cz = 0
  for (let k = 0; k < P; k++) {
    cx += pos[(tip + k) * 3]
    cy += pos[(tip + k) * 3 + 1]
    cz += pos[(tip + k) * 3 + 2]
  }
  pos.push(cx / P, cy / P, cz / P)
  uv.push(0.5, last.v)
  for (let k = 0; k < P; k++) {
    pos.push(pos[(tip + k) * 3], pos[(tip + k) * 3 + 1], pos[(tip + k) * 3 + 2])
    uv.push(path[k].u, last.v)
  }
  for (let k = 0; k < P - 1; k++) tri(base, base + 2 + k, base + 1 + k)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** Frame with x along a hinge line (always pointing +x), z aft, y up. */
function hingeFrame(a: THREE.Vector3, b: THREE.Vector3) {
  const [p0, p1] = a.x <= b.x ? [a, b] : [b, a]
  const ex = p1.clone().sub(p0).normalize()
  const ez = new THREE.Vector3(0, 0, 1).addScaledVector(ex, -ex.z).normalize()
  const ey = new THREE.Vector3().crossVectors(ez, ex)
  const m = new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(p0)
  return { m, origin: p0, length: p1.distanceTo(p0) }
}

/** A part that rotates about a hinge line, optionally sliding aft first (Fowler flaps). */
interface Hinged {
  pivot: THREE.Group
  inner: THREE.Group
  kind: 'flap' | 'spoiler'
  travel: number
}

// ─────────────────────────────────────────────────────────── model

export class AircraftModel {
  readonly group = new THREE.Group()
  private beacons: THREE.Mesh[] = []
  private strobes: THREE.Mesh[] = []
  private hinged: Hinged[] = []
  private flapDegs: number[]
  private fans: THREE.Group[] = []
  private sleeves: { mesh: THREE.Object3D; base: number; cascade: THREE.Object3D }[] = []
  private fanAngle = 0
  private lastTime = 0
  private gear: {
    leg: THREE.Group
    slider: THREE.Group
    contact: number
    retract: (g: THREE.Group, ext: number) => void
    legLen: number
    bogie?: THREE.Group
  }[] = []
  private doors: { door: THREE.Group; set: (open: number) => void }[] = []
  private gearRoot = new THREE.Group()

  constructor(d: DerivedAircraft, opts: { night?: boolean; maxAniso?: number } = {}) {
    const c = d.cfg
    const R = c.fuselageDiameter / 2
    const L = c.length
    const noseLen = Math.max(L * 0.085, R * 1.6)
    const tailStart = L * 0.76
    const liv = makeLivery({ length: L, radius: R, noseLen, tailStart }, opts.maxAniso ?? 8)
    this.flapDegs = c.flaps.map((f) => (f.label === 'UP' ? 0 : parseFloat(f.label) || 0))

    // ── Materials
    const paint = { roughness: 0.32, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.12 }
    const body = new THREE.MeshPhysicalMaterial({
      map: liv.body,
      ...paint,
      emissive: 0xffffff,
      emissiveMap: liv.bodyGlow,
      emissiveIntensity: opts.night ? 1.4 : 0,
    })
    const finMat = new THREE.MeshPhysicalMaterial({ map: liv.fin, ...paint, side: THREE.DoubleSide })
    const wingMat = new THREE.MeshStandardMaterial({ map: liv.wing, roughness: 0.4, metalness: 0.45 })
    const flapMat = new THREE.MeshStandardMaterial({ color: 0xb4bac2, roughness: 0.45, metalness: 0.45, side: THREE.DoubleSide })
    const navy = new THREE.MeshPhysicalMaterial({ color: 0x1a2f5e, ...paint, side: THREE.DoubleSide })
    const grey = new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.35, metalness: 0.4 })
    const dark = new THREE.MeshStandardMaterial({ color: 0x15181c, roughness: 0.5, metalness: 0.3, side: THREE.DoubleSide })
    const metal = new THREE.MeshStandardMaterial({ color: 0xc4c9cf, roughness: 0.2, metalness: 0.95, side: THREE.DoubleSide })
    const titanium = new THREE.MeshStandardMaterial({ color: 0x8c929a, roughness: 0.3, metalness: 0.9, side: THREE.DoubleSide })
    const hot = new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.6, metalness: 0.7, side: THREE.DoubleSide })
    const strutMat = new THREE.MeshStandardMaterial({ color: 0x5c626a, roughness: 0.45, metalness: 0.6 })
    const chrome = new THREE.MeshStandardMaterial({ color: 0xe8ecf0, roughness: 0.08, metalness: 1 })
    const tyre = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.92 })
    const hub = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, roughness: 0.35, metalness: 0.8 })
    const nacMat = new THREE.MeshPhysicalMaterial({ map: liv.nacelle, ...paint, side: THREE.DoubleSide })

    const add = (m: THREE.Object3D, parent: THREE.Object3D = this.group) => {
      m.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true
          o.receiveShadow = true
        }
      })
      parent.add(m)
      return m
    }

    // ── Fuselage (lathe, nose toward -z) with tail upsweep and a slightly drooped nose
    const prof: THREE.Vector2[] = []
    const rAt = (t: number) => {
      const dz = t * L
      if (dz < noseLen) {
        const u = 1 - dz / noseLen
        return R * Math.pow(Math.max(0, 1 - u * u), 0.52)
      }
      if (dz > tailStart) {
        const u = (dz - tailStart) / (L - tailStart)
        return R * (1 - 0.88 * Math.pow(u, 1.3))
      }
      return R
    }
    const N = 72
    for (let i = 0; i <= N; i++) {
      const t = i / N
      prof.push(new THREE.Vector2(Math.max(rAt(1 - t), 0.001), -(d.tailZ - t * L)))
    }
    const fg = new THREE.LatheGeometry(prof, 64)
    fg.rotateX(-Math.PI / 2)
    const fp = fg.getAttribute('position') as THREE.BufferAttribute
    for (let i = 0; i < fp.count; i++) {
      const dz = fp.getZ(i) - d.noseZ
      if (dz > tailStart) fp.setY(i, fp.getY(i) + (R - rAt(dz / L)) * 0.82)
      else if (dz < noseLen) fp.setY(i, fp.getY(i) - (R - rAt(dz / L)) * 0.28)
    }
    fg.computeVertexNormals()
    add(new THREE.Mesh(fg, body))
    // APU exhaust at the tail tip
    const apu = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 12, 1, true), dark)
    apu.rotation.x = Math.PI / 2
    apu.position.set(0, (R - R * 0.12) * 0.82, d.tailZ - 0.1)
    add(apu)

    // ── Wing planform: yehudi (straight inboard trailing edge), raked tips, washout
    const s = c.span / 2
    const xk = 0.32 * s
    const x88 = 0.88 * s
    const LE = (x: number) => d.wingRootLEZ + x * d.tanSweepLE
    const chordBase = (x: number) => c.rootChord + ((c.tipChord - c.rootChord) * x) / s
    const yehudi = Math.max(0, LE(xk) + chordBase(xk) - xk * Math.tan(4 * DEG) - LE(0) - c.rootChord)
    const dih = Math.tan(c.dihedralDeg * DEG)
    const tPts: [number, number][] = [
      [0, 0.145],
      [xk, 0.115],
      [0.55 * s, 0.1],
      [s, 0.09],
    ]
    const tAt = (x: number) => {
      for (let i = 0; i < tPts.length - 1; i++) {
        const [x0, t0] = tPts[i]
        const [x1, t1] = tPts[i + 1]
        if (x <= x1) return lerp(t0, t1, (x - x0) / (x1 - x0))
      }
      return tPts[tPts.length - 1][1]
    }
    const wingAt = (x: number) => {
      let zLE = LE(x)
      let chord = chordBase(x)
      if (x <= xk) chord += yehudi * (1 - x / xk)
      if (x > x88) {
        const f = (x - x88) / (s - x88)
        zLE += f * f * 1.8 // raked tip: extra sweep
        chord = lerp(chordBase(x88), c.tipChord * 0.55, f)
      }
      const washout = 2.5 * DEG * (x / s)
      return { zLE, chord, t: tAt(x), y: d.wingY + x * dih, washout }
    }
    const camber = 0.025
    /** A point on the wing surface (u = chord fraction, upper or lower). */
    const wingPt = (side: 1 | -1, x: number, u: number, upper: boolean) => {
      const w = wingAt(x)
      const off = w.chord * (camber * 4 * u * (1 - u) + (upper ? 1 : -1) * w.t * yt(u))
      return new THREE.Vector3(side * x, w.y + off + u * w.chord * Math.tan(w.washout), w.zLE + u * w.chord)
    }
    const wingStations = [0, xk * 0.5, xk, 0.4 * s, 0.6 * s, x88, (x88 + s) / 2, 0.97 * s, s]
    for (const side of [1, -1] as const) {
      const secs: Sec[] = wingStations.map((x) => {
        const w = wingAt(x)
        return {
          chord: w.chord,
          t: w.t,
          camber,
          v: x / s,
          at: (u, off) => [side * x, w.y + off + u * w.chord * Math.tan(w.washout), w.zLE + u * w.chord],
        }
      })
      add(new THREE.Mesh(loft(secs, side < 0, 16), wingMat))

      // Fowler flaps: inboard (stopping short of the engine) and outboard.
      const eX = Math.abs(c.engineX[0])
      for (const [x0, x1] of [
        [R * 1.05, eX - 1.7],
        [eX + 1.5, 0.7 * s],
      ]) {
        this.addFlap(side, x0, x1, wingAt, flapMat)
      }
      // Spoilers: panels on the upper surface ahead of the flaps.
      const spans: [number, number][] = [
        [R * 1.15, R * 1.15 + 2.2],
        [R * 1.15 + 2.3, eX - 1.8],
      ]
      for (let k = 0; k < 6; k++) {
        const x0 = eX + 1.6 + k * 2.15
        spans.push([x0, x0 + 2.05])
      }
      for (const [x0, x1] of spans) this.addSpoiler(side, x0, x1, wingAt, wingPt, grey)

      // Flap-track fairings ("canoes") under the wing
      for (const x of [eX - 4.6, eX + 3.9, eX + 8.2, eX + 12.4]) {
        const w = wingAt(x)
        const canoe = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), grey)
        canoe.scale.set(0.32, 0.42, w.chord * 0.3)
        const p = wingPt(side, x, 0.82, false)
        canoe.position.set(p.x, p.y - 0.18, p.z + w.chord * 0.05)
        add(canoe)
      }
      // Wing landing light (in the root leading edge)
      const ll = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff6dd }))
      const lp = wingPt(side, R * 1.4, 0.02, false)
      ll.position.copy(lp)
      this.group.add(ll)
    }

    // Wing-body fairing (belly), navy, housing the main gear bays
    const fairLen = 8.6
    const fairZ = -3
    const fair = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 18), navy)
    fair.scale.set(R * 1.0, R * 0.52, fairLen)
    fair.position.set(0, d.wingY + 0.05, fairZ)
    add(fair)
    const fairBottomAt = (x: number) => fair.position.y - R * 0.52 * Math.sqrt(Math.max(0, 1 - (x / R) ** 2))

    // ── Horizontal tail
    const hSpan = c.span * 0.17
    const hRoot = L * 0.095
    const hLE = d.tailZ - hRoot * 1.45
    for (const side of [1, -1] as const) {
      const secs: Sec[] = [0, 0.5, 1].map((f) => {
        const x = f * hSpan
        const chord = lerp(hRoot, hRoot * 0.36, f)
        const zLE = hLE + x * Math.tan(36 * DEG)
        const y = R * 0.45 + x * Math.tan(7 * DEG)
        return { chord, t: lerp(0.11, 0.09, f), camber: -0.01, v: f, at: (u, off) => [side * x, y + off, zLE + u * chord] as V3t }
      })
      add(new THREE.Mesh(loft(secs, side < 0), wingMat))
    }
    // ── Vertical fin with dorsal fillet
    const finH = Math.max(c.height - c.cgHeight - R * 0.9, R * 1.6)
    const finRoot = L * 0.125
    const finY0 = R * 0.7
    const finLE0 = d.tailZ - finRoot * 1.15
    const finSecs: Sec[] = [0, 0.5, 1].map((f) => {
      const h = f * finH
      const chord = lerp(finRoot, finRoot * 0.38, f)
      const zLE = finLE0 + h * Math.tan(40 * DEG)
      return { chord, t: lerp(0.1, 0.08, f), camber: 0, v: f, at: (u, off) => [off, finY0 + h, zLE + u * chord] as V3t }
    })
    add(new THREE.Mesh(loft(finSecs, true), finMat))
    const fillet = loft(
      [0, 1].map((f) => {
        const h = f * finH * 0.18
        const chord = lerp(finRoot * 1.55, finRoot * 0.9, f)
        const zLE = finLE0 - finRoot * 0.5 * (1 - f) + h * Math.tan(40 * DEG)
        return { chord, t: 0.06, camber: 0, v: f * 0.18, at: (u: number, off: number) => [off, finY0 - 0.25 + h, zLE + u * chord] as V3t }
      }),
      true,
    )
    add(new THREE.Mesh(fillet, finMat))

    // ── Engines (GE90-class): lathe nacelle, spinning fan, translating reverser sleeve, core and plug
    for (const e of d.enginePos) {
      const nr = c.nacelleDiameter / 2
      const nl = c.nacelleLength
      const F = nl / 2
      const eng = new THREE.Group()
      eng.position.set(e.x, e.y, e.z)
      const lathe = (pts: [number, number][], mat: THREE.Material, seg = 48) => {
        const g = new THREE.LatheGeometry(
          pts.map(([r, y]) => new THREE.Vector2(r, y)),
          seg,
        )
        g.rotateX(-Math.PI / 2) // lathe +y → forward (-z)
        const m = new THREE.Mesh(g, mat)
        return m
      }
      // Fan cowl: inlet duct → rounded lip → outer cowl
      add(
        lathe(
          [
            [0.86 * nr, F - 1.25],
            [0.87 * nr, F - 0.55],
            [0.9 * nr, F - 0.14],
            [0.935 * nr, F - 0.01],
            [0.965 * nr, F - 0.03],
            [0.99 * nr, F - 0.25],
            [1.0 * nr, F - 0.9],
            [0.995 * nr, F - 2.0],
            [0.975 * nr, F - 3.3],
          ],
          nacMat,
        ),
        eng,
      )
      // Polished inlet lip
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.95 * nr, 0.035 * nr, 8, 48), metal)
      lip.position.z = -(F - 0.04)
      add(lip, eng)
      // Translating sleeve (moves aft in reverse) and the cascade it uncovers
      const sleeve = lathe(
        [
          [0.975 * nr, F - 3.3],
          [0.95 * nr, F - 3.9],
          [0.9 * nr, F - 4.6],
          [0.85 * nr, F - 4.62],
          [0.84 * nr, F - 4.0],
          [0.88 * nr, F - 3.3],
        ],
        nacMat,
      )
      add(sleeve, eng)
      const cascade = new THREE.Mesh(new THREE.CylinderGeometry(0.955 * nr, 0.955 * nr, 1.3, 36, 1, true), dark)
      cascade.rotation.x = Math.PI / 2
      cascade.position.z = -(F - 3.95)
      cascade.visible = false
      eng.add(cascade)
      this.sleeves.push({ mesh: sleeve, base: 0, cascade })
      // Core cowl, core nozzle and exhaust plug
      add(
        lathe(
          [
            [0.58 * nr, F - 3.0],
            [0.62 * nr, F - 3.6],
            [0.56 * nr, F - 4.8],
            [0.46 * nr, F - 5.7],
          ],
          grey,
        ),
        eng,
      )
      add(
        lathe(
          [
            [0.44 * nr, F - 5.6],
            [0.36 * nr, F - 6.0],
          ],
          hot,
        ),
        eng,
      )
      add(
        lathe(
          [
            [0.001, F - 7.1],
            [0.18 * nr, F - 6.6],
            [0.32 * nr, F - 5.8],
            [0.34 * nr, F - 5.4],
          ].reverse() as [number, number][],
          hot,
          24,
        ),
        eng,
      )
      // Inner duct behind the fan
      add(lathe([[0.55 * nr, F - 1.9], [0.6 * nr, F - 3.0]], dark), eng)
      // Fan: hub disk, wide-chord swept blades, spiral spinner
      const fan = new THREE.Group()
      fan.position.z = -(F - 1.25)
      const disk = new THREE.Mesh(new THREE.CircleGeometry(0.86 * nr, 40), dark)
      disk.position.z = 0.12
      fan.add(disk)
      const nBlades = 22
      for (let i = 0; i < nBlades; i++) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6 * nr, 0.55), titanium)
        const a = (i / nBlades) * Math.PI * 2
        const holder = new THREE.Group()
        holder.rotation.z = a
        blade.position.y = 0.25 * nr + 0.3 * nr
        blade.rotation.y = 0.75 // blade twist
        holder.add(blade)
        fan.add(holder)
      }
      const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.26 * nr, 0.95, 28), new THREE.MeshStandardMaterial({ map: spinnerTexture(), roughness: 0.3, metalness: 0.5 }))
      spinner.rotation.x = -Math.PI / 2
      spinner.position.z = -0.4
      fan.add(spinner)
      eng.add(fan)
      this.fans.push(fan)
      this.group.add(eng)

      // Pylon: slim vertical airfoil from the nacelle top up into the wing
      const sideE: 1 | -1 = e.x >= 0 ? 1 : -1
      const wTop = wingPt(sideE, Math.abs(e.x), 0.12, false).y + 0.25
      const yBot = e.y + 0.88 * nr
      const pylonSecs: Sec[] = [0, 1].map((f) => {
        const y = lerp(yBot, wTop, f)
        const chord = lerp(nl * 0.95, LE(Math.abs(e.x)) + wingAt(Math.abs(e.x)).chord * 0.55 - (e.z - nl * 0.3), f)
        const zLE = lerp(e.z - nl * 0.3, LE(Math.abs(e.x)) - 0.4, f)
        return { chord, t: 0.085, camber: 0, v: f, at: (u, off) => [e.x + off, y, zLE + u * chord] as V3t }
      })
      add(new THREE.Mesh(loft(pylonSecs, true), grey))
    }

    // ── Landing gear with doors
    this.group.add(this.gearRoot)
    d.contacts.forEach((cp, idx) => {
      if (cp.kind === 'main') this.buildMainGear(cp.p.x, cp.p.y, cp.p.z, idx, d.wingY - 0.2, { strutMat, chrome, tyre, hub, navy, dark }, fairBottomAt)
      if (cp.kind === 'nose') this.buildNoseGear(cp.p.y, cp.p.z, idx, -R * 0.6, { strutMat, chrome, tyre, hub, body, dark }, R, d.noseZ, noseLen)
    })

    // ── Antennas
    for (const [z, y, h] of [
      [d.noseZ + L * 0.3, R, 0.7],
      [d.noseZ + L * 0.55, R, 0.55],
      [d.noseZ + L * 0.25, -R, 0.5],
    ]) {
      const ant = new THREE.Mesh(new THREE.BoxGeometry(0.06, h, 0.6), grey)
      ant.position.set(0, y + Math.sign(y) * h * 0.45, z)
      ant.rotation.x = Math.sign(y) * 0.35
      add(ant)
    }

    // ── Lights
    const lightMesh = (color: number, x: number, y: number, z: number, r = 0.22) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshBasicMaterial({ color }))
      m.position.set(x, y, z)
      this.group.add(m)
      return m
    }
    const tipR = wingPt(1, s, 0.5, true)
    lightMesh(0x00ff66, tipR.x, tipR.y + 0.1, tipR.z - 0.3)
    lightMesh(0xff2020, -tipR.x, tipR.y + 0.1, tipR.z - 0.3)
    this.strobes.push(lightMesh(0xffffff, tipR.x, tipR.y + 0.1, tipR.z + 0.4, 0.18), lightMesh(0xffffff, -tipR.x, tipR.y + 0.1, tipR.z + 0.4, 0.18))
    this.beacons.push(lightMesh(0xff1a1a, 0, R + 0.1, d.noseZ + L * 0.45), lightMesh(0xff1a1a, 0, -R * 0.52 * 2 + d.wingY + 0.05 - 0.05, fairZ + 2))
    lightMesh(0xffffff, 0, R * 0.2, d.tailZ + 0.1, 0.18)
  }

  // ───────────────────────────────────────────── moving surfaces

  private addFlap(
    side: 1 | -1,
    x0: number,
    x1: number,
    wingAt: (x: number) => { zLE: number; chord: number; t: number; y: number; washout: number },
    mat: THREE.Material,
  ) {
    const secAt = (x: number, f: number): Sec => {
      const w = wingAt(x)
      const chord = w.chord * 0.27
      const zLE = w.zLE + w.chord * 0.74
      const y = w.y + w.chord * 0.025 * 4 * 0.74 * 0.26 - 0.02 + 0.74 * w.chord * Math.tan(w.washout)
      return { chord, t: 0.1, camber: 0.03, v: f, at: (u, off) => [side * x, y + off, zLE + u * chord] }
    }
    const geo = loft([secAt(x0, 0), secAt(x1, 1)], side < 0, 10)
    const h0 = new THREE.Vector3(...secAt(x0, 0).at(0, 0))
    const h1 = new THREE.Vector3(...secAt(x1, 1).at(0, 0))
    this.addHinged(geo, h0, h1, 'flap', wingAt((x0 + x1) / 2).chord * 0.16, mat)
  }

  private addSpoiler(
    side: 1 | -1,
    x0: number,
    x1: number,
    wingAt: (x: number) => { zLE: number; chord: number },
    wingPt: (side: 1 | -1, x: number, u: number, upper: boolean) => THREE.Vector3,
    mat: THREE.Material,
  ) {
    const a = wingPt(side, x0, 0.58, true)
    const b = wingPt(side, x1, 0.58, true)
    const { m, length } = hingeFrame(a, b)
    const cLen = 0.15 * wingAt((x0 + x1) / 2).chord
    const geo = new THREE.BoxGeometry(length, 0.05, cLen)
    geo.translate(length / 2, 0.04, cLen / 2)
    geo.applyMatrix4(m) // into model space, so addHinged can treat it like any other part
    this.addHinged(geo, a, b, 'spoiler', 0, mat)
  }

  private addHinged(geo: THREE.BufferGeometry, a: THREE.Vector3, b: THREE.Vector3, kind: 'flap' | 'spoiler', travel: number, mat: THREE.Material) {
    const { m } = hingeFrame(a, b)
    geo.applyMatrix4(m.clone().invert())
    const pivot = new THREE.Group()
    pivot.matrixAutoUpdate = true
    m.decompose(pivot.position, pivot.quaternion, pivot.scale)
    const inner = new THREE.Group()
    const mesh = new THREE.Mesh(geo, mat)
    mesh.castShadow = true
    mesh.receiveShadow = true
    inner.add(mesh)
    pivot.add(inner)
    this.group.add(pivot)
    this.hinged.push({ pivot, inner, kind, travel })
  }

  // ───────────────────────────────────────────── landing gear

  private wheel(r: number, w: number, mats: { tyre: THREE.Material; hub: THREE.Material }) {
    const g = new THREE.Group()
    const t = new THREE.Mesh(new THREE.TorusGeometry(r * 0.7, r * 0.3, 10, 22), mats.tyre)
    t.rotation.y = Math.PI / 2
    t.scale.z = w / (r * 0.6)
    g.add(t)
    const h = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.48, r * 0.48, w * 0.8, 16), mats.hub)
    h.rotation.z = Math.PI / 2
    g.add(h)
    return g
  }

  private buildMainGear(
    x: number,
    groundY: number,
    z: number,
    contact: number,
    topY: number,
    m: { strutMat: THREE.Material; chrome: THREE.Material; tyre: THREE.Material; hub: THREE.Material; navy: THREE.Material; dark: THREE.Material },
    fairBottomAt: (x: number) => number,
  ) {
    const side = x >= 0 ? 1 : -1
    const wheelR = 0.62
    const legLen = topY - (groundY + wheelR)
    const leg = new THREE.Group()
    leg.position.set(x, topY, z)
    // Upper cylinder + trunnion
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.26, legLen * 0.6, 12), m.strutMat)
    upper.position.y = -legLen * 0.3
    leg.add(upper)
    const trunnion = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 2.4, 10), m.strutMat)
    trunnion.rotation.x = Math.PI / 2
    leg.add(trunnion)
    // Side stay (drag brace) to the wing
    const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, legLen * 0.75, 8), m.strutMat)
    brace.position.set(side * 0.55, -legLen * 0.32, -0.5)
    brace.rotation.z = side * 0.35
    leg.add(brace)
    // Leg door (outboard of the strut, moves with it)
    const legDoor = new THREE.Mesh(new THREE.BoxGeometry(0.05, legLen * 0.75, 1.7), m.navy)
    legDoor.position.set(side * 0.42, -legLen * 0.38, 0)
    leg.add(legDoor)
    // Sliding piston + bogie (compresses with the oleo)
    const slider = new THREE.Group()
    slider.position.y = -legLen
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, legLen * 0.55, 12), m.chrome)
    piston.position.y = legLen * 0.275
    slider.add(piston)
    // Torque links
    for (const k of [0, 1]) {
      const link = new THREE.Mesh(new THREE.BoxGeometry(0.08, legLen * 0.24, 0.12), m.strutMat)
      link.position.set(0, legLen * (0.18 + k * 0.2), -0.28)
      link.rotation.x = k ? 0.45 : -0.45
      slider.add(link)
    }
    const bogie = new THREE.Group()
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 3.6), m.strutMat)
    bogie.add(beam)
    for (const az of [-1.6, 0, 1.6]) {
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.7, 8), m.strutMat)
      axle.rotation.z = Math.PI / 2
      axle.position.z = az
      bogie.add(axle)
      for (const sx of [-0.72, 0.72]) {
        const w = this.wheel(wheelR, 0.5, m)
        w.position.set(sx, 0, az)
        bogie.add(w)
      }
    }
    slider.add(bogie)
    leg.add(slider)
    leg.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true
    })
    this.gearRoot.add(leg)
    this.gear.push({
      leg,
      slider,
      contact,
      legLen,
      bogie,
      // Swings inboard (sideways) into the belly; the bogie toes up to fit.
      retract: (g, ext) => {
        g.rotation.z = -side * (1 - ext) * 88 * DEG
        bogie.rotation.x = (1 - ext) * 12 * DEG
      },
    })

    // Belly door: hinged on the centreline, follows the fairing when shut, hangs down when open.
    const hingeX = side * 0.25
    const outerX = side * 2.95
    const yIn = fairBottomAt(0.25)
    const yOut = fairBottomAt(2.95)
    const closed = Math.atan2(yOut - yIn, Math.abs(outerX - hingeX))
    const doorLen = Math.hypot(outerX - hingeX, yOut - yIn)
    const door = new THREE.Group()
    door.position.set(hingeX, yIn - 0.03, z)
    const panel = new THREE.Mesh(new THREE.BoxGeometry(doorLen, 0.06, 4.6), m.navy)
    panel.position.x = (side * doorLen) / 2
    panel.castShadow = true
    door.add(panel)
    this.gearRoot.add(door)
    this.doors.push({
      door,
      set: (open) => {
        door.rotation.z = side * (closed - open * 100 * DEG)
      },
    })
  }

  private buildNoseGear(
    groundY: number,
    z: number,
    contact: number,
    topY: number,
    m: { strutMat: THREE.Material; chrome: THREE.Material; tyre: THREE.Material; hub: THREE.Material; body: THREE.Material; dark: THREE.Material },
    R: number,
    noseZ: number,
    noseLen: number,
  ) {
    const wheelR = 0.6
    const legLen = topY - (groundY + wheelR)
    const leg = new THREE.Group()
    leg.position.set(0, topY, z)
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, legLen * 0.6, 12), m.strutMat)
    upper.position.y = -legLen * 0.3
    leg.add(upper)
    const drag = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, legLen * 0.7, 8), m.strutMat)
    drag.position.set(0, -legLen * 0.3, 0.7)
    drag.rotation.x = -0.45
    leg.add(drag)
    const taxi = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff4d8 }))
    taxi.position.set(0, -legLen * 0.55, -0.3)
    leg.add(taxi)
    const slider = new THREE.Group()
    slider.position.y = -legLen
    const piston = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, legLen * 0.5, 12), m.chrome)
    piston.position.y = legLen * 0.25
    slider.add(piston)
    const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.1, 8), m.strutMat)
    axle.rotation.z = Math.PI / 2
    slider.add(axle)
    for (const sx of [-0.4, 0.4]) {
      const w = this.wheel(wheelR, 0.42, m)
      w.position.x = sx
      slider.add(w)
    }
    leg.add(slider)
    leg.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = true
    })
    this.gearRoot.add(leg)
    // Retracts forward into the nose bay.
    this.gear.push({ leg, slider, contact, legLen, retract: (g, ext) => (g.rotation.x = (1 - ext) * 86 * DEG) })

    // Two long bay doors, hinged on their outer edges, opening downward.
    const dz = z - noseZ
    const u = 1 - dz / noseLen
    const r = dz < noseLen ? R * Math.pow(Math.max(0, 1 - u * u), 0.52) : R
    for (const side of [1, -1] as const) {
      const hingeX = side * 0.78
      const hy = -Math.sqrt(Math.max(0, r * r - 0.78 * 0.78)) - (R - r) * 0.28
      const door = new THREE.Group()
      door.position.set(hingeX, hy - 0.02, z - 1.3)
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.05, 4.4), m.body)
      panel.position.x = -side * 0.4
      panel.castShadow = true
      door.add(panel)
      this.gearRoot.add(door)
      this.doors.push({
        door,
        set: (open) => {
          door.rotation.z = side * open * 95 * DEG
        },
      })
    }
  }

  // ───────────────────────────────────────────── public

  private shadowOn = true
  /** The aircraft's shadow only reads well near the ground; higher up it smears across the fields. */
  setCastShadow(on: boolean) {
    if (on === this.shadowOn) return
    this.shadowOn = on
    this.group.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = on
    })
  }

  /** Hide the exterior in cockpit view. */
  setExteriorVisible(v: boolean) {
    this.group.visible = v
  }

  update(time: number, a: AnimState) {
    const dt = Math.min(Math.max(time - this.lastTime, 0), 0.1)
    this.lastTime = time

    // Gear sequence (same in both directions): doors open → gear moves → doors close.
    const p = a.gearPos
    const ext = smoothstep(0.2, 0.85, p)
    const doorOpen = p < 0.2 ? smoothstep(0, 0.2, p) : p > 0.85 ? 1 - smoothstep(0.85, 1, p) : 1
    for (const g of this.gear) {
      g.retract(g.leg, ext)
      g.leg.visible = ext > 0.001
      const pen = ext > 0.999 ? Math.min(a.contactPen[g.contact] ?? 0, 0.6) : 0
      g.slider.position.y = -g.legLen + pen
    }
    for (const dr of this.doors) dr.set(doorOpen)

    // Flaps (Fowler: slide aft, then rotate down) and spoilers.
    const fp = a.flapPos ?? 0
    const i0 = Math.floor(fp)
    const flapDeg = lerp(this.flapDegs[i0] ?? 0, this.flapDegs[Math.min(i0 + 1, this.flapDegs.length - 1)] ?? 0, fp - i0)
    const spoilerDeg = (a.spoilerPos ?? 0) * 50
    for (const h of this.hinged) {
      if (h.kind === 'flap') {
        h.inner.visible = flapDeg > 0.2
        const tr = h.travel * Math.min(1, flapDeg / 15)
        h.inner.position.set(0, -tr * 0.25, tr)
        h.inner.rotation.x = flapDeg * DEG
      } else {
        h.inner.rotation.x = -spoilerDeg * DEG
      }
    }

    // Engines: fan spin with N1, reverser sleeve slides aft.
    const n = a.engN ?? []
    const n1 = n.length ? n.reduce((x, y) => x + y, 0) / n.length : 0
    this.fanAngle += dt * (2 + n1 * 30)
    for (const f of this.fans) f.rotation.z = this.fanAngle
    const rev = a.revPos ?? 0
    for (const sl of this.sleeves) {
      sl.mesh.position.z = rev * 1.3
      sl.cascade.visible = rev > 0.05
    }

    const beacon = time % 1.2 < 0.12
    for (const b of this.beacons) b.visible = beacon
    const strobe = time % 1.4 < 0.06 || (time % 1.4 > 0.18 && time % 1.4 < 0.24)
    for (const s of this.strobes) s.visible = strobe
  }
}

let spinnerTex: THREE.CanvasTexture | null = null
/** Dark spinner with the white spiral that shows the fan turning. */
function spinnerTexture() {
  if (spinnerTex) return spinnerTex
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const g = c.getContext('2d')!
  g.fillStyle = '#2a2e33'
  g.fillRect(0, 0, 128, 128)
  g.strokeStyle = '#f2f2f2'
  g.lineWidth = 9
  g.beginPath()
  g.moveTo(0, 128)
  g.lineTo(128, 0)
  g.stroke()
  spinnerTex = new THREE.CanvasTexture(c)
  spinnerTex.colorSpace = THREE.SRGBColorSpace
  spinnerTex.wrapS = THREE.RepeatWrapping
  return spinnerTex
}
