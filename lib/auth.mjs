// Credential handling shared by the v1 plugin and the v2 adapter.

export const keyOf = (auth) => String(auth?.key ?? auth?.access ?? "").trim()

export const isApiKey = (key) => key.startsWith("ok_live_")
