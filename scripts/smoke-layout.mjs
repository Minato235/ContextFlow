import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cueflick-layout-'));
const extension=path.resolve('dist');
const browser=await chromium.launchPersistentContext(dir,{headless:false,ignoreDefaultArgs:['--disable-extensions'],args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`,'--disable-features=DisableLoadExtensionCommandLineSwitch']});
try {
  const worker=browser.serviceWorkers()[0] ?? await browser.waitForEvent('serviceworker',{timeout:20000});
  const page=await browser.newPage();
  await page.setViewportSize({width:320,height:640});
  await page.goto(`chrome-extension://${new URL(worker.url()).host}/sidepanel.html`);
  await page.waitForSelector('#start-button:not([disabled])');
  await page.click('#settings-toggle');
  await page.locator('.developer-settings > summary').click();
  await page.locator('#simulate-session').check();
  await page.click('#settings-back');
  await page.click('#start-button');
  await page.waitForSelector('#pause-button:not([disabled])');
  for(const state of ['running','paused']) {
    if (state === 'paused') {
      await page.click('#pause-button');
      await page.waitForFunction(() => document.querySelector('#pause-button span')?.textContent === 'Resume');
    }
  for(const width of [320,900]) {
    await page.setViewportSize({width,height:640});
    const check=await page.evaluate(()=>{
      const selectors=['#voice-orb','.header-status','#settings-toggle','#pause-button','#end-button'];
      const bounds=selectors.map(selector=>({selector, rect:document.querySelector(selector).getBoundingClientRect().toJSON()}));
      const collision=(a,b)=>a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      const overlaps=[];
      for(let i=0;i<bounds.length;i++) for(let j=i+1;j<bounds.length;j++) if(collision(bounds[i].rect,bounds[j].rect)) overlaps.push([bounds[i].selector,bounds[j].selector]);
      const transcript=document.querySelector('#transcript');
      transcript.textContent='Long transcript '.repeat(1000);
      const headerTop=document.querySelector('.session').getBoundingClientRect().top;
      transcript.scrollTop=500;
      const sizes=Object.fromEntries(['body','main','#workspace-view','#transcript-panel','#transcript'].map(selector=>{const el=document.querySelector(selector), css=getComputedStyle(el), rect=el.getBoundingClientRect();return [selector,{height:rect.height, cssHeight:css.height,display:css.display,flex:css.flex,minHeight:css.minHeight,overflow:css.overflowY}]}));
      return {sizes,width:innerWidth, overflow:document.documentElement.scrollWidth>innerWidth, overlaps, scrollTop:transcript.scrollTop, scrollHeight:transcript.scrollHeight, clientHeight:transcript.clientHeight, headerMoved:document.querySelector('.session').getBoundingClientRect().top!==headerTop};
    });
    console.log(JSON.stringify({state,...check}));
    if(check.overflow || check.overlaps.length || check.scrollTop===0 || check.scrollHeight<=check.clientHeight || check.headerMoved) throw Error('Layout or independent transcript scrolling failed');
    if(width===320 && state==='running' && process.env.CUEFLICK_SCREENSHOT) await page.screenshot({path:process.env.CUEFLICK_SCREENSHOT});
  }
  }
  await page.click('#settings-toggle');
  if(!await page.locator('#settings-stop').isVisible()) throw Error('Recording controls hidden in settings');
  await page.click('#settings-back');
  await page.click('#end-button');
} finally { await browser.close(); fs.rmSync(dir,{recursive:true,force:true}); }
