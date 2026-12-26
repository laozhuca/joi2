# Joi 2 — voice chat with a rigged 3D head

Talk to Joi with your voice, hear her answer, and watch her talk back.

**Live:** https://laozhuca.github.io/joi2/ (Chrome or Edge for the microphone; no key or sign-in needed)

This combines:

- **Body and head:** `models/Joi-3D.glb` is Mira's rigged model: a 59-joint body with four clips (Talk, Gesture, Entrance, Elegant) and a head with a jaw bone, blend shapes for expressions and speech, eyes, teeth and hair. `rig.js` reads and draws it with WebGL2. She walks on when the page is ready, moves her hands while speaking, and you can scroll or double-click to see all of her or come closer. Rebuild the file with `art/build_joi3d.py` (the old `Mira-3D.glb` it needs is in git history).
- **Brain, voice and lip sync:** from [laozhuca/joi](https://github.com/laozhuca/joi).
  - Replies come from Joi's reply server (DeepSeek V4 Flash on OpenRouter). If the server can't be reached, SmolLM2 runs in the browser instead (`model.js`).
  - Her voice is Kokoro-82M "Heart", running in the browser (`voice.js`, `models/kokoro`). The model reports the exact timing of every sound.
  - When her reply server has a Fish Audio key, she speaks with Fish Audio on every device, and her lips follow the timing of each word (`POST /speak` on the reply server). Kokoro and the phone's own voice are then not loaded. They are used only when Fish isn't available, or for a sentence Fish fails on.
  - On iPhones and iPads, Kokoro (about 90 MB) and the head don't fit in memory together, so Joi uses the device's own English voice instead, preferring Ava or Samantha (a Premium or Enhanced voice if one is installed). Her lips follow the words of the text, re-timed at each word the voice reaches. Add `?kokoro` to the address to try Kokoro anyway.
  - `lipsync.js` turns those sounds into mouth shapes. `avatar.js` maps each shape onto Mira's fitted speech poses (Ah, Ee, Oh, F/V and jaw angle, from `Mira-Visemes.json`).

## How she moves (`avatar.js`)

- **Expressions:** cues in her replies such as `[smile]`, `[grin]`, `[laugh]`, `[wink]`, `[surprised]`, `[pout]` and `[ooh]` play Mira's fitted poses. While she talks, the mouth follows the speech and the eyes and cheeks keep the expression.
- **Gestures:** nod, shake, tilt, shrug and eye-roll are head and brow movements.
- **Moods:** her ears perk up and her eyes widen while she listens. While she thinks, she looks up and to the side.
- **Idle:** she breathes, drifts and blinks, her hair sways, her ears twitch and she glances around.
- **View:** drag to look around her. She turns back when you let go.
- **Lighting:** the sun button (top left) switches between Mira's three lighting modes: studio, warm and night. The light on her and the backdrop change together. The choice is kept in the browser.

## Run locally

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. The reply server only answers pages on `https://laozhuca.github.io`, so locally she falls back to the in-browser model.

The site is plain static files served by GitHub Pages from `main`, with no build step.
