// Shared provider identity and endpoints. The v1 plugin, the v2 adapter
// and the model/usage helpers all read from here so the values cannot drift.

export const ID = "openkodo"
export const NAME = "OpenKodo"
export const BASE = "https://api.openkodo.ai/v1"
export const ICON = "https://openkodo.ai/openkodo-logo.svg"
export const WEBSITE = "https://openkodo.ai"
export const PACKAGE = "@ai-sdk/openai-compatible"
export const PUBLIC_MODELS = "https://api.openkodo.ai/api/public/models"
export const USAGE = "https://api.openkodo.ai/api/plugin/usage"
