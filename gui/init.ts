import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

interface SettingsResponse {
  hidePaidModels?: boolean
  usageFile?: string
  quotaExhausted?: string[]
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const changed = ctx.CreateSignal()

  let hidePaid = false
  let quotaExhausted: string[] = []
  let usageFile = ""
  let loaded = false

  const load = (): void => {
    task.spawn(async () => {
      const res = await Server.RpcAsync("model-filter", "getSettings", {})
      if (res.ok && res.json) {
        const settings = res.json as SettingsResponse
        hidePaid = settings.hidePaidModels === true
        quotaExhausted = Array.isArray(settings.quotaExhausted) ? settings.quotaExhausted : []
        usageFile = typeof settings.usageFile === "string" ? settings.usageFile : ""
        loaded = true
        changed.Fire()
      }
    })
  }

  load()

  // Il server avvisa quando il toggle cambia (anche da TUI o comandi).
  Server.OnEvent("rpc.model-filter.changed", { allServers: true }).Connect((event) => {
    const data = (event as { data?: { hidePaidModels?: boolean } }).data
    if (data && typeof data.hidePaidModels === "boolean") {
      hidePaid = data.hidePaidModels
      changed.Fire()
    }
  })

  const setHidePaid = (next: boolean): void => {
    task.spawn(async () => {
      const res = await Server.RpcAsync("model-filter", "setHidePaidModels", { hidePaidModels: next })
      if (res.ok) {
        hidePaid = next
        changed.Fire()
      }
    })
  }

  ctx.AddSettingsPage({
    id: "modelli",
    title: "Modelli",
    description: "Filtri della lista dei modelli",
    entries: [
      {
        id: "hide-paid-models",
        title: "Nascondi i modelli a pagamento",
        description: "Mostra solo i modelli gratuiti nella lista dei modelli",
        keywords: "paid free quota filtro nascondi modelli nascondi pagati",
      },
    ],
    render: (view) =>
      view.Memo(
        "modelli",
        `${loaded}:${hidePaid}:${quotaExhausted.join(",")}:${usageFile}:${changed.Version()}`,
        () => {
          const rows = [
            ui.settingsRow(
              {
                id: "hide-paid-models",
                title: "Nascondi i modelli a pagamento",
                description:
                  "Nasconde dalla lista i modelli con costo (cost.input/cost.output > 0 in opencode.jsonc). I modelli gratuiti restano visibili anche con la quota esaurita.",
              },
              ui.switch({
                checked: hidePaid,
                disabled: !loaded,
                onChange: view.Handler((ev) => {
                  setHidePaid(ev.checked === true)
                }),
              }),
            ),
          ]

          if (quotaExhausted.length > 0) {
            rows.push(
              ui.settingsRow({
                id: "quota-exhausted",
                title: "Modelli con quota esaurita",
                description: `${quotaExhausted.join(", ")} — mostrano il badge \"quota finita\"`,
              }),
            )
          }

          if (usageFile.length > 0) {
            rows.push(
              ui.settingsRow({
                id: "usage-file",
                title: "File quota",
                description: usageFile,
              }),
            )
          }

          return ui.settingsList({}, rows)
        },
      ),
  })
})
