// Use CUEFLICK_LIVE_CHATGPT=1 to verify insertion on the live site.
// Only the local composer fixture exercises Send.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";

const live = process.env.CUEFLICK_LIVE_CHATGPT === "1";
const extension = path.resolve("dist");
const audio = path.resolve(process.env.CUEFLICK_FAKE_AUDIO ?? ".benchmark-data/audio/american.wav");
assert.ok(fs.existsSync(audio), "Set CUEFLICK_FAKE_AUDIO to a WAV containing speech.");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cueflick-chatgpt-"));
const context = await chromium.launchPersistentContext(profile, {
  headless: false,
  ignoreDefaultArgs: ["--disable-extensions"],
  args: [
    "--enable-unsafe-extension-debugging", "--disable-features=DisableLoadExtensionCommandLineSwitch",
    "--disable-extensions-except=" + extension, "--load-extension=" + extension,
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    "--use-file-for-fake-audio-capture=" + audio,
  ],
});
try {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const panel = await context.newPage();
  const chat = await context.newPage();
  if (!live) {
    await chat.route("https://chatgpt.com/", route => route.fulfill({
      contentType: "text/html",
      body: `<div id="prompt-textarea" contenteditable="true"></div>
        <button data-testid="send-button" onclick="document.querySelector('#prompt-textarea').textContent=''">Send</button>`,
    }));
  }
  await chat.goto("https://chatgpt.com/", { waitUntil: "domcontentloaded" });
  const editor = chat.locator('#prompt-textarea, [role=textbox][contenteditable=true], textarea[placeholder]').first();
  const draft = () => editor.evaluate(element => element.value ?? element.innerText);
  let replaceDraft = true;
  chat.on("dialog", dialog => replaceDraft ? dialog.accept() : dialog.dismiss());
  await editor.waitFor();
  await context.grantPermissions(["microphone"]);
  await panel.goto(new URL("../sidepanel.html", worker.url()).href);
  await panel.bringToFront();
  const pong = await panel.evaluate(() => chrome.runtime.sendMessage({ type: "PING" }));
  assert.equal(pong.build, "cueflick-chatgpt-transfer-v2");
  const read = key => worker.evaluate(async key => (await chrome.storage.local.get(key))[key], key);
  async function waitForStored(key, predicate) {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (predicate(await read(key))) return;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error("Timed out waiting for " + key);
  }
  const connectionKey = "cueflick.chatgpt.connection.v1";
  const stateKey = "cueflick.chatgpt.state.v1";
  const transcriptKey = "contextflow.transcript.v1";
  const waitStatus = text => panel.waitForFunction(text => document.querySelector("#chatgpt-status").textContent.includes(text), text);

  assert.equal(await read(connectionKey), undefined);
  await panel.click("#settings-toggle");
  await panel.click(".developer-settings > summary");
  await panel.click("#chatgpt-test");
  await waitStatus("test passed");
  assert.equal(await draft(), "CueFlick ChatGPT connection test");
  assert.ok((await read(connectionKey)).tabId > 0);
  await panel.click("#settings-back");
  await panel.click("#start-button");
  await panel.waitForSelector("#what-to-say:enabled", { timeout: 90000 });
  replaceDraft = false;
  await panel.click("#what-to-say");
  await waitStatus("cancelled");
  assert.equal(await draft(), "CueFlick ChatGPT connection test");
  assert.equal((await read(stateKey))?.pendingCursor ?? null, null);
  replaceDraft = true;
  await panel.click("#what-to-say");
  await waitStatus("Prompt transferred");
  const first = await draft();
  const pending = await read(stateKey);
  const original = (await read(transcriptKey)).segments.slice(0, pending.pendingCursor);
  assert.equal(pending.cursor, 0);
  assert.ok(original.length > 0);
  for (const segment of original) assert.ok(first.includes(segment.text.trim()));
  await waitForStored(transcriptKey, transcript =>
    transcript.segments.slice(pending.pendingCursor).some(segment => segment.text.trim()));

  // Invoke the compiled widget on a meeting page. Use Chrome's DOM inspector
  // to click the real control inside its closed shadow root.
  const meeting = await context.newPage();
  await meeting.route("http://meeting.test/", route => route.fulfill({ contentType: "text/html", body: "<title>Meeting</title>" }));
  await meeting.goto("http://meeting.test/");
  await meeting.bringToFront();
  const browserCdp = await context.browser().newBrowserCDPSession();
  const { targetInfos } = await browserCdp.send("Target.getTargets", { filter: [{ type: "tab" }] });
  const target = targetInfos.find(info => info.url === meeting.url());
  await browserCdp.send("Extensions.triggerAction", { id: new URL(worker.url()).host, targetId: target.targetId });
  await meeting.waitForSelector("#cueflick-widget-host", { state: "attached" });
  const cdp = await context.newCDPSession(meeting);
  await cdp.send("DOM.enable");
  async function widgetNode(id) {
    const { nodes } = await cdp.send("DOM.getFlattenedDocument", { depth: -1, pierce: true });
    const node = nodes.find(node => node.attributes?.includes(id));
    assert.ok(node, id);
    return (await cdp.send("DOM.resolveNode", { nodeId: node.nodeId })).object.objectId;
  }
  const what = await widgetNode("what");
  const { result } = await cdp.send("Runtime.callFunctionOn", {
    objectId: what, functionDeclaration: "function(){const r=this.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}", returnByValue: true,
  });
  await meeting.mouse.click(...result.value);
  const feedback = await widgetNode("feedback");
  const acknowledged = await cdp.send("Runtime.callFunctionOn", {
    objectId: feedback, awaitPromise: true, returnByValue: true,
    functionDeclaration: `async function(){
      for(let i=0;i<100;i++){
        if(this.textContent.includes("Prompt transferred"))return true;
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      return this.textContent;
    }`,
  });
  assert.equal(acknowledged.result.value, true);
  assert.equal(await draft(), first);
  assert.deepEqual(await read(stateKey), pending);
  assert.deepEqual((await read(transcriptKey)).segments.slice(0, original.length), original);

  if (!live) {
    await chat.click('[data-testid="send-button"]');
    await waitForStored(stateKey, state => state.cursor === pending.pendingCursor && state.pendingCursor === null);
    await panel.bringToFront();
    await panel.click("#what-to-say");
    await waitStatus("Prompt transferred");
    const next = await read(stateKey);
    assert.equal(next.cursor, pending.pendingCursor);
    assert.ok(next.pendingCursor > next.cursor);
    const lines = (await read(transcriptKey)).segments.slice(next.cursor, next.pendingCursor)
      .filter(segment => segment.text.trim())
      .map(segment => "Microphone: " + segment.text.trim()).join("\n");
    const actual = (await draft()).split("New conversation:")[1].split("Respond with:")[0];
    const normalize = text => text.trim().replace(/\s+/g, " ");
    assert.equal(normalize(actual), normalize(lines));
    console.log("Manual Send advanced cursor to", next.cursor, "and next draft ended at", next.pendingCursor);
  }
  assert.match(await panel.locator("#status-label").textContent(), /Recording/);
  assert.equal((await read("contextflow.session.v1")).id, pending.sessionId);
  await panel.click("#end-button");
  console.log(context.browser().version(), live ? "live ChatGPT" : "local composer", "passed side-panel and meeting-widget transfers during recording.");
} finally {
  await context.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
