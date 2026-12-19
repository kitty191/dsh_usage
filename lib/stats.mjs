// dsh-usage — aggregation layer.
// 设计说明：docs/modules/stats.md
//
// Pure functions: events in, numbers out. No file access, no clock reads
// (the caller passes `now` when it matters), no network. That is what makes
// every number here cheap to test with hand-written fixtures.
//
// Token formula (verified against 792 real usage records: 100% agreement):
//   totalTokens === inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens
// Counts are disjoint: `inputTokens` is uncached input only, so prompt input is
// `inputTokens + cacheReadTokens + cacheWriteTokens` and cache hit rate is
// `cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens)`.
// `reasoningTokens` is already part of outputTokens, so it is reported but
// never added to the total.
const DAY_MS = 86_400_000
const BEIJING_OFFSET_MS = 8 * 3_600_000
const SUMMARY_TAG = Symbol.for('dsh-usage.sessionSummary')

/** Calendar day (YYYY-MM-DD) in Beijing time, the boundary DSH itself uses. */
export function dayKey(ms) {
  return new Date(ms + BEIJING_OFFSET_MS).toISOString().slice(0, 10)
}

export function shiftDayKey(key, offsetDays) {
  return new Date(Date.parse(`${key}T00:00:00Z`) + offsetDays * DAY_MS).toISOString().slice(0, 10)
}

function previousDayKey(key) {
  return shiftDayKey(key, -1)
}

function num(value) {
  return Number.isFinite(value) ? value : 0
}

/** Prompt cache hit rate: cacheRead / (uncachedInput + cacheRead + cacheWrite). */
export function computeCacheHitRate(bucket) {
  if (!bucket) return 0
  const promptTokens = num(bucket.input) + num(bucket.cacheRead) + num(bucket.cacheWrite)
  return promptTokens > 0 ? num(bucket.cacheRead) / promptTokens : 0
}

/** Normalize one `assistant/message.data.usage` record. */
export function readUsage(usage) {
  if (!usage || typeof usage !== 'object') return null
  const input = num(usage.inputTokens)
  const output = num(usage.outputTokens)
  const cacheRead = num(usage.cacheReadTokens)
  const cacheWrite = num(usage.cacheWriteTokens)
  const reasoning = num(usage.reasoningTokens)
  const total = Number.isFinite(usage.totalTokens)
    ? usage.totalTokens
    : input + output + cacheRead + cacheWrite
  return { total, input, output, cacheRead, cacheWrite, reasoning }
}

function emptyUsageTotals() {
  return {
    tokens: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
  }
}

function emptyDay() {
  return {
    tokens: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    cacheHitRate: 0,
    steps: 0,
    turns: 0,
    sessions: 0,
    usageSessions: 0,
    activeSessions: 0,
    models: {},
  }
}

function addUsage(target, usage) {
  target.tokens += usage.total
  target.input += usage.input
  target.output += usage.output
  target.cacheRead += usage.cacheRead
  target.cacheWrite += usage.cacheWrite
  target.reasoning += usage.reasoning
}

function addUsageCounters(target, source) {
  target.tokens += source.tokens
  target.input += source.input
  target.output += source.output
  target.cacheRead += source.cacheRead
  target.cacheWrite += source.cacheWrite
  target.reasoning += source.reasoning
}

function bump(map, key, count = 1) {
  map.set(key, (map.get(key) ?? 0) + count)
}

function mergeCountMap(target, source) {
  for (const [key, count] of source.entries()) {
    bump(target, key, count)
  }
}

function createSliceBucket() {
  return {
    usage: emptyUsageTotals(),
    steps: 0,
    turns: 0,
    models: new Map(),
    efforts: new Map(),
    tools: new Map(),
    longestTurn: null,
  }
}

function getModelEntry(map, name) {
  let entry = map.get(name)
  if (!entry) {
    entry = {
      model: name,
      tokens: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      calls: 0,
    }
    map.set(name, entry)
  }
  return entry
}

function mergeModelMaps(target, source) {
  for (const [name, item] of source.entries()) {
    const entry = getModelEntry(target, name)
    addUsageCounters(entry, item)
    entry.calls += item.calls
  }
}

/**
 * Reduce a single decoded session into a compact per-day summary (~1 KB).
 *
 * Incremental scanners cache this summary instead of raw JSONL events so
 * unchanged historical logs take negligible memory while still supporting
 * exact per-day and multi-window aggregation.
 */
export function summarizeSession(session) {
  if (session && session[SUMMARY_TAG]) return session

  const events = session?.events ?? []
  const eventCount = events.length
  const badLines = session?.badLines ?? 0

  const header = events.find((event) => event.type === 'session')
  const sessionId = header?.id ?? session?.sessionId ?? 'unknown'
  const createdAt = Number.isFinite(header?.createdAt) ? header.createdAt : events[0]?.time
  const createdDay = Number.isFinite(createdAt) ? dayKey(createdAt) : null

  const byDay = new Map()
  const timeless = createSliceBucket()
  const turnStarts = new Map()
  let currentModel = null
  let hasUsage = false

  const sliceFor = (time) => {
    if (!Number.isFinite(time)) return timeless
    const key = dayKey(time)
    let bucket = byDay.get(key)
    if (!bucket) {
      bucket = createSliceBucket()
      byDay.set(key, bucket)
    }
    return bucket
  }

  for (const event of events) {
    if (event.type === 'request/context') {
      currentModel = event.data?.model ?? currentModel
      continue
    }

    if (event.type === 'request/header') {
      const effort = event.data?.header?.config?.reasoningEffort
      if (effort) bump(sliceFor(event.time).efforts, effort)
      continue
    }

    if (event.type === 'tool/call') {
      const name = event.data?.name
      if (name) bump(sliceFor(event.time).tools, name)
      continue
    }

    if (event.type === 'step/start') {
      sliceFor(event.time).steps++
      continue
    }

    if (event.type === 'turn/start') {
      const turn = event.data?.turn
      if (!Number.isFinite(event.time)) continue
      sliceFor(event.time).turns++
      if (turn !== undefined) turnStarts.set(turn, event.time)
      continue
    }

    if (event.type === 'turn/end') {
      const turn = event.data?.turn
      const startedAt = turnStarts.get(turn)
      if (!Number.isFinite(startedAt) || !Number.isFinite(event.time)) continue
      const ms = event.time - startedAt
      if (ms < 0) continue
      const startedDay = dayKey(startedAt)
      const slice = sliceFor(startedAt)
      if (!slice.longestTurn || ms > slice.longestTurn.ms) {
        slice.longestTurn = {
          ms,
          sessionId,
          turn,
          startedAt,
          endedAt: event.time,
          day: startedDay,
        }
      }
      continue
    }

    if (event.type !== 'assistant/message') continue

    const usage = readUsage(event.data?.usage)
    if (!usage) continue

    hasUsage = true
    const slice = sliceFor(event.time)
    addUsage(slice.usage, usage)

    const model = event.data?.message?.source?.model ?? currentModel ?? 'unknown'
    const entry = getModelEntry(slice.models, model)
    addUsage(entry, usage)
    entry.calls++
  }

  return {
    [SUMMARY_TAG]: true,
    sessionId,
    createdDay,
    hasUsage,
    eventCount,
    badLines,
    byDay,
    timeless,
  }
}

function finalizeModels(modelMap) {
  return [...modelMap.values()]
    .map((entry) => ({ ...entry, cacheHitRate: computeCacheHitRate(entry) }))
    .sort((a, b) => b.tokens - a.tokens)
}

function finalizeReasoning(efforts) {
  const total = [...efforts.values()].reduce((sum, n) => sum + n, 0)
  return [...efforts.entries()]
    .map(([effort, requests]) => ({ effort, requests, share: total ? requests / total : 0 }))
    .sort((a, b) => b.requests - a.requests)
}

function finalizeTools(tools) {
  const total = [...tools.values()].reduce((sum, n) => sum + n, 0)
  return [...tools.entries()]
    .map(([name, calls]) => ({ name, calls, share: total ? calls / total : 0 }))
    .sort((a, b) => b.calls - a.calls)
}

function createWindowAccumulator(from, to) {
  return {
    from,
    to,
    totals: emptyDay(),
    models: new Map(),
    efforts: new Map(),
    tools: new Map(),
    sessionIds: new Set(),
    usageSessionIds: new Set(),
    longestTurn: null,
  }
}

function finalizeWindow(acc, days) {
  delete acc.totals.models
  acc.totals.sessions = acc.sessionIds.size
  acc.totals.usageSessions = acc.usageSessionIds.size
  acc.totals.cacheHitRate = computeCacheHitRate(acc.totals)

  let peakDay = null
  let activeDays = 0
  for (const [key, bucket] of days.entries()) {
    if (acc.from && key < acc.from) continue
    if (acc.to && key > acc.to) continue
    if (bucket.tokens > 0) {
      activeDays++
      if (!peakDay || bucket.tokens > peakDay.tokens) {
        peakDay = { day: key, tokens: bucket.tokens }
      }
    }
  }

  return {
    range: { from: acc.from, to: acc.to, activeDays },
    totals: acc.totals,
    models: finalizeModels(acc.models),
    insights: {
      peakDay,
      longestTurn: acc.longestTurn,
      reasoning: finalizeReasoning(acc.efforts),
      tools: finalizeTools(acc.tools),
    },
  }
}

/**
 * Aggregate every session (raw or pre-summarized) into one report.
 *
 * @param sessions array of raw `{ sessionId, events, badLines }` or `summarizeSession` objects
 * @param options.now injectable clock, used for streaks and relative time windows
 */
export function aggregateSessions(sessions, { now = Date.now() } = {}) {
  const summaries = sessions.map(summarizeSession)
  const today = dayKey(now)

  const allAcc = createWindowAccumulator(null, null)
  const windowSpecs = {
    today: createWindowAccumulator(today, today),
    d7: createWindowAccumulator(shiftDayKey(today, -6), today),
    d30: createWindowAccumulator(shiftDayKey(today, -29), today),
  }

  const days = new Map()
  const dayActiveSessionSets = new Map()
  let eventCount = 0
  let badLines = 0

  const dayBucket = (key) => {
    let bucket = days.get(key)
    if (!bucket) {
      bucket = emptyDay()
      days.set(key, bucket)
    }
    return bucket
  }

  const addSliceToAccumulator = (acc, sessionId, slice) => {
    acc.sessionIds.add(sessionId)
    if (slice.usage.tokens > 0) acc.usageSessionIds.add(sessionId)
    addUsageCounters(acc.totals, slice.usage)
    acc.totals.steps += slice.steps
    acc.totals.turns += slice.turns
    mergeModelMaps(acc.models, slice.models)
    mergeCountMap(acc.efforts, slice.efforts)
    mergeCountMap(acc.tools, slice.tools)
    if (slice.longestTurn && (!acc.longestTurn || slice.longestTurn.ms > acc.longestTurn.ms)) {
      acc.longestTurn = slice.longestTurn
    }
  }

  for (const summary of summaries) {
    eventCount += summary.eventCount
    badLines += summary.badLines
    const { sessionId, createdDay, hasUsage } = summary

    allAcc.sessionIds.add(sessionId)
    if (hasUsage) allAcc.usageSessionIds.add(sessionId)

    if (createdDay) {
      const createdBucket = dayBucket(createdDay)
      createdBucket.sessions++
      if (hasUsage) createdBucket.usageSessions++
      for (const win of Object.values(windowSpecs)) {
        if (createdDay >= win.from && createdDay <= win.to) {
          win.sessionIds.add(sessionId)
        }
      }
    }

    // Timeless events contribute to global totals without polluting calendar days.
    addSliceToAccumulator(allAcc, sessionId, summary.timeless)

    for (const [key, slice] of summary.byDay.entries()) {
      const day = dayBucket(key)
      addUsageCounters(day, slice.usage)
      day.steps += slice.steps
      day.turns += slice.turns
      for (const [modelName, modelItem] of slice.models.entries()) {
        day.models[modelName] = (day.models[modelName] ?? 0) + modelItem.tokens
      }
      if (slice.usage.tokens > 0) {
        let set = dayActiveSessionSets.get(key)
        if (!set) {
          set = new Set()
          dayActiveSessionSets.set(key, set)
        }
        set.add(sessionId)
      }

      addSliceToAccumulator(allAcc, sessionId, slice)
      for (const win of Object.values(windowSpecs)) {
        if (key >= win.from && key <= win.to) {
          addSliceToAccumulator(win, sessionId, slice)
        }
      }
    }
  }

  for (const [key, bucket] of days.entries()) {
    bucket.activeSessions = dayActiveSessionSets.get(key)?.size ?? 0
    bucket.cacheHitRate = computeCacheHitRate(bucket)
  }

  const dayKeys = [...days.keys()].sort()
  const activeDays = dayKeys.filter((key) => days.get(key).tokens > 0)
  const activeSet = new Set(activeDays)

  // Longest run of consecutive active days.
  let longest = { days: 0, from: null, to: null }
  let runStart = null
  let runLength = 0
  let previous = null
  for (const key of activeDays) {
    const consecutive =
      previous !== null && Date.parse(`${key}T00:00:00Z`) - Date.parse(`${previous}T00:00:00Z`) === DAY_MS
    if (consecutive) {
      runLength++
    } else {
      runStart = key
      runLength = 1
    }
    if (runLength > longest.days) longest = { days: runLength, from: runStart, to: key }
    previous = key
  }

  // Current run: today if active, otherwise still count a run ending yesterday
  // (so the streak does not collapse at midnight before the first message).
  let cursor = activeSet.has(today) ? today : previousDayKey(today)
  const currentTo = activeSet.has(cursor) ? cursor : null
  let currentDays = 0
  let currentFrom = null
  while (activeSet.has(cursor)) {
    currentDays++
    currentFrom = cursor
    cursor = previousDayKey(cursor)
  }

  const finalizedAll = finalizeWindow(allAcc, days)
  const windows = {
    today: finalizeWindow(windowSpecs.today, days),
    d7: finalizeWindow(windowSpecs.d7, days),
    d30: finalizeWindow(windowSpecs.d30, days),
  }

  return {
    range: {
      firstDay: activeDays[0] ?? null,
      lastDay: activeDays.at(-1) ?? null,
      activeDays: activeDays.length,
    },
    totals: {
      ...finalizedAll.totals,
      models: {},
    },
    days: Object.fromEntries(dayKeys.map((key) => [key, days.get(key)])),
    models: finalizedAll.models,
    insights: {
      ...finalizedAll.insights,
      streak: {
        longest,
        current: { days: currentDays, from: currentFrom, to: currentTo },
      },
    },
    windows,
    meta: {
      events: eventCount,
      badLines,
      sessions: allAcc.sessionIds.size,
      usageSessions: allAcc.usageSessionIds.size,
    },
  }
}
