// Landing score out of 100. Pure function of the flight log, so the same replay always scores the same
// (the server can re-run it later for anti-cheat).

import type { Simulation } from '../sim/simulation'

export interface ScorePart {
  label: string
  points: number
  max: number
  detail: string
}

export interface Score {
  total: number
  grade: 'S' | 'A' | 'B' | 'C' | 'D' | 'F'
  parts: ScorePart[]
  /** Short reason when the score is zero (crash, no landing). */
  note: string | null
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
/** 1 inside [a, b], falling linearly to 0 at a - fall and b + fall. */
const band = (v: number, a: number, b: number, fallLo: number, fallHi: number) =>
  v < a ? clamp01(1 - (a - v) / fallLo) : v > b ? clamp01(1 - (v - b) / fallHi) : 1

export function gradeFor(total: number): Score['grade'] {
  return total >= 95 ? 'S' : total >= 85 ? 'A' : total >= 70 ? 'B' : total >= 50 ? 'C' : total > 0 ? 'D' : 'F'
}

export function scoreFlight(sim: Simulation): Score {
  const log = sim.log
  const td = log.touchdown
  if (sim.endReason === 'crash') return { total: 0, grade: 'F', parts: [], note: log.crash ?? 'Crashed' }
  if (!td) return { total: 0, grade: 'F', parts: [], note: 'No landing' }

  const parts: ScorePart[] = []
  const part = (label: string, frac: number, max: number, detail: string) => parts.push({ label, points: Math.round(clamp01(frac) * max), max, detail })

  // Smoothness: the heart of the game. 60 fpm or less is perfect, 600+ scores nothing.
  part('Smooth touchdown', 1 - (td.sinkFpm - 60) / 540, 40, `${Math.round(td.sinkFpm)} ft/min`)
  part('Gentle on the gear', 1 - (log.peakG - 1.15) / 0.85, 10, `${log.peakG.toFixed(2)} g`)
  // Touchdown zone: 250–600 m past the threshold is ideal.
  part('Touchdown point', band(td.distFromThrM, 250, 600, 250, 700), 20, `${Math.round(td.distFromThrM)} m past threshold`)
  part('On the centreline', 1 - (Math.abs(td.offsetM) - 1) / 11, 15, `${Math.abs(td.offsetM).toFixed(1)} m off`)
  part('No bounce', log.bounces === 0 ? 1 : 0, 5, log.bounces ? `${log.bounces} bounce${log.bounces > 1 ? 's' : ''}` : 'clean')
  const stoppedOk = log.stopDistM !== null && !log.excursion
  part('Stopped on the runway', stoppedOk ? 1 : 0, 10, log.excursion ? 'ran off the runway' : stoppedOk ? `${Math.round(log.stopDistM!)} m` : 'did not stop')

  let total = parts.reduce((a, p) => a + p.points, 0)
  if (log.tailStrike) {
    parts.push({ label: 'Tail strike', points: -15, max: 0, detail: 'penalty' })
    total -= 15
  }
  if (td.noseFirst) {
    parts.push({ label: 'Nose wheel first', points: -10, max: 0, detail: 'penalty' })
    total -= 10
  }
  total = Math.max(0, Math.min(100, total))
  return { total, grade: gradeFor(total), parts, note: null }
}
