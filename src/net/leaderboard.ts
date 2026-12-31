// Leaderboard storage. Uses Supabase (shared by every player) when VITE_SUPABASE_URL and
// VITE_SUPABASE_ANON_KEY are set at build time; otherwise scores are kept on this device.

export interface ScoreEntry {
  pilot: string
  challengeId: string
  score: number
  sinkFpm: number
  assists: boolean
  at: string
}

export interface Ranked extends ScoreEntry {
  rank: number
}

export interface Board {
  /** Best score per pilot, highest first. */
  entries: Ranked[]
  /** 'worldwide' when scores are shared, 'device' when only this browser's scores are shown. */
  scope: 'worldwide' | 'device'
  error?: string
}

const SB_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.replace(/\/$/, '')
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const SHARED = !!(SB_URL && SB_KEY)

const LOCAL_KEY = 'greased.scores'

export function cleanName(raw: string) {
  const n = raw.replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16)
  return n || 'Pilot'
}

function localAll(): ScoreEntry[] {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '[]') as ScoreEntry[]
  } catch {
    return []
  }
}

async function sbFetch(path: string, init: RequestInit = {}) {
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SB_KEY!, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  })
  if (!res.ok) throw new Error(`Leaderboard ${res.status}`)
  return res
}

interface Row {
  pilot: string
  challenge_id: string
  score: number
  sink_fpm: number
  assists: boolean
  created_at: string
}
const fromRow = (r: Row): ScoreEntry => ({ pilot: r.pilot, challengeId: r.challenge_id, score: r.score, sinkFpm: r.sink_fpm, assists: r.assists, at: r.created_at })

/** Saves a score. Always kept locally too, so the device board works offline. */
export async function submitScore(e: ScoreEntry): Promise<void> {
  const all = localAll()
  all.push(e)
  all.sort((a, b) => b.score - a.score)
  localStorage.setItem(LOCAL_KEY, JSON.stringify(all.slice(0, 500)))
  if (!SHARED) return
  await sbFetch('scores', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ pilot: e.pilot, challenge_id: e.challengeId, score: e.score, sink_fpm: Math.round(e.sinkFpm), assists: e.assists }),
  })
}

async function fetchEntries(challengeId: string | null): Promise<{ list: ScoreEntry[]; scope: Board['scope']; error?: string }> {
  if (SHARED) {
    try {
      const filter = challengeId ? `&challenge_id=eq.${encodeURIComponent(challengeId)}` : ''
      const res = await sbFetch(`scores?select=pilot,challenge_id,score,sink_fpm,assists,created_at${filter}&order=score.desc,created_at.asc&limit=2000`)
      return { list: ((await res.json()) as Row[]).map(fromRow), scope: 'worldwide' }
    } catch (err) {
      const list = localAll().filter((e) => !challengeId || e.challengeId === challengeId)
      return { list, scope: 'device', error: (err as Error).message }
    }
  }
  return { list: localAll().filter((e) => !challengeId || e.challengeId === challengeId), scope: 'device' }
}

const rankList = (list: ScoreEntry[]): Ranked[] => {
  const out: Ranked[] = []
  let prev = -1
  let rank = 0
  list.forEach((e, i) => {
    if (e.score !== prev) rank = i + 1
    prev = e.score
    out.push({ ...e, rank })
  })
  return out
}

/** Top pilots on one challenge: each pilot's best score. */
export async function challengeBoard(challengeId: string): Promise<Board> {
  const { list, scope, error } = await fetchEntries(challengeId)
  const best = new Map<string, ScoreEntry>()
  for (const e of list) {
    const k = e.pilot.toLowerCase()
    const cur = best.get(k)
    if (!cur || e.score > cur.score) best.set(k, e)
  }
  const sorted = [...best.values()].sort((a, b) => b.score - a.score || a.at.localeCompare(b.at))
  return { entries: rankList(sorted), scope, error }
}

/** Overall: each pilot's best score on every challenge, added up. */
export async function overallBoard(): Promise<Board & { challenges: Map<string, number> }> {
  const { list, scope, error } = await fetchEntries(null)
  const best = new Map<string, Map<string, ScoreEntry>>()
  for (const e of list) {
    const k = e.pilot.toLowerCase()
    if (!best.has(k)) best.set(k, new Map())
    const m = best.get(k)!
    const cur = m.get(e.challengeId)
    if (!cur || e.score > cur.score) m.set(e.challengeId, e)
  }
  const counts = new Map<string, number>()
  const totals: ScoreEntry[] = [...best.values()].map((m) => {
    const entries = [...m.values()]
    const sum = entries.reduce((a, e) => a + e.score, 0)
    const first = entries[0]
    counts.set(first.pilot.toLowerCase(), entries.length)
    return { ...first, challengeId: 'all', score: sum, at: entries.map((e) => e.at).sort()[0] }
  })
  totals.sort((a, b) => b.score - a.score || a.at.localeCompare(b.at))
  return { entries: rankList(totals), scope, error, challenges: counts }
}
