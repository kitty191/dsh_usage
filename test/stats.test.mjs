// M2 tests: aggregation is pure, so every case here is a hand-written fixture
// with a fixed clock. No files, no DSH, no sleeping.
import test from 'node:test'
import assert from 'node:assert/strict'

import {
  aggregateSessions,
  computeCacheHitRate,
  dayKey,
  estimateCost,
  hourOf,
  readUsage,
  summarizeSession,
} from '../lib/stats.mjs'

const at = (iso) => Date.parse(iso)
const NOW = at('2026-01-03T04:00:00Z') // 2026-01-03 12:00 Beijing

function usageEvent(iso, usage, model) {
  return {
    type: 'assistant/message',
    time: at(iso),
    data: {
      usage,
      message: model ? { source: { kind: 'model', model } } : {},
    },
  }
}

function session(events, extra = {}) {
  return {
    sessionId: 'session-a',
    events: [{ type: 'session', id: 'session-a', createdAt: at('2026-01-01T02:00:00Z') }, ...events],
    badLines: 0,
    ...extra,
  }
}

test('dayKey and hourOf honor explicit timezone offsets and local default', () => {
  // Explicit Beijing offset (+480 min)
  assert.equal(dayKey(at('2026-01-01T15:59:59Z'), 480), '2026-01-01')
  assert.equal(dayKey(at('2026-01-01T16:00:00Z'), 480), '2026-01-02')
  assert.equal(hourOf(at('2026-01-01T16:30:00Z'), 480), 0)
  // Explicit New York EST offset (-300 min)
  assert.equal(dayKey(at('2026-01-02T04:59:59Z'), -300), '2026-01-01')
  assert.equal(dayKey(at('2026-01-02T05:00:00Z'), -300), '2026-01-02')
  assert.equal(hourOf(at('2026-01-02T05:30:00Z'), -300), 0)
})

test('readUsage trusts totalTokens and never double counts reasoning', () => {
  const withTotal = readUsage({
    inputTokens: 10,
    outputTokens: 5,
    cacheReadTokens: 3,
    cacheWriteTokens: 2,
    reasoningTokens: 4,
    totalTokens: 20,
  })
  assert.deepEqual(withTotal, { total: 20, input: 10, output: 5, cacheRead: 3, cacheWrite: 2, reasoning: 4 })

  const withoutTotal = readUsage({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 })
  assert.equal(withoutTotal.total, 20)
  assert.equal(readUsage(null), null)
})

test('aggregates per day and falls back to the request model', () => {
  const report = aggregateSessions(
    [
      session([
        { type: 'request/context', time: at('2026-01-01T02:00:01Z'), data: { model: 'fallback-model' } },
        usageEvent('2026-01-01T04:00:00Z', { inputTokens: 10, outputTokens: 5, cacheReadTokens: 20, totalTokens: 35 }, 'model-one'),
        usageEvent('2026-01-02T01:00:00Z', { inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
      ]),
    ],
    { now: NOW },
  )

  assert.equal(report.totals.tokens, 37)
  assert.equal(report.totals.sessions, 1)
  assert.equal(report.totals.usageSessions, 1)
  assert.deepEqual(Object.keys(report.days), ['2026-01-01', '2026-01-02'])
  assert.equal(report.days['2026-01-01'].tokens, 35)
  assert.deepEqual(report.days['2026-01-01'].models, { 'model-one': 35 })
  assert.deepEqual(report.days['2026-01-02'].models, { 'fallback-model': 2 })
  assert.deepEqual(
    report.models.map((m) => [m.model, m.tokens]),
    [
      ['model-one', 35],
      ['fallback-model', 2],
    ],
  )
  assert.equal(report.range.firstDay, '2026-01-01')
  assert.equal(report.range.lastDay, '2026-01-02')
  assert.equal(report.range.activeDays, 2)
})

test('counts turns, steps, tools, effort and the longest turn', () => {
  const start = at('2026-01-01T04:00:00Z')
  const report = aggregateSessions(
    [
      session([
        { type: 'request/header', time: start, data: { header: { config: { reasoningEffort: 'max' } } } },
        { type: 'turn/start', time: start, data: { turn: 1 } },
        { type: 'step/start', time: start + 1000, data: { turn: 1, step: 1 } },
        { type: 'tool/call', time: start + 2000, data: { name: 'bash' } },
        { type: 'tool/call', time: start + 3000, data: { name: 'bash' } },
        { type: 'tool/call', time: start + 4000, data: { name: 'read' } },
        { type: 'turn/end', time: start + 60_000, data: { turn: 1 } },
        { type: 'turn/start', time: start + 120_000, data: { turn: 2 } },
      ]),
    ],
    { now: NOW },
  )

  assert.equal(report.totals.turns, 2)
  assert.equal(report.totals.steps, 1)
  assert.equal(report.insights.longestTurn.ms, 60_000)
  assert.equal(report.insights.longestTurn.turn, 1)
  assert.deepEqual(
    report.insights.reasoning.map((r) => [r.effort, r.requests]),
    [['max', 1]],
  )
  assert.deepEqual(
    report.insights.tools.map((t) => [t.name, t.calls]),
    [
      ['bash', 2],
      ['read', 1],
    ],
  )
  assert.equal(report.insights.tools[0].share, 2 / 3)
})

test('streaks count consecutive active days and survive a quiet midnight', () => {
  const events = [
    usageEvent('2026-01-01T04:00:00Z', { inputTokens: 1, totalTokens: 1 }),
    usageEvent('2026-01-02T04:00:00Z', { inputTokens: 1, totalTokens: 1 }),
    usageEvent('2026-01-03T04:00:00Z', { inputTokens: 1, totalTokens: 1 }),
  ]

  const whileActive = aggregateSessions([session(events)], { now: NOW })
  assert.deepEqual(whileActive.insights.streak.longest, { days: 3, from: '2026-01-01', to: '2026-01-03' })
  assert.deepEqual(whileActive.insights.streak.current, { days: 3, from: '2026-01-01', to: '2026-01-03' })

  // Just after midnight on Jan 4: nothing recorded yet, streak must not reset.
  const justAfterMidnight = aggregateSessions([session(events)], { now: at('2026-01-03T16:05:00Z') })
  assert.deepEqual(justAfterMidnight.insights.streak.current, { days: 3, from: '2026-01-01', to: '2026-01-03' })

  // Two quiet days later the streak is over.
  const twoDaysLater = aggregateSessions([session(events)], { now: at('2026-01-05T04:00:00Z') })
  assert.equal(twoDaysLater.insights.streak.current.days, 0)
  assert.equal(twoDaysLater.insights.peakDay.tokens, 1)
})

test('an empty history produces a zeroed report, not NaN', () => {
  const report = aggregateSessions([], { now: NOW })
  assert.equal(report.totals.tokens, 0)
  assert.equal(report.totals.sessions, 0)
  assert.equal(report.insights.peakDay, null)
  assert.equal(report.insights.longestTurn, null)
  assert.deepEqual(report.insights.streak.current, { days: 0, from: null, to: null })
  assert.deepEqual(report.insights.reasoning, [])
  assert.deepEqual(report.models, [])
  assert.equal(report.range.firstDay, null)
})

test('computes disjoint cache hit rate and time-window reports', () => {
  const sOld = {
    sessionId: 'session-old',
    events: [
      { type: 'session', id: 'session-old', createdAt: at('2025-11-10T02:00:00Z') },
      { type: 'request/header', time: at('2025-11-10T02:01:00Z'), data: { header: { config: { reasoningEffort: 'low' } } } },
      { type: 'tool/call', time: at('2025-11-10T02:02:00Z'), data: { name: 'legacy_tool' } },
      usageEvent(
        '2025-11-10T02:03:00Z',
        { inputTokens: 100, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 50, totalTokens: 1050 },
        'deepseek-v3',
      ),
    ],
    badLines: 0,
  }
  const sRecent = {
    sessionId: 'session-recent',
    events: [
      { type: 'session', id: 'session-recent', createdAt: at('2026-01-01T02:00:00Z') },
      { type: 'request/header', time: at('2026-01-03T02:00:00Z'), data: { header: { config: { reasoningEffort: 'max' } } } },
      { type: 'turn/start', time: at('2026-01-03T02:00:00Z'), data: { turn: 1 } },
      { type: 'tool/call', time: at('2026-01-03T02:00:10Z'), data: { name: 'run_code' } },
      usageEvent(
        '2026-01-03T02:00:30Z',
        { inputTokens: 50, cacheReadTokens: 400, cacheWriteTokens: 50, outputTokens: 100, reasoningTokens: 60, totalTokens: 600 },
        'deepseek-flash',
      ),
      { type: 'turn/end', time: at('2026-01-03T02:02:00Z'), data: { turn: 1 } },
    ],
    badLines: 0,
  }

  assert.equal(computeCacheHitRate({ input: 50, cacheRead: 400, cacheWrite: 50 }), 0.8)
  assert.equal(computeCacheHitRate({ input: 0, cacheRead: 0, cacheWrite: 0 }), 0)

  const fromRaw = aggregateSessions([sOld, sRecent], { now: NOW })
  const fromSummaries = aggregateSessions([summarizeSession(sOld), summarizeSession(sRecent)], { now: NOW })
  assert.deepEqual(fromSummaries, fromRaw)

  assert.equal(fromRaw.totals.tokens, 1650)
  assert.equal(fromRaw.totals.cacheHitRate, 1300 / 1500)
  assert.equal(fromRaw.insights.longestTurn.day, '2026-01-03')
  assert.equal(fromRaw.days['2026-01-03'].activeSessions, 1)
  assert.equal(fromRaw.days['2026-01-03'].cacheHitRate, 0.8)

  assert.equal(fromRaw.windows.today.totals.tokens, 600)
  assert.equal(fromRaw.windows.today.totals.sessions, 1)
  assert.equal(fromRaw.windows.today.models[0].model, 'deepseek-flash')
  assert.equal(fromRaw.windows.today.insights.tools[0].name, 'run_code')

  assert.equal(fromRaw.windows.d7.totals.tokens, 600)
  assert.equal(fromRaw.windows.d30.totals.tokens, 600)
})

test('aggregates workspaces, delegation, agent presets, 24h hours and cost estimates', () => {
  const mainSession = {
    sessionId: 'session-main',
    truncatedTail: true,
    events: [
      {
        type: 'session',
        id: 'session-main',
        createdAt: at('2026-01-03T01:00:00Z'), // 09:00 UTC+8
        cwd: '/Users/dev/Desktop/dsh',
        delegationDepth: 0,
        agentPreset: 'coding-pro',
      },
      { type: 'turn/start', time: at('2026-01-03T01:00:00Z'), data: { turn: 1 } },
      usageEvent(
        '2026-01-03T01:15:00Z',
        { inputTokens: 100_000, cacheReadTokens: 900_000, cacheWriteTokens: 0, outputTokens: 100_000, totalTokens: 1_100_000 },
        'deepseek-flash',
      ),
    ],
    badLines: 0,
  }
  const subSession = {
    sessionId: 'session-sub',
    events: [
      {
        type: 'session',
        id: 'session-sub',
        createdAt: at('2026-01-03T06:00:00Z'), // 14:00 UTC+8
        cwd: '/Users/dev/Desktop/dsh',
        delegationDepth: 1,
        agentPreset: 'researcher',
      },
      { type: 'turn/start', time: at('2026-01-03T06:00:00Z'), data: { turn: 1 } },
      usageEvent(
        '2026-01-03T06:10:00Z',
        { inputTokens: 50_000, cacheReadTokens: 450_000, cacheWriteTokens: 0, outputTokens: 50_000, totalTokens: 550_000 },
        'deepseek-flash',
      ),
    ],
    badLines: 0,
  }

  const report = aggregateSessions([mainSession, subSession], { now: NOW, tzOffsetMinutes: 480 })
  assert.equal(report.timezone.offsetMinutes, 480)
  assert.equal(report.meta.truncatedTails, 1)

  // Workspaces
  assert.equal(report.workspaces.length, 1)
  assert.equal(report.workspaces[0].name, 'dsh')
  assert.equal(report.workspaces[0].tokens, 1_650_000)
  assert.equal(report.workspaces[0].sessions, 2)
  assert.equal(report.days['2026-01-03'].workspaces.dsh, 1_650_000)

  // Main vs Subagent delegation split
  assert.equal(report.delegation.main.tokens, 1_100_000)
  assert.equal(report.delegation.main.sessions, 1)
  assert.equal(report.delegation.subagent.tokens, 550_000)
  assert.equal(report.delegation.subagent.sessions, 1)

  // Agent presets
  assert.deepEqual(
    report.presets.map((p) => [p.preset, p.tokens]),
    [
      ['coding-pro', 1_100_000],
      ['researcher', 550_000],
    ],
  )

  // 24-hour distribution (hours 9 and 14 in UTC+8)
  assert.equal(report.hours.length, 24)
  assert.equal(report.hours[9], 1_100_000)
  assert.equal(report.hours[14], 550_000)

  // Reference CNY cost & cache savings:
  // cacheRead=1.35M @ 0.2 = 0.27; input=0.15M @ 2.0 = 0.30; output=0.15M @ 3.0 = 0.45 => 1.02
  // cacheSaved = 1.35M * (2.0 - 0.2) = 2.43
  assert.equal(report.cost.estimated, 1.02)
  assert.equal(report.cost.cacheSaved, 2.43)
  assert.equal(estimateCost({ input: 0, cacheRead: 1_000_000, cacheWrite: 0, output: 0 }).cacheSaved, 1.8)
})
