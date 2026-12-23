# Campaign Audio Assets (`promo-video/public/audio/`)

Place your royalty-free audio files here to enable sound in all five registered compositions. Default audio settings when rendering:

| Composition | Audio by default |
| --- | --- |
| `CinematicMotionTest` | Off |
| `UsageTrackerShowcaseV2` | On |
| `PromptImproverShowcaseV2` | On |
| `ContextHandoffShowcase` | On |
| `ContextCompanionLaunchTrailer` | On |

## Required Files
1. `bgm-ambient.mp3` — Minimal ambient electronic / downtempo tech track (~100–110 BPM, 60s+ length).
2. `click-tactile.mp3` — Soft glass/trackpad tap (~40 ms).
3. `whoosh-soft.mp3` — Warm airy sweep (~250 ms).
4. `pop-glass.mp3` — Subtle bubbly harmonic pop (~120 ms).
5. `chime-transform.mp3` — Clean 2-note crystalline chime (~450 ms).
6. `chime-hero.wav` — Warm resolving chord swell (~1.2 s).

## Rendering With Audio Enabled
`CinematicMotionTest` has audio off by default. To enable it, pass `--props='{"enableAudio":true}'` when rendering that composition. The other four already enable audio. For example, to render the launch trailer:

```powershell
Set-Location promo-video
.\node_modules\.bin\remotion render src/index.ts ContextCompanionLaunchTrailer out/launch-trailer-preview.mp4 --scale=0.5 --concurrency=1 --props='{"enableAudio":true}'
```

## Zero-Re-Encode Muxing (For Already-Rendered 1080p MP4s)
If you already have an approved 1080p MP4 and a mixed `audio-mix.wav`:

```powershell
ffmpeg -i out/launch-trailer-1080p.mp4 -i audio-mix.wav -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -shortest out/launch-trailer-final.mp4
```
