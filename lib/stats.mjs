// @kitty191/dsh-usage — aggregation layer.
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
const MINUTE_MS = 60_000
const MILLION = 1_000_000
const SUMMARY_TAG = Symbol.for('dsh-usage.sessionSummary')
const UNASSIGNED_WORKSPACE_ID = '__unassigned__'

/**
 * Reference public DeepSeek API rates (CNY per 1M tokens).
 * Clearly labelled as estimates in the UI — never billed totals.
 */
export const DEFAULT_PRICING_CNY_PER_M = Object.freeze({
  cacheHit: 0.2,
  input: 2.0,
  output: 3.0,
})

function offsetMsFor(ms, tzOffsetMinutes) {
  if (Number.isFinite(tzOffsetMinutes)) return tzOffsetMinutes * MINUTE_MS
  return -new Date(ms).getTimezoneOffset() * MINUTE_MS
}

function formatUtcOffset(offsetMinutes) {
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(Math.round(offsetMinutes))
  const hours = String(Math.floor(abs / 60)).padStart(2, '0')
  const mins = String(abs % 60).padStart(2, '0')
  return `UTC${sign}${hours}:${mins}`
}

export function resolveTimezone(now = Date.now(), tzOffsetMinutes) {
  const offsetMinutes = Number.isFinite(tzOffsetMinutes)
    ? tzOffsetMinutes
    : -new Date(now).getTimezoneOffset()
  let name = formatUtcOffset(offsetMinutes)
  if (!Number.isFinite(tzOffsetMinutes)) {
    try {
      name = Intl.DateTimeFormat().resolvedOptions().timeZone || name
    } catch {
      // Fallback to UTC offset label when Intl timezone is unavailable.
    }
  }
  return { name, offsetMinutes }
}

/** Calendar day (YYYY-MM-DD) in the local system timezone (or explicit offset). */
export function dayKey(ms, tzOffsetMinutes) {
  return new Date(ms + offsetMsFor(ms, tzOffsetMinutes)).toISOString().slice(0, 10)
}

/** Local clock hour (0..23) in the local system timezone (or explicit offset). */
export function hourOf(ms, tzOffsetMinutes) {
  return new Date(ms + offsetMsFor(ms, tzOffsetMinutes)).getUTCHours()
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

/**
 * Estimate reference CNY cost and cache savings from disjoint token counters.
 * Uncached prompt tokens = `input + cacheWrite`; cached hits = `cacheRead`.
 */
export function estimateCost(bucket, pricing = DEFAULT_PRICING_CNY_PER_M) {
  const rates = pricing || DEFAULT_PRICING_CNY_PER_M
  const cacheRead = num(bucket?.cacheRead)
  const uncachedInput = num(bucket?.input) + num(bucket?.cacheWrite)
  const output = num(bucket?.output)
  const estimated = (cacheRead * rates.cacheHit + uncachedInput * rates.input + output * rates.output) / MILLION
  const cacheSaved = (cacheRead * Math.max(0, rates.input - rates.cacheHit)) / MILLION
  return {
    currency: 'CNY',
    estimated: Number(estimated.toFixed(4)),
    cacheSaved: Number(cacheSaved.toFixed(4)),
    rates: { cacheHit: rates.cacheHit, input: rates.input, output: rates.output },
  }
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

function resolveWorkspace(header, session) {
  const rawCwd = typeof header?.cwd === 'string' ? header.cwd.trim() : ''
  if (rawCwd) {
    const normalized = rawCwd.replace(/[\\/]+$/, '') || rawCwd
    const parts = normalized.split(/[\\/]/).filter(Boolean)
    return {
      id: normalized,
      name: parts.at(-1) || normalized,
      cwd: normalized,
    }
  }
  const projectDir = typeof session?.projectDir === 'string' ? session.projectDir.trim() : ''
  if (projectDir && projectDir !== '.' && projectDir !== '..') {
    const cleaned = projectDir.replace(/^-+|-+$/g, '')
    const parts = cleaned.split('-').filter(Boolean)
    const display = cleaned.includes('--') ? cleaned : parts.at(-1) || projectDir
    return {
      id: `dir:${projectDir}`,
      name: display,
      cwd: null,
    }
  }
  return { id: UNASSIGNED_WORKSPACE_ID, name: null, cwd: null }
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

function emptyHours() {
  return new Array(24).fill(0)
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
    workspaces: {},
    cost: estimateCost(null),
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

function addHours(target, source) {
  for (let h = 0; h < 24; h++) {
    target[h] += source[h]
  }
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
    hours: emptyHours(),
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
 * Reduce a single decoded session into a compact per-day summary (~1-2 KB).
 *
 * Incremental scanners cache this summary instead of raw JSONL events so
 * unchanged historical logs take negligible memory while still supporting
 * exact per-day, hourly, workspace, delegation, and multi-window aggregation.
 */
export function summarizeSession(session, { tzOffsetMinutes } = {}) {
  if (session && session[SUMMARY_TAG] && session.tzOffsetMinutes === tzOffsetMinutes) {
    return session
  }

  const events = session?.events ?? []
  const eventCount = events.length
  const badLines = session?.badLines ?? 0
  const truncatedTail = Boolean(session?.truncatedTail)

  const header = events.find((event) => event.type === 'session')
  const sessionId = header?.id ?? session?.sessionId ?? 'unknown'
  const createdAt = Number.isFinite(header?.createdAt) ? header.createdAt : events[0]?.time
  const createdDay = Number.isFinite(createdAt) ? dayKey(createdAt, tzOffsetMinutes) : null
  const workspace = resolveWorkspace(header, session)
  const delegationDepth = Number.isFinite(header?.delegationDepth) && header.delegationDepth > 0
    ? header.delegationDepth
    : 0
  const isSubagent = delegationDepth > 0
  const agentPreset = typeof header?.agentPreset === 'string' && header.agentPreset.trim()
    ? header.agentPreset.trim()
    : null

  const byDay = new Map()
  const timeless = createSliceBucket()
  const turnStarts = new Map()
  let currentModel = null
  let hasUsage = false

  const sliceFor = (time) => {
    if (!Number.isFinite(time)) return timeless
    const key = dayKey(time, tzOffsetMinutes)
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
      const startedDay = dayKey(startedAt, tzOffsetMinutes)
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
    if (Number.isFinite(event.time)) {
      slice.hours[hourOf(event.time, tzOffsetMinutes)] += usage.total
    }

    const model = event.data?.message?.source?.model ?? currentModel ?? 'unknown'
    const entry = getModelEntry(slice.models, model)
    addUsage(entry, usage)
    entry.calls++
  }

  return {
    [SUMMARY_TAG]: true,
    tzOffsetMinutes,
    sessionId,
    createdDay,
    workspace,
    isSubagent,
    agentPreset,
    hasUsage,
    eventCount,
    badLines,
    truncatedTail,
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

function finalizeWorkspaces(workspaceMap) {
  return [...workspaceMap.values()]
    .filter((entry) => entry.tokens > 0 || entry.sessionIds.size > 0)
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      cwd: entry.cwd,
      tokens: entry.tokens,
      input: entry.input,
      output: entry.output,
      cacheRead: entry.cacheRead,
      cacheWrite: entry.cacheWrite,
      reasoning: entry.reasoning,
      cacheHitRate: computeCacheHitRate(entry),
      sessions: entry.sessionIds.size,
      turns: entry.turns,
    }))
    .sort((a, b) => b.tokens - a.tokens || b.sessions - a.sessions)
}

function finalizePresets(presetMap) {
  return [...presetMap.values()]
    .map((entry) => ({
      preset: entry.preset,
      tokens: entry.tokens,
      sessions: entry.sessionIds.size,
    }))
    .sort((a, b) => b.tokens - a.tokens || b.sessions - a.sessions)
}

function createWindowAccumulator(from, to) {
  return {
    from,
    to,
    totals: emptyDay(),
    hours: emptyHours(),
    models: new Map(),
    efforts: new Map(),
    tools: new Map(),
    workspaces: new Map(),
    presets: new Map(),
    delegation: {
      main: { tokens: 0, turns: 0, sessionIds: new Set() },
      subagent: { tokens: 0, turns: 0, sessionIds: new Set() },
    },
    sessionIds: new Set(),
    usageSessionIds: new Set(),
    longestTurn: null,
  }
}

function getWorkspaceBucket(map, workspace) {
  let entry = map.get(workspace.id)
  if (!entry) {
    entry = {
      id: workspace.id,
      name: workspace.name,
      cwd: workspace.cwd,
      tokens: 0,
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      reasoning: 0,
      turns: 0,
      sessionIds: new Set(),
    }
    map.set(workspace.id, entry)
  }
  return entry
}

function getPresetBucket(map, preset) {
  let entry = map.get(preset)
  if (!entry) {
    entry = { preset, tokens: 0, sessionIds: new Set() }
    map.set(preset, entry)
  }
  return entry
}

function finalizeWindow(acc, days, pricing) {
  delete acc.totals.models
  delete acc.totals.workspaces
  delete acc.totals.cost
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
    cost: estimateCost(acc.totals, pricing),
    hours: acc.hours,
    models: finalizeModels(acc.models),
    workspaces: finalizeWorkspaces(acc.workspaces),
    delegation: {
      main: {
        tokens: acc.delegation.main.tokens,
        sessions: acc.delegation.main.sessionIds.size,
        turns: acc.delegation.main.turns,
      },
      subagent: {
        tokens: acc.delegation.subagent.tokens,
        sessions: acc.delegation.subagent.sessionIds.size,
        turns: acc.delegation.subagent.turns,
      },
    },
    presets: finalizePresets(acc.presets),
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
 * @param options.tzOffsetMinutes optional explicit UTC offset in minutes; defaults to local timezone
 * @param options.pricing optional CNY per 1M token pricing override
 */
export function aggregateSessions(
  sessions,
  { now = Date.now(), tzOffsetMinutes, pricing = DEFAULT_PRICING_CNY_PER_M } = {},
) {
  const summaries = sessions.map((session) => summarizeSession(session, { tzOffsetMinutes }))
  const timezone = resolveTimezone(now, tzOffsetMinutes)
  const today = dayKey(now, tzOffsetMinutes)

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
  let truncatedTails = 0

  const dayBucket = (key) => {
    let bucket = days.get(key)
    if (!bucket) {
      bucket = emptyDay()
      days.set(key, bucket)
    }
    return bucket
  }

  const addSliceToAccumulator = (acc, summary, slice, includeSession = true) => {
    const { sessionId, workspace, isSubagent, agentPreset } = summary
    if (includeSession) {
      acc.sessionIds.add(sessionId)
      const del = isSubagent ? acc.delegation.subagent : acc.delegation.main
      del.sessionIds.add(sessionId)
      if (workspace.id !== UNASSIGNED_WORKSPACE_ID) {
        getWorkspaceBucket(acc.workspaces, workspace).sessionIds.add(sessionId)
      }
      if (agentPreset) {
        getPresetBucket(acc.presets, agentPreset).sessionIds.add(sessionId)
      }
    }
    if (slice.usage.tokens > 0) acc.usageSessionIds.add(sessionId)
    addUsageCounters(acc.totals, slice.usage)
    acc.totals.steps += slice.steps
    acc.totals.turns += slice.turns
    addHours(acc.hours, slice.hours)
    mergeModelMaps(acc.models, slice.models)
    mergeCountMap(acc.efforts, slice.efforts)
    mergeCountMap(acc.tools, slice.tools)

    const del = isSubagent ? acc.delegation.subagent : acc.delegation.main
    del.tokens += slice.usage.tokens
    del.turns += slice.turns

    if (workspace.id !== UNASSIGNED_WORKSPACE_ID || slice.usage.tokens > 0) {
      const ws = getWorkspaceBucket(acc.workspaces, workspace)
      if (includeSession) ws.sessionIds.add(sessionId)
      addUsageCounters(ws, slice.usage)
      ws.turns += slice.turns
    }

    if (agentPreset && (includeSession || slice.usage.tokens > 0)) {
      const pr = getPresetBucket(acc.presets, agentPreset)
      if (includeSession) pr.sessionIds.add(sessionId)
      pr.tokens += slice.usage.tokens
    }

    if (slice.longestTurn && (!acc.longestTurn || slice.longestTurn.ms > acc.longestTurn.ms)) {
      acc.longestTurn = slice.longestTurn
    }
  }

  for (const summary of summaries) {
    eventCount += summary.eventCount
    badLines += summary.badLines
    if (summary.truncatedTail) truncatedTails++
    const { sessionId, createdDay, hasUsage, workspace, isSubagent, agentPreset } = summary

    allAcc.sessionIds.add(sessionId)
    if (hasUsage) allAcc.usageSessionIds.add(sessionId)
    const allDel = isSubagent ? allAcc.delegation.subagent : allAcc.delegation.main
    allDel.sessionIds.add(sessionId)
    if (workspace.id !== UNASSIGNED_WORKSPACE_ID) {
      getWorkspaceBucket(allAcc.workspaces, workspace).sessionIds.add(sessionId)
    }
    if (agentPreset) {
      getPresetBucket(allAcc.presets, agentPreset).sessionIds.add(sessionId)
    }

    if (createdDay) {
      const createdBucket = dayBucket(createdDay)
      createdBucket.sessions++
      if (hasUsage) createdBucket.usageSessions++
      for (const win of Object.values(windowSpecs)) {
        if (createdDay >= win.from && createdDay <= win.to) {
          win.sessionIds.add(sessionId)
          const winDel = isSubagent ? win.delegation.subagent : win.delegation.main
          winDel.sessionIds.add(sessionId)
          if (workspace.id !== UNASSIGNED_WORKSPACE_ID) {
            getWorkspaceBucket(win.workspaces, workspace).sessionIds.add(sessionId)
          }
          if (agentPreset) {
            getPresetBucket(win.presets, agentPreset).sessionIds.add(sessionId)
          }
        }
      }
    }

    // Timeless events contribute to global totals without polluting calendar days.
    const hasTimeless =
      summary.timeless.usage.tokens > 0 ||
      summary.timeless.steps > 0 ||
      summary.timeless.efforts.size > 0 ||
      summary.timeless.tools.size > 0
    if (hasTimeless) {
      addSliceToAccumulator(allAcc, summary, summary.timeless, false)
    }

    for (const [key, slice] of summary.byDay.entries()) {
      const day = dayBucket(key)
      addUsageCounters(day, slice.usage)
      day.steps += slice.steps
      day.turns += slice.turns
      for (const [modelName, modelItem] of slice.models.entries()) {
        day.models[modelName] = (day.models[modelName] ?? 0) + modelItem.tokens
      }
      if (slice.usage.tokens > 0) {
        const wsLabel = workspace.name || UNASSIGNED_WORKSPACE_ID
        day.workspaces[wsLabel] = (day.workspaces[wsLabel] ?? 0) + slice.usage.tokens
        let set = dayActiveSessionSets.get(key)
        if (!set) {
          set = new Set()
          dayActiveSessionSets.set(key, set)
        }
        set.add(sessionId)
      }

      addSliceToAccumulator(allAcc, summary, slice, true)
      for (const win of Object.values(windowSpecs)) {
        if (key >= win.from && key <= win.to) {
          addSliceToAccumulator(win, summary, slice, true)
        }
      }
    }
  }

  for (const [key, bucket] of days.entries()) {
    bucket.activeSessions = dayActiveSessionSets.get(key)?.size ?? 0
    bucket.cacheHitRate = computeCacheHitRate(bucket)
    bucket.cost = estimateCost(bucket, pricing)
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

  const finalizedAll = finalizeWindow(allAcc, days, pricing)
  const windows = {
    today: finalizeWindow(windowSpecs.today, days, pricing),
    d7: finalizeWindow(windowSpecs.d7, days, pricing),
    d30: finalizeWindow(windowSpecs.d30, days, pricing),
  }

  return {
    timezone,
    range: {
      firstDay: activeDays[0] ?? null,
      lastDay: activeDays.at(-1) ?? null,
      activeDays: activeDays.length,
    },
    totals: {
      ...finalizedAll.totals,
      models: {},
    },
    cost: finalizedAll.cost,
    hours: finalizedAll.hours,
    days: Object.fromEntries(dayKeys.map((key) => [key, days.get(key)])),
    models: finalizedAll.models,
    workspaces: finalizedAll.workspaces,
    delegation: finalizedAll.delegation,
    presets: finalizedAll.presets,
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
      truncatedTails,
      sessions: allAcc.sessionIds.size,
      usageSessions: allAcc.usageSessionIds.size,
    },
  }
}
