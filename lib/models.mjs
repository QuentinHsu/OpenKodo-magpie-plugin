// Model catalog: descriptor parsing, record building and the live listing.
// The account list supplies efforts and available IDs; the public catalog
// supplies prices and limits even when /v1/models only gives descriptors.

import { BASE, PUBLIC_MODELS } from "./constants.mjs"

// Offline fallback only. The live catalogs are authoritative; these are the
// official standard (off-peak) USD list rates. They exist so a host that
// cannot reach either catalog still shows the models we serve today, with
// their real context windows and thinking levels, instead of stale cards
// with a 200k ceiling and no effort picker.
const FALLBACK = {
  "deepseek-v4.1-flash-1017": { name: "DeepSeek V4.1 Flash 1017", context: 1_000_000, output: 65_536, input: 0.15, outputPrice: 0.6, cache: 0.003, efforts: ["none", "low", "high", "max"], vision: true },
  "deepseek-v4.1-flash-economy": { name: "DeepSeek V4.1 Flash Economy", context: 1_000_000, output: 65_536, input: 0.12, outputPrice: 0.48, cache: 0.0024, efforts: ["none", "low", "high", "max"], vision: true },
  "deepseek-v4-pro-0813": { name: "DeepSeek V4 Pro 0813", context: 1_000_000, output: 131_072, input: 0.66, outputPrice: 1.98, cache: 0.022, efforts: ["none", "low", "high", "max"] },
  "glm-5.3": { name: "GLM-5.3", context: 1_000_000, output: 131_072, input: 1.4, outputPrice: 4.4, cache: 0.26, efforts: ["low", "medium", "high"] },
  "glm-5.3-flash": { name: "GLM-5.3 Flash", context: 1_000_000, output: 131_072, input: 0.15, outputPrice: 0.5, cache: 0.03, efforts: ["low", "medium", "high"] },
  "glm-5.3-flashx": { name: "GLM-5.3 FlashX", context: 131_072, output: 98_304, input: 0.3944, outputPrice: 1.3803, cache: 0.1124, efforts: ["low", "medium", "high"] },
  hy4: { name: "Hunyuan 4", context: 1_000_000, output: 65_536, input: 0.8333, outputPrice: 2.5, cache: 0.0417, efforts: ["low", "medium", "high"] },
  "hy4-flash": { name: "Hunyuan 4 Flash", context: 1_000_000, output: 131_072, input: 0.0694, outputPrice: 0.2778, cache: 0.0028, efforts: ["low", "medium", "high"] },
  "MiniMax-M4": { name: "MiniMax M4", context: 1_000_000, output: 131_072, input: 0.8, outputPrice: 3.1, cache: 0.05, efforts: ["low", "medium", "high", "max"], vision: true },
}

// Magpie turns each variant into an OpenCode reasoning level. "none" is a
// real level for the DeepSeek models, so it stays in the list: selecting it
// is the off switch.
const variantsOf = (efforts) =>
  Object.fromEntries(efforts.map((effort) => [effort, { reasoningEffort: effort }]))

const MODALITIES = ["text", "image", "audio", "video", "pdf"]
const modalityFlags = (list) => Object.fromEntries(MODALITIES.map((k) => [k, list.includes(k)]))

const asStringList = (value) =>
  (Array.isArray(value) && value.length ? value.map(String) : []).filter(Boolean)

const hasCapability = (m, name) => {
  const caps = m?.capabilities
  if (Array.isArray(caps)) return caps.map(String).includes(name)
  if (caps && typeof caps === "object") return caps[name] === true
  return false
}

const TOOL_CAPABILITIES = ["tools", "tool_call", "toolcall", "function_calling", "function-calling"]

const toolCallOf = (m) => {
  const caps = m?.capabilities
  if (Array.isArray(caps)) {
    const list = caps.map(String)
    if (list.some((c) => TOOL_CAPABILITIES.includes(c))) return true
    // A declared capability list without any tool entry means no tool support;
    // a missing list keeps the historical default below.
    if (list.length) return false
  }
  if (caps && typeof caps === "object") {
    if (caps.toolcall === false || caps.tool_call === false || caps.tools === false) return false
    if (caps.toolcall === true || caps.tool_call === true || caps.tools === true) return true
  }
  if (m?.tool_call === false || m?.toolcall === false || m?.supports_tools === false) return false
  if (m?.tool_call === true || m?.toolcall === true || m?.supports_tools === true) return true
  return true
}

const protocolsOf = (m) => {
  const also = []
  if (hasCapability(m, "anthropic")) also.push("@ai-sdk/anthropic")
  if (hasCapability(m, "responses")) also.push("@ai-sdk/openai")
  return also
}

const inputModalitiesOf = (m) => {
  const declared = asStringList(m?.architecture?.input_modalities)
  // Public catalog models declare vision through capabilities instead of
  // architecture.input_modalities; both spellings mean image input.
  if ((hasCapability(m, "vision") || hasCapability(m, "image")) && !declared.includes("image")) declared.push("image")
  // A vision/image declaration adds image input to a chat model's text input;
  // it never replaces it.
  if (declared.includes("image") && !declared.includes("text")) declared.unshift("text")
  return declared.length ? declared : ["text"]
}

// Output modality follows architecture.output_modalities, falling back to the
// kind: image models generate images, video models stay text-shaped here
// (their wire format is not a chat completion), chat models emit text.
const outputModalitiesOf = (m) => {
  const declared = asStringList(m?.architecture?.output_modalities)
  if (declared.length) return declared
  const kind = typeof m?.kind === "string" ? m.kind.trim() : ""
  if (kind === "image") return ["image"]
  if (kind === "video") return ["video"]
  return ["text"]
}

const isUsableModel = (m) => m?.is_active !== false && m?.coming_soon !== true

// Descriptor fields win over the public catalog, except null/undefined/blank
// values, which must never erase a valid catalog value.
const mergeModel = (catalogModel, descriptor) => {
  const out = { ...(catalogModel ?? {}) }
  for (const [key, value] of Object.entries(descriptor ?? {})) {
    if (value === null || value === undefined) continue
    if (typeof value === "string" && !value.trim()) continue
    out[key] = value
  }
  return out
}

const modelRecord = ({ name, context, output, input, outputPrice, cache, cacheWrite, efforts, inputModalities, outputModalities, reasoning, toolCall, also }) => {
  const levels = efforts ?? []
  const thinks = reasoning ?? levels.length > 0
  const ctx = context || 1_000_000
  const inModalities = inputModalities.length ? inputModalities : ["text"]
  const outModalities = outputModalities.length ? outputModalities : ["text"]
  const attachment = inModalities.includes("image")
  const toolcall = toolCall ?? true
  return {
    name,
    context: ctx,
    output: output || 131_072,
    limit: { context: ctx, input: ctx, output: output || 131_072 },
    cost: {
      input,
      output: outputPrice,
      cache: { read: cache, ...(cacheWrite === undefined || cacheWrite === null ? {} : { write: cacheWrite }) },
    },
    // Config readers use the top-level flags. Model hooks use capabilities.
    reasoning: thinks,
    tool_call: toolcall,
    attachment,
    capabilities: {
      reasoning: thinks,
      toolcall,
      attachment,
      input: modalityFlags(inModalities),
      output: modalityFlags(outModalities),
    },
    modalities: { input: inModalities, output: outModalities },
    // OpenCode reads `reasoning`/`variants`; magpie's internalOf folds them
    // into capabilities.reasoning. Both hosts then see the same levels.
    ...(levels.length ? { variants: variantsOf(levels) } : {}),
    ...(also?.length ? { also } : {}),
  }
}

export const fallbackModels = () =>
  Object.fromEntries(
    Object.entries(FALLBACK).map(([id, m]) => [
      id,
      modelRecord({
        name: m.name,
        context: m.context,
        output: m.output,
        input: m.input,
        outputPrice: m.outputPrice,
        cache: m.cache,
        efforts: m.efforts,
        inputModalities: m.vision ? ["text", "image"] : ["text"],
        outputModalities: ["text"],
      }),
    ]),
  )

async function fetchModelList(url, headers, signal) {
  const res = await fetch(url, { headers, signal })
  if (!res.ok) throw new Error(`OpenKodo model list failed (${res.status})`)
  const body = await res.json()
  const models = body?.data ?? body?.models
  if (!Array.isArray(models)) throw new Error("OpenKodo model list was not valid")
  return models.filter(m => typeof (m?.code || m?.id) === "string" && (m.code || m.id).trim())
}

const microsToDollars = (value) => Number(value || 0) / 1_000_000

function descriptorToRecord(m, id) {
  const declared = m.reasoning?.efforts ?? m.reasoning_efforts
  const efforts = Array.isArray(declared) ? [...new Set(declared.filter(e => typeof e === "string" && e.trim()))] : []
  const reasoning = efforts.length > 0 || m.reasoning === true || m.reasoning?.supported === true
    || hasCapability(m, "reasoning")
  // `limit` is the shape OpenCode/Magpie read. Keep context/output at the
  // top level too: older OpenCode hosts read those.
  const context = m.context_length ?? m.limit?.context ?? m.context_window ?? 1_000_000
  const output = m.max_completion_tokens ?? m.max_output_tokens ?? m.limit?.output ?? m.max_output ?? 131_072
  const cacheWriteMicros = m.offpeak_cache_write_price_micros_per_mtok ?? m.cache_write_price_micros_per_mtok
  return modelRecord({
    name: m.name || id,
    context,
    output,
    // Show the standard (off-peak) list rate for most of the day, not the
    // peak rate.
    input: microsToDollars(m.offpeak_input_price_micros_per_mtok || m.input_price_micros_per_mtok),
    outputPrice: microsToDollars(m.offpeak_output_price_micros_per_mtok || m.output_price_micros_per_mtok),
    cache: microsToDollars(m.offpeak_cached_input_price_micros_per_mtok || m.cached_input_price_micros_per_mtok),
    ...(cacheWriteMicros === undefined || cacheWriteMicros === null || cacheWriteMicros === ""
      ? {}
      : { cacheWrite: microsToDollars(cacheWriteMicros) }),
    efforts,
    inputModalities: inputModalitiesOf(m),
    outputModalities: outputModalitiesOf(m),
    reasoning,
    toolCall: toolCallOf(m),
    also: protocolsOf(m),
  })
}

export async function fetchModels(key, signal) {
  if (signal?.aborted) throw signal.reason
  const [accountResult, publicResult] = await Promise.allSettled([
    key
      ? fetchModelList(`${BASE}/models`, { Authorization: `Bearer ${key}`, Accept: "application/json" }, signal)
      : Promise.resolve([]),
    fetchModelList(PUBLIC_MODELS, { Accept: "application/json" }, signal),
  ])
  const account = accountResult.status === "fulfilled" ? accountResult.value : []
  const catalog = publicResult.status === "fulfilled" ? publicResult.value : []
  const byID = new Map(catalog.map(m => [m.code || m.id, m]))
  const models = account.length ? account : catalog
  if (!models.length) throw new Error("OpenKodo model list was empty or unavailable")
  const out = {}
  for (const descriptor of models) {
    const id = descriptor.code || descriptor.id
    const m = mergeModel(byID.get(id), descriptor)
    if (!isUsableModel(m)) continue
    out[id] = descriptorToRecord(m, id)
  }
  return Object.keys(out).length ? out : fallbackModels()
}
