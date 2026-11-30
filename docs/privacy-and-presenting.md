# Privacy & Presenting Guide

## Privacy

- **100% on-device audio processing**: When using the default **On-device recogniser (`sherpa-onnx`)**, microphone audio is captured and decoded locally on your computer. Audio is never recorded to disk and never uploaded anywhere.
- **One-time model download**: The first time you press **Start** in the desktop app, Voice Prompter downloads the ~74 MB streaming Zipformer English model from Hugging Face into your local application data folder. After that, the app works completely offline.
- **Local-first scripts**: Scripts are stored on your machine as plain `.txt`/`.md` files and settings as `settings.json`. There is no account, telemetry, or cloud sync.
- **Development fallback warning**: The optional *Browser speech API* source in Settings is intended for browser-only UI development — many browsers send its audio to a cloud speech service. Stick to the default **On-device recogniser** for offline privacy.

## Practical tips before you present

### 1. Screen sharing
- Voice Prompter can ask the operating system to hide the overlay from screen capture (**Settings → Hide this window from screen sharing**).
- OS and capture-tool support varies across Zoom, Teams, Google Meet, Discord, and OBS. **Always test with your meeting app's preview before presenting live.**
- Whenever possible, share a **single window** (such as your slides or browser tab) instead of your entire screen.

### 2. Sharing the microphone with Zoom, Teams, or Meet
- Both Voice Prompter and your meeting app read from the microphone at the same time.
- On macOS, Windows (WASAPI shared mode), and modern Linux (PipeWire/PulseAudio), multiple apps can normally read the same mic concurrently.
- If you use Bluetooth headphones (which switch profiles on call start) or multiple USB mics, select the exact input device in **Settings → Microphone** and test while a test call is running.

### 3. Accents, names, and technical terms
- Matching against a known script is much more forgiving than free transcription — the aligner tolerates misrecognised words, filler words, and short ad-libs.
- Numbers, years (`2026`), currencies (`$2,500`), percentages (`45.5%`), ordinals (`1st`), and alphanumeric codes (`Q3`, `CO2`) are expanded automatically to match spoken words.
- For unusual proper nouns or jargon, if the prompter ever pauses or loses track, **click any word** or press your **Previous / Next sentence** hotkey to resync immediately.

### 4. Interviews and graded assessments
- Some interviews, exams, and online assessments prohibit reading from a script or using external overlays. Always check the rules beforehand — Voice Prompter is built for presentations, lectures, demos, and recorded pitches.
