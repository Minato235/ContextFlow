# Local transcription benchmark

Run on December 22, 2026. **Recommendation: retain the existing Whisper Tiny English q8 / WASM configuration for now.** This is a provisional compatibility choice, not proof that it meets the accuracy or latency targets. Small improved recognition on this very limited synthetic set, but averaged 11.19 seconds of inference for a roughly four-second recording; replacing Tiny with it would worsen latency and likely build a queue. Base was slower than Tiny and did not reach the accuracy target on these samples. No production model, recording, chunking, or UI was changed.

## Method and scope

- Apple M1 Pro, 16 GB RAM, macOS Darwin 25.6.0, Chrome 159.0.8154.113 headless, Transformers.js 4.3.2, ONNX Runtime Web, one WASM thread. Machine load, power, and thermal state were not controlled.
- The local browser loaded Xenova `whisper-tiny.en`, `whisper-base.en`, and `whisper-small.en`, each with the quantized encoder and merged quantized decoder (`dtype: q8`). No audio was sent to an API. Artifacts were downloaded beforehand; browser model fetching was local only. These models are not bundled into the extension except for the existing Tiny.
- Five local macOS `say` voices, labeled American (Samantha), Indian (Aman), British (Daniel), Australian (Karen), and Irish (Moira), each read the **same** 12-word sentence: “Please deploy the Kubernetes service after the meeting and check the latency.” Audio totaled 19.75 seconds. Voice labels do not establish that these voices represent real speakers in those populations, nor independently verify the accent actually rendered. This is a tiny synthetic smoke set, not a representative accent benchmark. All clips were shorter than five seconds; each baseline was processed as one chunk.
- WER is word-level Levenshtein distance (substitutions + deletions + insertions) / reference words after lowercasing and converting non-ASCII-alphanumeric characters, except apostrophes, to spaces. Overall WER pools all 60 reference words; 1 − WER is the reported word accuracy, not semantic accuracy. Punctuation and casing are ignored. Each configuration was run once; results are not statistically robust.
- Load time is from pipeline creation to ready, with browser and model/WASM caches disabled in Transformers.js. OS disk caching and runtime compilation can still affect it. Inference time includes preprocessing and decoding for the supplied recording, excludes model loading, capture, buffer-fill and queue wait, and is not end-to-end live latency. Speed is total original audio duration divided by total inference wall time; greater than 1× is faster than real time in this offline trial. No warm-up or repeated trials were excluded.

## Clean synthetic clips: measured

| Model / device | Overall WER (errors / 60) | Word accuracy | Mean inference per clip | Load | Processing speed |
|---|---:|---:|---:|---:|---:|
| Tiny / WASM | 16.7% (10) | 83.3% | 1.42 s | 0.75 s | 2.78× |
| Base / WASM | 15.0% (9) | 85.0% | 2.95 s | 0.90 s | 1.34× |
| Small / WASM | 3.3% (2) | 96.7% | 11.19 s | 1.41 s | 0.35× |
| Tiny / WebGPU requested | 13.3% (8) | 86.7% | 1.59 s | 0.81 s | 2.48× |

| Synthetic voice label | Tiny WASM WER | Base WASM WER | Small WASM WER | Tiny WebGPU WER |
|---|---:|---:|---:|---:|
| American | 25.0% | 16.7% | 0% | 16.7% |
| Indian | 0% | 0% | 0% | 0% |
| British | 16.7% | 33.3% | 16.7% | 16.7% |
| Australian | 25.0% | 16.7% | 0% | 25.0% |
| Irish | 16.7% | 8.3% | 0% | 8.3% |

The individual rows have only 12 reference words each. For example, Tiny WASM rendered “Kubernetes” incorrectly in four of the five clips. Raw transcripts and timings are in [the machine-readable results](scripts/transcription-benchmark-results.json).

WebGPU was requested and the browser exposed `navigator.gpu`; the run completed. The harness did not verify the adapter identity, hardware acceleration, or whether every ONNX operator ran on the GPU, so this is not a validated hardware GPU comparison. Base and Small WebGPU were not measured. The extension continues to use WASM.

A point-in-time `ps` observation during the Small WASM run showed the benchmark Chrome renderer at 99.4% CPU (approximately one logical core) and 3,373,680 KiB RSS. This is a single process snapshot, not a per-model peak, average, total browser memory, or an isolated inference measurement. Comparable CPU and memory measurements for the other runs are unavailable.

## Added synthetic noise: measured

The same American synthetic clip was mixed with seeded Gaussian white noise at a nominal 10 dB signal-to-noise ratio, calculated from the whole-clip signal RMS before clipping. This is a controlled stress sample, not meeting noise. Each row is one run over the same 12 reference words.

| Model / device | WER | Inference | Load |
|---|---:|---:|---:|
| Tiny / WASM | 25.0% (3 errors) | 1.48 s | 0.78 s |
| Base / WASM | 25.0% (3 errors) | 3.02 s | 0.89 s |
| Small / WASM | 0% (0 errors) | 11.49 s | 1.45 s |
| Tiny / WebGPU requested | 25.0% (3 errors) | 1.66 s | 0.81 s |

Tiny WASM with overlap produced 12 errors (100% WER) on this clip, including inserted words; that single result illustrates a failure mode, not a general estimate. See the [noise trial results](scripts/transcription-benchmark-noise-results.json) for outputs.

## Chunk experiment

For Tiny WASM, a separate offline run used 3-second windows with 0.5-second overlap and exact matching of normalized words at boundaries. It produced 14 errors / 60 words (23.3% WER), averaged 2.62 seconds of total inference per original clip, and processed 1.51× the original audio duration per wall-clock second. The baseline used 5-second windows and had 16.7% WER and 2.78× speed. The British output duplicated words at a boundary; exact word matching did not reliably resolve overlap. Shorter windows can reduce buffer-fill delay, but introduce repeated inference and need reliable timestamp-aware or alignment-based stitching. This experiment does not demonstrate lower end-to-end latency or zero word cuts, and it has not been integrated into recording.

## Targets and unavailable measurements

- **90%+ accuracy across accents:** not established. Small exceeded 90% pooled only on five synthetic readings of one sentence, and its British reading did not. Natural conversation, real Indian/American/British/Australian/other speakers, varied technical vocabulary, room acoustics, and representative background noise remain necessary.
- **Under three seconds typical transcription delay:** not measured. The current production pipeline accumulates roughly five seconds before submitting a full chunk. End-of-chunk-to-text latency omits up to approximately five seconds of buffer-fill wait, and queue wait can add more. The inference measurements above must not be presented as meeting the end-to-end target.
- **Zero dropped chunks:** not measured. The harness is offline and sequential; it does not exercise real-time capture, the live bounded queue, two simultaneous sources, startup loading, pause/resume, or long sessions. The existing live diagnostic counter must be observed in real-time stress tests.
- **CPU and memory:** comparable per-model utilization, peak and steady-state memory, GPU memory, and energy use were not measured. The Small snapshot above is only a rough observation.
- **WebGPU:** only Tiny was trialed, without adapter/operator attribution. Base, Small, extension CSP/offscreen compatibility, and real-device hardware verification remain open.
- **Chunking:** no word-level latency, word-boundary timing, sentence-level stitching, voice activity detection, sustained backlog, or overlap comparison across all models was measured.

Before changing the production model, benchmark consented, locally held recordings with human-corrected references: multiple speakers per accent, unscripted multi-speaker conversations, domain terms, quiet and varied real background conditions, and long continuous sessions. Use the same clips and q8 assets for every model and execution provider; measure per-accent WER, word end-to-display latency distributions, startup/cold load, peak and average CPU/memory, sustained speed, queue depth and drops. Include both microphone and simultaneous tab capture, and validate WebGPU adapter/provider behavior in the actual extension. Choose a model only after those tests satisfy all three targets or explicitly document their tradeoffs.

## Reproduce

Requires macOS `say`/`afconvert`, Chrome at `/Applications/Google Chrome.app`, Node and installed project dependencies. The preparation step downloads the public Base and Small artifacts once (hundreds of MB) into ignored `.benchmark-data/`; it also copies the existing Tiny and WASM files. Downloads require network access; inference uses localhost files and blocks other browser requests. Artifact revisions are not pinned, and macOS voices and machine load may differ on another run.

```sh
./scripts/prepare-transcription-benchmark.sh
node scripts/transcription-benchmark.mjs
python3 scripts/transcription-benchmark-noise.py
CUEFLICK_BENCH_MANIFEST=.benchmark-data/noise-manifest.json node scripts/transcription-benchmark.mjs
```

Results are written to `.benchmark-data/results.json` after each configuration, overwriting the previous run. To use local speech, put mono WAV files in `.benchmark-data/audio/` and set `CUEFLICK_BENCH_MANIFEST` to a JSON array such as `[{"name":"speaker 1", "file":"speaker1.wav", "reference":"human corrected transcript"}]`. The harness decodes audio at 16 kHz, uses five-second chunks, and also runs the Tiny overlap experiment. Keep consented recordings and transcripts local; they are ignored by version control. The current harness does not simulate a real-time queue or live capture.

Regression verification: `npm test` passed 20 tests in 5 files; `npm run build` passed (Vite reported its existing large-chunk warning). No physical microphone or extension interaction was exercised during this benchmark.

## Live extension check after the streaming update

December 22, 2026: on the same M1 Pro, a Chrome for Testing 161 run used a local WAV-backed fake microphone replaying the short synthetic American sample. In the final smoke test, Tiny displayed its first text 4.99 s after Start (including startup and initial buffer fill); a later completed chunk reached the panel 1.54 s after its last audio sample. Tiny processed two chunks before Pause with zero reported drops, missing windows, or flush timeouts. The test observed two text updates before pressing Pause or End, even when the panel document reported itself hidden, and then exercised Pause and Resume.

A subsequent Base session displayed a completed chunk 3.25 s after its last audio sample, with a reported inference time of 3.11 s. These are individual observed values, not typical latency, word-end latency, accuracy, or a sustained two-source benchmark; chunk-fill time precedes the chunk-end-to-display measurement. A separate digital-silence run processed two Tiny windows without emitting transcript text. Noise, soft voices, and long-running queue behavior remain unvalidated. The live implementation now uses three-second windows with 320 ms overlap and exact multi-word overlap matching, so the earlier offline window experiment is not directly comparable.
