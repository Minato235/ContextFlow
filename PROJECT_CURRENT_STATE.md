# Project Current State

Last updated: December 23, 2026  
Milestone: Day 3 — local audio capture

## Implemented

- Manifest V3 extension built with TypeScript and Vite
- Toolbar-invoked Shadow DOM widget with three sizes, saved position, capture controls and a full-workspace side panel
- Widget mode and expanded size are saved locally; position is clamped after viewport changes and dragging
- Widget header supports pointer drag and arrow-key movement; Escape closes the widget or its settings
- Widget transcript uses sans-serif text, Compact latest-transcript view, Mini view, and Expanded scroll/copy
- Responsive ivory and charcoal interface with a stateful voice orb, notebook transcript, collapsible context, and floating assistance dock
- Custom toolbar artwork, locally bundled Inter and Lucide icons, and reduced-motion support for the audio-reactive orb and UI transitions
- Custom meeting-context prompt with local persistence
- The widget starts with microphone and current-tab audio selected. Its Settings allow microphone-only capture. Pause, Resume, and End remain available during capture.
- Accurate session timer based on timestamps
- Microphone access requested from a visible extension page before offscreen `getUserMedia` capture
- Chrome's tab capture grant is reused when available. If Chrome needs a toolbar gesture, CueFlick waits for a click on the selected meeting tab before opening either stream.
- Independent mic and tab streams in an offscreen document, with per-source sample timestamps and meters from an AudioWorklet
- Direct tab playback routing, with no live microphone monitoring
- Collapsible Developer settings for simulation, test clips, and diagnostics. Source loss and microphone permission errors appear in the main panel.
- Optional separate in-memory test clips of about ten seconds, discarded on End
- Sample transcript limited to Simulation mode, with explicit simulation labeling
- Disabled What to Say, Summarise, and Explain buttons
- Session state persisted in `chrome.storage.local`
- State restoration after panel close/reopen and service-worker suspension
- Session transitions, audio meter scaling, and diagnostic rules covered by unit tests
- Typed capture messages and service interfaces for future transcription and assistance
- Offline English transcription with bundled Whisper Tiny and ONNX WebAssembly. The side panel displays incremental results in roughly three-second audio windows with short overlap. Ending a session flushes the worklet and processes the remaining audio.
- Audio diagnostics show processed and dropped chunks, missing worklet messages, flush timeouts, processing errors, and the latest chunk latency. Audio-to-text latency is measured from the last sample in a chunk to the completed transcription.
- Extension permissions are `sidePanel`, `storage`, `offscreen`, `tabCapture`, and `activeTab`. There are no persistent host permissions.

## Deliberately not implemented

- Continuous audio retention or audio export
- Speaker identification or diarization
- AI meeting assistance or prompt execution
- Meeting history, search, export, or sync
- Website automation or collection of page content
- External backend, analytics, telemetry, or paid APIs

## Session behavior

The service worker coordinates typed capture commands and writes timing and mode metadata to a versioned local record. Neither audio nor the live diagnostic data is written to storage. Each source reports its opening time and the first and most recent sample windows as wall-clock timestamps derived from the audio clock.

The offscreen document owns media tracks even when the side panel closes or the user navigates to another tab. Pause disconnects both analysis paths, disables the mic track, and finalizes any test clips. The tab stream remains open solely for uninterrupted playback. End releases the streams, offscreen document, and any temporary clips.

## Known foundation limitations

- A terminated browser, extension reload, or lost offscreen document requires a new user-initiated session. An ended input must be reconnected in a new session. The other input can continue.
- When tab audio is selected, the meeting tab must be active at Start. If Chrome prompts for a toolbar confirmation, the confirmation must occur on that tab within two minutes.
- Chrome browser checks use a local audio tab and a WAV-backed microphone. Physical microphone quality and audible speaker output require a manual check on the target Mac.
- The current session is a single durable record rather than a session-history database.
- Vite's development server cannot emulate the Chrome Side Panel runtime; extension behavior must be checked from a production build loaded unpacked.
