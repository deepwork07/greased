import * as THREE from 'three'

/**
 * Procedural livery for the (fictional) D777 of "GREASED Air".
 * Fuselage texture maps onto the lathe: canvas x = around the body (0 = top, 0.25 = right side,
 * 0.5 = belly, 0.75 = left side), canvas y = along the body (0 = nose, H = tail).
 */

const NAVY = [16, 30, 62]
const NAVY_HI = [32, 58, 112]
const GOLD = [255, 186, 40]
const ORANGE = [255, 112, 40]

export interface FuselageLayout {
  length: number
  radius: number
  noseLen: number
  tailStart: number
}

export interface Livery {
  body: THREE.CanvasTexture
  bodyGlow: THREE.CanvasTexture
  fin: THREE.CanvasTexture
  wing: THREE.CanvasTexture
  nacelle: THREE.CanvasTexture
}

let cache: { key: string; liv: Livery } | null = null

export function makeLivery(lay: FuselageLayout, maxAniso: number): Livery {
  const key = `${lay.length}|${lay.radius}`
  if (cache && cache.key === key) return cache.liv
  const liv: Livery = { ...fuselage(lay), fin: finTexture(), wing: wingTexture(), nacelle: nacelleTexture() }
  for (const t of Object.values(liv)) {
    t.anisotropy = Math.min(8, maxAniso)
    t.colorSpace = THREE.SRGBColorSpace
  }
  cache = { key, liv }
  return liv
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)))
  return t * t * (3 - 2 * t)
}
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t)

function fuselage(lay: FuselageLayout) {
  const W = 512
  const H = 2048
  const [c, g] = canvas(W, H)
  const [gc, gg] = canvas(W, H)
  const pxPerM = H / lay.length
  const yOf = (dzM: number) => dzM * pxPerM
  const circ = 2 * Math.PI * lay.radius

  // ── Base paint, per pixel: white crown, navy belly sweeping up toward the tail, gold/orange cheatline.
  const img = g.createImageData(W, H)
  const d = img.data
  for (let y = 0; y < H; y++) {
    const t = y / H // 0 nose → 1 tail
    // Height on the body (cos of angle from the top) where the belly paint starts.
    const sweep = smooth(0.52, 0.97, t)
    const edge = -0.42 + sweep * 0.95 - smooth(0, 0.08, 0.08 - t) * 0.15
    for (let x = 0; x < W; x++) {
      const a = (x / W) * Math.PI * 2
      const h = Math.cos(a)
      let col = [244, 246, 249]
      // gentle top highlight band so the crown reads as glossy white
      col = mix(col, [233, 237, 243], smooth(0.2, -0.3, h) * 0.6)
      const below = edge - h // >0 → in belly paint
      if (below > 0) {
        col = mix(NAVY_HI, NAVY, smooth(0, 0.6, below))
      } else if (below > -0.075) {
        // cheatline: gold blending to orange toward the tail
        col = mix(GOLD, ORANGE, smooth(0.35, 0.95, t))
      } else if (below > -0.1) {
        col = [255, 255, 255]
      }
      const i = (y * W + x) * 4
      d[i] = col[0]
      d[i + 1] = col[1]
      d[i + 2] = col[2]
      d[i + 3] = 255
    }
  }
  g.putImageData(img, 0, 0)
  gg.fillStyle = '#000'
  gg.fillRect(0, 0, W, H)

  // ── Panel lines: circumferential rings and a few stringer seams.
  g.strokeStyle = 'rgba(40,50,70,0.16)'
  g.lineWidth = 1
  for (let z = lay.noseLen * 0.9; z < lay.length * 0.97; z += 2.6) {
    g.beginPath()
    g.moveTo(0, yOf(z))
    g.lineTo(W, yOf(z))
    g.stroke()
  }
  for (const h of [0.62, -0.05, -0.7]) {
    for (const s of [1, -1]) {
      const u = s > 0 ? Math.acos(h) / (Math.PI * 2) : 1 - Math.acos(h) / (Math.PI * 2)
      g.beginPath()
      g.moveTo(u * W, yOf(lay.noseLen))
      g.lineTo(u * W, yOf(lay.tailStart))
      g.stroke()
    }
  }

  // ── Cabin windows + doors on both sides.
  const winH = (0.46 / circ) * W
  const winW = 0.27 * pxPerM
  const pitch = 0.53 * pxPerM
  const winCos = 0.28
  const doors = [0.17, 0.33, 0.55, 0.78].map((f) => lay.noseLen * 1.25 + f * (lay.tailStart - lay.noseLen * 1.6))
  for (const side of [1, -1]) {
    const uc = side > 0 ? Math.acos(winCos) / (Math.PI * 2) : 1 - Math.acos(winCos) / (Math.PI * 2)
    const cx = uc * W
    // doors
    for (const dz of doors) {
      const y0 = yOf(dz)
      g.strokeStyle = 'rgba(30,40,60,0.55)'
      g.lineWidth = 1.5
      roundRect(g, cx - winH * 1.7, y0 - 0.55 * pxPerM, winH * 4.3, 1.1 * pxPerM, 5)
      g.stroke()
      g.fillStyle = 'rgba(20,30,50,0.85)'
      roundRect(g, cx - winH * 0.5, y0 - winW * 0.5, winH, winW, 3)
      g.fill()
    }
    for (let z = lay.noseLen * 1.45; z < lay.tailStart - 1; z += pitch / pxPerM) {
      if (doors.some((dz) => Math.abs(z - dz) < 0.95)) continue
      const y = yOf(z)
      g.fillStyle = '#121a26'
      roundRect(g, cx - winH / 2, y - winW / 2, winH, winW, 3.5)
      g.fill()
      g.fillStyle = 'rgba(140,170,210,0.35)'
      roundRect(g, cx - winH / 2 + 1, y - winW / 2 + 1, winH * 0.4, winW - 2, 2)
      g.fill()
      gg.fillStyle = '#ffcf7a'
      roundRect(gg, cx - winH / 2, y - winW / 2, winH, winW, 3.5)
      gg.fill()
    }

    // ── Cockpit windows: four slanted panes per side near the nose.
    g.fillStyle = '#0b121c'
    const zs = lay.noseLen * 0.58
    for (let k = 0; k < 3; k++) {
      const z0 = zs + k * 0.62
      const top = 0.8 - k * 0.04
      const bot = 0.46
      const u = (hh: number) => (side > 0 ? Math.acos(hh) : Math.PI * 2 - Math.acos(hh)) / (Math.PI * 2) * W
      g.beginPath()
      g.moveTo(u(top), yOf(z0 + 0.08))
      g.lineTo(u(top), yOf(z0 + 0.5))
      g.lineTo(u(bot), yOf(z0 + 0.56))
      g.lineTo(u(bot), yOf(z0))
      g.closePath()
      g.fill()
    }
  }
  // front windscreen across the top of the nose
  g.fillStyle = '#0b121c'
  for (const side of [1, -1]) {
    const u0 = side > 0 ? 0.035 : 0.965
    const u1 = side > 0 ? 0.105 : 0.895
    g.beginPath()
    g.moveTo(u0 * W, yOf(lay.noseLen * 0.47))
    g.lineTo(u1 * W, yOf(lay.noseLen * 0.47))
    g.lineTo(u1 * W, yOf(lay.noseLen * 0.58))
    g.lineTo(u0 * W, yOf(lay.noseLen * 0.6))
    g.closePath()
    g.fill()
  }
  // nose radome tip a touch darker
  const rg = g.createLinearGradient(0, 0, 0, yOf(lay.noseLen * 0.22))
  rg.addColorStop(0, 'rgba(60,70,90,0.55)')
  rg.addColorStop(1, 'rgba(60,70,90,0)')
  g.fillStyle = rg
  g.fillRect(0, 0, W, yOf(lay.noseLen * 0.22))

  // ── Titles: "GREASED" above the windows, "D777" near the nose, both sides, reading nose → tail.
  const titleCos = 0.62
  for (const side of [1, -1]) {
    const uc = (side > 0 ? Math.acos(titleCos) : Math.PI * 2 - Math.acos(titleCos)) / (Math.PI * 2)
    g.save()
    // Map text-x → along the body so it reads left-to-right from each side (toward the nose when
    // seen from the right, toward the tail from the left); text-y → down the side.
    if (side > 0) g.setTransform(0, -1, 1, 0, uc * W, H)
    else g.setTransform(0, 1, -1, 0, uc * W, 0)
    const along = (dz: number) => (side > 0 ? H - yOf(dz) : yOf(dz))
    g.textBaseline = 'middle'
    g.font = `italic 900 ${Math.round(1.9 * pxPerM)}px "Segoe UI", system-ui, sans-serif`
    g.fillStyle = 'rgb(16,30,62)'
    const title = 'GREASED'
    const tw = g.measureText(title).width
    const mid = lay.noseLen * 1.4 + (lay.tailStart - lay.noseLen * 1.4) * 0.42
    g.textAlign = 'left'
    g.fillText(title, along(mid) - tw / 2, 0)
    g.font = `800 ${Math.round(0.62 * pxPerM)}px "Segoe UI", system-ui, sans-serif`
    g.fillStyle = 'rgb(255,150,40)'
    const sub = 'D777'
    const sw = g.measureText(sub).width
    g.fillText(sub, along(lay.noseLen * 1.15) - sw / 2, (0.9 / circ) * W)
    g.restore()
  }

  const body = new THREE.CanvasTexture(c)
  const bodyGlow = new THREE.CanvasTexture(gc)
  return { body, bodyGlow }
}

function finTexture() {
  const S = 512
  const [c, g] = canvas(S, S)
  // u (x) = along the chord (0 = leading edge root), v (y, flipped) = up the fin.
  const bg = g.createLinearGradient(0, S, S, 0)
  bg.addColorStop(0, 'rgb(14,26,56)')
  bg.addColorStop(1, 'rgb(34,62,120)')
  g.fillStyle = bg
  g.fillRect(0, 0, S, S)
  // sweeping gold → orange arcs
  const arc = (r: number, w: number, a: string, b: string) => {
    const gr = g.createLinearGradient(0, S, S, 0)
    gr.addColorStop(0, a)
    gr.addColorStop(1, b)
    g.strokeStyle = gr
    g.lineWidth = w
    g.beginPath()
    g.arc(S * 1.25, S * 1.3, r, Math.PI * 1.02, Math.PI * 1.5)
    g.stroke()
  }
  arc(S * 0.98, 34, 'rgb(255,190,40)', 'rgb(255,110,40)')
  arc(S * 0.88, 12, 'rgba(255,255,255,0.9)', 'rgba(255,255,255,0.6)')
  arc(S * 0.8, 6, 'rgb(255,150,40)', 'rgb(255,190,60)')
  // emblem: a stylised wing chevron in a ring
  g.save()
  g.translate(S * 0.42, S * 0.42)
  g.strokeStyle = 'rgba(255,255,255,0.95)'
  g.lineWidth = 9
  g.beginPath()
  g.arc(0, 0, 58, 0, Math.PI * 2)
  g.stroke()
  g.fillStyle = 'rgb(255,190,40)'
  g.beginPath()
  g.moveTo(-40, 14)
  g.lineTo(0, -26)
  g.lineTo(40, 14)
  g.lineTo(24, 14)
  g.lineTo(0, -8)
  g.lineTo(-24, 14)
  g.closePath()
  g.fill()
  g.fillRect(-30, 24, 60, 8)
  g.restore()
  // root fairing line
  g.fillStyle = 'rgba(255,255,255,0.25)'
  g.fillRect(0, S - 10, S, 3)
  return new THREE.CanvasTexture(c)
}

function wingTexture() {
  const S = 512
  const [c, g] = canvas(S, S)
  // u (x) = chord fraction (0 LE, 0.3 thickest, 1 TE), v (y, flipped) = span fraction.
  g.fillStyle = 'rgb(196,202,210)'
  g.fillRect(0, 0, S, S)
  // leading-edge slats: polished
  const le = g.createLinearGradient(0, 0, S * 0.12, 0)
  le.addColorStop(0, 'rgb(226,230,236)')
  le.addColorStop(1, 'rgb(200,206,214)')
  g.fillStyle = le
  g.fillRect(0, 0, S * 0.12, S)
  // flaps / ailerons a hair darker
  g.fillStyle = 'rgb(178,184,193)'
  g.fillRect(S * 0.8, 0, S * 0.2, S)
  // walkway / root area
  g.fillStyle = 'rgba(120,128,140,0.35)'
  g.fillRect(S * 0.35, S * 0.9, S * 0.35, S * 0.1)
  g.strokeStyle = 'rgba(70,80,95,0.35)'
  g.lineWidth = 1.5
  for (const u of [0.12, 0.45, 0.8]) {
    g.beginPath()
    g.moveTo(u * S, 0)
    g.lineTo(u * S, S)
    g.stroke()
  }
  g.lineWidth = 1
  for (let k = 1; k < 14; k++) {
    const y = (k / 14) * S
    g.beginPath()
    g.moveTo(S * 0.8, y)
    g.lineTo(S, y)
    g.moveTo(0, y)
    g.lineTo(S * 0.12, y)
    g.stroke()
  }
  for (let k = 1; k < 28; k++) {
    g.strokeStyle = 'rgba(70,80,95,0.12)'
    const y = (k / 28) * S
    g.beginPath()
    g.moveTo(S * 0.12, y)
    g.lineTo(S * 0.8, y)
    g.stroke()
  }
  // gold wingtip accent
  g.fillStyle = 'rgb(255,170,40)'
  g.fillRect(0, 0, S, S * 0.025)
  return new THREE.CanvasTexture(c)
}

function nacelleTexture() {
  // Cylinder UVs: x = around, y = along (0 = front after flip).
  const [c, g] = canvas(256, 256)
  const bg = g.createLinearGradient(0, 0, 0, 256)
  bg.addColorStop(0, 'rgb(34,60,116)')
  bg.addColorStop(1, 'rgb(14,26,56)')
  g.fillStyle = bg
  g.fillRect(0, 0, 256, 256)
  g.fillStyle = 'rgb(255,180,40)'
  g.fillRect(0, 200, 256, 12)
  g.fillStyle = 'rgba(255,255,255,0.85)'
  g.fillRect(0, 216, 256, 4)
  g.strokeStyle = 'rgba(0,0,0,0.25)'
  for (const y of [60, 140]) {
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(256, y)
    g.stroke()
  }
  return new THREE.CanvasTexture(c)
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2)
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}
