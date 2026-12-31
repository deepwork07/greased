import type { Guide } from '../input/assists'
import { clamp } from '../sim/constants'
import type { Telemetry } from '../sim/telemetry'

const NUM = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'
const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
const WHITE = '#f4f7fa'
const GREEN = '#46e88a'
const AMBER = '#ffb627'
const RED = '#ff3b3b'
const MAGENTA = '#ff5cf0'
const CYAN = '#4fd8ff'
const PANEL = 'rgba(8, 12, 18, 0.38)'

interface Message {
  text: string
  sub?: string
  color: string
  until: number
}

export class Hud {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private w = 0
  private h = 0
  private dpr = 1
  private msgs: Message[] = []
  private iasPrev = 0
  private iasTrend = 0
  private lastT = 0

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'hud'
    parent.appendChild(this.canvas)
    this.ctx = this.canvas.getContext('2d')!
    this.resize()
    window.addEventListener('resize', () => this.resize())
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.w = window.innerWidth
    this.h = window.innerHeight
    this.canvas.width = Math.round(this.w * this.dpr)
    this.canvas.height = Math.round(this.h * this.dpr)
  }

  flash(text: string, color: string, seconds: number, now: number, sub?: string) {
    this.msgs = this.msgs.filter((m) => m.text !== text)
    this.msgs.push({ text, sub, color, until: now + seconds })
  }

  clearMessages() {
    this.msgs = []
  }

  clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  // ── drawing helpers
  private text(str: string, x: number, y: number, size: number, color = WHITE, align: CanvasTextAlign = 'center', font = NUM, weight = 700) {
    const c = this.ctx
    c.font = `${weight} ${size}px ${font}`
    c.textAlign = align
    c.textBaseline = 'middle'
    c.lineJoin = 'round'
    c.lineWidth = Math.max(2.5, size * 0.18)
    c.strokeStyle = 'rgba(0,0,0,0.85)'
    c.strokeText(str, x, y)
    c.fillStyle = color
    c.fillText(str, x, y)
  }

  private line(x1: number, y1: number, x2: number, y2: number, color = WHITE, width = 2) {
    const c = this.ctx
    c.beginPath()
    c.moveTo(x1, y1)
    c.lineTo(x2, y2)
    c.lineWidth = width + 2.5
    c.strokeStyle = 'rgba(0,0,0,0.7)'
    c.stroke()
    c.lineWidth = width
    c.strokeStyle = color
    c.stroke()
  }

  private panel(x: number, y: number, w: number, h: number, r = 6) {
    const c = this.ctx
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fillStyle = PANEL
    c.fill()
  }

  draw(t: Telemetry, now: number, fpv: { x: number; y: number; visible: boolean }, assist = { autoThrottle: false, autoBrake: false }, guide: Guide | null = null) {
    const c = this.ctx
    const { w, h } = this
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    c.clearRect(0, 0, w, h)

    // IAS trend (kt over 10 s), smoothed.
    const dt = now - this.lastT
    if (dt > 0 && dt < 0.5) {
      const acc = (t.iasKt - this.iasPrev) / dt
      this.iasTrend += (acc * 10 - this.iasTrend) * Math.min(1, dt * 1.5)
    }
    this.iasPrev = t.iasKt
    this.lastT = now

    const portrait = h > w
    // Portrait phones: instruments packed into the top third, tapes near the screen edges.
    const s = portrait ? clamp(w / 470, 0.62, 1.1) : clamp(Math.min(w / 950, h / 430), 0.62, 1.5)
    const cx = w / 2
    const tapeH = portrait ? Math.min(h * 0.27, 280) : Math.min(h * 0.4, 360)
    const cy = portrait ? 86 * s + tapeH / 2 + 12 : h * 0.37
    const tapeW = 68 * s
    const half = portrait ? w / 2 - tapeW - 24 * s : Math.min(w * 0.25, 300 * s)
    const xs = cx - half // speed tape right edge
    const xa = cx + half // alt tape left edge

    this.drawFpv(fpv, s)
    this.drawSpeedTape(t, xs - tapeW, cy, tapeW, tapeH, s)
    this.drawAltTape(t, xa, cy, tapeW, tapeH, s)
    this.drawVsi(t, xa + tapeW + 4 * s, cy, 14 * s, tapeH, s)
    this.drawHeading(t, cx, 6 * s, Math.min(w * 0.38, 440 * s), 32 * s, s, guide)
    if (guide) this.drawGuide(t, guide, cx, 6 * s + 32 * s + 44 * s, s, now)
    this.drawIls(t, cx, cy, xa - 16 * s, tapeH, s)
    this.drawWind(t, xs - tapeW / 2, cy - tapeH / 2 - 34 * s, s)
    this.drawStatus(t, cx, cy + tapeH / 2 + 44 * s, s, assist)
    this.drawWarnings(t, cx, cy - tapeH / 2 + 26 * s, s, now)
    this.drawMessages(cx, cy + tapeH * 0.22, s, now)
  }

  /** Flight-path marker: sits over the spot on the ground the aircraft is heading for. */
  private drawFpv(fpv: { x: number; y: number; visible: boolean }, s: number) {
    if (!fpv.visible) return
    const c = this.ctx
    const r = 8 * s
    const { x, y } = fpv
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.lineWidth = 5
    c.strokeStyle = 'rgba(0,0,0,0.55)'
    c.stroke()
    c.lineWidth = 2.2
    c.strokeStyle = GREEN
    c.stroke()
    this.line(x - r - 12 * s, y, x - r, y, GREEN, 2.2)
    this.line(x + r, y, x + r + 12 * s, y, GREEN, 2.2)
    this.line(x, y - r, x, y - r - 8 * s, GREEN, 2.2)
  }

  private drawSpeedTape(t: Telemetry, x: number, cy: number, tw: number, th: number, s: number) {
    const c = this.ctx
    const top = cy - th / 2
    const range = 70
    const ppk = th / range
    this.panel(x, top, tw, th)
    c.save()
    c.beginPath()
    c.rect(x, top, tw, th)
    c.clip()
    const v = t.iasKt
    const yOf = (kt: number) => cy - (kt - v) * ppk
    // Low-speed bands
    const vsY = yOf(t.vsKt)
    c.fillStyle = 'rgba(255,59,59,0.85)'
    c.fillRect(x + tw - 7 * s, vsY, 7 * s, top + th - vsY)
    c.fillStyle = AMBER
    c.fillRect(x + tw - 4 * s, yOf(t.vsKt * 1.23), 4 * s, vsY - yOf(t.vsKt * 1.23))
    // Flap placard
    if (t.vfeKt < 400) {
      const vfY = yOf(t.vfeKt)
      c.fillStyle = 'rgba(255,59,59,0.85)'
      c.fillRect(x + tw - 7 * s, top, 7 * s, Math.max(0, vfY - top))
    }
    for (let k = Math.floor((v - range / 2) / 10) * 10; k <= v + range / 2; k += 10) {
      if (k < 0) continue
      const y = yOf(k)
      this.line(x + tw - 14 * s, y, x + tw - 4 * s, y, WHITE, 1.5)
      if (k % 20 === 0) this.text(String(k), x + tw - 18 * s, y, 13 * s, WHITE, 'right')
    }
    // Vapp bug
    const by = yOf(t.vappKt)
    c.beginPath()
    c.moveTo(x + tw - 2, by)
    c.lineTo(x + tw + 9 * s, by - 7 * s)
    c.lineTo(x + tw + 9 * s, by + 7 * s)
    c.closePath()
    c.fillStyle = MAGENTA
    c.fill()
    c.restore()
    // magenta bug outside clip too
    c.beginPath()
    const byc = clamp(by, top, top + th)
    c.moveTo(x + tw, byc)
    c.lineTo(x + tw + 9 * s, byc - 7 * s)
    c.lineTo(x + tw + 9 * s, byc + 7 * s)
    c.closePath()
    c.fillStyle = MAGENTA
    c.fill()

    // Trend vector
    const tr = clamp(this.iasTrend, -range / 2, range / 2)
    if (Math.abs(tr) > 2) {
      const ty = cy - tr * ppk
      this.line(x + tw - 2 * s, cy, x + tw - 2 * s, ty, GREEN, 2.5)
    }
    // Readout box
    const bh = 34 * s
    c.beginPath()
    c.roundRect(x - 4 * s, cy - bh / 2, tw + 2 * s, bh, 5)
    c.fillStyle = '#05080c'
    c.fill()
    c.strokeStyle = t.iasKt < t.vsKt * 1.1 ? RED : WHITE
    c.lineWidth = 2
    c.stroke()
    this.text(String(Math.round(v)), x + tw / 2 - 2 * s, cy + 1, 22 * s, t.iasKt < t.vsKt * 1.1 ? RED : WHITE)
    this.text('IAS kt', x + tw / 2, top + th + 12 * s, 11 * s, '#b9c4d0', 'center', SANS, 600)
    this.text(`${Math.round(t.vappKt)}`, x + tw / 2, top + th + 27 * s, 13 * s, MAGENTA)
  }

  private drawAltTape(t: Telemetry, x: number, cy: number, tw: number, th: number, s: number) {
    const c = this.ctx
    const top = cy - th / 2
    const range = 1000
    const ppf = th / range
    this.panel(x, top, tw, th)
    c.save()
    c.beginPath()
    c.rect(x, top, tw, th)
    c.clip()
    const a = t.altFt
    const yOf = (ft: number) => cy - (ft - a) * ppf
    // Ground
    const gy = yOf(0)
    if (gy < top + th) {
      c.fillStyle = 'rgba(160, 100, 40, 0.75)'
      c.fillRect(x, gy, tw, top + th - gy)
    }
    for (let f = Math.floor((a - range / 2) / 100) * 100; f <= a + range / 2; f += 100) {
      const y = yOf(f)
      this.line(x + 2 * s, y, x + 11 * s, y, WHITE, 1.5)
      if (f % 200 === 0) this.text(String(f), x + 15 * s, y, 12 * s, WHITE, 'left')
    }
    c.restore()
    const bh = 34 * s
    c.beginPath()
    c.roundRect(x - 2 * s, cy - bh / 2, tw + 8 * s, bh, 5)
    c.fillStyle = '#05080c'
    c.fill()
    c.strokeStyle = WHITE
    c.lineWidth = 2
    c.stroke()
    this.text(String(Math.round(a / 10) * 10), x + tw / 2 + 2 * s, cy + 1, 20 * s)
    this.text('ALT ft', x + tw / 2, top + th + 12 * s, 11 * s, '#b9c4d0', 'center', SANS, 600)
    // Radio altitude
    if (t.raFt < 2500 && !t.onGround) {
      const col = t.raFt < 100 ? AMBER : GREEN
      this.text(`RA ${Math.round(t.raFt)}`, x + tw / 2, top + th + 28 * s, 15 * s, col)
    }
  }

  private drawVsi(t: Telemetry, x: number, cy: number, vw: number, th: number, s: number) {
    const top = cy - th / 2
    this.panel(x, top + th * 0.1, vw, th * 0.8, 4)
    const map = (v: number) => Math.sign(v) * Math.sqrt(Math.min(Math.abs(v), 4000) / 4000) * th * 0.38
    for (const v of [-2000, -1000, -500, 0, 500, 1000, 2000]) {
      const y = cy - map(v)
      this.line(x, y, x + (v === 0 ? vw : vw * 0.45), y, '#9aa6b2', 1)
    }
    const y = cy - map(t.vsFpm)
    const col = t.vsFpm < -1000 && t.raFt < 1000 ? AMBER : GREEN
    this.line(x + 1, cy, x + vw + 2 * s, y, col, 3)
    const vs = Math.round(t.vsFpm / 10) * 10
    this.text(`${vs > 0 ? '▲' : vs < 0 ? '▼' : ''}${Math.abs(vs)}`, x + vw / 2, top - 4 * s, 14 * s, col)
    this.text('fpm', x + vw / 2, top + 9 * s, 9 * s, '#b9c4d0', 'center', SANS, 600)
  }

  /** Circuit guidance: arrow to the next ring, its name, distance and height to fly. */
  private drawGuide(t: Telemetry, g: Guide, cx: number, top: number, s: number, now: number) {
    const c = this.ctx
    const bw = 330 * s
    const bh = 46 * s
    const x = cx - bw / 2
    this.panel(x, top, bw, bh)
    c.strokeStyle = MAGENTA
    c.lineWidth = 1.5
    c.beginPath()
    c.roundRect(x, top, bw, bh, 6)
    c.stroke()
    // arrow
    const ax = x + 24 * s
    const ay = top + bh / 2
    c.save()
    c.translate(ax, ay)
    c.rotate((g.relBearingDeg * Math.PI) / 180)
    c.beginPath()
    c.moveTo(0, -14 * s)
    c.lineTo(10 * s, 6 * s)
    c.lineTo(0, 1 * s)
    c.lineTo(-10 * s, 6 * s)
    c.closePath()
    c.fillStyle = Math.abs(g.relBearingDeg) < 10 || now % 0.8 < 0.55 ? MAGENTA : '#a63a9c'
    c.fill()
    c.restore()
    const altFt = Math.round((g.wp.altM / 0.3048) / 50) * 50
    const dAlt = altFt - t.altFt
    const arrow = dAlt > 150 ? '▲' : dAlt < -150 ? '▼' : '='
    const km = g.distM / 1000
    this.text(`${g.index + 1}/4  ${g.wp.name}`, x + 46 * s, top + 15 * s, 14 * s, MAGENTA, 'left', SANS, 800)
    this.text(`${km.toFixed(1)} km`, x + bw - 92 * s, top + 15 * s, 13 * s, WHITE, 'right', SANS, 700)
    this.text(`${arrow} ${altFt} ft`, x + bw - 10 * s, top + 15 * s, 13 * s, Math.abs(dAlt) < 150 ? '#46e88a' : WHITE, 'right', SANS, 700)
    this.text(g.wp.hint, x + 46 * s, top + 33 * s, 12 * s, '#cfd8e2', 'left', SANS, 600)
  }

  private drawHeading(t: Telemetry, cx: number, top: number, hw: number, hh: number, s: number, guide: Guide | null = null) {
    const c = this.ctx
    const x = cx - hw / 2
    this.panel(x, top, hw, hh)
    c.save()
    c.beginPath()
    c.rect(x, top, hw, hh)
    c.clip()
    const range = 50
    const ppd = hw / range
    const hd = t.hdgDeg
    const xOf = (deg: number) => cx + (((deg - hd + 540) % 360) - 180) * ppd
    for (let d = Math.floor((hd - range / 2) / 5) * 5; d <= hd + range / 2; d += 5) {
      const deg = (d + 360) % 360
      const px = xOf(deg)
      const major = deg % 10 === 0
      this.line(px, top + hh, px, top + hh - (major ? 9 : 5) * s, WHITE, 1.5)
      if (major) this.text(String(deg).padStart(3, '0'), px, top + hh * 0.38, 11 * s)
    }
    // Runway course
    const rx = xOf(270)
    c.fillStyle = MAGENTA
    c.fillRect(rx - 2 * s, top, 4 * s, 6 * s)
    // Bearing to the next circuit ring
    if (guide) {
      const gx = xOf((270 + (guide.bearing * 180) / Math.PI + 720) % 360)
      c.fillStyle = MAGENTA
      c.beginPath()
      c.moveTo(gx, top + 12 * s)
      c.lineTo(gx - 7 * s, top)
      c.lineTo(gx + 7 * s, top)
      c.closePath()
      c.fill()
    }
    // Track
    const tx = xOf(t.trackDeg)
    if (t.gsKt > 30) {
      c.beginPath()
      c.moveTo(tx, top + hh - 2)
      c.lineTo(tx - 5 * s, top + hh - 10 * s)
      c.lineTo(tx + 5 * s, top + hh - 10 * s)
      c.closePath()
      c.fillStyle = GREEN
      c.fill()
    }
    c.restore()
    c.beginPath()
    c.roundRect(cx - 26 * s, top + hh - 2, 52 * s, 22 * s, 4)
    c.fillStyle = '#05080c'
    c.fill()
    c.strokeStyle = WHITE
    c.lineWidth = 1.5
    c.stroke()
    this.text(String(Math.round(t.hdgDeg) % 360).padStart(3, '0'), cx, top + hh + 9 * s, 15 * s)
    // Runway distance
    const d = t.distToThrM
    const label = d > 0 ? `THR ${(d / 1852).toFixed(1)} NM` : ''
    if (label) this.text(label, cx, top + hh + 32 * s, 12 * s, '#cfd8e2', 'center', SANS, 600)
  }

  private drawIls(t: Telemetry, cx: number, cy: number, gsX: number, th: number, s: number) {
    const c = this.ctx
    const dot = th / 7
    const diamond = (x: number, y: number, r: number, filled: boolean) => {
      c.beginPath()
      c.moveTo(x, y - r)
      c.lineTo(x + r * 0.7, y)
      c.lineTo(x, y + r)
      c.lineTo(x - r * 0.7, y)
      c.closePath()
      c.lineWidth = 3.5
      c.strokeStyle = 'rgba(0,0,0,0.8)'
      c.stroke()
      if (filled) {
        c.fillStyle = MAGENTA
        c.fill()
      }
      c.lineWidth = 1.8
      c.strokeStyle = MAGENTA
      c.stroke()
    }
    const ring = (x: number, y: number) => {
      c.beginPath()
      c.arc(x, y, 3.5 * s, 0, Math.PI * 2)
      c.lineWidth = 3.5
      c.strokeStyle = 'rgba(0,0,0,0.7)'
      c.stroke()
      c.lineWidth = 1.5
      c.strokeStyle = WHITE
      c.stroke()
    }
    // Glideslope (vertical scale). Diamond shows where the slope is: below if we are high.
    if (t.gsDots !== null) {
      for (const k of [-2, -1, 1, 2]) ring(gsX, cy + k * dot)
      this.line(gsX - 7 * s, cy, gsX + 7 * s, cy, '#ffd83a', 2)
      const full = Math.abs(t.gsDots) < 2.4
      diamond(gsX, cy + clamp(t.gsDots, -2.4, 2.4) * dot, 9 * s, full)
      this.text('G/S', gsX, cy - 2.6 * dot, 10 * s, MAGENTA, 'center', SANS, 700)
    }
    // Localiser (horizontal scale)
    if (t.locDots !== null && !t.onGround) {
      const ly = cy + th / 2 + 16 * s
      for (const k of [-2, -1, 1, 2]) ring(cx + k * dot, ly)
      this.line(cx, ly - 7 * s, cx, ly + 7 * s, '#ffd83a', 2)
      const full = Math.abs(t.locDots) < 2.4
      c.save()
      c.translate(cx - clamp(t.locDots, -2.4, 2.4) * dot, ly)
      c.rotate(Math.PI / 2)
      diamond(0, 0, 9 * s, full)
      c.restore()
    }
  }

  private drawWind(t: Telemetry, x: number, y: number, s: number) {
    const c = this.ctx
    const r = 17 * s
    this.panel(x - r - 6 * s, y - r - 6 * s, 2 * r + 12 * s + 64 * s, 2 * r + 12 * s, 8)
    c.beginPath()
    c.arc(x, y, r, 0, Math.PI * 2)
    c.lineWidth = 1.2
    c.strokeStyle = 'rgba(255,255,255,0.35)'
    c.stroke()
    if (t.windKt >= 1) {
      // Arrow points where the wind is blowing, relative to the nose (up).
      const ang = ((t.windRelDeg + 180) * Math.PI) / 180
      const dx = Math.sin(ang)
      const dy = -Math.cos(ang)
      const L = r * 0.9
      this.line(x - dx * L, y - dy * L, x + dx * L, y + dy * L, CYAN, 2.5)
      const hx = x + dx * L
      const hy = y + dy * L
      c.beginPath()
      c.moveTo(hx, hy)
      c.lineTo(hx - dx * 8 * s + dy * 5 * s, hy - dy * 8 * s - dx * 5 * s)
      c.lineTo(hx - dx * 8 * s - dy * 5 * s, hy - dy * 8 * s + dx * 5 * s)
      c.closePath()
      c.fillStyle = CYAN
      c.fill()
    } else this.text('CALM', x, y, 9 * s, CYAN, 'center', SANS, 700)
    const dir = String(Math.round(t.windFromDeg / 10) * 10 || 360).padStart(3, '0')
    this.text(`${dir}/${String(Math.round(t.windKt)).padStart(2, '0')}`, x + r + 8 * s, y - 7 * s, 12 * s, CYAN, 'left')
    const xw = Math.round(Math.abs(t.crosswindKt))
    this.text(`X ${xw}${xw ? (t.crosswindKt > 0 ? '◀' : '▶') : ''}`, x + r + 8 * s, y + 8 * s, 11 * s, '#cfd8e2', 'left')
  }

  private drawStatus(t: Telemetry, cx: number, y: number, s: number, assist: { autoThrottle: boolean; autoBrake: boolean }) {
    const parts: [string, string][] = []
    if (assist.autoThrottle) parts.push(['A/THR', CYAN])
    parts.push([`FLAPS ${t.flapLabel}`, Math.abs(t.flapPos - t.flapIdx) > 0.02 ? AMBER : WHITE])
    parts.push([t.gearPos >= 1 ? 'GEAR DN' : t.gearPos <= 0 ? 'GEAR UP' : 'GEAR ···', t.gearPos >= 1 ? GREEN : t.gearPos <= 0 ? WHITE : RED])
    if (t.engineFailed) parts.push(['ENG 1 FAIL', RED])
    if (t.spoilerPos > 0.05) parts.push(['SPOILERS', AMBER])
    if (t.revCmd) parts.push([t.revPos > 0.98 ? 'REV' : 'REV ···', t.revPos > 0.98 ? GREEN : AMBER])
    if (t.brake > 0) parts.push([assist.autoBrake ? 'AUTOBRAKE' : 'BRAKES', assist.autoBrake ? CYAN : RED])
    const c = this.ctx
    c.font = `700 ${12 * s}px ${SANS}`
    const gap = 14 * s
    const widths = parts.map(([p]) => c.measureText(p).width)
    let x = cx - (widths.reduce((a, b) => a + b, 0) + gap * (parts.length - 1)) / 2
    parts.forEach(([p, col], i) => {
      this.text(p, x, y, 12 * s, col, 'left', SANS, 700)
      x += widths[i] + gap
    })
  }

  private drawWarnings(t: Telemetry, cx: number, y: number, s: number, now: number) {
    let warn: [string, string] | null = null
    if (t.runwayBlocked && !t.goAroundDone) warn = ['GO AROUND', RED]
    else if (t.windshear) warn = ['WINDSHEAR', RED]
    else if (t.pullUp) warn = ['PULL UP', RED]
    else if (t.stallWarn) warn = ['STALL', RED]
    else if (t.sinkRateWarn) warn = ['SINK RATE', AMBER]
    else if (t.overspeedFlaps) warn = ['FLAP OVERSPEED', AMBER]
    else if (Math.abs(t.bankDeg) > 35 && !t.onGround) warn = ['BANK ANGLE', AMBER]
    else if (t.gsDots !== null && t.gsDots < -1.3 && t.raFt < 1000 && t.raFt > 50) warn = ['GLIDESLOPE', AMBER]
    if (!warn) return
    const blink = warn[1] === RED ? Math.floor(now * 3) % 2 === 0 : true
    const c = this.ctx
    const size = 26 * s
    c.font = `900 ${size}px ${SANS}`
    const tw = c.measureText(warn[0]).width + 28 * s
    c.beginPath()
    c.roundRect(cx - tw / 2, y - size * 0.75, tw, size * 1.5, 6)
    c.fillStyle = blink ? warn[1] : 'rgba(0,0,0,0.6)'
    c.fill()
    this.text(warn[0], cx, y + 1, size, blink ? '#000' : warn[1], 'center', SANS, 900)
  }

  private drawMessages(cx: number, y: number, s: number, now: number) {
    this.msgs = this.msgs.filter((m) => m.until > now)
    let yy = y
    for (const m of this.msgs.slice(-2)) {
      const a = clamp((m.until - now) * 2, 0, 1)
      this.ctx.globalAlpha = a
      this.text(m.text, cx, yy, 24 * s, m.color, 'center', SANS, 900)
      if (m.sub) this.text(m.sub, cx, yy + 22 * s, 14 * s, WHITE, 'center', SANS, 700)
      this.ctx.globalAlpha = 1
      yy += (m.sub ? 50 : 32) * s
    }
  }
}
