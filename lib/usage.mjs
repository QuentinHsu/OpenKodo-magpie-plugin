// Usage windows: the plan, 5-hour and 7-day shares plus the request
// guardrail, mapped onto magpie's UsageWindow contract.

import { USAGE } from "./constants.mjs"

// OpenKodo's 5-hour and 7-day windows are fixed blocks counted from the
// start of the account's plan period. Each comes back to 100% at the end of
// its block; the API reports that time as resets_5h_at / resets_7d_at.
export const FIVE_HOURS = 5 * 60 * 60_000
export const SEVEN_DAYS = 7 * 24 * 60 * 60_000

export async function fetchUsage(key, signal) {
  const timeout = AbortSignal.timeout(15_000)
  const combined = signal
    ? (typeof AbortSignal.any === "function" ? AbortSignal.any([signal, timeout]) : signal)
    : timeout
  const res = await fetch(USAGE, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal: combined,
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const error = new Error(body?.error?.message || `OpenKodo usage failed (${res.status})`)
    error.status = res.status
    throw error
  }
  return body
}

// Server timestamps arrive as epoch seconds, epoch milliseconds, numeric
// strings or ISO strings; anything unparseable (or pre-1971) is dropped.
const timeMs = (t) => {
  if (t === null || t === undefined || t === "") return undefined
  let ms
  if (typeof t === "number" || /^\d+$/.test(String(t).trim())) {
    const n = Number(t)
    if (!Number.isFinite(n) || n <= 0) return undefined
    ms = n < 1e12 ? n * 1e3 : n
  } else {
    ms = new Date(t).getTime()
  }
  if (!Number.isFinite(ms)) return undefined
  const date = new Date(ms)
  return Number.isNaN(date.getTime()) || date.getUTCFullYear() <= 1 ? undefined : ms
}

const truncPct = (v) => {
  const x = Math.max(0, Math.min(100, Number(v) || 0))
  return Math.floor(x * 100 + 1e-9) / 100
}

const pctOf = (d, field, used, limit) => {
  if (d[field] !== undefined && d[field] !== null) return truncPct(d[field])
  const u = Number(used || 0)
  const l = Number(limit || 0)
  return l > 0 ? truncPct((100 * u) / l) : 0
}

const iso = (t) => {
  const ms = timeMs(t)
  return ms === undefined ? undefined : new Date(ms).toISOString()
}

// Older servers sent only the block start (oldest_*); the block ends
// one window later.
const blockEnd = (resets, start, span) => {
  const resetMs = timeMs(resets)
  if (resetMs !== undefined) return { resetsAt: new Date(resetMs).toISOString(), span: Math.round(span / 1e3) }
  const startMs = timeMs(start)
  if (startMs !== undefined) return { resetsAt: new Date(startMs + span).toISOString(), span: Math.round(span / 1e3) }
  return { span: Math.round(span / 1e3) }
}

const shareWindow = (name, used, extra = {}) => ({ name, used, ...extra })

const requestWindowOf = (d) => {
  const used = Number(d.model_window?.used ?? d.requests_5h ?? 0)
  const limit = Number(d.model_window?.limit ?? d.requests_limit_5h ?? 0)
  if (!(limit > 0)) return null
  // The request guardrail is a count, not money, so it keeps its numbers.
  return {
    name: d.model_window?.model ? `Requests / 5h · ${d.model_window.model}` : "Requests / 5h",
    used: truncPct((100 * used) / limit),
    amount: used,
    limit,
    unit: "requests",
    aside: true,
    span: FIVE_HOURS / 1000,
    display: `${used.toLocaleString("en-US")} / ${limit.toLocaleString("en-US")}`,
    ...(d.model_window?.model ? { models: [d.model_window.model] } : {}),
  }
}

// A plan is not a dollar balance for any mix of models: each model's
// monthly limit is the whole plan spent on that model. So every window
// is shown as a share used, never as credits or dollars.
export function usageWindows(d) {
  const hasPct = (field) => d[field] !== null && d[field] !== undefined && Number.isFinite(Number(d[field]))
  const has5h = hasPct("window_5h_used_pct") || Number(d.credits_per_5h_micros || 0) > 0
  const has7d = hasPct("window_7d_used_pct") || Number(d.credits_per_week_micros || 0) > 0
  const hasPlan = hasPct("plan_used_pct") || Number(d.credits_included_micros || 0) > 0

  // Magpie's UsageWindow contract: `used` is a 0–100 percentage and
  // `span` is in seconds. Amount and limit are the same percentage.
  const window5h = has5h
    ? shareWindow("5 hours", pctOf(d, "window_5h_used_pct", d.cost_5h_micros, d.credits_per_5h_micros), {
        ...blockEnd(d.resets_5h_at, d.oldest_5h, FIVE_HOURS),
      })
    : null
  const window7d = has7d
    ? shareWindow("7 days", pctOf(d, "window_7d_used_pct", d.cost_7d_micros, d.credits_per_week_micros), {
        ...blockEnd(d.resets_7d_at, d.oldest_7d, SEVEN_DAYS),
      })
    : null
  const remainingMicros = Number(d.credits_remaining_micros || 0)
  const includedMicros = Number(d.credits_included_micros || 0)
  const periodEnd = iso(d.period_end)
  const monthWindow = hasPlan
    ? shareWindow("Plan", pctOf(d, "plan_used_pct", includedMicros - remainingMicros, includedMicros), {
        span: 30 * 24 * 3600,
        ...(periodEnd ? { resetsAt: periodEnd } : {}),
      })
    : null
  return [window5h, window7d, monthWindow, requestWindowOf(d)].filter(Boolean)
}
