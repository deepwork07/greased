import * as THREE from 'three'

/**
 * Small things that make the airport feel alive: tyre marks, taxiway exits with yellow lines,
 * a windsock that follows the wind, apron vehicles and a road with traffic under the approach.
 */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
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

const flatMat = (color: number, offset = -1) =>
  new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset * 2 })

/** Dark rubber streaks where wheels touch down (canvas: x across the runway, y along it). */
function skidTexture() {
  const [c, g] = canvas(256, 1024)
  const r = rng(31)
  g.clearRect(0, 0, 256, 1024)
  // Main-gear tracks ±5.5 m and nose wheel on a 30 m wide strip → 8.5 px per metre across.
  const tracks = [-5.5, 0, 5.5].map((m) => 128 + m * 8.5)
  for (let i = 0; i < 900; i++) {
    const tx = tracks[Math.floor(r() * 3)] + (r() - 0.5) * 34
    // Heaviest 250–550 m past the threshold (canvas rows 0 = far end, 1024 = near end).
    const along = Math.pow(r(), 0.7)
    const y = 1024 - (0.1 + along * 0.85) * 1024
    const len = 20 + r() * 120
    const a = (0.05 + r() * 0.18) * (1 - Math.abs(along - 0.4) * 1.1)
    if (a <= 0) continue
    g.strokeStyle = `rgba(18,18,18,${a})`
    g.lineWidth = 1 + r() * 4
    g.beginPath()
    g.moveTo(tx, y)
    g.lineTo(tx + (r() - 0.5) * 4, y - len)
    g.stroke()
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

function sockTexture() {
  const [c, g] = canvas(16, 128)
  for (let i = 0; i < 5; i++) {
    g.fillStyle = i % 2 ? '#f4f4f4' : '#ff6a1a'
    g.fillRect(0, (i * 128) / 5, 16, 128 / 5 + 1)
  }
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function roadTexture() {
  const [c, g] = canvas(64, 128)
  g.fillStyle = '#4a4c4f'
  g.fillRect(0, 0, 64, 128)
  g.fillStyle = '#e8e8e0'
  g.fillRect(3, 0, 2, 128)
  g.fillRect(59, 0, 2, 128)
  g.fillRect(31, 0, 2, 64) // dashed centre line
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

interface Car {
  lane: number
  x: number
  speed: number
}

export class AirportDetails {
  readonly group = new THREE.Group()
  private sock: THREE.Group
  private sockMesh: THREE.Mesh
  private cars: THREE.InstancedMesh
  private carState: Car[] = []
  private roadZ = 1300
  private roadHalf = 9000
  private m = new THREE.Matrix4()
  private q = new THREE.Quaternion()
  private v = new THREE.Vector3()
  private s = new THREE.Vector3(1, 1, 1)
  private wind = new THREE.Vector3()
  private flutter = 0

  constructor(L: number, W: number, opts: { night: boolean; mobile: boolean }) {
    const r = rng(41)

    // ── Rubber deposits in both touchdown zones
    const skid = skidTexture()
    const skidMat = new THREE.MeshLambertMaterial({
      map: skid,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -8,
    })
    for (const end of [0, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(30, Math.min(900, L * 0.35)), skidMat)
      m.rotation.x = -Math.PI / 2
      const len = Math.min(900, L * 0.35)
      if (end === 0) m.position.set(0, 0.07, -len / 2 - 60)
      else {
        m.position.set(0, 0.07, -L + len / 2 + 60)
        m.rotation.z = Math.PI
      }
      m.receiveShadow = true
      this.group.add(m)
    }

    // ── Taxiway exits (angled high-speed exits + end connectors) with yellow centre lines
    const twyMat = flatMat(0x55585b, -1)
    const yellow = flatMat(0xf2c230, -3)
    const twyX = 190
    const strip = (x0: number, z0: number, x1: number, z1: number, width: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0)
      const pave = new THREE.Mesh(new THREE.PlaneGeometry(width, len), twyMat)
      pave.rotation.set(-Math.PI / 2, 0, Math.atan2(x1 - x0, z1 - z0))
      pave.position.set((x0 + x1) / 2, 0.025, (z0 + z1) / 2)
      pave.receiveShadow = true
      this.group.add(pave)
      const line = new THREE.Mesh(new THREE.PlaneGeometry(0.45, len), yellow)
      line.rotation.copy(pave.rotation)
      line.position.set((x0 + x1) / 2, 0.05, (z0 + z1) / 2)
      this.group.add(line)
    }
    const edge = W / 2
    strip(edge, -L + 10, twyX, -L + 10, 23) // far end connector
    strip(edge, 10, twyX, 10, 23) // threshold connector
    for (const f of [0.42, 0.62]) {
      if (L < 2500 && f > 0.5) continue
      const z0 = -L * f
      strip(edge - 4, z0, twyX, z0 - (twyX - edge) / Math.tan((30 * Math.PI) / 180), 23)
    }
    // Yellow centre line on the parallel taxiway + holding-point bars
    const tline = new THREE.Mesh(new THREE.PlaneGeometry(0.45, L), yellow)
    tline.rotation.x = -Math.PI / 2
    tline.position.set(twyX, 0.05, -L / 2)
    this.group.add(tline)
    for (const z of [10, -L + 10]) {
      for (let k = 0; k < 4; k++) {
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 23), yellow)
        bar.rotation.x = -Math.PI / 2
        bar.position.set(edge + 60 + k * 0.9, 0.05, z)
        this.group.add(bar)
      }
    }

    // ── Windsock beside the touchdown zone
    this.sock = new THREE.Group()
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 8, 8), new THREE.MeshLambertMaterial({ color: 0xdddddd }))
    pole.position.set(-55, 4, -260)
    this.group.add(pole)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.75, 0.06, 6, 16), new THREE.MeshLambertMaterial({ color: 0xcccccc }))
    this.sock.position.set(-55, 7.8, -260)
    this.sock.rotation.order = 'YXZ'
    const sockGeo = new THREE.CylinderGeometry(0.75, 0.32, 5.5, 14, 1, true)
    sockGeo.rotateX(-Math.PI / 2) // axis along z, wide end at the pole
    sockGeo.translate(0, 0, 2.75)
    this.sockMesh = new THREE.Mesh(sockGeo, new THREE.MeshLambertMaterial({ map: sockTexture(), side: THREE.DoubleSide }))
    this.sock.add(this.sockMesh, ring)
    this.group.add(this.sock)

    // ── Road with traffic crossing under the approach
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(14, this.roadHalf * 2),
      new THREE.MeshLambertMaterial({ map: roadTexture(), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    )
    ;(road.material as THREE.MeshLambertMaterial).map!.repeat.set(1, (this.roadHalf * 2) / 24)
    road.rotation.set(-Math.PI / 2, 0, Math.PI / 2)
    road.position.set(0, 0.06, this.roadZ)
    road.receiveShadow = true
    this.group.add(road)
    const nCars = opts.mobile ? 40 : 90
    const carGeo = new THREE.BoxGeometry(4.4, 1.5, 1.9)
    carGeo.translate(0, 0.75, 0)
    this.cars = new THREE.InstancedMesh(carGeo, new THREE.MeshLambertMaterial({ emissive: opts.night ? 0x2a2a2a : 0x000000 }), nCars)
    this.cars.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.cars.frustumCulled = false
    const col = new THREE.Color()
    const carCols = [0xf4f4f4, 0x1a1a1a, 0xb8bcc2, 0xc0392b, 0x2e5fa8, 0x7d8590, 0xe0c060, 0x2f6b45]
    for (let i = 0; i < nCars; i++) {
      const lane = i % 2
      this.carState.push({ lane, x: (r() * 2 - 1) * this.roadHalf, speed: (24 + r() * 10) * (lane ? 1 : -1) })
      this.cars.setColorAt(i, col.setHex(carCols[Math.floor(r() * carCols.length)]))
    }
    this.group.add(this.cars)
    this.update(0)
  }

  /** Wind (world m/s, the direction the air moves) for the windsock. */
  setWind(w: { x: number; y: number; z: number }) {
    this.wind.set(w.x, w.y, w.z)
  }

  update(dt: number) {
    // Windsock: points downwind, lifts with wind strength, flutters a little.
    this.flutter += dt
    const spd = Math.hypot(this.wind.x, this.wind.z)
    const yaw = Math.atan2(this.wind.x, this.wind.z)
    const lift = Math.min(spd / 8, 1)
    this.sock.rotation.y = yaw + Math.sin(this.flutter * 3.1) * 0.06 * lift
    this.sock.rotation.x = (1 - lift) * 1.25 + Math.sin(this.flutter * 7) * 0.03

    // Cars
    for (let i = 0; i < this.carState.length; i++) {
      const c = this.carState[i]
      c.x += c.speed * dt
      if (c.x > this.roadHalf) c.x -= this.roadHalf * 2
      if (c.x < -this.roadHalf) c.x += this.roadHalf * 2
      this.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), c.speed > 0 ? 0 : Math.PI)
      this.m.compose(this.v.set(c.x, 0.06, this.roadZ + (c.lane ? -3.2 : 3.2)), this.q, this.s.set(1, 1, 1))
      this.cars.setMatrixAt(i, this.m)
    }
    this.cars.instanceMatrix.needsUpdate = true
  }
}
