// OpenKodo as an OpenCode / magpie provider.
//
// Implementation lives in lib/: constants, auth, models and usage.
// This file re-exports the 1.x plugin for existing importers.

export { OpenKodoAuthPlugin } from "./lib/plugin.mjs"
export { OpenKodoAuthPlugin as default } from "./lib/plugin.mjs"
