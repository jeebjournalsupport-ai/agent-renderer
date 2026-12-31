# agent-renderer

Free cloud render farm for the **explainer-video** engine on GitHub Actions (public repo).

- `engine/` — cleaned explainer-video V1: 133 styles, renderer, audio (edge-tts + mix_master), `gh-film.mjs` (chunk / concat / audio).
- `scenes/` — put custom project folders here (`scenes/<name>/index.html` + `assets/`).
- `.github/workflows/explainer-matrix.yml` — parallel matrix render: `plan` → N chunk jobs (up to 20 × 4 vCPU) → `merge` (concat + voice + mix + mux).

## Run a film

GitHub → Actions → **explainer-matrix** → Run workflow:

| input | meaning | default |
| --- | --- | --- |
| `target` | style id (`lemmino-noir-dossier`) or project `../scenes/<name>/index.html` | `lemmino-noir-dossier` |
| `chunks` | parallel jobs, 1–20 | `8` |
| `fps` | frames per second | `30` |
| `aspect` | `16:9` or `9:16` | `16:9` |
| `with_voice` | neural TTS (edge-tts, keyless) + Foley mix | `true` |

Download the **final-film** artifact (`final.mp4` + `final.srt`, kept 7 days). Chunk artifacts expire in 1 day.

## No secrets

Nothing here needs an API key: the renderer is local Chromium + ffmpeg, the voice is keyless edge-tts, and the mix is numpy/scipy.
Never commit `.env`, tokens, or keys — this repo is public. Any future keyed feature must come from repository **Actions secrets**, never from files.

## Local use

```bash
cd engine && npm ci
CHROME_PATH=/usr/bin/google-chrome node core/build-film.mjs lemmino-noir-dossier --out film.mp4
# or chunked (same as CI):
node gh-film.mjs meta lemmino-noir-dossier --out meta.json
node gh-film.mjs chunk lemmino-noir-dossier --index 0 --count 4 --duration 24 --out chunks/chunk_0.mp4
node gh-film.mjs concat chunks --out out/final_silent.mp4
node gh-film.mjs audio lemmino-noir-dossier --video out/final_silent.mp4 --meta meta.json --out out/final.mp4
```

## Limits to know

- Public repo → project files and artifacts are public.
- 6 h max per job; 20 concurrent jobs; chunks must be downloaded or they expire.
- CPU only (no GPU); runner = 4 vCPU, 16 GB RAM.
