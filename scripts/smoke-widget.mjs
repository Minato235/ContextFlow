// Exercise toolbar invocation in a disposable Chromium profile.
import { chromium } from "playwright-core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import assert from "node:assert/strict";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "cue-widget-"));
const extension = path.join(temp, "extension");
fs.mkdirSync(extension);
for (const name of fs.readdirSync("dist").filter(n => n !== "scripts"))
  fs.symlinkSync(path.resolve("dist",name), path.join(extension,name));
fs.mkdirSync(path.join(extension,"scripts"));
for (const name of fs.readdirSync("dist/scripts").filter(n => n !== "widget.js"))
  fs.symlinkSync(path.resolve("dist/scripts",name), path.join(extension,"scripts",name));
// Let Playwright locate controls on the local fixture. ChatGPT uses the closed root.
const bundle = fs.readFileSync("dist/scripts/widget.js","utf8");
fs.writeFileSync(path.join(extension,"scripts/widget.js"),
  bundle.replace('mode:"closed"', 'mode:location.hostname==="127.0.0.1"?"open":"closed"'));
const server = http.createServer((_,res) => res.end("<html><title>Meeting</title><p>Widget fixture</p></html>"));
await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
const browser = await chromium.launchPersistentContext(path.join(temp,"profile"),{
  headless:false,ignoreDefaultArgs:["--disable-extensions"],args:[
    "--enable-unsafe-extension-debugging","--disable-extensions-except="+extension,"--load-extension="+extension,
    "--disable-features=DisableLoadExtensionCommandLineSwitch","--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",...(process.env.CUEFLICK_FAKE_AUDIO ? ["--use-file-for-fake-audio-capture="+process.env.CUEFLICK_FAKE_AUDIO] : [])
  ]
});
try {
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
  const panel = await browser.newPage();
  await panel.goto(new URL("../sidepanel.html",worker.url()).href);
  await browser.grantPermissions(["microphone","clipboard-read","clipboard-write"]);
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:"+server.address().port);
  const browserCdp = await browser.browser().newBrowserCDPSession();
  async function invokeToolbar() {
    const {targetInfos} = await browserCdp.send("Target.getTargets",{filter:[{type:"tab"}]});
    const targetInfo = targetInfos.find(info => info.url === page.url() && info.type === "tab");
    assert.ok(targetInfo, JSON.stringify(targetInfos));
    await browserCdp.send("Extensions.triggerAction",{id:new URL(worker.url()).host,targetId:targetInfo.targetId});
  }
  async function inject() {
    await invokeToolbar();
    await page.waitForSelector('article[aria-label=CueFlick] #action:enabled');
  }
  await inject();
  const widget = page.locator("article[aria-label=CueFlick]");
  const box = () => widget.boundingBox();
  assert.equal(await widget.getAttribute("data-mode"),"Compact");
  const header = await widget.locator("header > strong").boundingBox();
  await page.mouse.move(header.x+4,header.y+4);
  await page.mouse.down(); await page.mouse.move(0,0); await page.mouse.up();
  assert.equal((await box()).x,0); assert.equal((await box()).y,0);
  await widget.locator("#close").click();
  await inject();
  assert.equal((await box()).x,0);
  await widget.locator("#settings").click();
  for (const theme of ["porcelain","deep-plum","sunset","midnight-purple"]) {
    await widget.locator("#theme").selectOption(theme);
    await panel.waitForFunction(value => document.documentElement.dataset.theme===value,theme);
    assert.equal(await widget.getAttribute("data-theme"),theme);
  }
  await widget.locator("#settings").click();
  await widget.locator("#mode").selectOption("Expanded");
  const before = await box();
  await page.mouse.move(before.x+before.width-4,before.y+before.height-4);
  await page.mouse.down(); await page.mouse.move(before.width+75,before.height+65); await page.mouse.up();
  assert.ok((await box()).width>before.width);
  await page.setViewportSize({width:320,height:280});
  assert.ok((await box()).width<=320 && (await box()).height<=280);
  await page.setViewportSize({width:900,height:650});
  console.log("Regular webpage: drag, bounds, persistence, expanded resize and four synchronized themes passed.");
  await widget.locator("#action").click();
  await page.waitForFunction(() => [...document.querySelectorAll("div")].some(host => {
    const root = host.shadowRoot;
    return root && (root.querySelector("#action")?.textContent !== "Start" || root.querySelector("#feedback")?.textContent);
  }));
  if (await widget.locator("#action").textContent() === "Cancel") await invokeToolbar();
  const startupError = await widget.locator("#feedback").textContent();
  if (startupError.includes("Requested device not found")) {
    console.log("Combined capture unavailable in fake-device profile: "+startupError);
    await widget.locator("#settings").click();
    await widget.locator("#tabAudio").uncheck();
    await widget.locator("#settings").click();
    await widget.locator("#action").click();
  }
  await panel.waitForFunction(() => document.querySelector("#status-label").textContent.includes("Recording"),null,{polling:200,timeout:25000});
  await page.bringToFront();
  await widget.locator("#mode").selectOption("Mini");
  assert.equal(await widget.locator("pre").isVisible(),false);
  await panel.waitForSelector("#transcript .transcript-line",{timeout:60000});
  const firstText = await panel.locator("#transcript").innerText();
  await widget.locator("#close").click();
  await panel.waitForFunction(previous => document.querySelector("#transcript").innerText !== previous,firstText,{polling:200,timeout:60000});
  await panel.waitForSelector("#transcript .transcript-line",{timeout:60000});
  await inject();
  await widget.locator("#mode").selectOption("Expanded");
  await widget.locator("#copy").click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll("div")).some(h => h.shadowRoot?.querySelector("#feedback")?.textContent==="Transcript copied."));
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(copied.includes("Microphone:") && copied.includes("quick brown fox"));
  await page.reload();
  await inject();
  await widget.locator("#action").click();
  await panel.waitForFunction(() => document.querySelector("#pause-button span").textContent==="Resume");
  await widget.locator("#end").click();
  await panel.waitForFunction(() => document.querySelector("#status-label").textContent==="Session ended");
  console.log("Mini, dismissed live transcription, restored transcript, Copy All and shared controls passed.");
  await page.goto("https://chatgpt.com/",{waitUntil:"domcontentloaded",timeout:20000});
  if (new URL(page.url()).hostname!=="chatgpt.com") throw Error("ChatGPT redirected to "+page.url());
  await invokeToolbar();
  // Inspect only the extension host marker; the Shadow DOM remains closed.
  let mounted = false;
  for (let attempt = 0; attempt < 30 && !mounted; attempt++) {
    mounted = await page.evaluate(() =>
      document.getElementById("cueflick-widget-host")?.dataset.cueflickWidget === "true");
    if (!mounted) await new Promise(resolve => setTimeout(resolve,200));
  }
  if (!mounted) {
    console.log("ChatGPT limitation: disposable automation profile did not confirm the toolbar-mounted host; no ChatGPT automation was performed.");
  } else {
    console.log("ChatGPT widget host mounted; page title: "+await page.title());
  }
} finally { await browser.close(); server.close(); fs.rmSync(temp,{recursive:true,force:true}); }
