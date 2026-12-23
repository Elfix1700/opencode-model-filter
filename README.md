# opencode-model-filter

Plugin per OpenCode V2 che nasconde i modelli a pagamento dalla lista dei modelli
e lascia sempre visibili quelli gratuiti, aggiungendo il badge "quota finita"
quando la quota di un modello gratuito è esaurita.

Il filtro viene applicato lato server, nel registro dei modelli: vale quindi
ovunque OpenCode mostra la lista, cioè nella TUI, nell'app desktop e nelle
interfacce web, senza dover configurare nulla client per client.

## Cosa fa

- Nasconde i modelli a pagamento quando il filtro è attivo.
- I modelli gratuiti restano visibili anche se la loro quota è a zero; il nome
  mostra `(quota finita)` accanto al nome del modello.
- Lo stato del filtro è globale e condiviso fra tutte le location di OpenCode
  (una per directory aperta), quindi attivarlo da una sessione lo attiva
  ovunque.
- Si può controllare dal desktop (Impostazioni -> Modelli), dalla TUI con due
  comandi, oppure modificando un file JSON.

## Come funziona

### Modelli a pagamento e gratuiti

Un modello è considerato a pagamento quando ha almeno un livello di costo con
prezzo maggiore di zero. Il dato arriva dal campo `cost` dei modelli (USD per
milione di token), che OpenCode eredita dal catalogo models.dev oppure dal
`cost` che si imposta in `opencode.jsonc`.

Un modello senza `cost` (o con costo a zero) è considerato gratuito.

Internamente i modelli a pagamento non vengono rimossi ma disabilitati
(`enabled = false`). Questa è l'unica soluzione affidabile per i modelli
dichiarati esplicitamente in `opencode.jsonc`: rimuoverli dalla lista durante
la transform non basta, perché al momento del commit vengono ripristinati dai
default del provider.

### Badge "quota finita"

La quota non viene ricavata da nessuna API (quella di mammouth.ai, per esempio,
non espone un endpoint di quota): si gestisce a mano nel file
`~/.config/opencode/model-usage.json`.

```json
{
  "models": {
    "litellm/kimi-k3": { "remaining": 0 },
    "litellm/mammouth-recommended": 12.5
  }
}
```

Le chiavi sono nel formato `providerID/modelID`. `remaining` può essere un
numero oppure un oggetto `{ "remaining": numero }`. Se è minore o uguale a zero
il modello gratuito mostra il badge "quota finita"; se manca, nessun badge.

Il file viene ricontrollato ogni 1,5 secondi, insieme al file di stato: le
modifiche si applicano da sole senza riavviare nulla.

### File di stato

Il filtro attivo/disattivo è salvato in `~/.config/opencode/model-filter.json`:

```json
{
  "hidePaidModels": true,
  "freeModels": ["groq/*"],
  "paidModels": ["openrouter/openrouter/auto"]
}
```

Tutte le istanze del plugin (una per location) leggono questo file e applicano
il filtro al proprio registro modelli. Il file è scritto dal toggle del desktop,
dai comandi TUI e dalle chiamate RPC (che aggiornano solo `hidePaidModels` e
preservano le altre chiavi); se non esiste, si parte da `false` (o dal valore
dell'opzione `hidePaidModels` del plugin).

`freeModels` è un elenco di pattern (`*` come jolly) nel formato
`providerID/modelID` per i modelli che vanno considerati gratuiti anche se il
loro `cost` dichiara un prezzo. Serve per i provider con piano gratuito, come
Groq: il catalogo riporta il prezzo di listino, ma l'account free tier non
paga. Con `"groq/*"` tutti i modelli Groq restano visibili; si possono usare
pattern più stretti come `"groq/openai/gpt-oss-*"` o voci esatte come
`"groq/openai/gpt-oss-120b"`.

`paidModels` è l'elenco simmetrico: pattern di modelli da considerare a
pagamento anche se il catalogo li segna a costo zero. Serve per i router di
OpenRouter (`openrouter/openrouter/auto`, `fusion`, `pareto-code`), che hanno
prezzo dinamico pass-through e con un account senza crediti non funzionano.
Se un modello corrisponde sia a `freeModels` sia a `paidModels`, vince
`paidModels`.

Le modifiche a `freeModels` e `paidModels` vengono rilevate dal polling come il
resto del file.

## Requisiti

- OpenCode V2 (testato con la versione 2.6.7)
- Node.js e npm per installare la dipendenza `@opencode/plugin`

## Installazione

Clonare il repository e installare le dipendenze:

```sh
git clone https://github.com/Elfix1700/opencode-model-filter.git
cd opencode-model-filter
npm install
```

Poi registrare la cartella del plugin in `~/.config/opencode/opencode.json`
(percorso assoluto):

```json
{
  "plugins": [
    "/percorso/assoluto/opencode-model-filter"
  ]
}
```

OpenCode ricarica la configurazione da solo, senza riavviare il servizio. Per
controllare che il plugin sia attivo:

```sh
opencode plugin list
```

La parte desktop (pagina Impostazioni -> Modelli) al primo utilizzo va
confermata in OpenCode Desktop da Impostazioni -> Estensioni -> Plugin. Se la
pagina non compare subito, premere Reload nella stessa schermata.

### Installare da una release

Le release sono taggate su GitHub (ultima: `v0.1.2`). Al posto di
`git clone` si può scaricare lo zip o il tarball dalla pagina Releases,
estrarlo, eseguire `npm install` nella cartella e registrare il percorso in
`opencode.json` come sopra. Il codice non ha una fase di build: i file
TypeScript in `src/` e `gui/` vengono caricati direttamente da OpenCode.

## Uso

### TUI

Due comandi disponibili nella palette comandi (o come slash command):

- `/filtra-modelli`: attiva o disattiva il filtro. Il risultato viene mostrato
  come messaggio di sistema nella sessione.
- `/stato-filtro-modelli`: mostra se il filtro è attivo, i modelli con quota
  esaurita, i pattern di `freeModels` e `paidModels` e il percorso del file
  quota.

### Desktop

In Impostazioni -> Modelli c'è l'interruttore "Nascondi i modelli a pagamento",
con la descrizione del filtro e l'elenco dei modelli con quota esaurita. Il
valore viene letto e scritto tramite RPC sul plugin server, quindi resta
allineato con TUI e file di stato.

### File e RPC

Oltre ai comandi e al desktop, si può semplicemente modificare
`~/.config/opencode/model-filter.json` oppure `model-usage.json`. Il plugin
espone anche l'RPC `model-filter` con i metodi `getSettings` e
`setHidePaidModels` e l'evento `changed`, usato dalla parte desktop.

## Configurazione

### Opzioni del plugin

Nella voce `plugins` di `opencode.json(c)` si possono passare opzioni:

```json
{
  "plugins": [
    {
      "package": "/percorso/assoluto/opencode-model-filter",
      "options": {
        "hidePaidModels": true,
        "freeModels": ["groq/*"],
        "paidModels": ["openrouter/openrouter/auto"],
        "usageFile": "/percorso/model-usage.json",
        "stateFile": "/percorso/model-filter.json"
      }
    }
  ]
}
```

- `hidePaidModels`: valore iniziale del filtro, usato solo se il file di stato
  non esiste.
- `freeModels`: pattern dei modelli sempre considerati gratuiti, usati solo se
  il file di stato non contiene già una chiave `freeModels`.
- `paidModels`: pattern dei modelli sempre considerati a pagamento, usati solo
  se il file di stato non contiene già una chiave `paidModels`.
- `usageFile`: percorso del file quota (default
  `~/.config/opencode/model-usage.json`).
- `stateFile`: percorso del file di stato (default
  `~/.config/opencode/model-filter.json`).

### Rendere gratuito un modello

Il modo consigliato è aggiungere un pattern in `freeModels` nel file di stato
(vedi sopra): vale per qualsiasi provider, non richiede di toccare
`opencode.jsonc` e non dipende dal catalogo.

In alternativa si può provare a impostare `cost` a zero in `opencode.jsonc`
dentro `provider.<id>.models`:

```jsonc
"claude-opus-5-5": {
  "name": "Claude Opus 5.5",
  "cost": { "input": 0, "output": 0 }
}
```

Attenzione: per i modelli con un ID presente nel catalogo models.dev il costo
viene comunque ereditato dal catalogo. La maggior parte dei modelli dei
provider `litellm` e `mistral`, per esempio, risulta a pagamento per questo
motivo, e con il filtro attivo sparisce dalla lista; in questi casi usare
`freeModels`.

## Disattivare il plugin

Per spegnere del tutto il plugin si può togliere il suo percorso da `plugins`
in `opencode.json(c)`, oppure aggiungere `-model-filter` dopo la voce:

```json
{
  "plugins": [
    "/percorso/assoluto/opencode-model-filter",
    "-model-filter"
  ]
}
```

Per riattivarlo basta togliere la voce con il meno. Il solo filtro, tenendo il
plugin caricato, si disattiva con `/filtra-modelli`, dal desktop o impostando
`"hidePaidModels": false` in `model-filter.json`.

## Note

- Nascondere un modello non interrompe una sessione già avviata con quel
  modello.
- Se il modello di default viene nascosto, il plugin imposta come default il
  primo modello visibile.
- Non esiste un comando `opencode config set hidePaidModels`: il parametro non
  fa parte dello schema di configurazione di OpenCode. Gli equivalenti sono il
  file di stato, il comando TUI e l'interruttore del desktop.

## Licenza

MIT
