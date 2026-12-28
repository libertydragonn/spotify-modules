# Spotify Modules (Hardened Unified Repo)

**Languages: [繁體中文](README.md) | English**

Self-hosted, hardened Spotify proxy modules: `full` (ad removal), `lite` (lightweight), `lyrics` (lyrics translation), and `lyrics-lite` (Google-only lightweight). All scripts, icons, and configuration are hosted in this repository with **zero third-party script dependencies**.

> [!WARNING]
> **Disclaimer — use at your own risk.** `full` and `lite` work by modifying Spotify account attributes and rewriting app responses to remove ads or adjust features. Such modifications may violate Spotify's Terms of Service and can result in **account restrictions, suspension, or features suddenly stopping to work**. By using this project you accept all risk. This project is not affiliated with Spotify or any proxy-tool vendor and comes with no warranty of any kind. If you do not accept this risk, do not install `full` / `lite`; genuine Premium accounts usually do not need them. See [Risk & disclaimer (Traditional Chinese)](docs/install.md#風險與免責聲明).

> [!IMPORTANT]
> **Requirements — platform limits:** These modules target and are verified on the **Spotify iOS / iPadOS app** (**Spotify officially requires iOS / iPadOS 16.1+**; older iOS versions cannot install recent Spotify 9.2.x releases and may not run these modules reliably; **Android, Windows, and Spotify Web are not supported**). **macOS Desktop note:** Spotify for Mac is downloaded from spotify.com (not the Mac App Store; Chromium/CEF architecture, different from iOS), so **`full` / `lite` do not apply to Spotify macOS Desktop**. Although Surge and Stash offer standalone macOS apps (and [Loon for Mac](https://github.com/Loon0x00/Loon4Mac) is currently in beta and may be unstable), `lyrics` / `lyrics-lite` on macOS Desktop are **experimental and unverified on real devices**. You must enable **MITM HTTPS decryption** with a trusted CA certificate and route traffic through a **proxy node**. (**Loon users:** also enable the global **Script** and **Rewrite** switches in addition to MITM and the plugin toggle.) Enable only one of `full` or `lite`, and only one of `lyrics` or `lyrics-lite`. See [Requirements & platform support (Traditional Chinese)](docs/install.md).

**Power & performance tip:** Genuine Premium accounts should disable `full` / `lite` (keep only `lyrics` or `lyrics-lite`). On older 3–4 GB RAM devices, prefer `lite` (~12 KB) and `lyrics-lite` (~67 KB) — see [Older-device & slow toggle/update tips (Traditional Chinese)](docs/performance.md#舊機與切換更新緩慢優化). If you notice heat or battery drain, keep `cache=true`, turn off proxy debug logging and Mux, and see [Power & performance (Traditional Chinese)](docs/performance.md).

## Quick subscription

> **Release channel & pinning:** The subscription URLs below track the rolling **`stable`** branch, while every manifest's internal `script-path` / `url` / `icon` is pinned by `npm run pin:release` to a **40-character Commit SHA** (verified byte-for-byte in CI). Do **not** simply replace `/stable/` with a Git tag — Git tags can be moved or deleted unless protected by Rulesets (**not immutable**), and older `v1.0.0` / `v1.1.0` manifests still pointed internal `script-path` entries to `/stable/`. For true end-to-end pinning of both manifest and scripts, use the **full 40-character release Commit SHA** links published on each GitHub Release page — see [Release channels & pinning (Traditional Chinese)](docs/security.md#發布通道與版本鎖定).

### `full` — ad removal (complete)

Removes playback, home, search, and scrolling ads; supports newer Spotify settings endpoints (9.1.98+); optional Podcast recommendation hiding. Uses a merged single protobuf script entry and lazy snapshot JSON parsing. Genuine Premium accounts are passed through automatically. Details: [full / lite modules (Traditional Chinese)](docs/modules.md#full-完整去廣告版).

| Client | Subscription URL |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/full/spotify-vip.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/full/spotify-vip.lpx` |

### `lite` — lightweight

Only adjusts account attributes and fixes artist/album list presentation; small scripts (~12 KB) with no compression or external dependencies, recommended for older 3–4 GB RAM devices. Genuine Premium accounts are passed through automatically. Details: [full / lite modules (Traditional Chinese)](docs/modules.md#lite-輕量版).

| Client | Subscription URL |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.module` |
| Loon (`.plugin`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.plugin` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lite/spotify.stoverride` |

### `lyrics` — Spotify lyrics translation

Works out of the box with **no API key** using multi-endpoint Google Translate, and optionally uses AI context translation with your own keys (Gemini, DeepSeek, Grok, Vercel, OpenRouter, Cloudflare). Default target language is Traditional Chinese (`zh-TW`); see `lang` to change it to `zh-CN`, `en`, `ja`, `ko`, etc.

| Client | Subscription URL |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.lpx` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics.stoverride` |

#### `lyrics-lite` — Google-only lightweight (no API key / older devices)

Keeps 4-endpoint Google Translate, official alternative reuse, bilingual/native modes, and 7-day caching with all AI provider code removed (~**67 KB**, ~**53%** smaller than full `lyrics` at ~142 KB; only 5 parameters). **Enable only one of `lyrics` or `lyrics-lite`**; both share the same `spotify_lyrics_*` preferences and cache keys.

| Client | Subscription URL |
| :--- | :--- |
| Surge / Shadowrocket (`.module`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.module` |
| Loon (`.lpx`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.lpx` |
| Quantumult X (`.conf`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.conf` |
| Stash (`.stoverride`) | `https://raw.githubusercontent.com/libertydragonn/spotify-modules/stable/lyrics/spotify-lyrics-lite.stoverride` |

> **Quantumult X users:** add `.conf` under **Rewrite → Resource** (not as a full profile). Use the built-in **self-hosted HTTP Backend settings page** or **BoxJs subscription** to configure AI keys and toggles — see [Setup & troubleshooting (Traditional Chinese)](docs/lyrics-setup.md#設定方式). For non-QX-native proxy node subscriptions (Clash / Surge / Base64 / `hy2://`), configure `resource_parser_url` first — see [QX node & subscription notes (Traditional Chinese)](docs/install.md#quantumult-x-匯入節點與訂閱連結注意事項).
>
> **Stash users:** Stash 5.0+ supports native override parameters — after installing or updating `.stoverride`, open **Parameters** in the override details to configure AI keys and toggles (older versions can use BoxJs); see [Setup & troubleshooting (Traditional Chinese)](docs/lyrics-setup.md#設定方式).

## Documentation

> Documentation pages are currently written in **Traditional Chinese**. This English README covers the key points; use the links below for full provider/model details, setup steps, and troubleshooting.

| Document | Contents |
| :--- | :--- |
| [Requirements & platform support](docs/install.md) | MITM, proxy node, supported platforms and clients, iOS 16.1+ floor, risk warning |
| [full / lite modules](docs/modules.md) | Behaviour, differences, and caveats of the ad-removal modules |
| [Lyrics translation overview](docs/lyrics.md) | Features, `lyrics-lite`, display modes, AI chain, `*Model` / `strictModel`, `aiOrder`, cache, privacy and technical details |
| [Lyrics setup & troubleshooting](docs/lyrics-setup.md) | Client setup, `clearCache` / `resetAi`, log reference, FAQ |
| [AI providers & models](docs/lyrics-providers.md) | Models, pricing, quotas, cooldowns, and timeout budgets for each provider |
| [Power & performance](docs/performance.md) | Battery/heat and older-device (3–4 GB RAM) slow toggle/update tips |
| [Security & build](docs/security.md) | Hardening, MITM rules, build and tests |

> [!NOTE]
> **Compatibility:** **Tested and confirmed working on all five supported clients: Loon, Shadowrocket, Surge, Quantumult X, and Stash.** The current target is **Spotify iOS 9.2.x** (`lyrics` verified on real devices with Spotify 9.2.10 / app 9.2.10.3040 / iOS 27.3.1). Spotify backend changes may break field parsing or features; see [Compatibility & verified versions (Traditional Chinese)](docs/install.md#相容性與已驗證版本). When reporting an issue, include your Spotify app version and the relevant module log lines (never share API keys).

## Build & test

Zero dependencies; no `npm install` required:

```bash
npm run build
npm test
npm run check:links
npm run check:release
```

## License & credits

MIT License — see [LICENSE](./LICENSE). Original credits go to `devchristian1337` and `app2smile`.
