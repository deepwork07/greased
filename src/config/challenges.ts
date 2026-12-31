import type { WindConfig } from '../sim/wind'
import { MAIN_RUNWAY, type RunwayDef } from './runways'

export type TimeOfDay = 'day' | 'dusk' | 'night'

export interface Environment {
  time: TimeOfDay
  /** Visibility in metres, or null for clear air. */
  visibilityM: number | null
  /** 0 = dry, 1 = heavy rain. */
  rain: number
  overcast: boolean
}

export interface Challenge {
  id: string
  name: string
  icon: string
  blurb: string
  difficulty: 1 | 2 | 3
  wind: WindConfig
  runway: RunwayDef
  env: Environment
  /** Seconds after start when the left engine fails. */
  engineFailAtS?: number
  /** Runway gets blocked on short final: go around and fly it again. */
  goAround?: boolean
}

const CLEAR: Environment = { time: 'day', visibilityM: null, rain: 0, overcast: false }

export const LANDING_CHALLENGES: Challenge[] = [
  {
    id: 'calm',
    name: 'Calm Day',
    icon: '☀️',
    blurb: 'Light wind, perfect weather. Learn the flare.',
    difficulty: 1,
    wind: { fromDeg: 270, speedKt: 4, gustKt: 0, turbulence: 0.15 },
    runway: MAIN_RUNWAY,
    env: CLEAR,
  },
  {
    id: 'crosswind',
    name: 'Crosswind',
    icon: '🌬️',
    blurb: '22 kt from the left. Crab on final, kick it straight with rudder.',
    difficulty: 2,
    wind: { fromDeg: 220, speedKt: 22, gustKt: 4, turbulence: 0.35 },
    runway: MAIN_RUNWAY,
    env: CLEAR,
  },
  {
    id: 'storm',
    name: 'Gusty Storm',
    icon: '⛈️',
    blurb: '25 gusting 38 kt, heavy rain, wet runway. Hold on.',
    difficulty: 3,
    wind: { fromDeg: 240, speedKt: 25, gustKt: 13, turbulence: 0.9 },
    runway: { ...MAIN_RUNWAY, surface: 'wet' },
    env: { time: 'day', visibilityM: 6000, rain: 1, overcast: true },
  },
  {
    id: 'fog',
    name: 'Fog',
    icon: '🌫️',
    blurb: '700 m visibility. Trust the diamonds until the lights appear.',
    difficulty: 2,
    wind: { fromDeg: 260, speedKt: 3, gustKt: 0, turbulence: 0.05 },
    runway: MAIN_RUNWAY,
    env: { time: 'day', visibilityM: 700, rain: 0, overcast: true },
  },
  {
    id: 'night',
    name: 'Night',
    icon: '🌙',
    blurb: 'Only the lights to guide you. Watch the PAPI.',
    difficulty: 2,
    wind: { fromDeg: 280, speedKt: 8, gustKt: 0, turbulence: 0.15 },
    runway: MAIN_RUNWAY,
    env: { time: 'night', visibilityM: null, rain: 0, overcast: false },
  },
  {
    id: 'wet',
    name: 'Wet Runway',
    icon: '🌧️',
    blurb: 'Rain and standing water: braking is half as good.',
    difficulty: 2,
    wind: { fromDeg: 250, speedKt: 12, gustKt: 5, turbulence: 0.35 },
    runway: { ...MAIN_RUNWAY, surface: 'wet' },
    env: { time: 'day', visibilityM: 9000, rain: 0.6, overcast: true },
  },
  {
    id: 'short',
    name: 'Short Runway',
    icon: '📏',
    blurb: 'Only 1,900 m of concrete. Land on the numbers and stop.',
    difficulty: 3,
    wind: { fromDeg: 270, speedKt: 6, gustKt: 0, turbulence: 0.2 },
    runway: { ...MAIN_RUNWAY, id: 'rwy27s', length: 1900 },
    env: { time: 'dusk', visibilityM: null, rain: 0, overcast: false },
  },
  {
    id: 'engine',
    name: 'Engine Failure',
    icon: '🔥',
    blurb: 'The left engine quits on final. Rudder, power, land.',
    difficulty: 3,
    wind: { fromDeg: 270, speedKt: 6, gustKt: 0, turbulence: 0.2 },
    runway: MAIN_RUNWAY,
    env: CLEAR,
    engineFailAtS: 5,
  },
  {
    id: 'windshear',
    name: 'Windshear',
    icon: '🌪️',
    blurb: 'A microburst sits on final. Speed jumps, then drops away.',
    difficulty: 3,
    wind: { fromDeg: 270, speedKt: 8, gustKt: 3, turbulence: 0.4, microburst: { z: 1500, radius: 550, outflowMs: 11, downdraftMs: 5.5 } },
    runway: MAIN_RUNWAY,
    env: { time: 'day', visibilityM: 12000, rain: 0.3, overcast: true },
  },
  {
    id: 'goaround',
    name: 'Go-Around',
    icon: '🚧',
    blurb: 'A jet taxis onto the runway. Go around, fly the lap through the rings, land.',
    difficulty: 3,
    wind: { fromDeg: 270, speedKt: 6, gustKt: 0, turbulence: 0.2 },
    runway: MAIN_RUNWAY,
    env: CLEAR,
    goAround: true,
  },
]

export function challengeById(id: string) {
  return LANDING_CHALLENGES.find((c) => c.id === id) ?? LANDING_CHALLENGES[0]
}

/** Where every approach starts: metres before the threshold (about 35 s of flying at approach speed). */
export const APPROACH_START_M = 2600
