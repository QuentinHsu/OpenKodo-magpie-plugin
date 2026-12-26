// The 1.x plugin object ({ config, provider, auth }) assembled from the
// model and usage helpers. Kept thin: hosts call config/provider.models,
// and the auth surface validates keys and reports usage.

import { BASE, ICON, ID, WEBSITE } from "./constants.mjs"
import { isApiKey, keyOf } from "./auth.mjs"
import { fallbackModels, fetchModels } from "./models.mjs"
import { fetchUsage, usageWindows } from "./usage.mjs"

export const OpenKodoAuthPlugin = async () => ({
  config: async (cfg) => {
    cfg.provider ??= {}
    const p = (cfg.provider[ID] ??= {})
    p.name ??= "OpenKodo"
    p.icon ??= ICON
    p.website ??= WEBSITE
    p.npm ??= "@ai-sdk/openai-compatible"
    p.api ??= BASE
    p.models = { ...fallbackModels(), ...(p.models ?? {}) }
  },

  provider: {
    id: ID,
    async models(provider, { auth, signal } = {}) {
      try {
        // Strictly the credential handed to this call: a shared closure key
        // would let one account's listing ride on another account's sign-in.
        return await fetchModels(keyOf(auth), signal)
      } catch (e) {
        if (signal?.aborted) throw e
        if (provider?.models && Object.keys(provider.models).length) return provider.models
        const fallback = fallbackModels()
        fallback[Symbol.for("magpie.fellBack")] = true
        return fallback
      }
    },
  },

  auth: {
    provider: ID,
    // magpie reads the provider mark from auth.icon, not from config.provider.
    // Declaring it here is what turns the generic provider box into our logo.
    icon: ICON,
    website: WEBSITE,

    methods: [
      {
        type: "api",
        label: "OpenKodo API key",
        keyless: true,
        prompts: [
          {
            type: "password",
            key: "apiKey",
            message: "OpenKodo API key (Console → API keys)",
            placeholder: "ok_live_...",
            validate: (v) => (isApiKey(String(v ?? "").trim()) ? undefined : "Enter an OpenKodo API key"),
          },
        ],
        async authorize(inputs, opts) {
          const key = String(inputs?.apiKey ?? "").trim()
          if (!isApiKey(key)) return { type: "failed", error: "Enter an OpenKodo API key" }
          try {
            const usage = await fetchUsage(key, opts?.signal)
            if (!usage || typeof usage !== "object") throw new Error("OpenKodo usage response was not valid")
            return {
              type: "success",
              key,
              metadata: { plan: usage.plan, email: usage.email },
            }
          } catch (e) {
            return { type: "failed", error: e?.message || "OpenKodo rejected this key" }
          }
        },
      },
    ],

    async loader(getAuth) {
      const auth = await getAuth()
      const key = keyOf(auth)
      if (!key) return {}
      return { baseURL: BASE, apiKey: key }
    },

    async usage(getAuth, _provider, opts) {
      const auth = await getAuth()
      const key = keyOf(auth)
      if (!key) return { error: "not signed in", signIn: "expired" }
      try {
        const d = await fetchUsage(key, opts?.signal)
        return {
          plan: d.plan,
          user: d.email,
          signIn: "renewed",
          windows: usageWindows(d),
        }
      } catch (e) {
        return { error: e?.message || "OpenKodo usage unavailable", signIn: e?.status === 401 ? "expired" : "kept" }
      }
    },
  },
})

export default OpenKodoAuthPlugin
