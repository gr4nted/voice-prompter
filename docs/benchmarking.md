# Benchmarking the Aligner & Speech Models

The alignment engine (`@voice-prompter/engine`) is intentionally decoupled from Tauri and audio I/O so improvements can be measured quickly and deterministically.

## Running the test suite

```bash
npm test             # runs all engine tests, including noisy-reading simulations
npm run typecheck    # verifies strict TypeScript across engine/ and app/
```

## Measuring alignment changes

`engine/test/aligner.test.ts` and `engine/test/numbers.test.ts` test:

- Clean readings and first-word responsiveness
- Filler words, ad-libs, and unrelated speech rejection
- Forward section skips and backward sentence restarts
- Repeated phrases (nearest-match preference)
- Number, year, currency, percentage, ordinal, and alphanumeric expansion (including alternate spoken forms like *"two thousand twenty six"* vs *"twenty twenty six"*)
- Multi-seed noisy speech simulations (10% substitutions, 5% dropped words, 5% ad-lib insertions) verifying maximum position drift stays bounded through a full presentation script

### Evaluating with real recorded readings

When tuning `AlignerOptions` (`windowSize`, `lookahead`, `minScore`, `forwardPenalty`, `backwardPenalty`) or comparing speech recognisers (`sherpa-onnx`, `whisper.cpp`, Vosk):

1. Record a 1–3 minute reading of a sample script at 16 kHz mono WAV (including natural pauses, a few ad-libs, and one deliberate restart).
2. Run the recording through your candidate recogniser and capture the emitted `{ words, final }` event stream with timestamps.
3. Replay that stream through `VoiceFollower` in a Vitest case and compare:
   - **Word lag / max error**: distance between reported `aligner.position` and the speaker's true word index.
   - **False jumps**: how often unrelated speech or misrecognitions move the pointer unexpectedly.
   - **Recovery time**: how many spoken words it takes to lock back on after skipping or restarting a sentence.
   - **CPU & latency on a student laptop**: average CPU usage and median time from spoken word to emitted `transcript` event.

Please include a minimal failing or benchmark test case in `engine/test/` alongside any PR that changes `aligner.ts`, `normalize.ts`, or `numbers.ts`.
