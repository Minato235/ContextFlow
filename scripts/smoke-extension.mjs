import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const workspace = process.cwd();
const extensionPath = path.join(workspace, "dist");
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "cueflick-chrome-"));
const fakeAudio = process.env.CUEFLICK_FAKE_AUDIO;

function writeSineWav(filePath, seconds = 12) {
  const sampleRate = 16_000;
  const samples = sampleRate * seconds;
  const dataSize = samples * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let index = 0; index < samples; index++) {
    const amplitude = process.env.CUEFLICK_SILENCE_TEST ? 0 : Math.sin(2 * Math.PI * 440 * index / sampleRate) * 0.15;
    buffer.writeInt16LE(Math.round(amplitude * 32767), 44 + index * 2);
  }
  fs.writeFileSync(filePath, buffer);
}

const fallbackAudio = fakeAudio ?? path.join(profileDir, "cueflick-fake.wav");
if (!fakeAudio) writeSineWav(fallbackAudio);

const chromeExecutable = process.env.CHROME_PATH
  ?? chromium.executablePath();
if (!fs.existsSync(chromeExecutable)) throw new Error(`Chrome executable not found: ${chromeExecutable}`);

const context = await chromium.launchPersistentContext(profileDir, {
  headless: false,
  ignoreDefaultArgs: ["--disable-extensions"],
  executablePath: chromeExecutable,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    "--disable-features=DisableLoadExtensionCommandLineSwitch",
    "--disable-component-update",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${fallbackAudio}`,
  ],
});

try {
  let serviceWorker = context.serviceWorkers().find((worker) =>
    worker.url().includes("chrome-extension://") && worker.url().includes("background"),
  );
  if (!serviceWorker) {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  for (let attempt = 0; !serviceWorker && attempt < 20; attempt++) {
    serviceWorker = context.serviceWorkers().find((worker) =>
      worker.url().includes("chrome-extension://") && worker.url().includes("background"),
    );
    if (!serviceWorker) await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  if (!serviceWorker) {
    serviceWorker = context.serviceWorkers()[0];
  }
  if (!serviceWorker) {
    console.log(JSON.stringify({
      pages: context.pages().map((page) => page.url()),
      workers: context.serviceWorkers().map((worker) => worker.url()),
    }, null, 2));
    throw new Error("CueFlick service worker did not start.");
  }
  const extensionMatch = serviceWorker.url().match(/^chrome-extension:\/\/([^/]+)/);
  if (!extensionMatch) throw new Error(`Unexpected extension service worker URL: ${serviceWorker.url()}`);
  const extensionId = extensionMatch[1];
  await context.grantPermissions(["microphone"]);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const page = await context.newPage();
  page.on("dialog", dialog => dialog.accept());
  await page.setViewportSize({ width: 390, height: 844 });
  page.on("console", (message) => console.log(`[page:${message.type()}] ${message.text()}`));
  page.on("pageerror", (error) => console.log(`[page:error] ${error.message}`));
  await page.goto(`chrome-extension://${extensionId}/sidepanel.html`);
  await page.waitForSelector("#start-button:not([disabled])");
  if (await page.locator("html").getAttribute("data-theme") !== "midnight-purple") throw new Error("Unexpected default appearance.");
  await page.click("#settings-toggle");
  if (!await page.locator("#settings-view").isVisible()) throw new Error("Settings view did not open.");
  const backgrounds = new Set();
  for (const [name, value] of [["Midnight Purple", "midnight-purple"], ["Porcelain", "porcelain"], ["Deep Plum", "deep-plum"], ["Sunset", "sunset"]]) {
    await page.locator(".theme-choice").filter({ hasText: name }).click();
    if (await page.locator("html").getAttribute("data-theme") !== value) throw new Error(`Appearance did not apply: ${name}`);
    backgrounds.add(await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor));
  }
  if (backgrounds.size !== 4) throw new Error("Themes did not produce distinct backgrounds.");
  await page.waitForFunction(async () => (await chrome.storage.local.get("cueflick.appearance.v1"))["cueflick.appearance.v1"] === "sunset");
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.theme === "sunset");
  await page.waitForSelector("#start-button:not([disabled])");
  await page.click("#settings-toggle");
  if (!await page.locator('input[name="theme"][value="sunset"]').isChecked()) throw new Error("Saved theme is not selected in settings.");
  await page.click("#settings-back");
  await page.locator("#transcript-panel > summary").click();
  if (await page.locator("#transcript-panel").evaluate((el) => el.open)) throw new Error("Transcript did not collapse.");
  await page.locator("#transcript-panel > summary").click();
  if (!await page.locator("#transcript-panel").evaluate((el) => el.open)) throw new Error("Transcript did not expand.");
  if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error("Panel overflows at 390px.");
  if (process.env.CUEFLICK_SCREENSHOT) await page.screenshot({ path: process.env.CUEFLICK_SCREENSHOT, fullPage: true });
  console.log("Appearance: four live previews, local persistence and transcript expansion passed.");
  await page.click("#settings-toggle");
  await page.locator(".developer-settings > summary").click();
  await page.check("#simulate-session");
  await page.click("#settings-back");
  await page.click("#start-button");
  await page.waitForFunction(() => document.querySelector("#status-label")?.textContent === "Simulated listening");
  await page.click("#copy-transcript");
  await page.waitForFunction(() => document.querySelector("#copy-transcript span")?.textContent === "Copied!", null, { timeout: 5_000 });
  const simulatedCopy = await page.evaluate(() => navigator.clipboard.readText());
  if (!simulatedCopy.includes("Let’s start with the decision") || !simulatedCopy.includes("Sample speaker")) {
    throw new Error("Copy All did not copy the complete simulation transcript.");
  }
  await page.click("#end-button");
  await page.click("#settings-toggle");
  await page.locator(".developer-settings > summary").click();
  await page.evaluate(() => {
    const checkbox = document.querySelector("#simulate-session");
    if (checkbox instanceof HTMLInputElement) {
      checkbox.checked = false;
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await page.click("#settings-back");
  await page.click("#settings-toggle");
  await page.locator(".developer-settings > summary").click();
  if (await page.locator("#transcription-model").inputValue() !== "tiny") throw new Error("Tiny was not the default model.");
  await page.click("#settings-back");
  // A side panel can be reported hidden even while it is visible.
  await page.evaluate(() => Object.defineProperty(document, "hidden", { configurable: true, get: () => true }));
  const started = Date.now();
  await page.click("#start-button");
  if (process.env.CUEFLICK_SILENCE_TEST) {
    await page.waitForFunction(() => /Processed [2-9]/.test(document.querySelector("#audio-diagnostics")?.textContent ?? ""), null, { timeout: 30_000 });
    if (await page.locator("#transcript .transcript-line").count()) throw new Error("Silence generated transcript text.");
    console.log(`Silent recording: ${await page.locator("#audio-diagnostics").textContent()}`);
    await page.click("#end-button");
    await page.click("#settings-toggle");
    await page.waitForSelector("#transcription-model:not([disabled])", { timeout: 30_000 });
  } else {
  try {
    await page.waitForFunction(() => Boolean(document.querySelector("#transcript .transcript-line p")?.textContent?.trim()), null, { timeout: 60_000 });
  } catch (error) {
    const diagnostics = await page.evaluate(() => ({
      status: document.querySelector("#status-label")?.textContent,
      transcript: document.querySelector("#transcript")?.textContent?.replace(/\s+/g, " ").trim(),
      diagnostics: document.querySelector("#audio-diagnostics")?.textContent?.replace(/\s+/g, " ").trim(),
    }));
    console.log(JSON.stringify(diagnostics, null, 2));
    throw error;
  }
  const firstDisplayMs = Date.now() - started;
  const firstText = await page.locator("#transcript .transcript-line p").first().textContent();
  await page.waitForFunction((initial) => {
    const text = [...document.querySelectorAll("#transcript .transcript-line p")].map((p) => p.textContent).join(" ");
    return Boolean(text && text !== initial);
  }, firstText, { timeout: 60_000 });
  const firstLatencyMs = await page.locator("#live-latency").getAttribute("data-latency-ms");
  console.log(JSON.stringify({ firstDisplaySinceStartMs: firstDisplayMs, latestChunkEndToDisplayMs: firstLatencyMs, hiddenDocument: true }));

  const result = await page.evaluate(() => {
    const status = document.querySelector("#status-label")?.textContent ?? "";
    const timer = document.querySelector("#session-timer")?.textContent ?? "";
    const transcript = document.querySelector("#transcript")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const diagnostics = document.querySelector("#audio-diagnostics")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    const sourceRows = [...document.querySelectorAll(".capture-source:not([hidden])")]
      .map((row) => row.textContent?.replace(/\s+/g, " ").trim() ?? "");
    return { status, timer, transcript, diagnostics, sourceRows };
  });

  console.log(JSON.stringify({ extensionId, ...result }, null, 2));
  if (!result.status.toLowerCase().includes("recording")
    && !result.status.toLowerCase().includes("capturing")) {
    throw new Error(`Session did not reach recording state: ${result.status}`);
  }
  if (!result.sourceRows.some((row) => row.includes("Microphone"))) {
    throw new Error("Microphone source did not appear in capture diagnostics.");
  }
  if (!result.diagnostics.includes("First samples") || result.diagnostics.includes("—")) {
    throw new Error("Microphone sample timestamps were not delivered.");
  }
  if (!/PCM samples [1-9]/.test(result.diagnostics)) {
    throw new Error("No PCM samples reached the transcription pipeline.");
  }
  if (!result.transcript.includes("Microphone")) throw new Error("No transcript appeared before Pause or End.");
  await page.click("#copy-transcript");
  await page.waitForFunction(() => document.querySelector("#copy-transcript span")?.textContent === "Copied!", null, { timeout: 5_000 });
  const copiedText = await page.evaluate(() => navigator.clipboard.readText());
  if (!copiedText.includes("Microphone:") || !copiedText.includes("quick brown fox")) {
    throw new Error("Copy All did not contain the complete transcript text.");
  }
  if (!firstLatencyMs) throw new Error("Live display latency was not reported.");
  if (!await page.locator("#transcription-model").isDisabled()) throw new Error("Model selector was not locked during recording.");
  await page.click("#pause-button");
  await page.waitForFunction(() => document.querySelector("#pause-button span")?.textContent === "Resume", null, { timeout: 30_000 });
  await page.click("#pause-button");
  await page.waitForFunction(() => document.querySelector("#pause-button span")?.textContent === "Pause", null, { timeout: 30_000 });
  await page.click("#end-button");
  await page.click("#settings-toggle");
  await page.waitForSelector("#transcription-model:not([disabled])", { timeout: 30_000 });
  await page.selectOption("#transcription-model", "base");
  await page.waitForSelector("#transcription-model:not([disabled])");
  await page.reload();
  await page.waitForSelector("#start-button:not([disabled])");
  await page.click("#settings-toggle");
  await page.locator(".developer-settings > summary").click();
  if (await page.locator("#transcription-model").inputValue() !== "base") throw new Error("Base selection was not persisted.");
  await page.click("#settings-back");
  await page.click("#start-button");
  await page.waitForFunction(() => document.querySelector("#model-status")?.textContent?.includes("Whisper Base q8 ready."), null, { timeout: 60_000 });
  await page.waitForFunction(() => /Last inference: \d+ ms/.test(document.querySelector("#model-status")?.textContent ?? ""), null, { timeout: 60_000 });
  await page.waitForFunction(() => Boolean(document.querySelector("#transcript .transcript-line p")?.textContent?.trim()), null, { timeout: 60_000 });
  console.log(`Base session: ${await page.locator("#model-status").textContent()}; ${await page.locator("#live-latency").textContent()}`);
  if (!await page.locator("#transcription-model").isDisabled()) throw new Error("Model selector was not locked during Base recording.");
  await page.click("#end-button");
  await page.click("#settings-toggle");
  await page.waitForSelector("#transcription-model:not([disabled])", { timeout: 60_000 });
  }
} finally {
  await context.close();
  fs.rmSync(profileDir, { recursive: true, force: true });
}
