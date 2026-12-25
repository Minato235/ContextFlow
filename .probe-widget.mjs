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
  await page.goto("https://chatgpt.com/",{waitUntil:"domcontentloaded",timeout:20000});
  if (new URL(page.url()).hostname!=="chatgpt.com") throw Error("ChatGPT redirected to "+page.url());
  await page.waitForLoadState("load");
  console.log(await page.title(),page.url());
  worker.on("console",msg => console.log(msg.text()));
  page.on("pageerror",e => console.log(String(e)));
  await worker.evaluate(() => chrome.action.onClicked.addListener(tab => console.log("toolbar",tab.url,tab.id)));
  await invokeToolbar();
  await new Promise(r=>setTimeout(r,1200));
  console.log(await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    try {
      return [tab.url,await chrome.scripting.executeScript({target:{tabId:tab.id},func:() => [document.title,!!globalThis.cueFlickHost,globalThis.cueFlickHost?.isConnected]})];
    } catch(e) {return String(e)}
  }));
  // Inspect only the extension widget, through Chromium's DOM debugging API.
  const probe = await browser.newCDPSession(page);
  await probe.send("DOM.enable");
  let mounted = false;
  for (let attempt = 0; attempt < 30 && !mounted; attempt++) {
    const {nodes} = await probe.send("DOM.getFlattenedDocument",{depth:-1,pierce:true});
    mounted = nodes.some(node => node.nodeName === "ARTICLE" && node.attributes?.includes("CueFlick"));
    if (!mounted) await new Promise(resolve => setTimeout(resolve,200));
  }
  assert.ok(mounted,"Toolbar did not mount CueFlick on ChatGPT");
  console.log("ChatGPT widget loaded; page title: "+await page.title());
} finally { await browser.close(); server.close(); fs.rmSync(temp,{recursive:true,force:true}); }
