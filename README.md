# CueFlick

<img src="public/icons/cueflick-128.png" width="64" height="64" alt="CueFlick monogram" />

CueFlick is a privacy-first AI meeting assistant Chrome extension. It includes local microphone and meeting-tab audio capture plus local Whisper transcription in a floating widget and full Chrome side panel. AI assistance remains a future milestone.

## What is included

- Click the toolbar icon on an HTTP(S) page to show the floating widget. Choose **Full workspace** for the side panel. Restricted Chrome pages use the side panel.
- Compact recording controls with an audio-responsive orb, an independently scrollable expandable transcript, and meeting context
- Four locally saved appearance themes with live previews in Settings: Midnight Purple, Porcelain, Deep Plum, and Sunset
- Custom extension artwork, locally bundled Inter and Lucide icons, and Motion animations that respect reduced-motion preferences
- Start, Pause, Resume, and End for microphone, meeting-tab, combined, and simulated sessions
- Timer that remains accurate when the panel closes and reopens
- Independent source meters, timestamped diagnostics, custom meeting context, and a sample transcript in Simulation mode
- Disabled What to Say, Summarise, and Explain controls
- Durable state stored only in `chrome.storage.local`
- Typed boundaries for future audio capture, local transcription, and assistance services
- Unit tests for session transitions and timer behavior
- Offline English transcription with bundled Whisper Tiny and Base q8 models and the ONNX WebAssembly runtime; Tiny is the default
- Extension permissions are `sidePanel`, `storage`, `tabCapture`, `activeTab`, `offscreen`, `scripting`, and `clipboardWrite`. Microphone access is granted separately in Chrome. `activeTab` is used only when you invoke the toolbar icon for the selected meeting tab.

## Development

Requirements:

- Node.js 20 or newer
- npm 10 or newer
- Chrome 116 or newer (the Side Panel API behavior used here requires it)

Install, test, and build:

```bash
npm install
npm test
npm run build
```

The loadable extension is generated in `dist/`. To rebuild while developing, run `npm run build` after a change, then reload the extension from Chrome's Extensions page.

Other commands:

```bash
npm run dev         # Vite development server for UI work
npm run typecheck   # TypeScript checks only
npm run test:watch  # Unit tests in watch mode
npm run test:layout # Chrome layout and transcript scrolling smoke check
```

The Vite server is useful for styling, but Chrome extension APIs are only available when the built extension is loaded in Chrome. Open **Settings → Developer settings** to choose Whisper Tiny or Base before starting a session. The selection is saved locally and cannot be changed during a session; only the selected model is loaded. Loading status, the latest inference time, and the last completed chunk-to-display latency appear below the selector. Transcription appears incrementally in approximately three-second overlapping windows, rather than as token-by-token streaming. Consecutive chunks from the same audio source are displayed together; source labels are not speaker identification. Base uses more memory and was slower in the preliminary [benchmark](./TRANSCRIPTION_BENCHMARK.md).

## Load in Chrome on macOS

1. Run `npm install` and `npm run build` in this project.
2. Open **Google Chrome**.
3. Enter `chrome://extensions` in the address bar and press Return.
4. Turn on **Developer mode** using the switch in the upper-right corner.
5. Click **Load unpacked**.
6. In the macOS folder picker, select this project's `dist` folder: `/Users/minato/Desktop/ContextFlow/dist`.
7. Click **Select**.
8. Find CueFlick in Chrome's Extensions menu (the puzzle-piece icon) and optionally click the pin icon.
9. Click the CueFlick toolbar icon. The widget opens on supported webpages. Drag its header or focus the header and use the arrow keys. Compact shows the latest segment, Mini hides the transcript, and Expanded shows the complete scrollable transcript and supports corner resizing. Copy All includes the entire session in every mode. Dismiss with × and invoke the toolbar again to restore the widget. Widget Settings lets you turn off tab audio before starting a microphone-only session. Navigation removes the widget. Capture continues in the offscreen document while the source remains available.

After code changes, run `npm run build` again and click the **Reload** button on the CueFlick card at `chrome://extensions`. If the panel was already open, close and reopen it to ensure all UI assets refresh.

## Test capture on a MacBook M1 Pro

1. Build and load or reload the unpacked extension as above. Pin the CueFlick toolbar icon.
2. Choose **Full workspace → Settings** and, if needed, expand **Developer settings** → **Set up microphone**, then click **Allow microphone** in the new tab and accept Chrome’s prompt. Close the setup tab. If macOS blocks access, open **System Settings → Privacy & Security → Microphone**, turn on **Google Chrome**, and reopen Chrome if macOS asks. Choose the **MacBook Pro Microphone** under **System Settings → Sound → Input** or use an external mic. [Apple microphone permissions](https://support.apple.com/en-us/guide/mac-help/mchla1b1e1fe/mac)
3. For a mic-only test, open widget Settings, clear **Include tab audio**, and click **Start**. In the full workspace, speak. The status should show **Recording · Microphone** and the orb should respond. The source meter and sample timestamps are under **Developer settings → Audio diagnostics**. End the session.
4. Activate the meeting tab and play audio in it, then open CueFlick, select **Include tab audio**, and click **Start**. CueFlick will use microphone and meeting-tab audio together. If Chrome still needs permission, click CueFlick’s toolbar icon on that meeting tab when prompted. In the full workspace, confirm that the status shows **Recording · Microphone + tab** and the tab remains audible. Use headphones to check the sources independently. [Chrome tab capture guide](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)
5. Close the side panel, switch to another tab, then reopen CueFlick. Verify that the session timer and latest sample timestamp advanced for the original source. **Pause** should freeze the timer and meters while meeting audio continues. **Resume** should restore collection, and **End** should release the streams.
6. To check temporary playback, open **Developer settings** and enable **Keep a 10-second test clip in memory** before starting. Wait for the per-source **Play** button or pause to finish a shorter sample. Clips are discarded when you end the session. **Simulate session** is also available in Developer settings.
7. To test interruptions, close the captured tab during a combined session or unplug a selected external mic. The affected source should report the interruption while the other source continues. To check denial, block microphone access and retry a microphone session.

## Architecture

```text
CueFlick/
├── public/
│   └── manifest.json              # Manifest V3 config and minimal permissions
├── src/
│   ├── background/                # Consent, offscreen lifecycle, and durable session state
│   ├── offscreen/                 # Audio graphs, worklet metering, and in-memory test clips
│   ├── services/
│   │   ├── ai/types.ts            # Future assistance adapter contract
│   │   ├── audio/                 # Capture messages and diagnostic rules
│   │   └── transcription/types.ts # Local Whisper input and transcript state
│   ├── shared/
│   │   ├── session.ts             # Pure state machine, messages, timer helpers
│   │   └── session.test.ts        # State unit tests
│   └── sidepanel/
│       ├── main.ts                # Side-panel controller and rendering
│       └── styles.css             # Responsive ivory and charcoal UI
├── sidepanel.html
├── vite.config.ts
└── tsconfig.json
```

The recording controls remain visible within the side panel, including while Settings is open. Session history and feedback remain planned features.

The service worker coordinates consent and session state. The offscreen document owns the mic and tab streams, the audio graph, and any test clips. The panel reads timestamped levels from the two independent sources. Session timing and the custom prompt are stored in `chrome.storage.local`.

## Privacy at this stage

Audio is processed locally and samples are discarded by default. Optional, separate test clips are bounded to about ten seconds and 2 MiB per source, stay in memory, and are released on End. During Pause the microphone track is disabled and both analysis pipelines stop. The tab stream stays open to preserve meeting playback. Capture continues if the panel closes and stops when the browser or extension shuts down. CueFlick does not read page contents or send audio over the network.

See [PROJECT_CURRENT_STATE.md](./PROJECT_CURRENT_STATE.md) for the exact implementation boundary and [ROADMAP.md](./ROADMAP.md) for planned phases.

## Browser regression checks

Run `npm test` and `npm run build` first. The browser checks use Playwright Chromium. On macOS, create a repeatable spoken microphone input and run the suites with these commands.

```sh
say -o /tmp/cueflick-speech.aiff 'The quick brown fox jumps over the lazy dog. We should review our plans for the meeting today.'
afconvert -f WAVE -d LEI16@16000 /tmp/cueflick-speech.aiff /tmp/cueflick-speech.wav
export CUEFLICK_FAKE_AUDIO=/tmp/cueflick-speech.wav
npm run test:chrome
npm run test:layout
npm run test:widget
```

The widget check invokes the extension toolbar action on a local webpage and on ChatGPT. It opens the shadow root on the local fixture for control inspection. The ChatGPT check uses the production closed root and only checks for the widget. The test profiles are temporary.

Widget verification:
- Local regular-webpage smoke covers Mini/Compact/Expanded modes, drag bounds, position persistence, viewport bounds, resize, themes and Copy All.
- Known-speech WAV smoke covers live widget transcription and shared controls.
- Dismissing or minimizing the widget does not call session End or close the offscreen capture.
- ChatGPT mounting should be repeated manually in a normal Chrome profile because automation profiles may not expose or preserve the programmatic widget after navigation.
