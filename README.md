# kp-mcp

🇷🇸 **Srpski** · [🇬🇧 English](README.en.md)

[![Deploy](https://github.com/OpenSource03/kp-mcp/actions/workflows/deploy.yml/badge.svg)](https://github.com/OpenSource03/kp-mcp/actions/workflows/deploy.yml)
[![CI](https://github.com/OpenSource03/kp-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenSource03/kp-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@opensource03/kp-mcp?color=cb3837&logo=npm)](https://www.npmjs.com/package/@opensource03/kp-mcp)
[![npm downloads](https://img.shields.io/npm/dm/@opensource03/kp-mcp?color=cb3837)](https://www.npmjs.com/package/@opensource03/kp-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/MCP-compatible-7c3aed)](https://modelcontextprotocol.io)

MCP (Model Context Protocol) server za [kupujemprodajem.com](https://www.kupujemprodajem.com), najveći oglasnik u Srbiji. Bilo koji AI asistent sa MCP podrškom (Claude, ChatGPT, Cursor, Continue, Cline, Windsurf, Zed i drugi) može da pretražuje KP, čita pune detalje oglasa i korisniku prikaže izabrane oglase u interaktivnom prikazu.

## Alati

| Alat | Šta radi |
|---|---|
| `search_kp` | Pretraga oglasa: ukupan broj, statistika cena u EUR, grupe u koje rezultati spadaju, filteri za cenu, stanje, lokaciju, tip oglasa i atribute (godište, kilometraža, gorivo, m², sobe). |
| `get_kp_listings` | Puni detalji za 1 do 10 oglasa odjednom: opis, specifikacije, dostava i prodavac (recenzije, verifikacija, član od). |
| `list_kp_categories` | ID-jevi kategorija i grupa; pretraga na srpskom ili engleskom ("graphics card", "frižider") i grupe za zadate reči uživo. |
| `get_kp_filters` | Filteri atributa koje KP nudi za kategoriju ili grupu (automobili, nekretnine), sa opcijama. |
| `show_kp_listings` | Prikazuje izabrane oglase korisniku: detalj sa galerijom, kartice ili uporedna tabela, uz AI ocenu, prednosti i mane. |
| `kp_load_images` | Samo za prikaz (model ga ne vidi): učitava fotografije oglasa u prikaz. |

Prva četiri alata vraćaju samo podatke za model, bez UI-ja i bez slika. Jedino `show_kp_listings` crta prikaz, u hostovima koji podržavaju MCP Apps (Claude Desktop, claude.ai); ostali hostovi dobijaju isti sadržaj kao tekst.

## Kako ga model koristi

1. **Pretraga**: `search_kp` sa 1 do 3 reči. Ako se predmet meša sa delovima ili priborom, ponovo sa `groupId` iz reda "Groups" ili sa `exclude`. Za automobile i nekretnine `attributes` umesto specifikacija u upitu.
2. **Detalji**: `get_kp_listings` za kandidate, pre bilo kakve preporuke.
3. **Prikaz**: `show_kp_listings` sa konačnim izborom i komentarom.

## Primeri

- "Nađi RTX 3090 do 900 € u Beogradu i preporuči najbolju."
- "Golf 7 dizel, 2015 ili noviji, do 150.000 km. Uporedi tri najbolja."
- "Dvosoban stan u Novom Sadu, 50 do 60 m², do 150.000 €."
- "Polovan iPhone 13, samo oglasi sa cenom, objavljeni u poslednjih 7 dana."

## Korišćenje

### Hostovani endpoint (preporučeno)

**`https://kp.osrc.io/mcp`** (streamable HTTP, bez autorizacije)

Dodaj ga kao "Custom Connector" (claude.ai → Settings → Connectors, Cursor → MCP Servers itd.).

### Lokalno preko npx

Treba samo Node 20+:

```jsonc
// .mcp.json (Claude Code) ili claude_desktop_config.json
{
  "mcpServers": {
    "kp": { "command": "npx", "args": ["-y", "@opensource03/kp-mcp"] }
  }
}
```

Isti format važi za Cursor, Continue, Cline, Windsurf, Zed i druge. Iz terminala:

```bash
npx -y @opensource03/kp-mcp                              # stdio
PORT=3000 npx -y -p @opensource03/kp-mcp kp-mcp-http     # HTTP na :3000/mcp, health na /health
```

KP nekim data-centar IP adresama vraća okrnjenu stranicu; ako lokalno ili na svom serveru dobijaš prazne rezultate, koristi hostovani endpoint.

## Šta je novo u 2.0

- **`fetch_listing` je uklonjen**; zamenjuje ga `get_kp_listings` (do 10 oglasa po pozivu, sa podacima o prodavcu).
- **Pretraga i detalji više ne crtaju widgete** i ne šalju slike modelu. Stari prikazi pretrage i oglasa su zamenjeni jednim prikazom `show_kp_listings`.
- **Filteri atributa** (`attributes`, `get_kp_filters`): godište, kilometraža, gorivo, menjač, m², sobe, sprat, uvek po KP-ovim trenutnim opcijama.
- **Grupe (facets)**: pretraga pokazuje u koje grupe rezultati spadaju, pa model sam vidi kad dominiraju delovi ili pribor.
- **Ukupan broj, više strana, statistika cena u EUR**, oznaka promovisanih oglasa, sakupljanje duplikata istog prodavca, lokacija sa radijusom.
- **Kategorije na engleskom** i osvežena taksonomija (89 kategorija, 2.096 grupa; automobili su sada `2919`).
- **Bezbedniji ID-jevi oglasa**: server prima samo ID ili KP link i sam gradi adresu; nikad ne preuzima proizvoljan URL.

## Razvoj

```bash
git clone https://github.com/OpenSource03/kp-mcp.git
cd kp-mcp && pnpm install && pnpm build

pnpm dev:stdio        # tsx, bez build-a
pnpm dev:http
pnpm typecheck
pnpm test             # vitest, bez mreže (fixture-i)
pnpm smoke            # nekoliko pravih zahteva ka KP-u (nije u CI-ju)
pnpm widget:dev       # prikaz u browseru sa test podacima
pnpm inspect          # MCP Inspector nad dist/stdio.js
```

Registracija lokalnog build-a: `{ "command": "node", "args": ["/apsolutna/putanja/kp-mcp/dist/stdio.js"] }`.

## Licenca

MIT
