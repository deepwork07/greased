import * as THREE from 'three'
import type { Layout } from './scenery'

function canvas(w: number, h: number) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!] as const
}

/** Deterministic hash noise for texture generation. */
function rand(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function asphaltTexture(renderer: THREE.WebGLRenderer) {
  const [c, g] = canvas(512, 512)
  const r = rand(11)
  g.fillStyle = '#45484b'
  g.fillRect(0, 0, 512, 512)
  const img = g.getImageData(0, 0, 512, 512)
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 34
    img.data[i] += n
    img.data[i + 1] += n
    img.data[i + 2] += n
  }
  g.putImageData(img, 0, 0)
  // patching / seams
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '20,22,24' : '90,92,95'},${0.05 + r() * 0.07})`
    g.fillRect(r() * 512, r() * 512, 20 + r() * 160, 10 + r() * 90)
  }
  g.strokeStyle = 'rgba(15,15,15,0.25)'
  g.lineWidth = 2
  g.beginPath()
  g.moveTo(0, 256)
  g.lineTo(512, 256)
  g.stroke()
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = renderer.capabilities.getMaxAnisotropy()
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export function grassTexture(renderer: THREE.WebGLRenderer) {
  const [c, g] = canvas(512, 512)
  const r = rand(7)
  g.fillStyle = '#8a8c6c'
  g.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 9000; i++) {
    const v = r()
    g.fillStyle = v < 0.45 ? `rgba(85,95,60,${0.15 + r() * 0.25})` : v < 0.8 ? `rgba(160,155,115,${0.1 + r() * 0.2})` : `rgba(115,100,75,${0.1 + r() * 0.2})`
    const s = 1 + r() * 5
    g.fillRect(r() * 512, r() * 512, s, s)
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = renderer.capabilities.getMaxAnisotropy()
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/**
 * Large-scale farmland patchwork (one texel ≈ 30 m), centred on the airfield.
 * `toUv(x,z)` maps world metres to canvas pixels.
 */
export function patchworkTexture(size: number, airfield: { x0: number; x1: number; z0: number; z1: number }, layout?: Layout) {
  const N = 2048
  const [c, g] = canvas(N, N)
  const r = rand(3)
  const px = (m: number) => (m / size) * N
  // Fields: golden wheat, ploughed soil, dry grass and a few shades of green.
  const cols = ['#c8b46e', '#d6c27c', '#a88a5e', '#94785a', '#b9b07c', '#8fa362', '#7a9455', '#a6ab6c', '#c2a865', '#6f8a4e', '#b5a173', '#9d9a68', '#88a05c', '#9fb06a']
  g.fillStyle = '#a3a06c'
  g.fillRect(0, 0, N, N)
  for (let i = 0; i < 9000; i++) {
    g.save()
    g.translate(r() * N, r() * N)
    g.rotate((r() - 0.5) * 0.5 + (r() < 0.5 ? 0 : Math.PI / 2))
    g.fillStyle = cols[Math.floor(r() * cols.length)]
    g.globalAlpha = 0.55 + r() * 0.45
    const w = 10 + r() * 46
    const h = 7 + r() * 30
    g.fillRect(-w / 2, -h / 2, w, h)
    g.restore()
  }
  g.globalAlpha = 1
  const cx = (x: number) => N / 2 + px(x)
  const cz = (z: number) => N / 2 + px(z)
  // woods (the 3D trees stand on these)
  const woodsAt = layout?.woods ?? []
  for (const w of woodsAt) {
    g.fillStyle = 'rgba(52,72,38,0.85)'
    g.beginPath()
    g.ellipse(cx(w.x), cz(w.z), px(w.rx) * 1.05, px(w.rz) * 1.05, w.rot, 0, Math.PI * 2)
    g.fill()
  }
  if (!layout)
    for (let i = 0; i < 120; i++) {
      g.fillStyle = `rgba(45,70,35,${0.5 + r() * 0.4})`
      g.beginPath()
      g.ellipse(r() * N, r() * N, 3 + r() * 14, 2 + r() * 9, r() * 3, 0, Math.PI * 2)
      g.fill()
    }
  // settlements: grey-beige streets and gardens under the buildings
  for (const t of layout?.towns ?? []) {
    const rad = px(t.r) * 1.08
    const gr = g.createRadialGradient(cx(t.x), cz(t.z), 0, cx(t.x), cz(t.z), rad)
    gr.addColorStop(0, t.kind === 'city' ? 'rgba(135,132,126,1)' : 'rgba(150,146,130,0.95)')
    gr.addColorStop(0.75, 'rgba(150,146,128,0.8)')
    gr.addColorStop(1, 'rgba(150,146,128,0)')
    g.fillStyle = gr
    g.beginPath()
    g.arc(cx(t.x), cz(t.z), rad, 0, Math.PI * 2)
    g.fill()
  }
  // lakes
  for (const l of layout?.lakes ?? []) {
    g.fillStyle = '#4b6474'
    g.beginPath()
    g.ellipse(cx(l.x), cz(l.z), px(l.rx), px(l.rz), l.rot, 0, Math.PI * 2)
    g.fill()
  }
  // roads
  g.strokeStyle = 'rgba(120,118,110,0.8)'
  g.lineWidth = 1.4
  for (let i = 0; i < 40; i++) {
    g.beginPath()
    let x = r() * N
    let y = r() * N
    g.moveTo(x, y)
    for (let k = 0; k < 8; k++) {
      x += (r() - 0.5) * 440
      y += (r() - 0.5) * 440
      g.lineTo(x, y)
    }
    g.stroke()
  }
  // Mown airfield grass. The shader samples v = 0.5 - z/size and the canvas is
  // flipped on upload, so canvas row = N/2 + z (in pixels).
  g.fillStyle = '#8ea062'
  const ax = N / 2 + px(airfield.x0)
  const aw = px(airfield.x1 - airfield.x0)
  const ay = N / 2 + px(airfield.z0)
  const ah = px(airfield.z1 - airfield.z0)
  g.fillRect(ax, ay, aw, ah)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping
  return t
}

export function lightSprite() {
  const [c, g] = canvas(64, 64)
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grd.addColorStop(0, 'rgba(255,255,255,1)')
  grd.addColorStop(0.25, 'rgba(255,255,255,0.9)')
  grd.addColorStop(0.5, 'rgba(255,255,255,0.25)')
  grd.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grd
  g.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

/** Runway designator digits, stretched along the runway as painted. */
export function designatorTexture(text: string) {
  const [c, g] = canvas(256, 512)
  g.clearRect(0, 0, 256, 512)
  g.fillStyle = '#fff'
  g.font = 'bold 300px "Arial Narrow", Arial, sans-serif'
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.save()
  g.translate(128, 256)
  g.scale(0.62, 1.55)
  g.fillText(text, 0, 10)
  g.restore()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 8
  return t
}

/** Tileable soft cumulus blobs (alpha) for the scattered cloud layer. */
export function cloudTexture() {
  const N = 512
  const [c, g] = canvas(N, N)
  const r = rand(21)
  g.clearRect(0, 0, N, N)
  for (let cl = 0; cl < 22; cl++) {
    const cx = r() * N
    const cy = r() * N
    const puffs = 6 + Math.floor(r() * 10)
    for (let p = 0; p < puffs; p++) {
      const x = cx + (r() - 0.5) * 70
      const y = cy + (r() - 0.5) * 40
      const rad = 12 + r() * 30
      for (const ox of [-N, 0, N])
        for (const oy of [-N, 0, N]) {
          const grd = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad)
          grd.addColorStop(0, 'rgba(255,255,255,0.55)')
          grd.addColorStop(0.6, 'rgba(255,255,255,0.25)')
          grd.addColorStop(1, 'rgba(255,255,255,0)')
          g.fillStyle = grd
          g.beginPath()
          g.arc(x + ox, y + oy, rad, 0, Math.PI * 2)
          g.fill()
        }
    }
  }
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
