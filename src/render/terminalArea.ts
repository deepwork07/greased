// The terminal side of the airport, laid out neatly: concrete apron with stand markings, a modern
// glass terminal with angled jet bridges, tidy ground equipment at each stand, landside car park,
// taxiway edge markers and airfield signs.

import * as THREE from 'three'
import {
  APRON_X0,
  GATES,
  PARKED_GATES,
  PHONE_PARKED_GATES,
  STAND_NOSE_X,
  TERMINAL_DEPTH,
  TERMINAL_FRONT_X,
  TWY_W,
  TWY_X,
  gateZ,
  terminalLen,
  terminalZ,
} from '../config/airport'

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

const tex = (c: HTMLCanvasElement, aniso = 8) => {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = aniso
  return t
}

/** Light concrete slabs, one tile = 10 m × 10 m (four 5 m slabs). */
function concreteTexture(aniso: number) {
  const [c, g] = canvas(256, 256)
  const r = rng(5)
  g.fillStyle = '#bfc0bb'
  g.fillRect(0, 0, 256, 256)
  for (let sx = 0; sx < 2; sx++)
    for (let sz = 0; sz < 2; sz++) {
      const v = Math.round((r() - 0.5) * 14)
      g.fillStyle = `rgba(${v > 0 ? '255,255,255' : '0,0,0'},${Math.abs(v) / 160})`
      g.fillRect(sx * 128, sz * 128, 128, 128)
    }
  const img = g.getImageData(0, 0, 256, 256)
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 12
    img.data[i] += n
    img.data[i + 1] += n
    img.data[i + 2] += n
  }
  g.putImageData(img, 0, 0)
  g.fillStyle = 'rgba(70,72,74,0.45)'
  for (const p of [0, 128]) {
    g.fillRect(p, 0, 2, 256)
    g.fillRect(0, p, 256, 2)
  }
  const t = tex(c, aniso)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

/** Curtain wall: blue-grey glass, mullions every 2 m, a floor band at mid height. One tile = 16 m wide. */
function glassTexture(night: boolean) {
  const [c, g] = canvas(256, 128)
  const grd = g.createLinearGradient(0, 0, 0, 128)
  if (night) {
    grd.addColorStop(0, '#f0c77a')
    grd.addColorStop(1, '#a8823e')
  } else {
    grd.addColorStop(0, '#8fb2cf')
    grd.addColorStop(0.55, '#3d5f7e')
    grd.addColorStop(1, '#2a425a')
  }
  g.fillStyle = grd
  g.fillRect(0, 0, 256, 128)
  g.fillStyle = night ? '#3a3020' : '#dfe4e8'
  for (let x = 0; x < 256; x += 32) g.fillRect(x, 0, 3, 128)
  g.fillRect(0, 60, 256, 6)
  g.fillRect(0, 0, 256, 4)
  g.fillRect(0, 124, 256, 4)
  const t = tex(c)
  t.wrapS = THREE.RepeatWrapping
  return t
}

function textTexture(text: string, fg: string, bg: string, w = 256, h = 96, font = 'bold 62px system-ui, sans-serif') {
  const [c, g] = canvas(w, h)
  g.fillStyle = bg
  g.fillRect(0, 0, w, h)
  g.fillStyle = fg
  g.font = font
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(text, w / 2, h / 2 + 3)
  return tex(c)
}

/** Car park asphalt with white bay lines; one tile = 24 m (x) × 25 m (z). */
function carParkTexture() {
  const [c, g] = canvas(256, 256)
  g.fillStyle = '#4c4f52'
  g.fillRect(0, 0, 256, 256)
  g.fillStyle = 'rgba(240,240,235,0.85)'
  // Two rows of bays (5 m deep) facing a 6 m aisle; bays 2.5 m wide.
  const px = 256 / 24
  g.fillRect(0, 0, 2, 256)
  for (let z = 0; z < 25; z += 2.5) {
    g.fillRect(0, (z / 25) * 256, 5 * px, 2)
    g.fillRect(19 * px, (z / 25) * 256, 5 * px, 2)
  }
  const t = tex(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

const flat = (color: number, offset: number, map?: THREE.Texture) =>
  new THREE.MeshLambertMaterial({ color, map, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset * 2 })

export interface NightLight {
  x: number
  y: number
  z: number
  color: number
}

export class TerminalArea {
  readonly group = new THREE.Group()
  /** Point lights for the night light batch (apron floodlights, taxiway edges, gate signs). */
  readonly lights: NightLight[] = []

  constructor(L: number, rwyW: number, opts: { night: boolean; mobile: boolean; aniso: number }) {
    const { night, mobile } = opts
    const parked = mobile ? PHONE_PARKED_GATES : PARKED_GATES
    const r = rng(77)
    const tLen = terminalLen(L)
    const tZ = terminalZ(L)
    const g = this.group
    const add = <T extends THREE.Object3D>(o: T) => (g.add(o), o)
    const plane = (w: number, d: number, mat: THREE.Material, x: number, z: number, y = 0.04, rotY = 0) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat)
      m.rotation.set(-Math.PI / 2, 0, rotY)
      m.position.set(x, y, z)
      m.receiveShadow = true
      return add(m)
    }
    const box = (x: number, y: number, z: number, w: number, h: number, d: number, mat: THREE.Material, cast = false) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
      m.position.set(x, y, z)
      m.receiveShadow = true
      m.castShadow = cast
      return add(m)
    }

    // ── Apron: light concrete from the taxiway edge to the terminal
    const apronLen = tLen + 160
    const apronW = TERMINAL_FRONT_X - APRON_X0
    const conc = concreteTexture(opts.aniso)
    conc.repeat.set(apronW / 10, apronLen / 10)
    const apronMat = flat(0xffffff, -1, conc)
    if (night) {
      apronMat.emissive.setHex(0x3a3324)
      apronMat.emissiveMap = conc
    }
    plane(apronW, apronLen, apronMat, APRON_X0 + apronW / 2, tZ, 0.03)
    // Two connectors from the parallel taxiway, concrete too, so the apron reads as one clean pad.
    const yellow = flat(0xf2c230, -4)
    const white = flat(0xf2f2ee, -4)
    const red = flat(0xc8352b, -4)
    const line = (x0: number, z0: number, x1: number, z1: number, w: number, mat: THREE.Material) => {
      const len = Math.hypot(x1 - x0, z1 - z0)
      plane(w, len, mat, (x0 + x1) / 2, (z0 + z1) / 2, 0.07, Math.atan2(x1 - x0, z1 - z0))
    }
    const dashed = (x: number, z0: number, z1: number, mat: THREE.Material, dash = 3, gap = 3) => {
      for (let z = Math.min(z0, z1); z < Math.max(z0, z1) - dash; z += dash + gap) line(x, z, x, z + dash, 0.25, mat)
    }
    // Apron taxilane along the front of the stands
    const laneX = APRON_X0 + 9
    line(laneX, tZ - apronLen / 2 + 10, laneX, tZ + apronLen / 2 - 10, 0.35, yellow)
    // Equipment restraint line (red) and service road (white dashed) in front of the terminal
    const erlX = STAND_NOSE_X + 10
    line(erlX, tZ - tLen / 2 - 30, erlX, tZ + tLen / 2 + 30, 0.3, red)
    dashed(erlX + 4, tZ - tLen / 2 - 60, tZ + tLen / 2 + 60, white)
    line(erlX + 8.5, tZ - tLen / 2 - 60, erlX + 8.5, tZ + tLen / 2 + 60, 0.2, white)
    line(erlX + 0.6, tZ - tLen / 2 - 60, erlX + 0.6, tZ + tLen / 2 + 60, 0.2, white)

    // ── Stands: lead-in line, stop bar, stand number, safety box
    const gz = Array.from({ length: GATES }, (_, i) => gateZ(L, i))
    gz.forEach((z, i) => {
      // Curved lead-in from the taxilane: a short 45° kink then straight to the stop bar.
      line(laneX, z - 14, laneX + 14, z, 0.35, yellow)
      line(laneX + 14, z, STAND_NOSE_X, z, 0.35, yellow)
      line(STAND_NOSE_X, z - 3, STAND_NOSE_X, z + 3, 0.6, yellow) // stop bar
      // Wing-tip clearance lines between stands (red), halfway between gates
      if (i < GATES - 1) {
        const mid = (z + gz[i + 1]) / 2
        line(laneX + 22, mid, erlX, mid, 0.3, red)
      }
      // Stand number painted on the concrete
      const num = new THREE.Mesh(
        new THREE.PlaneGeometry(6, 2.6),
        new THREE.MeshLambertMaterial({ map: textTexture(`A${i + 1}`, '#f2c230', '#000000', 128, 56, 'bold 44px system-ui, sans-serif'), polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }),
      )
      num.rotation.set(-Math.PI / 2, 0, -Math.PI / 2)
      num.position.set(laneX + 26, 0.07, z + 5)
      add(num)
    })

    // ── Terminal building: white body, full-height glass front, overhanging roof
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe8eaec, roughness: 0.75 })
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xf6f7f8, roughness: 0.6 })
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x5c636b, roughness: 0.6, metalness: 0.3 })
    const glassT = glassTexture(night)
    glassT.repeat.set(tLen / 16, 1)
    const glassMat = new THREE.MeshStandardMaterial({
      map: glassT,
      roughness: 0.12,
      metalness: night ? 0 : 0.55,
      emissive: night ? 0xffffff : 0x000000,
      emissiveMap: night ? glassT : null,
      emissiveIntensity: night ? 0.85 : 0,
    })
    const bx = TERMINAL_FRONT_X + TERMINAL_DEPTH / 2
    box(bx, 7, tZ, TERMINAL_DEPTH, 14, tLen, wallMat, true)
    const front = new THREE.Mesh(new THREE.PlaneGeometry(tLen, 12), glassMat)
    front.rotation.y = -Math.PI / 2
    front.position.set(TERMINAL_FRONT_X - 0.05, 7.5, tZ)
    add(front)
    // Roof canopy overhanging the glass front
    box(bx - 6, 14.6, tZ, TERMINAL_DEPTH + 14, 1.2, tLen + 14, roofMat, true)
    box(TERMINAL_FRONT_X - 13, 14.1, tZ, 0.5, 2.2, tLen + 14, darkMat) // fascia
    // Central hall with a shallow arched roof
    const hallLen = tLen * 0.3
    box(bx + 6, 11, tZ, TERMINAL_DEPTH - 12, 22, hallLen, wallMat, true)
    const arch = new THREE.Mesh(new THREE.CylinderGeometry(60, 60, hallLen + 8, 32, 1, false, -0.5, 1.0), roofMat)
    arch.rotation.x = -Math.PI / 2
    arch.scale.set(1, 1, 0.16)
    arch.position.set(bx + 6, 22 - 60 * Math.cos(0.5) * 0.16, tZ)
    arch.castShadow = true
    add(arch)
    // Name on the hall
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.min(70, hallLen * 0.8), 5),
      new THREE.MeshBasicMaterial({ map: textTexture('GREASED INTERNATIONAL', '#123a6b', '#ffffff', 1024, 92, 'bold 70px system-ui, sans-serif'), toneMapped: false }),
    )
    sign.rotation.y = -Math.PI / 2
    sign.position.set(TERMINAL_FRONT_X + 11.9, 18.6, tZ)
    add(sign)
    // Rooftop plant boxes
    for (let i = 0; i < 8; i++) {
      const z = tZ + (i / 7 - 0.5) * tLen * 0.85
      if (Math.abs(z - tZ) < hallLen / 2 + 6) continue
      box(bx + 12 + (i % 2) * 12, 16.4, z, 8, 2.4, 10, darkMat)
    }

    // ── Jet bridges: fixed link → rotunda → angled tunnel → cab at the front left door
    const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xc9ced4, roughness: 0.5, metalness: 0.35 })
    const bridgeGlass = new THREE.MeshStandardMaterial({ color: 0x2b3f55, roughness: 0.2, metalness: 0.6, emissive: night ? 0x8a6a30 : 0 })
    gz.forEach((z, i) => {
      const rx = TERMINAL_FRONT_X - 10
      const rz = z - 18
      box((rx + TERMINAL_FRONT_X) / 2, 5.2, rz, TERMINAL_FRONT_X - rx, 3.2, 3.2, bridgeMat) // fixed link
      const rot = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 4, 14), bridgeMat)
      rot.position.set(rx, 5.2, rz)
      add(rot)
      box(rx, 1.6, rz, 0.8, 3.2, 0.8, darkMat)
      const docked = parked.includes(i)
      // Door L1 of a parked jet: ~9 m behind the nose on its left side (−z); empty stands park the cab short.
      const cx = docked ? STAND_NOSE_X - 9 : STAND_NOSE_X - 2
      const cz = docked ? z - 5.6 : z - 9
      const dx = cx - rx
      const dz = cz - rz
      const len = Math.hypot(dx, dz)
      const tun = new THREE.Group()
      tun.position.set(rx, 5.2, rz)
      tun.rotation.y = Math.atan2(dx, dz)
      const tube = new THREE.Mesh(new THREE.BoxGeometry(3.1, 3.0, len - 3), bridgeMat)
      tube.position.z = (len - 3) / 2
      tube.castShadow = true
      tun.add(tube)
      const strip = new THREE.Mesh(new THREE.BoxGeometry(3.14, 0.7, len - 4), bridgeGlass)
      strip.position.set(0, 0.5, (len - 3) / 2)
      tun.add(strip)
      const cab = new THREE.Mesh(new THREE.BoxGeometry(4, 3.3, 3.4), bridgeMat)
      cab.position.z = len - 1.2
      tun.add(cab)
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.6, 4.2, 0.6), darkMat)
      leg.position.set(0, -3.1, len * 0.7)
      tun.add(leg)
      const wheels = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 1.2), darkMat)
      wheels.position.set(0, -4.75, len * 0.7)
      tun.add(wheels)
      add(tun)
      // Gate number above the glass
      const gs = new THREE.Mesh(
        new THREE.PlaneGeometry(4.5, 1.8),
        new THREE.MeshBasicMaterial({ map: textTexture(`A${i + 1}`, '#ffd23f', '#1a1f26', 128, 52, 'bold 40px system-ui, sans-serif'), toneMapped: false }),
      )
      gs.rotation.y = -Math.PI / 2
      gs.position.set(TERMINAL_FRONT_X - 0.15, 11.4, z)
      add(gs)
    })

    // ── Apron floodlight masts between stands
    const mastMat = new THREE.MeshStandardMaterial({ color: 0x9aa2aa, roughness: 0.5, metalness: 0.5 })
    const headMat = new THREE.MeshStandardMaterial({ color: 0x30363c, emissive: night ? 0xfff2cc : 0, emissiveIntensity: night ? 1.4 : 0 })
    for (let i = -1; i < GATES; i++) {
      const z = i < 0 ? gz[0] - 45 : i === GATES - 1 ? gz[i] + 45 : (gz[i] + gz[i + 1]) / 2
      const x = erlX - 2
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.4, 26, 8), mastMat)
      m.position.set(x, 13, z)
      add(m)
      box(x, 26.3, z, 1.2, 0.8, 4, headMat)
      if (night) this.lights.push({ x: x - 0.6, y: 26, z, color: 0xfff0c8 })
    }

    // ── Ground equipment, neatly parked
    const vehGeo = new THREE.BoxGeometry(1, 1, 1)
    vehGeo.translate(0, 0.5, 0)
    const items: { x: number; z: number; w: number; h: number; d: number; c: number; alongX?: boolean }[] = []
    const tug = 0xf2c230
    gz.forEach((z, i) => {
      if (parked.includes(i)) {
        items.push({ x: STAND_NOSE_X + 4, z, w: 2.4, h: 1.5, d: 5, c: tug, alongX: true }) // pushback tug at the nose
        items.push({ x: STAND_NOSE_X - 46, z: z + 5.2, w: 2, h: 2.2, d: 8, c: 0xe8e8e8, alongX: true }) // belt loader
        for (let k = 0; k < 4; k++) items.push({ x: STAND_NOSE_X - 42 - k * 3.4, z: z + 11, w: 1.6, h: 1.4, d: 3, c: 0x6d737a, alongX: true }) // baggage carts
        items.push({ x: STAND_NOSE_X - 41, z: z + 11, w: 1.6, h: 1.5, d: 3, c: tug, alongX: true }) // cart tractor
        items.push({ x: STAND_NOSE_X - 60, z: z + 7, w: 2.5, h: 3.6, d: 7.5, c: 0xf4f4f4 }) // catering truck
        items.push({ x: STAND_NOSE_X - 34, z: z + 17, w: 2.5, h: 2.8, d: 9, c: 0xc93a2a, alongX: true }) // fuel truck under the right wing
      } else {
        // Empty stand: equipment lined up along the restraint line
        for (let k = 0; k < 3; k++) items.push({ x: erlX - 3, z: z + 8 + k * 3.6, w: 1.6, h: 1.4, d: 3, c: 0x6d737a, alongX: true })
        items.push({ x: erlX - 3.5, z: z - 10, w: 2.4, h: 1.5, d: 5, c: tug, alongX: true })
      }
    })
    // Apron buses parked at the end of the service road
    for (let k = 0; k < 4; k++) items.push({ x: erlX + 4, z: tZ + tLen / 2 + 20 + k * 14, w: 2.6, h: 3.1, d: 12, c: k % 2 ? 0x2d6cdf : 0xf4f4f4 })
    const veh = new THREE.InstancedMesh(vehGeo, new THREE.MeshLambertMaterial(), items.length)
    const mtx = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const up = new THREE.Vector3(0, 1, 0)
    const v = new THREE.Vector3()
    const s = new THREE.Vector3()
    const col = new THREE.Color()
    items.forEach((it, i) => {
      q.setFromAxisAngle(up, it.alongX ? Math.PI / 2 : 0)
      mtx.compose(v.set(it.x, 0, it.z), q, s.set(it.w, it.h, it.d))
      veh.setMatrixAt(i, mtx)
      veh.setColorAt(i, col.setHex(it.c))
    })
    veh.castShadow = true
    veh.receiveShadow = true
    add(veh)

    // ── Landside: kerb road, car park, trees
    const backX = TERMINAL_FRONT_X + TERMINAL_DEPTH
    const asph = flat(0x55585b, -1)
    plane(12, tLen + 140, asph, backX + 9, tZ, 0.04)
    line(backX + 9, tZ - tLen / 2 - 60, backX + 9, tZ + tLen / 2 + 60, 0.2, white)
    const cpX0 = backX + 22
    const cpW = 72
    const cpLen = tLen * 0.9
    const cpTex = carParkTexture()
    cpTex.repeat.set(cpW / 24, cpLen / 25)
    plane(cpW, cpLen, flat(0xffffff, -1, cpTex), cpX0 + cpW / 2, tZ, 0.04)
    // Cars in the bays: each 24 m tile holds two facing rows (bay centres at 2.5 m and 21.5 m).
    const carGeo = new THREE.BoxGeometry(4.3, 1.45, 1.85)
    carGeo.translate(0, 0.72, 0)
    const carCols = [0xf4f4f4, 0x1a1a1a, 0xb8bcc2, 0xc0392b, 0x2e5fa8, 0x7d8590, 0xe0c060, 0x2f6b45, 0xdedede, 0x3b3f44]
    const cars: [number, number][] = []
    const fill = mobile ? 0.45 : 0.75
    for (let t = 0; t < cpW / 24; t++)
      for (const off of [2.5, 21.5])
        for (let z = tZ - cpLen / 2 + 1.25; z < tZ + cpLen / 2 - 1; z += 2.5) if (r() < fill) cars.push([cpX0 + t * 24 + off, z])
    const carMesh = new THREE.InstancedMesh(carGeo, new THREE.MeshLambertMaterial(), cars.length)
    cars.forEach(([x, z], i) => {
      mtx.compose(v.set(x, 0, z), q.identity(), s.set(1, 1, 1))
      carMesh.setMatrixAt(i, mtx)
      carMesh.setColorAt(i, col.setHex(carCols[Math.floor(r() * carCols.length)]))
    })
    carMesh.receiveShadow = true
    add(carMesh)
    // Tree lines framing the car park
    const trees: [number, number][] = []
    for (let z = tZ - cpLen / 2; z <= tZ + cpLen / 2; z += 14) {
      trees.push([cpX0 + cpW + 6, z])
      trees.push([cpX0 - 4, z])
    }
    for (let x = cpX0; x <= cpX0 + cpW; x += 14) {
      trees.push([x, tZ - cpLen / 2 - 6])
      trees.push([x, tZ + cpLen / 2 + 6])
    }
    const crownGeo = new THREE.IcosahedronGeometry(3.2, mobile ? 0 : 1)
    crownGeo.translate(0, 6, 0)
    const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3.5, 6)
    trunkGeo.translate(0, 1.75, 0)
    const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshLambertMaterial({ flatShading: true }), trees.length)
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshLambertMaterial({ color: 0x6b4f35 }), trees.length)
    trees.forEach(([x, z], i) => {
      const sc = 0.85 + r() * 0.3
      mtx.compose(v.set(x, 0, z), q.identity(), s.set(sc, sc, sc))
      crowns.setMatrixAt(i, mtx)
      trunks.setMatrixAt(i, mtx)
      crowns.setColorAt(i, col.setHSL(0.27 + r() * 0.05, 0.45, 0.32 + r() * 0.08, THREE.SRGBColorSpace))
    })
    crowns.castShadow = true
    add(crowns)
    add(trunks)

    // ── Taxiway edge markers (blue) along the parallel taxiway
    const markGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.7, 6)
    markGeo.translate(0, 0.35, 0)
    const marks: [number, number][] = []
    for (let z = 0; z > -L; z -= 45)
      for (const sx of [-1, 1]) {
        const x = TWY_X + sx * (TWY_W / 2 + 1.5)
        if (sx > 0 && z < tZ + apronLen / 2 && z > tZ - apronLen / 2) continue
        marks.push([x, z])
      }
    const markMesh = new THREE.InstancedMesh(markGeo, new THREE.MeshStandardMaterial({ color: 0x2a6cff, emissive: 0x2a6cff, emissiveIntensity: night ? 2 : 0.35 }), marks.length)
    marks.forEach(([x, z], i) => {
      mtx.compose(v.set(x, 0, z), q.identity(), s.set(1, 1, 1))
      markMesh.setMatrixAt(i, mtx)
      if (night) this.lights.push({ x, y: 0.8, z, color: 0x3a7bff })
    })
    add(markMesh)

    // ── Signs: holding points, exits, distance remaining
    const legMat = new THREE.MeshLambertMaterial({ color: 0x777777 })
    const addSign = (x: number, z: number, rotY: number, parts: { text: string; fg: string; bg: string }[]) => {
      const sg = new THREE.Group()
      const pw = 2.2
      parts.forEach((p, k) => {
        const m = new THREE.MeshBasicMaterial({ map: textTexture(p.text, p.fg, p.bg, 128, 64, 'bold 42px system-ui, sans-serif'), toneMapped: false })
        const face = new THREE.Mesh(new THREE.BoxGeometry(pw, 1.1, 0.25), [legMat, legMat, legMat, legMat, m, m])
        face.position.set((k - (parts.length - 1) / 2) * pw, 1.15, 0)
        sg.add(face)
      })
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.6, 0.12), legMat)
        leg.position.set((sx * parts.length * pw) / 2.6, 0.3, 0)
        sg.add(leg)
      }
      sg.position.set(x, 0, z)
      sg.rotation.y = rotY
      add(sg)
    }
    const edge = rwyW / 2
    const hold = { fg: '#ffffff', bg: '#c8261e' }
    const loc = { fg: '#f2c230', bg: '#111111' }
    const dir = { fg: '#111111', bg: '#f2c230' }
    // Holding points: beside the connectors, facing aircraft taxiing toward the runway (−x)
    addSign(edge + 60, 26, Math.PI / 2, [{ text: '27-09', ...hold }, { text: 'A', ...loc }])
    addSign(edge + 60, -L - 6, Math.PI / 2, [{ text: '09-27', ...hold }, { text: 'A', ...loc }])
    // Exit signs on the right of the runway, read by landing traffic (facing +z)
    let n = 2
    for (const f of [0.42, 0.62]) {
      if (L < 2500 && f > 0.5) continue
      addSign(edge + 14, -L * f + 40, 0, [{ text: `A${n++} ↗`, ...dir }])
    }
    // Distance-remaining boards on the left edge, in thousands of feet
    for (let ft = 1000; ft * 0.3048 < L - 150; ft += 1000) {
      const z = -L + ft * 0.3048
      addSign(-edge - 14, z, 0, [{ text: String(ft / 1000), fg: '#ffffff', bg: '#111111' }])
    }
  }
}
