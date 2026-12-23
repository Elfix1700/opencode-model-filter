import { readFile, rename, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { Plugin } from "@opencode/plugin"
import { ModelFilter } from "./rpc.js"

const CONFIG_DIR = join(homedir(), ".config", "opencode")
const DEFAULT_USAGE_FILE = join(CONFIG_DIR, "model-usage.json")
const DEFAULT_STATE_FILE = join(CONFIG_DIR, "model-filter.json")
const QUOTA_BADGE = " (quota finita)"
const POLL_MS = 1_500

type UsageMap = Map<string, number>

/**
 * Parse del file metadata quota. Formato atteso (~/.config/opencode/model-usage.json):
 * {
 *   "models": {
 *     "litellm/kimi-k3": { "remaining": 0 },
 *     "litellm/mammouth-recommended": 12.5
 *   }
 * }
 * Le chiavi sono "providerID/modelID"; "remaining" <= 0 marca la quota esaurita.
 */
function parseUsage(raw: string): UsageMap {
  const map: UsageMap = new Map()
  try {
    const data = JSON.parse(raw) as unknown
    const models =
      data !== null && typeof data === "object" && "models" in data
        ? (data as { models: unknown }).models
        : data
    if (models !== null && typeof models === "object" && !Array.isArray(models)) {
      for (const [key, value] of Object.entries(models as Record<string, unknown>)) {
        const remaining =
          typeof value === "number"
            ? value
            : value !== null && typeof value === "object" && "remaining" in value
              ? (value as { remaining: unknown }).remaining
              : undefined
        if (typeof remaining === "number" && Number.isFinite(remaining)) {
          map.set(key, remaining)
        }
      }
    }
  } catch {
    // file malformato: ignora, nessuna quota marcata
  }
  return map
}

async function loadUsageFile(file: string): Promise<UsageMap> {
  try {
    return parseUsage(await readFile(file, "utf8"))
  } catch {
    return new Map()
  }
}

/** Stato globale condiviso fra tutte le location (il plugin storage è per-location). */
async function readStateFile(file: string): Promise<boolean | undefined> {
  try {
    const data = JSON.parse(await readFile(file, "utf8")) as unknown
    if (data !== null && typeof data === "object" && "hidePaidModels" in data) {
      const value = (data as { hidePaidModels: unknown }).hidePaidModels
      if (typeof value === "boolean") return value
    }
  } catch {
    // file assente o malformato
  }
  return undefined
}

async function writeStateFile(file: string, value: boolean): Promise<void> {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify({ hidePaidModels: value }, null, 2) + "\n")
  await rename(tmp, file)
}

/** Un modello è "a pagamento" se ha almeno un tier di costo con prezzo > 0 (cost in opencode.jsonc). */
function isPaid(model: { cost: readonly { input?: number; output?: number }[] }): boolean {
  return model.cost.some((tier) => (tier.input ?? 0) > 0 || (tier.output ?? 0) > 0)
}

function stripBadge(name: string): string {
  return name.endsWith(QUOTA_BADGE) ? name.slice(0, -QUOTA_BADGE.length) : name
}

function sameUsage(a: UsageMap, b: UsageMap): boolean {
  if (a.size !== b.size) return false
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false
  }
  return true
}

interface PluginOptions {
  hidePaidModels?: boolean
  usageFile?: string
  stateFile?: string
}

export default Plugin.define({
  id: "model-filter",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as PluginOptions
    const usageFile =
      typeof options.usageFile === "string" && options.usageFile.length > 0
        ? options.usageFile
        : DEFAULT_USAGE_FILE
    const stateFile =
      typeof options.stateFile === "string" && options.stateFile.length > 0
        ? options.stateFile
        : DEFAULT_STATE_FILE

    // Stato globale: file condiviso, fallback sulle options del plugin.
    let hidePaid = (await readStateFile(stateFile)) ?? options.hidePaidModels === true
    let usage: UsageMap = await loadUsageFile(usageFile)

    const exhaustedKeys = (): string[] =>
      [...usage.entries()].filter(([, remaining]) => remaining <= 0).map(([key]) => key)

    async function setHidePaid(next: boolean): Promise<void> {
      if (next === hidePaid) return
      hidePaid = next
      try {
        await writeStateFile(stateFile, hidePaid)
      } catch {
        // se il file non è scrivibile vale comunque lo stato in memoria
      }
      await ctx.model.reload()
      await registration.events.emit("changed", { hidePaidModels: hidePaid })
    }

    const registration = await ctx.rpc.register(ModelFilter, {
      getSettings: async () => ({
        hidePaidModels: hidePaid,
        usageFile,
        quotaExhausted: exhaustedKeys(),
      }),
      setHidePaidModels: async (input) => {
        const { hidePaidModels } = input as { hidePaidModels: boolean }
        await setHidePaid(hidePaidModels === true)
        return { hidePaidModels: hidePaid }
      },
    })

    // Filtro globale: vale per TUI, desktop e web perché tutti leggono lo stesso registro modelli.
    await ctx.model.transform((editor) => {
      const all = editor.list()
      const hidden = new Set<string>()

      for (const model of all) {
        const key = `${model.providerID}/${model.id}`
        const paid = isPaid(model)

        if (hidePaid && paid) {
          // I modelli configurati esplicitamente vengono ripristinati dai default al commit:
          // per nasconderli in modo affidabile si disabilita il modello (enabled = false).
          hidden.add(key)
          editor.update(model.providerID, model.id, (draft) => {
            draft.enabled = false
          })
          continue
        }

        if (!paid) {
          // I modelli gratuiti restano sempre visibili; badge nel nome se la quota è esaurita.
          const remaining = usage.get(key)
          const exhausted = remaining !== undefined && remaining <= 0
          const base = stripBadge(model.name)
          const next = exhausted ? base + QUOTA_BADGE : base
          if (next !== model.name) {
            editor.update(model.providerID, model.id, (draft) => {
              draft.name = next
            })
          }
        }
      }

      // Se il modello default è stato nascosto, ripiega sul primo modello visibile.
      const def = editor.default.get()
      if (def && hidden.has(`${def.providerID}/${def.modelID}`)) {
        const fallback = all.find((model) => !hidden.has(`${model.providerID}/${model.id}`))
        if (fallback) editor.default.set(fallback.providerID, fallback.id)
      }
    })

    // Comandi (palette comandi / slash, visibili in TUI).
    await ctx.command.transform((editor) => {
      editor.add({
        name: "filtra-modelli",
        description: "Attiva/disattiva il filtro: nascondi i modelli a pagamento",
        async execute({ sessionID }) {
          await setHidePaid(!hidePaid)
          await ctx.session.synthetic({
            sessionID,
            text: hidePaid
              ? "Filtro modelli a pagamento ATTIVO: i modelli a pagamento sono nascosti. I modelli gratuiti restano visibili."
              : "Filtro modelli a pagamento DISATTIVATO: tutti i modelli sono visibili di nuovo.",
          })
        },
      })
      editor.add({
        name: "stato-filtro-modelli",
        description: "Mostra lo stato del filtro modelli a pagamento e la quota esaurita",
        async execute({ sessionID }) {
          const exhausted = exhaustedKeys()
          await ctx.session.synthetic({
            sessionID,
            text: [
              `Filtro modelli a pagamento: ${hidePaid ? "attivo" : "disattivo"}`,
              `Modelli con quota esaurita: ${exhausted.length > 0 ? exhausted.join(", ") : "nessuno"}`,
              `File quota: ${usageFile}`,
            ].join("\n"),
          })
        },
      })
    })

    // Polling: rileva cambi di stato (da altre location) e del file quota.
    const stampOf = async (file: string): Promise<string> => {
      try {
        const st = await stat(file)
        return `${st.mtimeMs}:${st.size}`
      } catch {
        return "missing"
      }
    }
    let lastStateStamp = await stampOf(stateFile)
    let lastUsageStamp = await stampOf(usageFile)

    const timer = setInterval(() => {
      void (async () => {
        const stateStamp = await stampOf(stateFile)
        if (stateStamp !== lastStateStamp) {
          lastStateStamp = stateStamp
          const next = await readStateFile(stateFile)
          if (typeof next === "boolean" && next !== hidePaid) {
            hidePaid = next
            await ctx.model.reload()
            await registration.events.emit("changed", { hidePaidModels: hidePaid })
          }
        }

        const usageStamp = await stampOf(usageFile)
        if (usageStamp !== lastUsageStamp) {
          lastUsageStamp = usageStamp
          const next = await loadUsageFile(usageFile)
          if (!sameUsage(next, usage)) {
            usage = next
            await ctx.model.reload()
            await registration.events.emit("changed", { hidePaidModels: hidePaid })
          }
        }
      })().catch(() => undefined)
    }, POLL_MS)

    return () => {
      clearInterval(timer)
    }
  },
})
