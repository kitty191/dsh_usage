// dsh-usage — browser half.
// 设计说明：docs/modules/client.md
//
// Loaded by DSH as a plain browser bundle: the shell executes this file, which
// only registers a factory. The module body (and therefore any side effect)
// runs when the module system first materializes it.
//
// Kept build-free on purpose: the bundle contract is small enough to write by
// hand, and a hand-written file is easier to read than a compiled one. The
// trade-off is no JSX — React elements are built with React.createElement.
window.__ModuleLoader__.load({
  id: 'dsh-usage',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const useMemo = React.useMemo || ((compute) => compute())

    const STATS_URL = '/dsh-usage/stats.json'
    const DAY_MS = 86400000
    const BEIJING_OFFSET_MS = 8 * 3600000

    // Fixed thresholds, in tokens. Daily and weekly are absolute; cumulative is
    // the only relative scale (see docs/heatmap-color.md).
    const DAILY_THRESHOLDS = [10000000, 30000000, 60000000, 120000000]
    const WEEKLY_THRESHOLDS = [70000000, 210000000, 420000000, 840000000]
    // Opaque theme-specific colours keep high usage dark in the light theme
    // and bright in the dark theme, without washing out against the panel.
    const HEAT_COLORS = {
      light: ['#c9ddfc', '#8bb7f2', '#4a8be3', '#2365c7', '#164398'],
      dark: ['#294261', '#365f8f', '#4484c4', '#62a8ea', '#a0d2ff'],
    }

    const BREAKDOWN_COLORS = {
      cacheRead: '#4a8be3',
      cacheWrite: '#7aaef5',
      input: '#f59e0b',
      reasoning: '#8b5cf6',
      output: '#10b981',
    }

    const MESSAGES = {
      zh: {
        nav: '用量',
        loading: '正在统计用量…',
        loadError: '读取用量失败',
        overviewHeading: 'Token 总览',
        ranges: [
          { id: 'today', label: '今日', cardTitle: '今日 Token' },
          { id: 'd7', label: '近 7 天', cardTitle: '近 7 天 Token' },
          { id: 'd30', label: '近 30 天', cardTitle: '近 30 天 Token' },
          { id: 'all', label: '全部', cardTitle: '累计 Token' },
        ],
        cards: {
          total: '累计 Token',
          peak: '单日峰值',
          longestTurn: '最长单轮',
          longestStreak: '最长连续',
          currentStreak: '当前连续',
          noData: '暂无数据',
          turnDurationFallback: '单轮用时',
          sessions: (n) => n + ' 个会话',
          activeSessions: (n) => n + ' 个活跃会话',
          days: (n) => n + ' 天',
        },
        breakdown: {
          heading: 'Token 构成',
          cacheHit: (pct) => '缓存命中率 ' + pct,
          cacheRead: '缓存读取',
          cacheWrite: '缓存写入',
          input: '未缓存输入',
          reasoning: '推理思考',
          output: '常规输出',
        },
        activityHeading: 'Token 活动',
        views: [
          { id: 'daily', label: '每天' },
          { id: 'weekly', label: '每周' },
          { id: 'cumulative', label: '累计总量' },
        ],
        weekdays: ['一', '', '三', '', '五', '', ''],
        less: '少',
        more: '多',
        monthLabel: (m) => m + '月',
        tooltipDetail: ({ hitPct, sessions, turns }) => {
          const parts = []
          if (hitPct !== null) parts.push('缓存命中 ' + hitPct)
          if (sessions > 0) parts.push(sessions + ' 会话')
          if (turns > 0) parts.push(turns + ' 轮')
          return parts.join(' · ')
        },
        insights: {
          heading: '洞察',
          topEffort: '最常用推理强度',
          topModel: '常用模型',
          counts: '会话 / 轮次 / 步数',
          topTool: '调用最多的工具',
          calls: (n) => formatTokens(n) + ' 次',
          showAll: (n) => '展开全部 (' + n + ')',
          collapse: '收起',
        },
        efforts: { max: '极高', high: '高', medium: '中', low: '低', minimal: '极低' },
        dayRangeEmpty: '暂无',
        duration: {
          hm: (hCount, mCount) => (mCount > 0 ? hCount + '小时' + mCount + '分' : hCount + '小时'),
          ms: (mCount, sCount) => (sCount > 0 ? mCount + '分' + sCount + '秒' : mCount + '分'),
          s: (sCount) => sCount + '秒',
        },
        note: '本地日志口径：不含已删除会话、标题/搜索请求与失败重试，与平台账单可能不同。',
        footerSummary: (sessions, timeText) =>
          timeText ? sessions + ' 个会话 · ' + timeText + ' 更新' : sessions + ' 个会话',
        refresh: '刷新',
        refreshing: '刷新中…',
        refreshFailed: (msg) => '刷新失败：' + msg,
      },
      en: {
        nav: 'Usage',
        loading: 'Calculating token usage…',
        loadError: 'Failed to load token usage',
        overviewHeading: 'Token Overview',
        ranges: [
          { id: 'today', label: 'Today', cardTitle: 'Today Tokens' },
          { id: 'd7', label: '7D', cardTitle: '7D Tokens' },
          { id: 'd30', label: '30D', cardTitle: '30D Tokens' },
          { id: 'all', label: 'All', cardTitle: 'Total Tokens' },
        ],
        cards: {
          total: 'Total Tokens',
          peak: 'Peak Day',
          longestTurn: 'Longest Turn',
          longestStreak: 'Longest Streak',
          currentStreak: 'Current Streak',
          noData: 'No data',
          turnDurationFallback: 'Single turn',
          sessions: (n) => n + (n === 1 ? ' session' : ' sessions'),
          activeSessions: (n) => n + (n === 1 ? ' active session' : ' active sessions'),
          days: (n) => n + (n === 1 ? ' day' : ' days'),
        },
        breakdown: {
          heading: 'Token Breakdown',
          cacheHit: (pct) => 'Cache hit ' + pct,
          cacheRead: 'Cache read',
          cacheWrite: 'Cache write',
          input: 'Uncached input',
          reasoning: 'Reasoning',
          output: 'Output',
        },
        activityHeading: 'Token Activity',
        views: [
          { id: 'daily', label: 'Daily' },
          { id: 'weekly', label: 'Weekly' },
          { id: 'cumulative', label: 'Cumulative' },
        ],
        weekdays: ['Mon', '', 'Wed', '', 'Fri', '', ''],
        less: 'Less',
        more: 'More',
        monthLabel: (m) => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] || String(m),
        tooltipDetail: ({ hitPct, sessions, turns }) => {
          const parts = []
          if (hitPct !== null) parts.push('Cache ' + hitPct)
          if (sessions > 0) parts.push(sessions + (sessions === 1 ? ' session' : ' sessions'))
          if (turns > 0) parts.push(turns + (turns === 1 ? ' turn' : ' turns'))
          return parts.join(' · ')
        },
        insights: {
          heading: 'Insights',
          topEffort: 'Top reasoning effort',
          topModel: 'Top model',
          counts: 'Sessions / Turns / Steps',
          topTool: 'Most used tool',
          calls: (n) => formatTokens(n) + (n === 1 ? ' call' : ' calls'),
          showAll: (n) => 'Show all (' + n + ')',
          collapse: 'Collapse',
        },
        efforts: { max: 'Max', high: 'High', medium: 'Medium', low: 'Low', minimal: 'Minimal' },
        dayRangeEmpty: 'None',
        duration: {
          hm: (hCount, mCount) => (mCount > 0 ? hCount + 'h ' + mCount + 'm' : hCount + 'h'),
          ms: (mCount, sCount) => (sCount > 0 ? mCount + 'm ' + sCount + 's' : mCount + 'm'),
          s: (sCount) => sCount + 's',
        },
        note: 'Local log scope: excludes deleted sessions, title/search requests and failed retries; may differ from billing.',
        footerSummary: (sessions, timeText) =>
          (sessions === 1 ? '1 session' : sessions + ' sessions') + (timeText ? ' · Updated ' + timeText : ''),
        refresh: 'Refresh',
        refreshing: 'Refreshing…',
        refreshFailed: (msg) => 'Refresh failed: ' + msg,
      },
    }

    function detectLocale(ctx) {
      const candidates = [
        ctx && ctx.locale && typeof ctx.locale.language === 'string' ? ctx.locale.language : '',
        typeof document !== 'undefined' && document.documentElement ? document.documentElement.lang || '' : '',
        typeof navigator !== 'undefined' && typeof navigator.language === 'string' ? navigator.language : '',
      ]
      for (const raw of candidates) {
        const tag = String(raw || '').trim().toLowerCase()
        if (!tag) continue
        return tag.startsWith('zh') ? 'zh' : 'en'
      }
      return 'zh'
    }

    function getCopy(locale) {
      return MESSAGES[locale === 'en' ? 'en' : 'zh']
    }

    const HEAT_CSS = [
      '.dshUsageHeat-cell{width:100%;height:10px;border-radius:2px;background:var(--dsw-alias-bg-layer-2);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3)}',
      '.dshUsageHeat-cell[data-level]:not([data-level="0"]){box-shadow:none}',
      '.dshUsageHeat-cell.dshUsageHeat-swatch{width:10px;height:10px;flex:0 0 10px}',
      ...HEAT_COLORS.light.map((color, index) =>
        '.dshUsageHeat-cell[data-level="' + (index + 1) + '"]{background-color:' + color + '}',
      ),
      ...HEAT_COLORS.dark.map((color, index) =>
        'body[data-ds-dark-theme] .dshUsageHeat-cell[data-level="' + (index + 1) + '"]{background-color:' + color + '}',
      ),
      '.dshUsageHeat-cell:hover{outline:1px solid var(--dsw-alias-border-l3);outline-offset:1px}',
      '.dshUsage-tab{transition:background-color .15s ease,color .15s ease}',
      '.dshUsage-tab:not([data-active="true"]):hover{background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08));color:var(--dsw-alias-label-primary)}',
      '.dshUsage-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.08));color:var(--dsw-alias-label-primary)}',
    ].join('')

    const styles = {
      section: {
        display: 'grid',
        gap: '18px',
        padding: '4px 0',
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        boxSizing: 'border-box',
        color: 'var(--dsw-alias-label-primary)',
      },
      sectionHeader: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        flexWrap: 'wrap',
      },
      heading: {
        fontSize: '13px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-secondary)',
      },
      cards: {
        display: 'grid',
        // Two rows: three cards, then two wider ones. Exact token counts are
        // long, so a five-column single row truncates them.
        gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
        columnGap: 0,
        rowGap: '14px',
        padding: '16px 4px',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      card: {
        minWidth: 0,
        padding: '0 14px',
      },
      divider: {
        borderLeft: '1px solid var(--dsw-alias-border-l2)',
      },
      label: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
        whiteSpace: 'nowrap',
      },
      value: {
        marginTop: '6px',
        fontSize: '22px',
        lineHeight: 1.25,
        fontWeight: 600,
        letterSpacing: '-0.4px',
        fontVariantNumeric: 'tabular-nums',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      sub: {
        marginTop: '4px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      },
      breakdownCard: {
        display: 'grid',
        gap: '10px',
        padding: '12px 14px',
        borderRadius: '12px',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      breakdownHeader: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
      },
      breakdownTitle: {
        fontSize: '12px',
        fontWeight: 600,
        color: 'var(--dsw-alias-label-secondary)',
      },
      cacheBadge: {
        fontSize: '11px',
        lineHeight: '18px',
        padding: '1px 8px',
        borderRadius: '999px',
        fontVariantNumeric: 'tabular-nums',
        background: 'var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2))',
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
      },
      barTrack: {
        display: 'flex',
        width: '100%',
        height: '8px',
        borderRadius: '999px',
        overflow: 'hidden',
        background: 'var(--dsw-alias-bg-layer-2)',
        boxShadow: 'inset 0 0 0 1px var(--dsw-alias-border-l3)',
      },
      breakdownLegend: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px 16px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      breakdownItem: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        fontVariantNumeric: 'tabular-nums',
      },
      breakdownDot: {
        width: '8px',
        height: '8px',
        borderRadius: '50%',
        flex: '0 0 8px',
      },
      breakdownCount: {
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 500,
      },
      breakdownPct: {
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      },
      activity: {
        display: 'grid',
        gap: '10px',
        minWidth: 0,
      },
      heatOuter: {
        display: 'flex',
        alignItems: 'flex-start',
        gap: '6px',
        minWidth: 0,
      },
      weekdayCol: {
        display: 'grid',
        gridTemplateRows: 'repeat(7, 10px)',
        gap: '2px',
        paddingTop: '18px',
        flex: '0 0 auto',
      },
      weekdayText: {
        fontSize: '10px',
        lineHeight: '10px',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
        textAlign: 'right',
        userSelect: 'none',
      },
      heatWrap: {
        flex: '1 1 auto',
        maxWidth: '100%',
        minWidth: 0,
        overflowX: 'auto',
        paddingBottom: '2px',
      },
      activityHeader: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        flexWrap: 'wrap',
      },
      tabs: {
        display: 'inline-flex',
        gap: '2px',
        padding: '2px',
        borderRadius: '8px',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      tab: {
        fontSize: '11px',
        lineHeight: '18px',
        padding: '2px 9px',
        borderRadius: '6px',
        border: 'none',
        cursor: 'pointer',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontWeight: 400,
      },
      tabActive: {
        background: 'var(--dsw-alias-interactive-bg-active, var(--dsw-alias-bg-layer-2))',
        color: 'var(--dsw-alias-label-primary)',
        fontWeight: 600,
      },
      months: {
        display: 'grid',
        gap: '2px',
        marginBottom: '5px',
        minWidth: '500px',
      },
      monthSlot: {
        position: 'relative',
        height: '13px',
      },
      monthText: {
        position: 'absolute',
        left: 0,
        top: 0,
        fontSize: '10px',
        lineHeight: '13px',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
        whiteSpace: 'nowrap',
      },
      grid: {
        display: 'grid',
        gap: '2px',
        minWidth: '500px',
      },
      column: {
        display: 'grid',
        gridTemplateRows: 'repeat(7, 10px)',
        gap: '2px',
      },
      columnWeekly: {
        display: 'grid',
        gridTemplateRows: '10px',
        gap: '2px',
      },
      hiddenCell: {
        visibility: 'hidden',
      },
      legend: {
        display: 'flex',
        alignItems: 'center',
        gap: '3px',
        flexWrap: 'wrap',
        fontSize: '10px',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      },
      note: {
        marginTop: '-6px',
        fontSize: '11px',
        lineHeight: '16px',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      },
      footerRow: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      },
      rows: {
        display: 'grid',
        borderTop: '1px solid var(--dsw-alias-border-l2)',
      },
      rowBlock: {
        display: 'grid',
        gap: '8px',
        padding: '10px 2px',
        borderBottom: '1px solid var(--dsw-alias-border-l2)',
      },
      rowMain: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '12px',
      },
      rowLabel: {
        fontSize: '12px',
        color: 'var(--dsw-alias-label-secondary)',
      },
      rowValue: {
        fontSize: '13px',
        fontVariantNumeric: 'tabular-nums',
        color: 'var(--dsw-alias-label-primary)',
        whiteSpace: 'nowrap',
      },
      subList: {
        display: 'grid',
        gap: '5px',
      },
      subItem: {
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) auto',
        alignItems: 'center',
        gap: '10px',
        fontSize: '11px',
      },
      subItemLeft: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        minWidth: 0,
      },
      subItemName: {
        color: 'var(--dsw-alias-label-secondary)',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      miniBarTrack: {
        flex: '0 0 64px',
        height: '4px',
        borderRadius: '999px',
        background: 'var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2))',
        overflow: 'hidden',
      },
      miniBarFill: {
        height: '100%',
        borderRadius: '999px',
        background: '#4a8be3',
      },
      subItemMeta: {
        fontVariantNumeric: 'tabular-nums',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
        whiteSpace: 'nowrap',
      },
      pillsRow: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '6px',
      },
      pill: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '2px 8px',
        borderRadius: '6px',
        fontSize: '11px',
        fontVariantNumeric: 'tabular-nums',
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      linkButton: {
        justifySelf: 'start',
        border: 'none',
        background: 'transparent',
        padding: 0,
        fontSize: '11px',
        color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
        cursor: 'pointer',
      },
      refreshButton: {
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        fontSize: '11px',
        lineHeight: '18px',
        padding: '1px 8px',
        borderRadius: '6px',
        cursor: 'pointer',
      },
      refreshError: {
        fontSize: '11px',
        color: 'var(--dsw-alias-label-primary)',
      },
      error: {
        fontSize: '13px',
        color: 'var(--dsw-alias-label-primary)',
      },
      tooltip: {
        position: 'fixed',
        transform: 'translate(-50%, -100%)',
        marginTop: '-8px',
        padding: '5px 9px',
        borderRadius: '6px',
        background: 'var(--dsw-alias-tooltip-bg, var(--dsw-alias-bg-layer-1))',
        // Use the host's paired tooltip foreground token so light-surface
        // tooltips (DSH Desktop light theme) and dark tooltips (dark theme /
        // web) both keep contrast.
        color: 'var(--dsw-alias-tooltip-label, var(--dsw-alias-label-primary))',
        border: '1px solid var(--dsw-alias-border-l2)',
        fontSize: '11px',
        lineHeight: '16px',
        whiteSpace: 'nowrap',
        pointerEvents: 'none',
        zIndex: 9999,
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.18)',
      },
      tooltipSub: {
        fontSize: '10px',
        lineHeight: '14px',
        opacity: 0.78,
      },
    }

    /** Fetch the report; throws a readable message on any failure. */
    async function loadStats(force) {
      const requestUrl = force ? STATS_URL + '?refresh=1' : STATS_URL
      const response = await fetch(requestUrl, { headers: { accept: 'application/json' } })
      const text = await response.text()
      let body = null
      try {
        body = JSON.parse(text)
      } catch {
        body = null
      }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error((body && body.error) || 'HTTP ' + response.status)
      }
      return body
    }

    function formatTokens(value) {
      return Number.isFinite(value) ? value.toLocaleString('en-US') : '—'
    }

    function formatPercent(ratio, digits) {
      if (!Number.isFinite(ratio) || ratio < 0) return '—'
      const pct = ratio * 100
      return (digits ? pct.toFixed(digits) : String(Math.round(pct))) + '%'
    }

    function formatDuration(ms, locale) {
      if (!Number.isFinite(ms) || ms < 0) return '—'
      const copy = getCopy(locale).duration
      const total = Math.round(ms / 1000)
      const hours = Math.floor(total / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const seconds = total % 60
      if (hours > 0) return copy.hm(hours, minutes)
      if (minutes > 0) return copy.ms(minutes, seconds)
      return copy.s(seconds)
    }

    function formatDayRange(part, locale) {
      const empty = getCopy(locale).dayRangeEmpty
      if (!part || !part.from || !part.to) return empty
      return part.from === part.to ? part.from : part.from + ' → ' + part.to
    }

    function effortLabel(effort, locale) {
      const map = getCopy(locale).efforts
      return map[effort] || effort || '—'
    }

    function formatTime(iso, locale) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleTimeString(locale === 'en' ? 'en-US' : 'zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
      })
    }

    /** Beijing day key for an instant (the report uses the same boundary). */
    function beijingKey(ms) {
      return new Date(ms + BEIJING_OFFSET_MS).toISOString().slice(0, 10)
    }

    function keyToUtc(key) {
      return Date.parse(key + 'T00:00:00Z')
    }

    function utcToKey(ms) {
      return new Date(ms).toISOString().slice(0, 10)
    }

    function computeCacheHitRate(bucket) {
      if (!bucket) return null
      if (Number.isFinite(bucket.cacheHitRate)) {
        const prompt = (bucket.input || 0) + (bucket.cacheRead || 0) + (bucket.cacheWrite || 0)
        return prompt > 0 ? bucket.cacheHitRate : null
      }
      const prompt = (bucket.input || 0) + (bucket.cacheRead || 0) + (bucket.cacheWrite || 0)
      return prompt > 0 ? (bucket.cacheRead || 0) / prompt : null
    }

    /**
     * Map a value to one of five levels (0 = empty).
     * Daily/weekly use fixed thresholds; cumulative is relative to the window.
     */
    function heatLevel(value, options) {
      const view = (options && options.view) || 'daily'
      const total = (options && options.total) || 0
      if (!Number.isFinite(value) || value <= 0) return 0
      if (view === 'cumulative') {
        if (!Number.isFinite(total) || total <= 0) return 0
        return Math.min(5, Math.max(1, Math.ceil((5 * value) / total)))
      }
      const thresholds = view === 'weekly' ? WEEKLY_THRESHOLDS : DAILY_THRESHOLDS
      let level = 1
      for (const threshold of thresholds) {
        if (value >= threshold) level++
      }
      return level
    }

    /**
     * Build the 53-week grid ending today.
     * Columns are weeks (Monday first); a cell is one day for daily/cumulative,
     * or one whole week for the weekly view.
     */
    function buildHeatmap(report, view, todayKey, locale) {
      const copy = getCopy(locale)
      const today = todayKey || beijingKey(Date.now())
      const end = keyToUtc(today)
      const start = end - 364 * DAY_MS
      const startWeekday = new Date(start).getUTCDay()
      const gridStart = start - ((startWeekday + 6) % 7) * DAY_MS
      const totalDays = Math.floor((end - gridStart) / DAY_MS) + 1
      const days = (report && report.days) || {}

      const daily = []
      let cumulative = 0
      for (let index = 0; index < totalDays; index++) {
        const ms = gridStart + index * DAY_MS
        const key = utcToKey(ms)
        const bucket = days[key]
        const value = bucket && Number.isFinite(bucket.tokens) ? bucket.tokens : 0
        cumulative += value
        daily.push({ key, value, cumulative, future: ms > end, bucket: bucket || null })
      }
      const grandTotal = cumulative

      const columns = []
      const labelByColumn = {}
      let previousMonth = null
      let lastLabelColumn = -3
      const columnCount = Math.ceil(totalDays / 7)

      for (let columnIndex = 0; columnIndex < columnCount; columnIndex++) {
        const cells = []
        let weekValue = 0
        let weekInput = 0
        let weekCacheRead = 0
        let weekCacheWrite = 0
        let weekTurns = 0
        let lastVisibleKey = null

        for (let row = 0; row < 7; row++) {
          const item = daily[columnIndex * 7 + row]
          if (!item) {
            cells.push(null)
            continue
          }
          if (!item.future) {
            weekValue += item.value
            lastVisibleKey = item.key
            if (item.bucket) {
              weekInput += item.bucket.input || 0
              weekCacheRead += item.bucket.cacheRead || 0
              weekCacheWrite += item.bucket.cacheWrite || 0
              weekTurns += item.bucket.turns || 0
            }
          }
          cells.push(item)
        }
        const monday = cells.find(Boolean)
        for (const cell of cells) {
          if (!cell) continue
          const month = cell.key.slice(0, 7)
          if (month !== previousMonth) {
            // A month may start halfway through a week, including the final
            // column. If the leading partial month is too short for a label,
            // drop that old label rather than hiding the following month.
            if (columnIndex - lastLabelColumn < 3) delete labelByColumn[lastLabelColumn]
            labelByColumn[columnIndex] = copy.monthLabel(Number(month.slice(5)))
            lastLabelColumn = columnIndex
            previousMonth = month
          }
        }
        const startKey = monday ? monday.key : 'w' + columnIndex
        columns.push({
          key: startKey,
          endKey: lastVisibleKey || startKey,
          cells,
          weekValue,
          weekBucket: {
            input: weekInput,
            cacheRead: weekCacheRead,
            cacheWrite: weekCacheWrite,
            turns: weekTurns,
            activeSessions: 0,
          },
        })
      }

      for (const column of columns) {
        if (view === 'weekly') {
          column.cell = {
            key: column.key,
            endKey: column.endKey,
            value: column.weekValue,
            level: heatLevel(column.weekValue, { view: 'weekly' }),
            future: false,
            bucket: column.weekBucket,
          }
          continue
        }
        for (const cell of column.cells) {
          if (!cell) continue
          const display = view === 'cumulative' ? cell.cumulative : cell.value
          cell.display = display
          cell.level = heatLevel(display, { view, total: grandTotal })
        }
      }

      return { view, columns, labelByColumn, total: grandTotal }
    }

    function cellText(view, cell) {
      const key = cell.key
      const value = view === 'cumulative' ? cell.display : cell.value
      let head = key
      if (view === 'weekly') {
        head = cell.endKey && cell.endKey !== key ? key + ' → ' + cell.endKey : key
      }
      return head + ' · ' + formatTokens(value) + ' tokens'
    }

    function cellSubText(view, cell, locale) {
      if (view === 'cumulative' || !cell || !cell.bucket) return ''
      const bucket = cell.bucket
      const hitRate = computeCacheHitRate(bucket)
      const hitPct = hitRate !== null ? formatPercent(hitRate, 0) : null
      const sessions = bucket.activeSessions || bucket.usageSessions || bucket.sessions || 0
      const turns = bucket.turns || 0
      return getCopy(locale).tooltipDetail({ hitPct, sessions, turns })
    }

    /** Keep the fixed tooltip inside the viewport near left/right/top edges. */
    function tooltipPlacement(x, y) {
      const vw = typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
        ? window.innerWidth
        : 0
      let tx = '-50%'
      if (vw > 320) {
        if (x > vw - 150) tx = '-92%'
        else if (x < 150) tx = '-8%'
      }
      const flipDown = y < 56
      return {
        left: x,
        top: y,
        marginTop: flipDown ? '14px' : '-8px',
        transform: 'translate(' + tx + ', ' + (flipDown ? '0%' : '-100%') + ')',
      }
    }

    function buildBreakdownSegments(totals, copy) {
      const cacheRead = Math.max(0, totals.cacheRead || 0)
      const cacheWrite = Math.max(0, totals.cacheWrite || 0)
      const input = Math.max(0, totals.input || 0)
      const rawOutput = Math.max(0, totals.output || 0)
      const reasoning = Math.min(rawOutput, Math.max(0, totals.reasoning || 0))
      const regularOutput = Math.max(0, rawOutput - reasoning)
      const sum = cacheRead + cacheWrite + input + reasoning + regularOutput

      if (sum <= 0) return { sum: 0, segments: [] }

      const items = [
        { id: 'cacheRead', label: copy.breakdown.cacheRead, value: cacheRead, color: BREAKDOWN_COLORS.cacheRead },
        { id: 'cacheWrite', label: copy.breakdown.cacheWrite, value: cacheWrite, color: BREAKDOWN_COLORS.cacheWrite },
        { id: 'input', label: copy.breakdown.input, value: input, color: BREAKDOWN_COLORS.input },
        { id: 'reasoning', label: copy.breakdown.reasoning, value: reasoning, color: BREAKDOWN_COLORS.reasoning },
        { id: 'output', label: copy.breakdown.output, value: regularOutput, color: BREAKDOWN_COLORS.output },
      ].filter((item) => item.value > 0)

      return {
        sum,
        segments: items.map((item) => ({
          ...item,
          share: item.value / sum,
        })),
      }
    }

    function selectRangeReport(body, rangeId, todayKey) {
      if (!body || rangeId === 'all') {
        return {
          totals: (body && body.totals) || {},
          models: (body && body.models) || [],
          insights: (body && body.insights) || {},
        }
      }
      if (body.windows && body.windows[rangeId]) {
        const win = body.windows[rangeId]
        return {
          totals: win.totals || {},
          models: win.models || [],
          insights: Object.assign({}, win.insights, {
            streak: (body.insights && body.insights.streak) || {},
          }),
        }
      }
      // Client-side fallback when talking to an older host without `windows`.
      const spanDays = rangeId === 'today' ? 1 : rangeId === 'd7' ? 7 : 30
      const endMs = keyToUtc(todayKey || beijingKey(Date.now()))
      const fromKey = utcToKey(endMs - (spanDays - 1) * DAY_MS)
      const toKey = utcToKey(endMs)
      const days = body.days || {}
      const totals = { tokens: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, steps: 0, turns: 0, sessions: 0 }
      const modelMap = {}
      let peakDay = null
      for (const key of Object.keys(days)) {
        if (key < fromKey || key > toKey) continue
        const bucket = days[key] || {}
        totals.tokens += bucket.tokens || 0
        totals.input += bucket.input || 0
        totals.output += bucket.output || 0
        totals.cacheRead += bucket.cacheRead || 0
        totals.cacheWrite += bucket.cacheWrite || 0
        totals.reasoning += bucket.reasoning || 0
        totals.steps += bucket.steps || 0
        totals.turns += bucket.turns || 0
        totals.sessions += bucket.sessions || 0
        if ((bucket.tokens || 0) > 0 && (!peakDay || bucket.tokens > peakDay.tokens)) {
          peakDay = { day: key, tokens: bucket.tokens }
        }
        const dayModels = bucket.models || {}
        for (const name of Object.keys(dayModels)) {
          modelMap[name] = (modelMap[name] || 0) + (dayModels[name] || 0)
        }
      }
      const models = Object.keys(modelMap)
        .map((model) => ({ model, tokens: modelMap[model] }))
        .sort((a, b) => b.tokens - a.tokens)
      return {
        totals,
        models,
        insights: {
          peakDay,
          longestTurn: null,
          streak: (body.insights && body.insights.streak) || {},
          reasoning: [],
          tools: [],
        },
      }
    }

    function UsageSection() {
      const [state, setState] = React.useState({ status: 'loading' })
      const [range, setRange] = React.useState('all')
      const [view, setView] = React.useState('daily')
      const [hover, setHover] = React.useState(null)
      const [showAllModels, setShowAllModels] = React.useState(false)
      const [showAllTools, setShowAllTools] = React.useState(false)
      const [refreshing, setRefreshing] = React.useState(false)
      const [refreshError, setRefreshError] = React.useState('')
      const [locale, setLocale] = React.useState(detectLocale())
      const heatRef = React.useRef(null)

      React.useEffect(() => {
        let alive = true
        loadStats().then(
          (body) => {
            if (alive) setState({ status: 'ready', body })
          },
          (error) => {
            if (alive) setState({ status: 'error', message: String(error && error.message ? error.message : error) })
          },
        )
        return () => {
          alive = false
        }
      }, [])

      // React to live `<html lang="...">` switches in DSH Settings.
      React.useEffect(() => {
        if (typeof MutationObserver === 'undefined' || typeof document === 'undefined' || !document.documentElement) {
          return undefined
        }
        const sync = () => setLocale(detectLocale())
        const observer = new MutationObserver(sync)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
        return () => observer.disconnect()
      }, [])

      // When the grid is wider than the panel (narrow windows), start at the
      // newest end so today's cells are visible without hunting for them.
      React.useEffect(() => {
        const node = heatRef.current
        if (node && node.scrollWidth > node.clientWidth) node.scrollLeft = node.scrollWidth
      }, [view, state.status])

      const copy = getCopy(locale)
      const todayKey = state.status === 'ready' ? beijingKey(Date.now()) : ''

      // Memoize the 53-week grid AND its VDOM subtree so mouse-move hover state
      // updates never recalculate 371 days or reconcile 371 cell nodes.
      const heat = useMemo(() => {
        if (state.status !== 'ready') return null
        return buildHeatmap(state.body, view, todayKey, locale)
      }, [state.status, state.body, view, todayKey, locale])

      const heatActivityBody = useMemo(() => {
        if (!heat) return null
        const gridTemplate = 'repeat(' + heat.columns.length + ', minmax(0, 1fr))'

        function cellElement(cell) {
          if (!cell) return h('div', { key: 'empty' })
          const text = cellText(view, cell)
          const sub = cellSubText(view, cell, locale)
          const level = cell.future ? 0 : cell.level
          return h('div', {
            key: cell.key,
            className: 'dshUsageHeat-cell',
            'data-level': level,
            'aria-label': cell.future ? 'future' : text,
            style: cell.future ? styles.hiddenCell : undefined,
            onMouseEnter: cell.future
              ? undefined
              : (event) => setHover({ x: event.clientX, y: event.clientY, text, sub }),
            onMouseMove: cell.future
              ? undefined
              : (event) => setHover({ x: event.clientX, y: event.clientY, text, sub }),
            onMouseLeave: cell.future ? undefined : () => setHover(null),
          })
        }

        const weekdayGutter =
          view === 'weekly'
            ? null
            : h(
                'div',
                { style: styles.weekdayCol, 'aria-hidden': 'true' },
                copy.weekdays.map((dayName, idx) => h('span', { key: 'wd' + idx, style: styles.weekdayText }, dayName)),
              )

        return h(
          'div',
          { style: styles.heatOuter },
          weekdayGutter,
          h(
            'div',
            { style: styles.heatWrap, ref: heatRef },
            h(
              'div',
              { style: Object.assign({}, styles.months, { gridTemplateColumns: gridTemplate }) },
              heat.columns.map((column, index) =>
                h(
                  'div',
                  { key: 'm' + index, style: styles.monthSlot },
                  heat.labelByColumn[index]
                    ? h('span', { style: styles.monthText }, heat.labelByColumn[index])
                    : null,
                ),
              ),
            ),
            h(
              'div',
              { style: Object.assign({}, styles.grid, { gridTemplateColumns: gridTemplate }) },
              heat.columns.map((column, index) =>
                h(
                  'div',
                  {
                    key: 'c' + index,
                    style: view === 'weekly' ? styles.columnWeekly : styles.column,
                  },
                  (view === 'weekly' ? [column.cell] : column.cells).map(cellElement),
                ),
              ),
            ),
          ),
        )
      }, [heat, view, locale])

      async function refresh() {
        if (refreshing) return
        setRefreshing(true)
        setRefreshError('')
        try {
          const body = await loadStats(true)
          setState({ status: 'ready', body })
        } catch (error) {
          setRefreshError(String(error && error.message ? error.message : error))
        } finally {
          setRefreshing(false)
        }
      }

      if (state.status === 'loading') {
        return h('div', { style: styles.section, role: 'status' }, h('div', { style: styles.label }, copy.loading))
      }

      if (state.status === 'error') {
        return h(
          'div',
          { style: styles.section, role: 'alert' },
          h('div', { style: styles.label }, copy.loadError),
          h('div', { style: styles.error }, state.message),
        )
      }

      const globalTotals = state.body.totals || {}
      const globalStreak = (state.body.insights && state.body.insights.streak) || {}
      const selected = selectRangeReport(state.body, range, todayKey)
      const totals = selected.totals
      const insights = selected.insights
      const models = selected.models
      const updatedAt = state.body.updatedAt

      const peak = insights.peakDay
      const longestTurn = insights.longestTurn
      const longestStreak = globalStreak.longest || { days: 0 }
      const currentStreak = globalStreak.current || { days: 0 }

      const activeRangeMeta = copy.ranges.find((item) => item.id === range) || copy.ranges[3]
      const longestTurnDay =
        (longestTurn && longestTurn.day) ||
        (longestTurn && Number.isFinite(longestTurn.startedAt) && longestTurn.startedAt > 0
          ? beijingKey(longestTurn.startedAt)
          : null)

      const cards = [
        {
          label: activeRangeMeta.cardTitle,
          value: formatTokens(totals.tokens),
          sub: range === 'all' ? copy.cards.sessions(totals.sessions || 0) : copy.cards.activeSessions(totals.sessions || 0),
        },
        {
          label: copy.cards.peak,
          value: formatTokens(peak && peak.tokens),
          sub: (peak && peak.day) || copy.cards.noData,
        },
        {
          label: copy.cards.longestTurn,
          value: formatDuration(longestTurn && longestTurn.ms, locale),
          sub: longestTurnDay || (longestTurn ? copy.cards.turnDurationFallback : copy.cards.noData),
        },
        {
          label: copy.cards.longestStreak,
          value: copy.cards.days(longestStreak.days || 0),
          sub: formatDayRange(longestStreak, locale),
        },
        {
          label: copy.cards.currentStreak,
          value: copy.cards.days(currentStreak.days || 0),
          sub: formatDayRange(currentStreak, locale),
        },
      ]

      const breakdown = buildBreakdownSegments(totals, copy)
      const hitRate = computeCacheHitRate(totals)
      const showBreakdown = breakdown.segments.length > 0 || hitRate !== null

      const reasoning = insights.reasoning || []
      const topEffort = reasoning[0]
      const topModel = models[0]
      const tools = insights.tools || []
      const topTool = tools[0]

      const visibleModels = showAllModels ? models : models.slice(0, 4)
      const visibleTools = showAllTools ? tools : tools.slice(0, 5)
      const maxModelTokens = (topModel && topModel.tokens) || 1

      const insightRows = [
        {
          key: 'effort',
          label: copy.insights.topEffort,
          value: topEffort
            ? effortLabel(topEffort.effort, locale) + ' · ' + Math.round((topEffort.share || 0) * 100) + '%'
            : '—',
          detail:
            reasoning.length > 1
              ? h(
                  'div',
                  { style: styles.pillsRow },
                  reasoning.map((item) =>
                    h(
                      'span',
                      { key: item.effort, style: styles.pill },
                      effortLabel(item.effort, locale) + ' ' + Math.round((item.share || 0) * 100) + '% (' + formatTokens(item.requests || 0) + ')',
                    ),
                  ),
                )
              : null,
        },
        {
          key: 'model',
          label: copy.insights.topModel,
          value: topModel ? topModel.model : '—',
          detail:
            models.length > 1
              ? h(
                  'div',
                  { style: styles.subList },
                  visibleModels.map((item) => {
                    const shareRatio = totals.tokens > 0 ? item.tokens / totals.tokens : 0
                    const widthPct = Math.max(4, Math.round((item.tokens / maxModelTokens) * 100))
                    return h(
                      'div',
                      { key: item.model, style: styles.subItem },
                      h(
                        'div',
                        { style: styles.subItemLeft },
                        h(
                          'div',
                          { style: styles.miniBarTrack },
                          h('div', { style: Object.assign({}, styles.miniBarFill, { width: widthPct + '%' }) }),
                        ),
                        h('span', { style: styles.subItemName, title: item.model }, item.model),
                      ),
                      h(
                        'span',
                        { style: styles.subItemMeta },
                        formatTokens(item.tokens) + ' (' + formatPercent(shareRatio, 0) + ')',
                      ),
                    )
                  }),
                  models.length > 4
                    ? h(
                        'button',
                        {
                          type: 'button',
                          style: styles.linkButton,
                          onClick: () => setShowAllModels(!showAllModels),
                        },
                        showAllModels ? copy.insights.collapse : copy.insights.showAll(models.length),
                      )
                    : null,
                )
              : null,
        },
        {
          key: 'counts',
          label: copy.insights.counts,
          value: [totals.sessions || 0, totals.turns || 0, totals.steps || 0].map(formatTokens).join(' / '),
          detail: null,
        },
        {
          key: 'tools',
          label: copy.insights.topTool,
          value: topTool ? topTool.name + ' · ' + copy.insights.calls(topTool.calls || 0) : '—',
          detail:
            tools.length > 1
              ? h(
                  'div',
                  { style: styles.subList },
                  h(
                    'div',
                    { style: styles.pillsRow },
                    visibleTools.map((item) =>
                      h(
                        'span',
                        { key: item.name, style: styles.pill },
                        item.name + ' · ' + formatTokens(item.calls || 0),
                      ),
                    ),
                  ),
                  tools.length > 5
                    ? h(
                        'button',
                        {
                          type: 'button',
                          style: styles.linkButton,
                          onClick: () => setShowAllTools(!showAllTools),
                        },
                        showAllTools ? copy.insights.collapse : copy.insights.showAll(tools.length),
                      )
                    : null,
                )
              : null,
        },
      ]

      const tooltip = hover
        ? h(
            'div',
            {
              role: 'tooltip',
              style: Object.assign({}, styles.tooltip, tooltipPlacement(hover.x, hover.y)),
            },
            h('div', null, hover.text),
            hover.sub ? h('div', { style: styles.tooltipSub }, hover.sub) : null,
          )
        : null

      return h(
        'div',
        { style: styles.section, 'data-usage-section': 'summary' },
        h('style', { key: 'heat-css' }, HEAT_CSS),
        h(
          'div',
          { style: styles.sectionHeader },
          h('div', { style: styles.heading }, copy.overviewHeading),
          h(
            'div',
            { style: styles.tabs, role: 'tablist', 'aria-label': copy.overviewHeading },
            copy.ranges.map((option) => {
              const active = option.id === range
              return h(
                'button',
                {
                  key: option.id,
                  type: 'button',
                  role: 'tab',
                  'aria-selected': active,
                  'data-active': active ? 'true' : 'false',
                  className: 'dshUsage-tab',
                  onClick: () => setRange(option.id),
                  style: Object.assign({}, styles.tab, active ? styles.tabActive : {}),
                },
                option.label,
              )
            }),
          ),
        ),
        h(
          'div',
          { style: styles.cards },
          cards.map((card, index) => {
            const firstInRow = index === 0 || index === 3
            return h(
              'div',
              {
                key: card.label,
                style: Object.assign({}, styles.card, firstInRow ? {} : styles.divider, {
                  gridColumn: 'span ' + (index < 3 ? 2 : 3),
                }),
              },
              h('div', { style: styles.label }, card.label),
              h('div', { style: styles.value, title: card.value }, card.value),
              h('div', { style: styles.sub, title: card.sub }, card.sub),
            )
          }),
        ),
        showBreakdown
          ? h(
              'div',
              { style: styles.breakdownCard, 'data-usage-breakdown': 'true' },
              h(
                'div',
                { style: styles.breakdownHeader },
                h('span', { style: styles.breakdownTitle }, copy.breakdown.heading),
                hitRate !== null
                  ? h('span', { style: styles.cacheBadge }, copy.breakdown.cacheHit(formatPercent(hitRate, 1)))
                  : null,
              ),
              h(
                'div',
                { style: styles.barTrack },
                breakdown.segments.map((seg) =>
                  h('div', {
                    key: seg.id,
                    title: seg.label + ' · ' + formatTokens(seg.value) + ' (' + formatPercent(seg.share, 1) + ')',
                    style: {
                      width: Math.max(0.5, seg.share * 100).toFixed(2) + '%',
                      backgroundColor: seg.color,
                    },
                  }),
                ),
              ),
              h(
                'div',
                { style: styles.breakdownLegend },
                breakdown.segments.map((seg) =>
                  h(
                    'span',
                    { key: seg.id, style: styles.breakdownItem },
                    h('span', { style: Object.assign({}, styles.breakdownDot, { backgroundColor: seg.color }) }),
                    h('span', null, seg.label),
                    h('span', { style: styles.breakdownCount }, formatTokens(seg.value)),
                    h('span', { style: styles.breakdownPct }, '(' + formatPercent(seg.share, 1) + ')'),
                  ),
                ),
              ),
            )
          : null,
        h(
          'div',
          { style: styles.activity },
          h(
            'div',
            { style: styles.activityHeader },
            h('div', { style: styles.heading }, copy.activityHeading),
            h(
              'div',
              { style: styles.tabs, role: 'tablist', 'aria-label': copy.activityHeading },
              copy.views.map((option) => {
                const active = option.id === view
                return h(
                  'button',
                  {
                    key: option.id,
                    type: 'button',
                    role: 'tab',
                    'aria-selected': active,
                    'data-active': active ? 'true' : 'false',
                    className: 'dshUsage-tab',
                    onClick: () => {
                      setView(option.id)
                      setHover(null)
                    },
                    style: Object.assign({}, styles.tab, active ? styles.tabActive : {}),
                  },
                  option.label,
                )
              }),
            ),
          ),
          heatActivityBody,
          h(
            'div',
            { style: styles.legend },
            h('span', null, copy.less),
            [1, 2, 3, 4, 5].map((level) =>
              h('span', { key: 'l' + level, className: 'dshUsageHeat-cell dshUsageHeat-swatch', 'data-level': level }),
            ),
            h('span', null, copy.more),
          ),
        ),
        h(
          'div',
          { style: styles.activity },
          h('div', { style: styles.heading }, copy.insights.heading),
          h(
            'div',
            { style: styles.rows },
            insightRows.map((row, index) =>
              h(
                'div',
                {
                  key: row.key,
                  style:
                    index === insightRows.length - 1
                      ? Object.assign({}, styles.rowBlock, { borderBottom: 'none' })
                      : styles.rowBlock,
                },
                h(
                  'div',
                  { style: styles.rowMain },
                  h('span', { style: styles.rowLabel }, row.label),
                  h('span', { style: styles.rowValue }, row.value),
                ),
                row.detail,
              ),
            ),
          ),
        ),
        h('div', { style: styles.note }, copy.note),
        h(
          'div',
          { style: styles.footerRow },
          h('span', null, copy.footerSummary(globalTotals.sessions || 0, formatTime(updatedAt, locale))),
          h(
            'button',
            {
              type: 'button',
              className: 'dshUsage-btn',
              onClick: refresh,
              disabled: refreshing,
              style: styles.refreshButton,
            },
            refreshing ? copy.refreshing : copy.refresh,
          ),
        ),
        refreshError ? h('div', { style: styles.refreshError }, copy.refreshFailed(refreshError)) : null,
        tooltip,
      )
    }

    function apply(ctx) {
      ctx.effect(() =>
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'usage',
              order: 50,
              label: () => getCopy(detectLocale(ctx)).nav,
            },
            UsageSection,
          ),
        ),
      )
    }

    return {
      inject: ['slots'],
      apply,
      UsageSection,
      STATS_URL,
      loadStats,
      formatTokens,
      formatPercent,
      formatDuration,
      formatDayRange,
      computeCacheHitRate,
      buildBreakdownSegments,
      tooltipPlacement,
      detectLocale,
      heatLevel,
      buildHeatmap,
      beijingKey,
    }
  },
})
