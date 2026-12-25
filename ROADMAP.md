# CueFlick Roadmap

The guiding constraint is privacy: raw meeting data should stay on the user's device by default, and each new permission must be justified by a feature the user explicitly starts.

## Day 2 — Extension foundation (complete)

- Manifest V3, TypeScript, Vite, and Chrome Side Panel
- Durable simulated session state and timer
- Core side-panel interface and future service boundaries
- Minimal permissions and baseline tests/documentation

## Day 3 — Local audio capture (complete)

- Capture microphone and confirmed meeting-tab audio independently in an offscreen document
- Preserve meeting-tab playback and expose independent signal meters and sample timestamps
- Support pause, resume, and teardown with local interruption and permission diagnostics
- Expose optional bounded test clips in memory and retain Simulation mode

## Phase 3 — Local transcription (in progress)

- Browser-compatible Whisper/WebAssembly runtime integrated
- Whisper tiny English model downloaded on demand and cached by the browser
- Memory-bounded PCM chunks streamed through the transcription adapter
- Final transcript segments shown in the Conversation panel
- Remaining work: timestamped partial segments, correction, long-session tuning, offline verification, and device variability

## Phase 4 — Session memory

- Store transcripts and session metadata in a local IndexedDB repository
- Add retention controls, deletion, export, and storage-usage visibility
- Build local search and session history
- Derive decisions, actions, and topics locally where feasible
- Encrypt sensitive local records where the browser platform permits meaningful key handling

## Phase 5 — Context-aware assistance

- Implement What to Say, Summarise, and Explain behind the existing adapter
- Evaluate on-device language models and user-configured providers separately
- Make exactly what context is sent or processed visible to the user
- Add prompt-injection defenses and context-selection controls
- Keep AI actions user-initiated and provide graceful offline behavior

## Phase 6 — Production hardening

- Browser-level automated tests and accessibility audit
- Performance and memory profiling across supported Macs
- Crash recovery, schema migrations, and data-integrity testing
- Security review, privacy documentation, and Chrome Web Store preparation
- Polished onboarding

## Out of scope until explicitly decided

- Cloud accounts or cross-device sync
- Team workspaces or shared meeting data
- Analytics and telemetry
- Always-on background recording
- Any paid or externally hosted API dependency
