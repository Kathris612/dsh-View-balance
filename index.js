/**
 * dsh-view-balance — host half.
 *
 * Serves three things to the Client half over the Connection's authenticated
 * Fetch channel (`<origin>/api/dsh-view-balance/summary`):
 *   - the real DeepSeek account balance (host account service, never the browser)
 *   - the deployment's own usage URL, so the chip's click target follows the
 *     account provider instead of assuming the public platform origin
 *   - lifetime spend in money, priced from the persisted session projection cache
 *
 * Transport: `ctx.connection.fetch.register()`, which mounts the route on the
 * Connection carrier. The carrier admits the request itself (browser session
 * cookie, Host/Origin checks) and answers non-admitted callers before this
 * handler runs, so no per-plugin admission check is needed. The older
 * `connection.requestRejection()` gate this plugin used no longer exists in
 * DSH 0.2.3, which is why the route must not police admission by itself.
 *
 * Prices are DeepSeek's official CNY rates per million tokens
 * (deepseek-flash = DeepSeek-V4.1-Flash): peak input-cache-hit 0.04,
 * input-cache-miss 2.0, output 8.0; off-peak is exactly half.
 * Beijing 09:00-12:00 and 14:00-18:00 are peak on workdays; weekends and
 * public holidays are off-peak, which is why each day already carries
 * separate `peak` / `off` buckets.
 *
 * Read-only: this plugin never writes files, never mutates sessions and holds no
 * credentials of its own.
 */
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const NAME = 'dsh-view-balance'
const VERSION = '1.0.0'
/** Must start with `/api` to ride the Connection carrier. */
const ROUTE_PATH = '/api/dsh-view-balance/summary'
const SCAN_TTL_MS = 5 * 60 * 1000

/** CNY per million tokens. Peak/off-peak rows follow DeepSeek's official table. */
const PRICING = {
  'deepseek-flash': {
    currency: 'CNY',
    peak: { hit: 0.04, miss: 2.0, out: 8.0 },
    offpeak: { hit: 0.02, miss: 1.0, out: 4.0 },
  },
  'deepseek-v4-flash': {
    currency: 'CNY',
    peak: { hit: 0.04, miss: 2.0, out: 8.0 },
    offpeak: { hit: 0.02, miss: 1.0, out: 4.0 },
  },
  'deepseek-v4-flash-vision-exp': {
    currency: 'CNY',
    peak: { hit: 0.04, miss: 2.0, out: 8.0 },
    offpeak: { hit: 0.02, miss: 1.0, out: 4.0 },
  },
  'deepseek-v4-pro': {
    currency: 'CNY',
    peak: { hit: 0.3, miss: 9.0, out: 27.0 },
    offpeak: { hit: 0.15, miss: 4.5, out: 13.5 },
  },
  'deepseek-chat': {
    currency: 'CNY',
    peak: { hit: 0.5, miss: 2.0, out: 8.0 },
    offpeak: { hit: 0.5, miss: 2.0, out: 8.0 },
  },
}

const FALLBACK = PRICING['deepseek-flash']

const num = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function sessionCacheDir() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'storages', 'session_projcache', 'sessions')
}

/**
 * Fold every persisted session projection into one lifetime total.
 * The reads are asynchronous and yield between files: a few megabytes of
 * projection JSON must not stall the Host event loop the page shares.
 */
async function scanLifetime() {
  const dir = sessionCacheDir()
  let files = []
  try {
    files = (await readdir(dir)).filter((name) => name.endsWith('.json'))
  } catch {
    return null
  }

  const totals = { uncached: 0, cacheRead: 0, output: 0, cacheWrite: 0 }
  const spend = Object.create(null)
  const days = new Set()
  let sessions = 0
  let requests = 0
  let skipped = 0

  for (const file of files) {
    let rec
    try {
      rec = JSON.parse(await readFile(join(dir, file), 'utf8'))?.record
    } catch {
      skipped += 1
      continue
    }
    const usage = rec?.rows?.tokenUsage?.val?.totals
    if (!usage) continue
    // A forked session replays its parent's events; counting it again would
    // inflate the lifetime number. Only root sessions own their usage.
    if (num(rec.identity?.inheritedEventCount) > 0) continue

    sessions += 1
    totals.uncached += num(usage.uncachedInputTokens)
    totals.cacheRead += num(usage.cacheReadTokens)
    totals.output += num(usage.outputTokens)
    totals.cacheWrite += num(usage.cacheWriteTokens)

    const activity = rec.rows?.contextActivity?.val?.days
    if (!activity || typeof activity !== 'object') continue
    for (const [day, value] of Object.entries(activity)) {
      days.add(day)
      requests += num(value?.requests)
      const cost = value?.cost
      if (!cost || typeof cost !== 'object') continue
      for (const models of Object.values(cost)) {
        if (!models || typeof models !== 'object') continue
        for (const [model, periods] of Object.entries(models)) {
          const table = PRICING[model] || FALLBACK
          const currency = table.currency
          for (const [period, bucket] of Object.entries(periods || {})) {
            const rate = period === 'peak' ? table.peak : table.offpeak
            const amount =
              (num(bucket?.uncached) * rate.miss +
                num(bucket?.cacheRead) * rate.hit +
                num(bucket?.cacheWrite) * rate.miss +
                num(bucket?.output) * rate.out) /
              1e6
            spend[currency] = (spend[currency] ?? 0) + amount
          }
        }
      }
    }
  }

  const ordered = [...days].sort()
  const total = totals.uncached + totals.cacheRead + totals.output + totals.cacheWrite
  const promptTokens = totals.uncached + totals.cacheRead + totals.cacheWrite
  const currency = spend.CNY != null ? 'CNY' : spend.USD != null ? 'USD' : 'CNY'

  return {
    sessions,
    requests,
    days: ordered.length,
    firstDay: ordered[0] ?? null,
    lastDay: ordered.at(-1) ?? null,
    total,
    uncached: totals.uncached,
    cacheRead: totals.cacheRead,
    output: totals.output,
    cacheWrite: totals.cacheWrite,
    cacheHitRate: promptTokens > 0 ? totals.cacheRead / promptTokens : null,
    spend: { currency, amount: spend[currency] ?? 0 },
    skipped,
    scannedAt: Date.now(),
  }
}

function accountService(ctx) {
  try {
    return typeof ctx.get === 'function' ? ctx.get('deepseekAccount') : null
  } catch {
    return null
  }
}

/** Real balance from the host account service; null when signed out or absent. */
async function readBalance(account) {
  if (!account || typeof account.getBalance !== 'function') return null
  try {
    const result = await account.getBalance({
      version: VERSION,
      locale: 'zh-CN',
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    })
    if (!result || result.status !== 'ready') return null
    const wallets = [
      ...(Array.isArray(result.value) ? result.value : []),
      ...(Array.isArray(result.bonusWallets) ? result.bonusWallets : []),
    ]
    const sums = Object.create(null)
    const seen = Object.create(null)
    for (const wallet of wallets) {
      if (!wallet || typeof wallet.currency !== 'string') continue
      if (!Number.isFinite(Number(wallet.balance))) continue
      sums[wallet.currency] = (sums[wallet.currency] ?? 0) + num(wallet.balance)
      seen[wallet.currency] = true
    }
    for (const currency of ['CNY', 'USD']) {
      if (seen[currency]) return { currency, total: sums[currency] }
    }
    return null
  } catch {
    return null
  }
}

/** The account provider's own usage page, so the click target is not hardcoded. */
async function readUsageUrl(account) {
  if (!account || typeof account.getState !== 'function') return null
  try {
    const view = await account.getState()
    const url = view?.links?.usageUrl
    return typeof url === 'string' && url !== '' ? url : null
  } catch {
    return null
  }
}

function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  })
}

/** Host half of the dsh-view-balance bundle; the Client module owns the rendering. */
export function apply(ctx) {
  let cached = null
  let pending = null

  const usage = () => {
    if (cached && Date.now() - cached.scannedAt < SCAN_TTL_MS) return Promise.resolve(cached)
    if (!pending) {
      pending = Promise.resolve()
        .then(scanLifetime)
        .then((next) => {
          if (next) cached = next
          return cached
        })
        .finally(() => {
          pending = null
        })
    }
    return pending
  }

  ctx.inject(['connection'], (connCtx) => {
    const register = connCtx.connection?.fetch?.register
    // A Host without the Connection carrier cannot serve this route. Say so
    // loudly: a silently unmounted route is exactly how this chip vanished once.
    if (typeof register !== 'function') {
      console.warn('[' + NAME + '] connection.fetch.register is unavailable; summary route not mounted')
      return
    }

    connCtx.effect(
      () =>
        register({
          path: ROUTE_PATH,
          methods: ['POST'],
          requestBody: 'buffered',
          fetch: async () => {
            try {
              const account = accountService(ctx)
              const [balance, usageUrl, lifetime] = await Promise.all([
                readBalance(account),
                readUsageUrl(account),
                usage(),
              ])
              return json({
                version: VERSION,
                balance,
                links: usageUrl === null ? null : { usageUrl },
                usage: lifetime,
                at: Date.now(),
              })
            } catch (err) {
              console.error('[' + NAME + '] summary failed:', err)
              return json({ version: VERSION, error: 'summary-failed' }, 500)
            }
          },
        }),
      NAME + ': summary route',
    )
  })
}
