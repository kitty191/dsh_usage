// Client bundle tests: the bundle is a plain script, so we evaluate it in a
// bare vm context and drive the component with a tiny hook harness.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))

function createElement(type, props, ...children) {
  return { type, props, children }
}

function createHookHarness() {
  const states = []
  const refs = []
  const memos = []
  let effects = []
  let index = 0
  return {
    React: {
      createElement,
      useState(initial) {
        const slot = index++
        if (states[slot] === undefined) {
          states[slot] = typeof initial === 'function' ? initial() : initial
        }
        return [
          states[slot],
          (next) => {
            states[slot] = typeof next === 'function' ? next(states[slot]) : next
          },
        ]
      },
      useRef(initial) {
        const slot = index++
        if (!(slot in refs)) refs[slot] = { current: initial }
        return refs[slot]
      },
      useMemo(compute, deps) {
        const slot = index++
        const prev = memos[slot]
        const same =
          prev &&
          Array.isArray(deps) &&
          Array.isArray(prev.deps) &&
          deps.length === prev.deps.length &&
          deps.every((item, idx) => Object.is(item, prev.deps[idx]))
        if (same) return prev.value
        const value = compute()
        memos[slot] = { value, deps }
        return value
      },
      useEffect(fn) {
        effects[index++] = fn
      },
    },
    render(component) {
      index = 0
      effects = []
      return component()
    },
    runEffects() {
      const pending = effects
      effects = []
      for (const fn of pending) if (fn) fn()
    },
  }
}

function loadBundle(
  fetchImpl = async () => ({ ok: true, status: 200, text: async () => '{"ok":true}' }),
  env = {},
) {
  const code = readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8')
  let definition = null
  const window = {
    innerWidth: env.innerWidth || 1280,
    __ModuleLoader__: { load(value) { definition = value } },
  }
  const sandbox = { window, fetch: fetchImpl }
  if (env.lang) {
    sandbox.document = { documentElement: { lang: env.lang } }
  }
  vm.runInNewContext(code, sandbox)
  return definition
}

function evaluateFactory(definition, react = { createElement, useState: (v) => [v, () => {}], useEffect: () => {} }) {
  return definition.factory((name) => {
    if (name === 'react') return react
    throw new Error('unexpected require: ' + name)
  })
}

function textOf(node) {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (!node || typeof node !== 'object') return ''
  return (node.children || []).map(textOf).join(' ')
}

function collect(node, predicate, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) collect(item, predicate, out)
    return out
  }
  if (!node || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  for (const child of node.children || []) collect(child, predicate, out)
  return out
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const baseBody = {
  ok: true,
  updatedAt: '2026-10-22T13:46:45.656Z',
  totals: { tokens: 1234567, sessions: 3, turns: 12, steps: 34 },
  days: {},
  models: [{ model: 'deepseek-flash', tokens: 1234567 }],
  insights: {
    peakDay: { day: '2026-10-18', tokens: 48073103 },
    longestTurn: { ms: 1384000, sessionId: 'session-a', turn: 2, startedAt: 0, endedAt: 1 },
    streak: {
      longest: { days: 8, from: '2026-10-15', to: '2026-10-22' },
      current: { days: 2, from: '2026-10-21', to: '2026-10-22' },
    },
    reasoning: [{ effort: 'max', requests: 10, share: 1 }],
    tools: [{ name: 'run_code', calls: 42, share: 0.8 }],
  },
}

async function renderReady(body = baseBody) {
  const harness = createHookHarness()
  const definition = loadBundle(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }))
  const exportsObj = evaluateFactory(definition, harness.React)
  harness.render(exportsObj.UsageSection)
  harness.runEffects()
  await settle()
  return { harness, exportsObj, ready: harness.render(exportsObj.UsageSection) }
}

test('bundle registers a factory under the package id', () => {
  const definition = loadBundle()
  assert.equal(definition.id, '@kitty191/dsh-usage')
  assert.equal(typeof definition.factory, 'function')
})

test('factory exports the client plugin shape', () => {
  const exportsObj = evaluateFactory(loadBundle())
  assert.equal(exportsObj.inject.length, 1)
  assert.equal(exportsObj.inject[0], 'slots')
  assert.equal(typeof exportsObj.apply, 'function')
  assert.equal(typeof exportsObj.UsageSection, 'function')
  assert.equal(typeof exportsObj.buildHeatmap, 'function')
  assert.equal(typeof exportsObj.heatLevel, 'function')
  assert.equal(exportsObj.STATS_URL, '/dsh-usage/stats.json')
})

test('apply registers usage section and native icon and returns cleanups', () => {
  const exportsObj = evaluateFactory(loadBundle())
  const registered = []
  const cleanups = []
  const rawCtx = {
    effect(fn) {
      cleanups.push(fn())
    },
    slots: {
      inject(name, register) {
        assert.ok(name === 'settings.section' || name === 'settings.section.icon')
        return register()
      },
      register(definition, component) {
        registered.push({ definition, component })
        return () => {}
      },
    },
  }
  // Mimic Cordis's strict context proxy: reading any undeclared service throws.
  const strictCtx = new Proxy(rawCtx, {
    get(target, prop) {
      if (prop in target) return target[prop]
      throw new Error('cannot get property "' + String(prop) + '" without inject')
    },
  })

  exportsObj.apply(strictCtx)

  assert.equal(registered.length, 2)
  const sectionEntry = registered.find((r) => r.definition.name === 'settings.section')
  const iconEntry = registered.find((r) => r.definition.name === 'settings.section.icon')
  assert.equal(sectionEntry.definition.id, 'usage')
  assert.equal(sectionEntry.definition.order, 50)
  assert.equal(sectionEntry.definition.label(), '用量')
  assert.equal(sectionEntry.component, exportsObj.UsageSection)

  assert.equal(iconEntry.definition.id, 'usage')
  assert.equal(iconEntry.component, exportsObj.UsageIcon)
  const iconSvg = exportsObj.UsageIcon({ size: 16, active: true })
  assert.equal(iconSvg.type, 'svg')
  assert.equal(iconSvg.children[0].length, 9)
  assert.equal(cleanups.length, 2)
  for (const cleanup of cleanups) assert.equal(typeof cleanup, 'function')

  // English host locale switches sidebar label to 'Usage'.
  const enExports = evaluateFactory(loadBundle(undefined, { lang: 'en-US' }))
  const enRegistered = []
  enExports.apply({
    effect(fn) {
      fn()
    },
    slots: {
      inject(_name, register) {
        return register()
      },
      register(def) {
        enRegistered.push(def)
        return () => {}
      },
    },
  })
  assert.equal(enRegistered.find((d) => d.name === 'settings.section').label(), 'Usage')
})

test('the section renders a loading status first', () => {
  const harness = createHookHarness()
  const exportsObj = evaluateFactory(loadBundle(), harness.React)
  const element = harness.render(exportsObj.UsageSection)
  assert.equal(element.props.role, 'status')
})

test('the section renders five cards with compact M/B values and exact titles', async () => {
  const { ready } = await renderReady()
  const text = textOf(ready)

  for (const label of ['累计 Token', '单日峰值', '最长单轮', '最长连续', '当前连续']) {
    assert.match(text, new RegExp(label))
  }
  assert.match(text, /1\.23M/)
  assert.match(text, /48\.07M/)
  assert.match(text, /2026-10-18/)
  assert.match(text, /23分4秒/)
  assert.match(text, /8 天/)
  assert.match(text, /2026-10-15 → 2026-10-22/)
  assert.match(text, /2 天/)
  assert.match(text, /不含已删除会话/)

  // Exact integer count stays accessible via title attribute on top cards.
  const cards = ready.children[2].children[0]
  assert.equal(cards[0].children[1].props.title, '1,234,567 tokens')
  assert.equal(cards[1].children[1].props.title, '48,073,103 tokens')
})

test('the insights list summarises effort, model, counts and tools', async () => {
  const { ready } = await renderReady()
  const text = textOf(ready)

  assert.match(text, /洞察/)
  assert.match(text, /最常用推理强度/)
  assert.match(text, /极高 · 100%/)
  assert.match(text, /常用模型/)
  assert.match(text, /deepseek-flash/)
  assert.match(text, /会话 \/ 轮次 \/ 步数/)
  assert.match(text, /3 \/ 12 \/ 34/)
  assert.match(text, /调用最多的工具/)
  assert.match(text, /run_code · 42 次/)
})

test('the refresh button bypasses the cache', async () => {
  const urls = []
  let tokens = 1234567
  const harness = createHookHarness()
  const definition = loadBundle(async (url) => {
    urls.push(url)
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ...baseBody, totals: { ...baseBody.totals, tokens } }),
    }
  })
  const exportsObj = evaluateFactory(definition, harness.React)

  harness.render(exportsObj.UsageSection)
  harness.runEffects()
  await settle()
  assert.equal(urls[0], '/dsh-usage/stats.json')

  const ready = harness.render(exportsObj.UsageSection)
  const refreshButton = collect(ready, (node) => node.type === 'button' && textOf(node) === '刷新')[0]
  assert.ok(refreshButton, 'the refresh button must exist')

  tokens = 7654321
  refreshButton.props.onClick()
  await settle()

  const refreshed = harness.render(exportsObj.UsageSection)
  assert.equal(urls[1], '/dsh-usage/stats.json?refresh=1')
  assert.match(textOf(refreshed), /7\.65M/)
})

test('cards are laid out as two rows, 3 + 2', async () => {
  const { ready } = await renderReady()
  const cards = ready.children[2].children[0]

  assert.equal(cards.length, 5)
  assert.deepEqual(
    Array.from(cards, (card) => card.props.style.gridColumn),
    ['span 2', 'span 2', 'span 2', 'span 3', 'span 3'],
  )
  assert.equal(cards[0].props.style.borderLeft, undefined)
  assert.equal(cards[1].props.style.borderLeft, '1px solid var(--dsw-alias-border-l2)')
  assert.equal(cards[3].props.style.borderLeft, undefined)
})

test('the heatmap renders 12 months of cells and the view tabs', async () => {
  const body = {
    ...baseBody,
    days: {
      '2026-10-18': { tokens: 48073103 },
      '2026-10-19': { tokens: 5000000 },
    },
  }
  const { exportsObj, ready } = await renderReady(body)
  const text = textOf(ready)
  assert.match(text, /Token 活动/)
  assert.match(text, /每天/)
  assert.match(text, /每周/)
  assert.match(text, /累计总量/)

  const heat = exportsObj.buildHeatmap(body, 'daily', exportsObj.beijingKey(Date.now()))
  let renderedDays = 0
  for (const column of heat.columns) {
    for (const cell of column.cells) if (cell) renderedDays++
  }
  const cells = collect(ready, (node) => node.props && node.props.className === 'dshUsageHeat-cell')
  assert.equal(cells.length, renderedDays)
  const swatches = collect(
    ready,
    (node) => node.props && String(node.props.className || '').includes('dshUsageHeat-swatch'),
  )
  assert.equal(swatches.length, 5)

  const grids = collect(
    ready,
    (node) => node.props && typeof node.props.style === 'object' && /^repeat\(\d+, minmax\(0, 1fr\)\)$/.test(node.props.style.gridTemplateColumns || ''),
  )
  assert.ok(grids.length >= 2, 'month row and day grid must share a responsive template')

  const target = cells.find((cell) => String(cell.props['aria-label']).startsWith('2026-10-18'))
  assert.ok(target, 'the 2026-10-18 cell must be rendered')
  assert.equal(target.props['data-level'], 3)
})

test('hovering a cell shows the exact token count', async () => {
  const body = { ...baseBody, days: { '2026-10-18': { tokens: 48073103 } } }
  const { harness, exportsObj, ready } = await renderReady(body)
  const cells = collect(ready, (node) => node.props && String(node.props['aria-label']).startsWith('2026-10-18'))
  assert.equal(cells.length, 1)

  cells[0].props.onMouseEnter({ clientX: 40, clientY: 60 })
  const withTooltip = harness.render(exportsObj.UsageSection)
  assert.match(textOf(withTooltip), /2026-10-18 · 48,073,103 tokens/)
  const tooltips = collect(withTooltip, (node) => node.props && node.props.role === 'tooltip')
  assert.equal(tooltips.length, 1)
  assert.equal(tooltips[0].props.style.background, 'var(--dsw-alias-tooltip-bg, var(--dsw-alias-bg-layer-1))')
  assert.equal(tooltips[0].props.style.color, 'var(--dsw-alias-tooltip-label, var(--dsw-alias-label-primary))')

  cells[0].props.onMouseLeave()
  const withoutTooltip = harness.render(exportsObj.UsageSection)
  assert.doesNotMatch(textOf(withoutTooltip), /48,073,103 tokens/)
})

test('heatLevel follows the fixed thresholds', () => {
  const { heatLevel } = evaluateFactory(loadBundle())

  assert.equal(heatLevel(0), 0)
  assert.equal(heatLevel(9999999), 1)
  assert.equal(heatLevel(10000000), 2)
  assert.equal(heatLevel(29999999), 2)
  assert.equal(heatLevel(30000000), 3)
  assert.equal(heatLevel(59999999), 3)
  assert.equal(heatLevel(60000000), 4)
  assert.equal(heatLevel(119999999), 4)
  assert.equal(heatLevel(120000000), 5)

  assert.equal(heatLevel(69999999, { view: 'weekly' }), 1)
  assert.equal(heatLevel(70000000, { view: 'weekly' }), 2)

  assert.equal(heatLevel(200, { view: 'cumulative', total: 1000 }), 1)
  assert.equal(heatLevel(201, { view: 'cumulative', total: 1000 }), 2)
  assert.equal(heatLevel(1000, { view: 'cumulative', total: 1000 }), 5)
})

test('buildHeatmap aggregates weeks and cumulative values', () => {
  const { buildHeatmap } = evaluateFactory(loadBundle())
  const report = {
    days: {
      '2026-10-18': { tokens: 48073103 },
      '2026-10-19': { tokens: 5000000 },
    },
  }
  const todayKey = '2026-10-23'

  const weekly = buildHeatmap(report, 'weekly', todayKey)
  const week = weekly.columns.find((column) => column.key === '2026-10-19')
  assert.equal(week.cell.value, 5000000)
  assert.equal(week.cell.level, 1)

  const labelColumns = Object.keys(weekly.labelByColumn).map(Number).sort((a, b) => a - b)
  for (let index = 1; index < labelColumns.length; index++) {
    assert.ok(labelColumns[index] - labelColumns[index - 1] >= 3, 'month labels must not collide')
  }

  const cumulative = buildHeatmap(report, 'cumulative', todayKey)
  const day = cumulative.columns
    .flatMap((column) => column.cells)
    .find((cell) => cell && cell.key === '2026-10-19')
  assert.equal(day.display, 53073103)
  assert.equal(cumulative.total, 53073103)
})

test('month labels keep November when the leading October is too short', () => {
  const { buildHeatmap } = evaluateFactory(loadBundle())
  const expected = ['11月', '12月', '1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月']

  for (const view of ['daily', 'weekly', 'cumulative']) {
    const heat = buildHeatmap({ days: {} }, view, '2026-10-23')
    assert.deepEqual(Array.from(Object.values(heat.labelByColumn)), expected)
    const november = Object.keys(heat.labelByColumn).find((key) => heat.labelByColumn[key] === '11月')
    assert.ok(heat.columns[november].cells.some((cell) => cell?.key === '2025-11-01'))
  }
})

test('month labels include a new month starting in the final partial week', () => {
  const { buildHeatmap } = evaluateFactory(loadBundle())

  for (const today of ['2026-11-01', '2026-12-01', '2027-01-01']) {
    const heat = buildHeatmap({ days: {} }, 'daily', today)
    const lastColumn = heat.columns.length - 1
    assert.equal(heat.labelByColumn[lastColumn], Number(today.slice(5, 7)) + '月')
    assert.ok(heat.columns[lastColumn].cells.some((cell) => cell?.key === today))
  }
})

test('month labels stay in calendar order across a leap year boundary', () => {
  const { buildHeatmap } = evaluateFactory(loadBundle())
  const heat = buildHeatmap({ days: {} }, 'daily', '2028-02-29')
  assert.deepEqual(
    Array.from(Object.values(heat.labelByColumn)),
    ['3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月', '1月', '2月'],
  )
})

test('formatting helpers follow the product rules', () => {
  const exportsObj = evaluateFactory(loadBundle())

  assert.equal(exportsObj.formatTokens(250620928), '250,620,928')
  assert.equal(exportsObj.formatTokens(undefined), '—')
  assert.equal(exportsObj.formatCompactTokens(0), '0')
  assert.equal(exportsObj.formatCompactTokens(600), '600')
  assert.equal(exportsObj.formatCompactTokens(450000), '450K')
  assert.equal(exportsObj.formatCompactTokens(1234567), '1.23M')
  assert.equal(exportsObj.formatCompactTokens(827444957), '827.44M')
  assert.equal(exportsObj.formatCompactTokens(1250000000), '1.25B')
  assert.equal(exportsObj.formatCompactTokens(2000000000), '2B')
  assert.equal(exportsObj.formatCompactTokens(undefined), '—')
  assert.equal(exportsObj.formatCny(0), '¥0.00')
  assert.equal(exportsObj.formatCny(0.002), '<¥0.01')
  assert.equal(exportsObj.formatCny(12.345), '¥12.35')
  assert.equal(exportsObj.formatCny(1404.24), '¥1,404.2')
  assert.equal(exportsObj.formatDuration(1384000), '23分4秒')
  assert.equal(exportsObj.formatDuration(60000), '1分')
  assert.equal(exportsObj.formatDuration(3600000), '1小时')
  assert.equal(exportsObj.formatDuration(500), '1秒')
  assert.equal(exportsObj.formatDuration(null), '—')
  assert.equal(exportsObj.formatDayRange({ from: '2026-01-01', to: '2026-01-01' }), '2026-01-01')
  assert.equal(exportsObj.formatDayRange({ from: '2026-01-01', to: '2026-01-02' }), '2026-01-01 → 2026-01-02')
  assert.equal(exportsObj.formatDayRange(null), '暂无')
})

test('a report without insights or days still renders without crashing', async () => {
  const { ready } = await renderReady({
    ok: true,
    updatedAt: '2026-10-22T13:46:45.656Z',
    totals: { tokens: 0, sessions: 0 },
  })
  const text = textOf(ready)
  assert.match(text, /0 天/)
  assert.match(text, /—/)
})

test('the section shows the server error instead of a blank page', async () => {
  const harness = createHookHarness()
  const definition = loadBundle(async () => ({
    ok: false,
    status: 500,
    text: async () => JSON.stringify({ ok: false, error: 'disk on fire' }),
  }))
  const exportsObj = evaluateFactory(definition, harness.React)

  harness.render(exportsObj.UsageSection)
  harness.runEffects()
  await settle()

  const failed = harness.render(exportsObj.UsageSection)
  assert.equal(failed.props.role, 'alert')
  assert.match(textOf(failed), /disk on fire/)
})

test('manifest declares the web client and its entry point', () => {
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings'])
  assert.equal(pkg.exports['./client'], './lib/client.js')
})

test('renders token breakdown, cache hit rate, range switcher and multi-item insights', async () => {
  const richBody = {
    ...baseBody,
    totals: {
      tokens: 1000,
      input: 100,
      cacheRead: 700,
      cacheWrite: 100,
      output: 100,
      reasoning: 60,
      cacheHitRate: 700 / 900,
      sessions: 5,
      turns: 20,
      steps: 50,
    },
    models: [
      { model: 'deepseek-flash', tokens: 750, calls: 15 },
      { model: 'deepseek-reasoner', tokens: 250, calls: 5 },
    ],
    insights: {
      ...baseBody.insights,
      longestTurn: { ms: 1384000, sessionId: 'session-a', turn: 2, startedAt: 1792720000000, endedAt: 1792721384000, day: '2026-10-23' },
      reasoning: [
        { effort: 'max', requests: 8, share: 0.8 },
        { effort: 'medium', requests: 2, share: 0.2 },
      ],
      tools: [
        { name: 'run_code', calls: 42, share: 0.7 },
        { name: 'read_file', calls: 18, share: 0.3 },
      ],
    },
    windows: {
      today: {
        totals: { tokens: 200, input: 20, cacheRead: 160, cacheWrite: 0, output: 20, reasoning: 10, sessions: 1, turns: 4, steps: 9 },
        models: [{ model: 'deepseek-reasoner', tokens: 200, calls: 4 }],
        insights: {
          peakDay: { day: '2026-10-23', tokens: 200 },
          longestTurn: { ms: 45000, day: '2026-10-23' },
          reasoning: [{ effort: 'medium', requests: 2, share: 1 }],
          tools: [{ name: 'read_file', calls: 5, share: 1 }],
        },
      },
    },
  }

  const { harness, exportsObj, ready } = await renderReady(richBody)
  const text = textOf(ready)

  assert.match(text, /Token 构成/)
  assert.match(text, /缓存命中率 77\.8%/)
  assert.match(text, /缓存读取/)
  assert.match(text, /推理思考/)
  assert.match(text, /常规输出/)
  assert.match(text, /2026-10-23/)
  assert.match(text, /deepseek-reasoner/)
  assert.match(text, /read_file · 18/)

  // Active tabs use interactive-bg-active so light theme has visible pill contrast.
  const activeTabs = collect(ready, (node) => node.type === 'button' && node.props && node.props['data-active'] === 'true')
  assert.ok(activeTabs.length >= 2)
  assert.match(activeTabs[0].props.style.background, /--dsw-alias-interactive-bg-active/)

  // Switch time range to '今日' and verify cards & insights update immediately.
  const todayTab = collect(ready, (node) => node.type === 'button' && textOf(node) === '今日')[0]
  assert.ok(todayTab)
  todayTab.props.onClick()
  const filtered = harness.render(exportsObj.UsageSection)
  const filteredText = textOf(filtered)
  assert.match(filteredText, /今日 Token/)
  assert.match(filteredText, /1 个活跃会话/)
  assert.match(filteredText, /45秒/)
  assert.match(filteredText, /缓存命中率 88\.9%/)
})

test('heatmap shows weekday gutter, weekly date ranges, rich tooltip details, edge clamping and memoized hover', async () => {
  const body = {
    ...baseBody,
    days: {
      '2026-10-18': { tokens: 48073103, input: 100, cacheRead: 900, turns: 12, activeSessions: 2 },
    },
  }
  const { harness, exportsObj, ready } = await renderReady(body)

  // Weekday gutter renders Mon/Wed/Fri in daily view.
  assert.match(textOf(ready), /一/)
  assert.match(textOf(ready), /三/)
  assert.match(textOf(ready), /五/)

  // Capture memoized heatmap subtree before hover, then move mouse twice:
  // the heatmap subtree reference must stay identical across hover updates.
  const heatOuterBefore = collect(ready, (node) => node.props && node.props.style && node.props.style.gap === '6px')[0]
  const targetCell = collect(ready, (node) => node.props && String(node.props['aria-label']).startsWith('2026-10-18'))[0]
  targetCell.props.onMouseEnter({ clientX: 1220, clientY: 30 })
  const hovered1 = harness.render(exportsObj.UsageSection)
  const heatOuterAfter = collect(hovered1, (node) => node.props && node.props.style && node.props.style.gap === '6px')[0]
  assert.equal(heatOuterAfter, heatOuterBefore, 'hover state changes must not rebuild the memoized heatmap VDOM')

  // Rich tooltip includes secondary details and flips/anchors away from viewport edges.
  const tooltipNode = collect(hovered1, (node) => node.props && node.props.role === 'tooltip')[0]
  assert.match(textOf(tooltipNode), /缓存命中 90% · 2 会话 · 12 轮/)
  assert.equal(tooltipNode.props.style.transform, 'translate(-92%, 0%)')

  // Switch to weekly view: tooltip shows a week range (start → end) and weekday gutter hides.
  const weeklyTab = collect(hovered1, (node) => node.type === 'button' && textOf(node) === '每周')[0]
  weeklyTab.props.onClick()
  const weeklyRendered = harness.render(exportsObj.UsageSection)
  const weekCells = collect(weeklyRendered, (node) => node.props && node.props.className === 'dshUsageHeat-cell')
  assert.ok(weekCells.some((cell) => /→/.test(String(cell.props['aria-label']))))
})

test('renders English copy when host document lang is en', async () => {
  const harness = createHookHarness()
  const definition = loadBundle(
    async () => ({ ok: true, status: 200, text: async () => JSON.stringify(baseBody) }),
    { lang: 'en' },
  )
  const exportsObj = evaluateFactory(definition, harness.React)
  harness.render(exportsObj.UsageSection)
  harness.runEffects()
  await settle()
  const ready = harness.render(exportsObj.UsageSection)
  const text = textOf(ready)

  assert.match(text, /Token Overview/)
  assert.match(text, /Total Tokens/)
  assert.match(text, /Token Activity/)
  assert.match(text, /Insights/)
  assert.match(text, /Mon/)
  assert.match(text, /Export CSV/)
  assert.match(text, /Export JSON/)
  assert.match(text, /Refresh/)
})

test('day drill-down, 24h chart, workspaces, delegation, cost, warnings and CSV export work', async () => {
  const hours = new Array(24).fill(0)
  hours[21] = 125_400_000
  const body = {
    ...baseBody,
    timezone: { name: 'Asia/Shanghai', offsetMinutes: 480 },
    totals: {
      tokens: 150_000_000,
      input: 10_000_000,
      cacheRead: 130_000_000,
      cacheWrite: 0,
      output: 10_000_000,
      reasoning: 4_000_000,
      sessions: 4,
      turns: 30,
      steps: 90,
    },
    cost: { currency: 'CNY', estimated: 76, cacheSaved: 234, rates: { cacheHit: 0.2, input: 2, output: 3 } },
    hours,
    workspaces: [
      { id: '/Users/dev/dsh', name: 'dsh', cwd: '/Users/dev/dsh', tokens: 120_000_000, sessions: 3, turns: 22 },
      { id: '/Users/dev/web', name: 'web', cwd: '/Users/dev/web', tokens: 30_000_000, sessions: 1, turns: 8 },
    ],
    delegation: {
      main: { tokens: 120_000_000, sessions: 3, turns: 24 },
      subagent: { tokens: 30_000_000, sessions: 1, turns: 6 },
    },
    presets: [{ preset: 'coding-pro', tokens: 120_000_000, sessions: 3 }],
    days: {
      '2026-10-18': {
        tokens: 48_073_103,
        input: 1_000_000,
        cacheRead: 45_000_000,
        cacheWrite: 0,
        output: 2_073_103,
        reasoning: 1_000_000,
        turns: 12,
        steps: 34,
        activeSessions: 2,
        models: { 'deepseek-flash': 48_073_103 },
        workspaces: { dsh: 48_073_103 },
        cost: { currency: 'CNY', estimated: 17.22, cacheSaved: 81 },
      },
    },
    meta: {
      errors: [{ path: '/tmp/broken.zstd', message: 'not a zstd frame' }],
      badLines: 3,
      truncatedTails: 1,
    },
  }

  const { harness, exportsObj, ready } = await renderReady(body)
  const text = textOf(ready)

  // Cost + savings badges, 24h chart, workspaces, delegation, preset, scan warnings.
  assert.match(text, /参考 ≈ ¥76\.00/)
  assert.match(text, /缓存省 ≈ ¥234\.0/)
  assert.match(text, /活跃时段（24 小时）/)
  assert.match(text, /峰值 21:00–22:00 · 125\.4M/)
  assert.match(text, /工作区 \/ 项目/)
  assert.match(text, /dsh · 120M/)
  assert.match(text, /主对话 \/ 子 Agent/)
  assert.match(text, /主对话 80% · 子 Agent 20%/)
  assert.match(text, /常用 Agent 预设/)
  assert.match(text, /coding-pro/)
  assert.match(text, /1 个会话日志读取失败/)
  assert.match(text, /跳过 3 行损坏记录/)

  // Click the 2026-10-18 heatmap cell to open the day drill-down card.
  const targetCell = collect(ready, (node) => node.props && String(node.props['aria-label']).startsWith('2026-10-18'))[0]
  assert.ok(targetCell && typeof targetCell.props.onClick === 'function')
  targetCell.props.onClick()
  const opened = harness.render(exportsObj.UsageSection)
  const detailCard = collect(opened, (node) => node.props && node.props['data-usage-day-detail'] === '2026-10-18')[0]
  assert.ok(detailCard)
  const detailText = textOf(detailCard)
  assert.match(detailText, /48,073,103 tokens/)
  assert.match(detailText, /deepseek-flash · 48\.07M/)
  assert.match(detailText, /dsh · 48\.07M/)

  // Close day drill-down card.
  const closeBtn = collect(detailCard, (node) => node.type === 'button' && textOf(node) === '收起')[0]
  closeBtn.props.onClick()
  const closed = harness.render(exportsObj.UsageSection)
  assert.equal(collect(closed, (node) => node.props && node.props['data-usage-day-detail']).length, 0)

  // Verify CSV export content.
  const csv = exportsObj.buildCsvExport(body)
  assert.match(csv, /^date,tokens,input,cacheRead,cacheWrite,output,reasoning,cacheHitRate/)
  assert.match(csv, /2026-10-18,48073103,1000000,45000000,0,2073103,1000000/)
})
