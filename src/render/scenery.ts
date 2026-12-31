import * as THREE from 'three'

/**
 * Countryside around the airport: villages, towns and a city skyline, woods and tree lines,
 * lakes, distant hills and flocks of birds. Everything is seeded, so it looks the same every flight.
 */

export interface Town {
  x: number
  z: number
  r: number
  rot: number
  kind: 'village' | 'town' | 'city'
}
export interface Blob {
  x: number
  z: number
  rx: number
  rz: number
  rot: number
}
export interface Layout {
  towns: Town[]
  woods: Blob[]
  lakes: Blob[]
}

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** True where scenery may go: keeps the airfield and the runway approach light strip clear. */
function freeAt(L: number, x: number, z: number, margin = 0) {
  if (Math.abs(x) < 520 + margin && z > -L - 900 - margin && z < 1100 + margin) return false
  if (Math.abs(x) < 60 + margin && z > 0 && z < 1500) return false
  if (Math.abs(z - 1300) < 12 + margin) return false // road under the approach
  return true
}
/** Tall buildings stay well away from the approach and runway. */
function tallOk(L: number, x: number, z: number) {
  return Math.abs(x) > 1400 || z < -L - 3500 || z > 9000
}

export function makeLayout(L: number): Layout {
  const r = rng(2024)
  const towns: Town[] = [
    { x: -700, z: 2000, r: 380, rot: 0.1, kind: 'village' }, // right under the approach, off to the side
    { x: 950, z: 3700, r: 460, rot: -0.3, kind: 'village' },
    { x: -2700, z: -900, r: 850, rot: 0.25, kind: 'town' },
    { x: 2500, z: -L - 1900, r: 750, rot: -0.15, kind: 'town' },
    { x: 2600, z: -L - 8500, r: 2300, rot: 0.05, kind: 'city' }, // skyline ahead, beyond the runway
    { x: -7500, z: -L - 4500, r: 1500, rot: -0.4, kind: 'city' },
  ]
  let guard = 0
  while (towns.length < 22 && guard++ < 500) {
    const a = r() * Math.PI * 2
    const d = 2500 + r() * 12000
    const t: Town = { x: Math.cos(a) * d, z: Math.sin(a) * d - L / 2, r: 280 + r() * 450, rot: r() * Math.PI, kind: r() < 0.25 ? 'town' : 'village' }
    if (!freeAt(L, t.x, t.z, t.r + 200)) continue
    if (towns.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < o.r + t.r + 600)) continue
    towns.push(t)
  }
  const lakes: Blob[] = [
    { x: -1900, z: 4300, rx: 620, rz: 300, rot: 0.4 },
    { x: 3600, z: -1300, rx: 520, rz: 360, rot: -0.2 },
    { x: -4200, z: -L - 1200, rx: 900, rz: 420, rot: 1.1 },
  ]
  const woods: Blob[] = []
  guard = 0
  while (woods.length < 90 && guard++ < 3000) {
    const d = 800 + Math.pow(r(), 0.8) * 13000
    const a = r() * Math.PI * 2
    const w: Blob = { x: Math.cos(a) * d, z: Math.sin(a) * d - L / 2, rx: 120 + r() * 520, rz: 80 + r() * 300, rot: r() * Math.PI }
    const m = Math.max(w.rx, w.rz)
    if (!freeAt(L, w.x, w.z, m)) continue
    if (towns.some((o) => Math.hypot(o.x - w.x, o.z - w.z) < o.r + m + 80)) continue
    if (lakes.some((o) => Math.hypot(o.x - w.x, o.z - w.z) < Math.max(o.rx, o.rz) + m + 60)) continue
    woods.push(w)
  }
  return { towns, woods, lakes }
}

// ─────────────────────────────────────────────────────────── textures

function facadeTexture(kind: 'apartment' | 'office', glow: boolean) {
  const S = 256
  const c = document.createElement('canvas')
  c.width = c.height = S
  const g = c.getContext('2d')!
  const r = rng(kind === 'office' ? 11 : 12)
  g.fillStyle = glow ? '#000' : '#ffffff'
  g.fillRect(0, 0, S, S)
  const cols = 4
  const rows = 4
  const cw = S / cols
  const rh = S / rows
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const lit = r() < 0.45
      if (kind === 'office') {
        // continuous glass bands with thin mullions
        const x = i * cw + 2
        const y = j * rh + rh * 0.18
        if (glow) g.fillStyle = lit ? `rgb(${200 + r() * 55},${190 + r() * 50},${150 + r() * 60})` : '#000'
        else {
          const v = 60 + r() * 50
          g.fillStyle = `rgb(${v * 0.75},${v * 0.95},${v * 1.25})`
        }
        g.fillRect(x, y, cw - 4, rh * 0.74)
        if (!glow) {
          g.fillStyle = 'rgba(255,255,255,0.12)'
          g.fillRect(x, y, (cw - 4) * 0.35, rh * 0.74)
        }
      } else {
        const x = i * cw + cw * 0.22
        const y = j * rh + rh * 0.25
        if (glow) g.fillStyle = lit ? '#ffcf86' : '#000'
        else g.fillStyle = r() < 0.5 ? '#3a4656' : '#2c3644'
        g.fillRect(x, y, cw * 0.56, rh * 0.5)
        if (!glow) {
          g.fillStyle = 'rgba(0,0,0,0.25)'
          g.fillRect(x - 3, y + rh * 0.5, cw * 0.56 + 6, 4) // sill
        }
      }
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** Box material whose facade texture repeats per metre of the instance's size (not stretched). */
function facadeMaterial(kind: 'apartment' | 'office', night: boolean, cellW: number, cellH: number) {
  const m = new THREE.MeshLambertMaterial({
    map: facadeTexture(kind, false),
    emissive: 0xffffff,
    emissiveMap: facadeTexture(kind, true),
    emissiveIntensity: night ? 1 : 0,
  })
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace(
      '#include <uv_vertex>',
      `#include <uv_vertex>
      {
        vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
        float span = abs(normal.x) > 0.5 ? sc.z : sc.x;
        vec2 fuv = uv * vec2(floor(span / ${cellW.toFixed(2)} + 0.5), max(1.0, floor(sc.y / ${cellH.toFixed(2)} + 0.5)));
        #ifdef USE_MAP
        vMapUv = fuv;
        #endif
        #ifdef USE_EMISSIVEMAP
        vEmissiveMapUv = fuv;
        #endif
      }`,
    )
  }
  m.customProgramCacheKey = () => `facade-${kind}`
  return m
}

// ─────────────────────────────────────────────────────────── birds

interface Flock {
  c: THREE.Vector3
  radius: number
  speed: number
  n: number
  phase: number
}

class Birds {
  readonly group = new THREE.Group()
  private wingL: THREE.InstancedMesh
  private wingR: THREE.InstancedMesh
  private body: THREE.InstancedMesh
  private flocks: Flock[]
  private total: number
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private qf = new THREE.Quaternion()
  private e = new THREE.Euler()
  private p = new THREE.Vector3()
  private s = new THREE.Vector3(1, 1, 1)
  private zAxis = new THREE.Vector3(0, 0, 1)

  constructor(L: number, mobile: boolean) {
    const r = rng(77)
    // Flocks circle beside the approach and the runway: close enough to fly past, never in the way.
    const gp = (z: number) => (z + 300) * Math.tan((3 * Math.PI) / 180) // glide-path height
    const spots: [number, number, number][] = [
      [-260, gp(1500) + 15, 1500],
      [300, gp(2500) + 10, 2500],
      [-330, gp(700) + 20, 700],
      [380, 30, -L * 0.3],
      [-420, gp(3600), 3600],
      [520, 60, -L - 500],
    ]
    this.flocks = spots.slice(0, mobile ? 4 : 6).map(([x, y, z]) => ({
      c: new THREE.Vector3(x, y, z),
      radius: 90 + r() * 80,
      speed: (0.12 + r() * 0.1) * (r() < 0.5 ? 1 : -1),
      n: 8 + Math.floor(r() * 9),
      phase: r() * 10,
    }))
    this.total = this.flocks.reduce((a, f) => a + f.n, 0)
    // One wing: a swept triangle from the body (x = 0) out to the tip (x = 1).
    const wing = new THREE.BufferGeometry()
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.18, 1, 0, 0.12, 0, 0, 0.22, 0.45, 0, -0.02, 1, 0, 0.12, 0, 0, -0.18], 3))
    wing.computeVertexNormals()
    const wingR = wing.clone()
    wingR.scale(-1, 1, 1)
    const mat = new THREE.MeshBasicMaterial({ color: 0x2c2f34, side: THREE.DoubleSide })
    this.wingL = new THREE.InstancedMesh(wing, mat, this.total)
    this.wingR = new THREE.InstancedMesh(wingR, mat, this.total)
    const bodyGeo = new THREE.ConeGeometry(0.1, 0.8, 5)
    bodyGeo.rotateX(-Math.PI / 2)
    this.body = new THREE.InstancedMesh(bodyGeo, mat, this.total)
    for (const im of [this.wingL, this.wingR, this.body]) {
      im.frustumCulled = false
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      this.group.add(im)
    }
    this.update(0)
  }

  update(time: number) {
    let k = 0
    for (const f of this.flocks) {
      for (let i = 0; i < f.n; i++, k++) {
        const t = time + f.phase
        const a = t * f.speed + i * 0.055 + Math.sin(i * 4.1) * 0.03
        const rr = f.radius + Math.sin(i * 2.3) * 12
        this.p.set(f.c.x + Math.cos(a) * rr, f.c.y + Math.sin(t * 0.6 + i * 1.7) * 3 + Math.sin(i * 3.7) * 6, f.c.z + Math.sin(a) * rr)
        const sg = Math.sign(f.speed)
        const heading = Math.atan2(Math.sin(a) * sg, -Math.cos(a) * sg) // nose along the circle
        this.e.set(0, heading, Math.sign(f.speed) * 0.35)
        this.q.setFromEuler(this.e)
        const size = 2.4 + (i % 4) * 0.3 // oversized gulls so they read at a distance
        this.s.setScalar(size)
        // Flap, with short glides.
        const cyc = (t * 1.3 + i * 0.77) % 4
        const flap = cyc < 2.6 ? Math.sin(t * 9 + i) * 0.55 : 0.12
        this.m.compose(this.p, this.q, this.s)
        this.body.setMatrixAt(k, this.m)
        this.qf.setFromAxisAngle(this.zAxis, flap)
        this.m.compose(this.p, this.q.clone().multiply(this.qf), this.s)
        this.wingL.setMatrixAt(k, this.m)
        this.qf.setFromAxisAngle(this.zAxis, -flap)
        this.m.compose(this.p, this.q.clone().multiply(this.qf), this.s)
        this.wingR.setMatrixAt(k, this.m)
      }
    }
    this.wingL.instanceMatrix.needsUpdate = true
    this.wingR.instanceMatrix.needsUpdate = true
    this.body.instanceMatrix.needsUpdate = true
  }
}

// ─────────────────────────────────────────────────────────── scenery

export class Scenery {
  readonly group = new THREE.Group()
  private birds: Birds | null = null

  constructor(layout: Layout, L: number, opts: { mobile: boolean; night: boolean; birds: boolean; horizon: number }) {
    const { mobile, night } = opts
    this.addHills(opts.horizon, night)
    this.addLakes(layout)
    this.addBuildings(layout, L, mobile, night)
    this.addTrees(layout, L, mobile)
    if (opts.birds) {
      this.birds = new Birds(L, mobile)
      this.group.add(this.birds.group)
    }
  }

  update(time: number) {
    this.birds?.update(time)
  }

  private addHills(horizon: number, night: boolean) {
    const seg = 180
    const radii = [14000, 18500, 23000, 28500]
    const heights = [0, 0.55, 1, 0.35]
    const pos: number[] = []
    const col: number[] = []
    const low = new THREE.Color(night ? 0x0e120e : 0x55663f)
    const high = new THREE.Color(night ? 0x141820 : 0x6f7a7e).lerp(new THREE.Color(horizon), 0.25)
    const H = (a: number) =>
      Math.max(0, 380 + 330 * Math.sin(a * 3 + 1) + 220 * Math.sin(a * 7 + 2.3) + 140 * Math.sin(a * 13 + 0.7) + 90 * Math.sin(a * 23))
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2
      const h = H(a)
      for (let j = 0; j < radii.length; j++) {
        const y = h * heights[j]
        pos.push(Math.cos(a) * radii[j], y - 5, Math.sin(a) * radii[j])
        const cc = low.clone().lerp(high, Math.min(1, y / 700))
        col.push(cc.r, cc.g, cc.b)
      }
    }
    const idx: number[] = []
    const R = radii.length
    for (let i = 0; i < seg; i++) {
      for (let j = 0; j < R - 1; j++) {
        const a = i * R + j
        const b = (i + 1) * R + j
        idx.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    g.setIndex(idx)
    g.computeVertexNormals()
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }))
    this.group.add(m)
  }

  private addLakes(layout: Layout) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x3d5f78, roughness: 0.08, metalness: 0.4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })
    for (const l of layout.lakes) {
      const g = new THREE.CircleGeometry(1, 40)
      const p = g.getAttribute('position') as THREE.BufferAttribute
      for (let i = 1; i < p.count; i++) {
        const a = Math.atan2(p.getY(i), p.getX(i))
        const w = 1 + 0.12 * Math.sin(a * 3 + l.x) + 0.08 * Math.sin(a * 5 + l.z)
        p.setXY(i, p.getX(i) * w, p.getY(i) * w)
      }
      const m = new THREE.Mesh(g, mat)
      m.rotation.set(-Math.PI / 2, 0, l.rot)
      m.scale.set(l.rx, l.rz, 1)
      m.position.set(l.x, 0.15, l.z)
      m.receiveShadow = true
      this.group.add(m)
    }
  }

  private addBuildings(layout: Layout, L: number, mobile: boolean, night: boolean) {
    const r = rng(5)
    const houseBudget = mobile ? 1800 : 4200
    const blockBudget = mobile ? 500 : 1100
    type H = { x: number; z: number; w: number; d: number; h: number; rot: number }
    const houses: H[] = []
    const apts: H[] = []
    const offices: H[] = []

    // Candidate houses on a street grid in every settlement.
    const cand: { t: Town; x: number; z: number; core: number }[] = []
    for (const t of layout.towns) {
      const sp = 34
      const n = Math.ceil(t.r / sp)
      const cs = Math.cos(t.rot)
      const sn = Math.sin(t.rot)
      for (let i = -n; i <= n; i++) {
        if (i % 4 === 0) continue // main streets
        for (let j = -n; j <= n; j++) {
          if (j % 6 === 0) continue
          const lx = i * sp + (r() - 0.5) * 8
          const lz = j * sp + (r() - 0.5) * 8
          const d = Math.hypot(lx, lz) / t.r
          if (d > 1 - r() * 0.25) continue
          const x = t.x + lx * cs - lz * sn
          const z = t.z + lx * sn + lz * cs
          if (!freeAt(L, x, z, 20)) continue
          cand.push({ t, x, z, core: d })
        }
      }
    }
    // Shuffle so the budget thins every settlement evenly.
    for (let i = cand.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1))
      ;[cand[i], cand[j]] = [cand[j], cand[i]]
    }
    for (const c of cand) {
      const { t } = c
      const tall = tallOk(L, c.x, c.z)
      if (t.kind === 'city' && c.core < 0.38 && tall && offices.length < blockBudget * 0.45) {
        const h = 40 + Math.pow(1 - c.core / 0.38, 1.6) * 150 * (0.5 + r() * 0.7)
        const w = 22 + r() * 18
        offices.push({ x: c.x, z: c.z, w, d: w * (0.7 + r() * 0.5), h, rot: t.rot })
      } else if ((t.kind === 'city' && c.core < 0.8) || (t.kind === 'town' && c.core < 0.42)) {
        if (apts.length >= blockBudget * 0.55 || r() < 0.35) continue
        const h = (t.kind === 'city' ? 12 : 9) + r() * (t.kind === 'city' ? 30 : 14) * (tall ? 1 : 0.4)
        apts.push({ x: c.x, z: c.z, w: 18 + r() * 12, d: 14 + r() * 10, h, rot: t.rot + (r() < 0.5 ? 0 : Math.PI / 2) })
      } else {
        if (houses.length >= houseBudget || r() < 0.2) continue
        houses.push({ x: c.x, z: c.z, w: 9 + r() * 6, d: 7 + r() * 5, h: 5 + r() * 2.5, rot: t.rot + (r() < 0.5 ? 0 : Math.PI / 2) })
      }
    }

    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    const v = new THREE.Vector3()
    const s = new THREE.Vector3()
    const col = new THREE.Color()

    // Houses: walls + gable roofs.
    const wallGeo = new THREE.BoxGeometry(1, 1, 1)
    wallGeo.translate(0, 0.5, 0)
    const roofGeo = new THREE.CylinderGeometry(1, 1, 1, 3)
    roofGeo.rotateX(-Math.PI / 2) // ridge on top, runs along z
    roofGeo.scale(1 / Math.sqrt(3), 1 / 1.5, 1)
    roofGeo.translate(0, 1 / 3, 0)
    const walls = new THREE.InstancedMesh(wallGeo, new THREE.MeshLambertMaterial({ emissive: night ? 0x22180a : 0x000000 }), houses.length)
    const roofs = new THREE.InstancedMesh(roofGeo, new THREE.MeshLambertMaterial({ flatShading: true }), houses.length)
    const wallCols = [0xf2ede2, 0xe9e1cf, 0xf5f1e8, 0xe8d9c4, 0xdfe3e6, 0xf0e2d0, 0xd9cdb8]
    const roofCols = [0xa4472f, 0x8e3b28, 0xb35a3a, 0x5c5f66, 0x4b4e55, 0x7a4a33, 0x9c4a35]
    houses.forEach((h, i) => {
      q.setFromAxisAngle(up, h.rot)
      m.compose(v.set(h.x, 0, h.z), q, s.set(h.w, h.h, h.d))
      walls.setMatrixAt(i, m)
      walls.setColorAt(i, col.setHex(wallCols[Math.floor(r() * wallCols.length)]))
      m.compose(v.set(h.x, h.h, h.z), q, s.set(h.w * 1.12, 3 + h.w * 0.22, h.d * 1.08))
      roofs.setMatrixAt(i, m)
      roofs.setColorAt(i, col.setHex(roofCols[Math.floor(r() * roofCols.length)]))
    })
    for (const im of [walls, roofs]) {
      im.receiveShadow = true
      this.group.add(im)
    }

    // Apartment and office blocks: facade-textured boxes with flat roofs.
    const roofMat = new THREE.MeshLambertMaterial({ color: 0x6b6e72 })
    const blocks = (list: H[], kind: 'apartment' | 'office', cols: number[]) => {
      if (!list.length) return
      const face = facadeMaterial(kind, night, kind === 'office' ? 12 : 14, kind === 'office' ? 14.4 : 12)
      const mats = [face, face, roofMat, roofMat, face, face]
      const im = new THREE.InstancedMesh(wallGeo, mats, list.length)
      list.forEach((b, i) => {
        q.setFromAxisAngle(up, b.rot)
        m.compose(v.set(b.x, 0, b.z), q, s.set(b.w, b.h, b.d))
        im.setMatrixAt(i, m)
        im.setColorAt(i, col.setHex(cols[Math.floor(r() * cols.length)]))
      })
      im.receiveShadow = true
      this.group.add(im)
    }
    blocks(apts, 'apartment', [0xf3efe6, 0xe6ddcc, 0xd8dde2, 0xefe2cf, 0xc9ced4, 0xe2c9b0])
    blocks(offices, 'office', [0xc9d6e2, 0xb3c4d4, 0xdfe6ec, 0x9fb3c6, 0xd6d0c4, 0xaec6c9])
  }

  private addTrees(layout: Layout, L: number, mobile: boolean) {
    const r = rng(9)
    const budget = mobile ? 3500 : 9000
    type T = { x: number; z: number; s: number; conifer: boolean }
    const trees: T[] = []
    const push = (x: number, z: number, conifer: boolean) => {
      if (trees.length < budget && freeAt(L, x, z, 10)) trees.push({ x, z, s: 1.0 + r() * 0.75, conifer })
    }

    // Tree lines along field edges close to the airport (what you see most on short final).
    const lineBudget = Math.floor(budget * 0.35)
    while (trees.length < lineBudget) {
      const x0 = (r() - 0.5) * 6000
      const z0 = -L - 2500 + r() * (L + 8500)
      const a = r() < 0.5 ? 0 : Math.PI / 2
      const len = 150 + r() * 500
      const n = Math.floor(len / 11)
      for (let k = 0; k < n; k++) push(x0 + Math.cos(a) * k * 11 + (r() - 0.5) * 3, z0 + Math.sin(a) * k * 11 + (r() - 0.5) * 3, r() < 0.15)
    }
    // Trees in gardens and parks.
    for (const t of layout.towns) {
      const n = Math.floor((t.r / 30) * (mobile ? 0.6 : 1.2))
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2
        const d = Math.sqrt(r()) * t.r
        push(t.x + Math.cos(a) * d, t.z + Math.sin(a) * d, r() < 0.2)
      }
    }
    // Woods: nearer woods get denser so the budget goes where you can see it.
    const weights = layout.woods.map((w) => (w.rx * w.rz) / Math.pow(1 + Math.hypot(w.x, w.z + L / 2) / 3500, 2))
    const wsum = weights.reduce((a, b) => a + b, 0)
    const remaining = budget - trees.length
    layout.woods.forEach((w, i) => {
      const n = Math.floor((weights[i] / wsum) * remaining)
      const conRatio = r() < 0.35 ? 0.75 : 0.2
      const cs = Math.cos(w.rot)
      const sn = Math.sin(w.rot)
      for (let k = 0; k < n; k++) {
        const a = r() * Math.PI * 2
        const d = Math.sqrt(r())
        const lx = Math.cos(a) * d * w.rx
        const lz = Math.sin(a) * d * w.rz
        push(w.x + lx * cs - lz * sn, w.z + lx * sn + lz * cs, r() < conRatio)
      }
    })

    const dec = trees.filter((t) => !t.conifer)
    const con = trees.filter((t) => t.conifer)
    const crownGeo = new THREE.IcosahedronGeometry(1, mobile ? 0 : 1)
    const coneGeo = new THREE.ConeGeometry(1, 1, 7)
    coneGeo.translate(0, 0.5, 0)
    const trunkGeo = new THREE.CylinderGeometry(0.5, 0.65, 1, 5)
    trunkGeo.translate(0, 0.5, 0)
    const leaf = new THREE.MeshLambertMaterial({ flatShading: true })
    const crowns = new THREE.InstancedMesh(crownGeo, leaf, dec.length)
    const cones = new THREE.InstancedMesh(coneGeo, leaf, con.length)
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x5a4632 }), trees.length)
    const m = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    const v = new THREE.Vector3()
    const sc = new THREE.Vector3()
    const col = new THREE.Color()
    let ti = 0
    dec.forEach((t, i) => {
      const cw = 3.2 * t.s * (0.85 + r() * 0.3)
      const ch = 3.6 * t.s * (0.85 + r() * 0.35)
      const trunkH = 2.6 * t.s
      q.setFromAxisAngle(up, r() * 6.28)
      m.compose(v.set(t.x, trunkH + ch * 0.8, t.z), q, sc.set(cw, ch, cw))
      crowns.setMatrixAt(i, m)
      const autumn = r() < 0.1
      col.setHSL(autumn ? 0.07 + r() * 0.06 : 0.2 + r() * 0.09, autumn ? 0.6 : 0.38 + r() * 0.2, autumn ? 0.36 : 0.2 + r() * 0.1, THREE.SRGBColorSpace)
      crowns.setColorAt(i, col)
      m.compose(v.set(t.x, 0, t.z), q, sc.set(0.7 * t.s, trunkH + ch * 0.3, 0.7 * t.s))
      trunks.setMatrixAt(ti++, m)
    })
    con.forEach((t, i) => {
      const h = 14 * t.s * (0.8 + r() * 0.5)
      const w = 3 * t.s
      q.setFromAxisAngle(up, r() * 6.28)
      m.compose(v.set(t.x, 1.6 * t.s, t.z), q, sc.set(w, h, w))
      cones.setMatrixAt(i, m)
      cones.setColorAt(i, col.setHSL(0.3 + r() * 0.06, 0.32 + r() * 0.12, 0.14 + r() * 0.06, THREE.SRGBColorSpace))
      m.compose(v.set(t.x, 0, t.z), q, sc.set(0.6 * t.s, 2 * t.s, 0.6 * t.s))
      trunks.setMatrixAt(ti++, m)
    })
    for (const im of [crowns, cones, trunks]) {
      im.receiveShadow = true
      this.group.add(im)
    }
  }
}
