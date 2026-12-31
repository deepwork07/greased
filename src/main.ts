import './style.css'
import { B777_300ER } from './config/aircraft'
import { APPROACH_START_M, LANDING_CHALLENGES, challengeById, type Challenge } from './config/challenges'
import { Game } from './game/game'
import { isTouch } from './util/device'
import type { ScenarioSetup, Simulation } from './sim/simulation'
import { scoreFlight, type Score } from './game/scoring'
import { challengeBoard, cleanName, overallBoard, submitScore } from './net/leaderboard'

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T
const app = $('#app')

const NAME_KEY = 'greased.name'
const nameInput = $<HTMLInputElement>('#pilot-name')
nameInput.value = localStorage.getItem(NAME_KEY) ?? ''

let lastSetup: ScenarioSetup | null = null
const CH_KEY = 'greased.challenge'
let challenge: Challenge = challengeById(localStorage.getItem(CH_KEY) ?? 'calm')

const grid = $('#challenges')
grid.innerHTML = LANDING_CHALLENGES.map(
  (c) => `<button class="ch" data-id="${c.id}">
    <span class="ch-icon">${c.icon}</span>
    <span class="ch-name">${c.name}</span>
    <span class="ch-diff">${'●'.repeat(c.difficulty)}${'○'.repeat(3 - c.difficulty)}</span>
    <span class="ch-blurb">${c.blurb}</span>
  </button>`,
).join('')
function selectChallenge(c: Challenge) {
  challenge = c
  localStorage.setItem(CH_KEY, c.id)
  for (const b of grid.querySelectorAll<HTMLElement>('.ch')) b.classList.toggle('selected', b.dataset.id === c.id)
  $('#fly-label').textContent = c.name
}
grid.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('.ch')
  if (b) selectChallenge(challengeById(b.dataset.id!))
})
selectChallenge(challenge)

const ASSIST_KEY = 'greased.assists'
let assistsOn = localStorage.getItem(ASSIST_KEY) !== 'off'
const assistBtn = $('#assists')
function renderAssists() {
  assistBtn.classList.toggle('on', assistsOn)
  assistBtn.querySelector('b')!.textContent = assistsOn ? 'ON' : 'OFF (realistic)'
}
assistBtn.addEventListener('click', () => {
  assistsOn = !assistsOn
  localStorage.setItem(ASSIST_KEY, assistsOn ? 'on' : 'off')
  renderAssists()
})
renderAssists()
document.body.classList.toggle('touch', isTouch)

function showError(msg: string) {
  const box = $('#error')
  box.textContent = msg
  box.classList.add('visible')
}
$('#error').addEventListener('click', () => location.reload())
addEventListener('error', (e) => showError(`Something went wrong: ${e.message}. Tap to reload.`))
addEventListener('unhandledrejection', (e) => showError(`Something went wrong: ${String((e as PromiseRejectionEvent).reason)}. Tap to reload.`))

const game = new Game(app, {
  onEnd: (sim) => showResult(sim),
  onPause: () => togglePause(),
  onError: showError,
})

function show(id: string | null) {
  for (const el of document.querySelectorAll<HTMLElement>('.screen')) el.classList.toggle('visible', el.id === id)
}

function buildSetup(c = challenge): ScenarioSetup {
  return {
    aircraft: B777_300ER,
    mode: 'landing',
    challengeId: c.id,
    mass: B777_300ER.defaultLandingMass,
    runway: c.runway,
    wind: c.wind,
    seed: (Math.random() * 2 ** 31) | 0,
    startDistM: APPROACH_START_M,
    startOffsetM: Math.round((Math.random() - 0.5) * 40),
    engineFailAtS: c.engineFailAtS,
    goAround: c.goAround,
    easy: assistsOn,
  }
}

async function goFullscreen() {
  if (!isTouch) return
  try {
    await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' })
  } catch {
    /* not supported (iOS Safari) */
  }
}

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()))
let loading = false

/** Shows the loading screen, builds the scene, compiles shaders in the background, then starts. */
async function fly(setup = buildSetup()) {
  if (loading) return
  loading = true
  const name = nameInput.value.trim().slice(0, 16)
  if (name) localStorage.setItem(NAME_KEY, name)
  lastSetup = setup
  game.audio.init()
  void goFullscreen()
  $('#loading-label').textContent = `${challengeById(setup.challengeId).icon} ${challengeById(setup.challengeId).name}`
  show('loading')
  // Let the loading screen paint before the heavy scene build.
  await nextFrame()
  await nextFrame()
  try {
    game.start(setup, challengeById(setup.challengeId))
    game.pause(true)
    await game.warmUp()
    await nextFrame()
    show(null)
    game.pause(false)
  } catch (e) {
    showError(`Could not start the flight: ${(e as Error).message}. Tap to reload.`)
  } finally {
    loading = false
  }
}

function togglePause() {
  if (game.phase === 'flying') {
    game.pause(true)
    show('pause')
  } else if (game.phase === 'paused') {
    game.pause(false)
    show(null)
  }
}

function toMenu() {
  game.stop()
  show('menu')
}

const fmt = (v: number, d = 0) => v.toFixed(d)

function showResult(sim: Simulation) {
  const log = sim.log
  const td = log.touchdown
  const title = $('#result-title')
  const sub = $('#result-sub')
  const rows = $('#result-rows')
  const crashed = sim.endReason === 'crash'
  $('#result-challenge').textContent = `${challengeById(sim.setup.challengeId).icon} ${challengeById(sim.setup.challengeId).name}`
  title.textContent = crashed ? 'CRASH' : sim.endReason === 'flewAway' ? 'GO-AROUND' : td ? 'LANDED' : 'FLIGHT ENDED'
  title.className = crashed ? 'bad' : 'good'
  const score = scoreFlight(sim)
  sub.textContent = crashed ? (log.crash ?? '') : sim.endReason === 'flewAway' ? 'You left the approach without landing.' : gradeLine(score.grade)
  renderScore(score)
  void saveAndRank(sim, score)
  const r: [string, string, string?][] = []
  if (td) {
    const sinkClass = td.sinkFpm < 240 ? 'good' : td.sinkFpm < 600 ? 'warn' : 'bad'
    r.push(['Sink rate', `${fmt(td.sinkFpm)} ft/min`, sinkClass])
    r.push(['Peak load', `${log.peakG.toFixed(2)} g`, log.peakG < 1.5 ? 'good' : log.peakG < 2 ? 'warn' : 'bad'])
    r.push(['Touchdown point', `${fmt(td.distFromThrM)} m past threshold`, td.distFromThrM > 150 && td.distFromThrM < 900 ? 'good' : 'warn'])
    r.push(['Centreline', `${Math.abs(td.offsetM).toFixed(1)} m ${td.offsetM > 0 ? 'right' : 'left'}`, Math.abs(td.offsetM) < 3 ? 'good' : Math.abs(td.offsetM) < 8 ? 'warn' : 'bad'])
    r.push(['Airspeed', `${fmt(td.iasKt)} kt (Vapp ${fmt(sim.d.vApp / 0.514444)})`])
    r.push(['Pitch / bank', `${td.pitchDeg.toFixed(1)}° / ${td.bankDeg.toFixed(1)}°`])
    r.push(['Crab at touchdown', `${Math.abs(td.crabDeg).toFixed(1)}°`])
    if (log.bounces) r.push(['Bounces', String(log.bounces), 'bad'])
    if (td.noseFirst) r.push(['Nose wheel first', 'yes', 'bad'])
    if (log.tailStrike) r.push(['Tail strike', 'yes', 'bad'])
    if (log.excursion) r.push(['Runway excursion', 'yes', 'bad'])
    if (log.undershoot) r.push(['Landed short', 'yes', 'bad'])
    if (sim.setup.goAround) r.push(['Go-around flown', log.goAroundDone ? 'yes' : 'no', log.goAroundDone ? 'good' : 'bad'])
    if (log.stopDistM !== null) r.push(['Stopped at', `${fmt(log.stopDistM)} m (${fmt(sim.rwy.length - log.stopDistM)} m remaining)`])
  }
  ($('#result-details') as HTMLDetailsElement).open = false
  rows.innerHTML = r.map(([k, v, c]) => `<div class="row"><span>${k}</span><b class="${c ?? ''}">${v}</b></div>`).join('')
  show('result')
}

const GRADE_LINES: Record<Score['grade'], string> = {
  S: 'Greased it! Passengers barely felt a thing.',
  A: 'Lovely landing. Very smooth.',
  B: 'Good, safe landing.',
  C: 'Firm but safe. Room to improve.',
  D: 'That one rattled the cabin.',
  F: 'Not one for the logbook.',
}
const gradeLine = (g: Score['grade']) => GRADE_LINES[g]

const esc = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function renderScore(score: Score) {
  const el = $('#result-score')
  if (!score.parts.length) {
    el.innerHTML = ''
    return
  }
  const parts = score.parts
    .map((p) =>
      p.max
        ? `<div class="score-part"><span>${p.label}<em>${esc(p.detail)}</em></span><b>${p.points}/${p.max}</b><i style="--f:${(p.points / p.max) * 100}%"></i></div>`
        : `<div class="score-part pen"><span>${p.label}</span><b>${p.points}</b></div>`,
    )
    .join('')
  el.innerHTML = `<div class="score-big"><b>${score.total}</b><small>out of 100</small><span class="grade ${score.grade}">${score.grade}</span></div><div class="score-parts">${parts}</div>`
}

function pilotName() {
  let n = nameInput.value.trim() || localStorage.getItem(NAME_KEY) || ''
  if (!n) {
    // No name typed: give a stable random call sign so players don't all merge into one "Pilot".
    n = `Pilot ${100 + Math.floor(Math.random() * 900)}`
    localStorage.setItem(NAME_KEY, n)
    nameInput.value = n
  }
  return cleanName(n)
}

async function saveAndRank(sim: Simulation, score: Score) {
  const line = $('#result-rank')
  line.textContent = ''
  if (!sim.log.touchdown || sim.endReason === 'crash') return
  const pilot = pilotName()
  const challengeId = sim.setup.challengeId
  line.textContent = 'Saving score…'
  try {
    await submitScore({ pilot, challengeId, score: score.total, sinkFpm: sim.log.touchdown.sinkFpm, assists: !!sim.setup.easy, at: new Date().toISOString() })
  } catch {
    line.textContent = 'Could not reach the online leaderboard. Score saved on this device.'
    return
  }
  const board = await challengeBoard(challengeId)
  const me = board.entries.find((e) => e.pilot.toLowerCase() === pilot.toLowerCase())
  if (!me) return
  const best = me.score > score.total ? ` Your best here is ${me.score}.` : me.score === score.total ? ' New personal best!' : ''
  line.textContent = `${pilot}: rank #${me.rank} of ${board.entries.length} on ${challengeById(challengeId).name}${board.scope === 'device' ? ' (this device)' : ''}.${best}`
}

// ---- Leaderboard screen ----
let boardTab = 'all'
let boardReturn = 'menu'

function openBoard(from: string, tab = boardTab) {
  boardReturn = from
  boardTab = tab
  const tabs = $('#board-tabs')
  tabs.innerHTML = [`<button data-t="all">🌍 All challenges</button>`, ...LANDING_CHALLENGES.map((c) => `<button data-t="${c.id}">${c.icon} ${c.name}</button>`)].join('')
  for (const b of tabs.querySelectorAll<HTMLButtonElement>('button')) b.addEventListener('click', () => loadBoard(b.dataset.t!))
  show('board')
  void loadBoard(tab)
}

async function loadBoard(tab: string) {
  boardTab = tab
  for (const b of document.querySelectorAll<HTMLButtonElement>('#board-tabs button')) b.classList.toggle('selected', b.dataset.t === tab)
  const list = $('#board-list')
  list.innerHTML = '<div class="board-empty">Loading…</div>'
  const me = pilotName().toLowerCase()
  const medal = (r: number) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : String(r))
  let html = ''
  let scopeText = ''
  if (tab === 'all') {
    const b = await overallBoard()
    if (boardTab !== tab) return
    scopeText = b.scope
    html = b.entries
      .slice(0, 100)
      .map((e) => `<div class="board-row${e.pilot.toLowerCase() === me ? ' me' : ''}"><span class="pos">${medal(e.rank)}</span><span>${esc(e.pilot)}</span><small>${b.challenges.get(e.pilot.toLowerCase()) ?? 0}/${LANDING_CHALLENGES.length} challenges</small><b>${e.score}</b></div>`)
      .join('')
  } else {
    const b = await challengeBoard(tab)
    if (boardTab !== tab) return
    scopeText = b.scope
    html = b.entries
      .slice(0, 100)
      .map((e) => `<div class="board-row${e.pilot.toLowerCase() === me ? ' me' : ''}"><span class="pos">${medal(e.rank)}</span><span>${esc(e.pilot)}</span><small>${Math.round(e.sinkFpm)} fpm${e.assists ? '' : ' · no assists'}</small><b>${e.score}</b></div>`)
      .join('')
  }
  $('#board-scope').textContent =
    tab === 'all'
      ? `Each pilot's best score on every challenge, added up (max ${LANDING_CHALLENGES.length * 100}).${scopeText === 'device' ? ' Scores on this device.' : ' All players.'}`
      : `Best landing per pilot.${scopeText === 'device' ? ' Scores on this device.' : ' All players.'}`
  list.innerHTML = html || '<div class="board-empty">No landings yet. Be the first!</div>'
}

$('#open-board').addEventListener('click', () => openBoard('menu', 'all'))
$('#result-board').addEventListener('click', () => openBoard('result', lastSetup?.challengeId ?? 'all'))
$('#board-back').addEventListener('click', () => show(boardReturn))

$('#fly').addEventListener('click', () => fly())
$('#resume').addEventListener('click', () => togglePause())
$('#restart').addEventListener('click', () => fly(lastSetup ? { ...lastSetup, seed: (Math.random() * 2 ** 31) | 0 } : undefined))
$('#quit').addEventListener('click', toMenu)
$('#retry').addEventListener('click', () => fly(lastSetup ? { ...lastSetup, seed: (Math.random() * 2 ** 31) | 0 } : undefined))
$('#to-menu').addEventListener('click', toMenu)
$('#mute').addEventListener('click', (e) => {
  game.audio.init()
  ;(e.currentTarget as HTMLElement).textContent = game.audio.toggleMute() ? 'Sound: off' : 'Sound: on'
})
document.addEventListener('contextmenu', (e) => e.preventDefault())
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'flying') togglePause()
})

// Debug hook for automated testing.
;(window as unknown as { greased: unknown }).greased = { game, fly }

show('menu')
// Dev convenience: ?fly skips the menu (used for automated screenshots).
const devParams = new URLSearchParams(location.search)
if (devParams.has('debug')) {
  const box = document.createElement('div')
  box.style.cssText = 'position:fixed;left:4px;right:4px;bottom:4px;z-index:99;font:11px monospace;color:#0f0;background:rgba(0,0,0,.75);padding:4px;pointer-events:none;word-break:break-all'
  document.body.appendChild(box)
  setInterval(() => (box.textContent = game.debugInfo()), 500)
}
if (import.meta.env.DEV && devParams.has('fly')) {
  if (devParams.get('ch')) selectChallenge(challengeById(devParams.get('ch')!))
  void fly({ ...buildSetup(), startDistM: Number(devParams.get('dist') ?? APPROACH_START_M), startOffsetM: 0 }).then(() => {
    if (devParams.get('cam') === 'cockpit') game.toggleView()
    if (devParams.get('orbit')) game.debugOrbit(Number(devParams.get('orbit')))
    if (devParams.has('nohud')) document.body.classList.add('nohud')
    if (devParams.get('gear')) game.debugGear = Number(devParams.get('gear'))
    if (devParams.get('t')) game.debugAdvance(Number(devParams.get('t')), { lapStarted: devParams.has('lap') })
    if (devParams.has('result') && game.sim) showResult(game.sim)
    if (devParams.has('board')) setTimeout(() => openBoard('menu', devParams.get('board') || 'all'), 500)
  })
}
