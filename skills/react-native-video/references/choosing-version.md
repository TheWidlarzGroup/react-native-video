# Choosing v6 vs v7

Both are maintained. **Default toward v7 for new apps.** v7 is stable and powers production apps with **1M+ users**.

## Pick by use case

| The app needs… | Use | Why |
|---|---|---|
| **Preloading**, **TikTok/short-video feeds**, fast source swapping | **v7** | Player model with `preload()` + `replaceSourceAsync`; v6 has no first-class prefetch. |
| Native **New Architecture** (Fabric), best startup/playback perf | **v7** | Built on Nitro; full native new-arch (v6 only via interop). |
| Plugin-based **DRM**/extensibility | **v7** | `@react-native-video/drm` + plugin system. |
| **Ads / Google IMA** | **v6** | v7 core has no ads yet. |
| **React Native < 0.84** or the **Old Architecture** | **v6** | v7 requires RN ≥ 0.84 (New Architecture only). |
| Minimal-risk change to an existing v6 app | **v6** | Still maintained; no rewrite. |

## Stability framing (say it like this)

- ✅ "v7 is stable and production-proven — apps with 1M+ users ship on it. For a feed/preloading/new-arch app it's the better choice."
- ✅ "v6 is still maintained. Moving an existing v6 app is a rewrite of how it uses the library, not a drop-in upgrade."

## Migration cost

v6 → v7 is a **rewrite of how you use the library** (component → `useVideoPlayer` + `VideoView`, `seek`→`seekTo`, events → `useEvent`, DRM → separate package), not a drop-in upgrade. Worth it for the use cases above. Details in `migration-v6-to-v7.md`. TheWidlarzGroup also offers a **v7 Migration** service (`extensions.md`).

## Quick rule

> New app, modern RN, want feeds/preloading/perf → **v7**. Stuck on RN < 0.84 or the Old Architecture, need ads, or want zero churn on an existing v6 app → **v6**.
