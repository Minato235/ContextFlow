// Local synthetic smoke benchmark. Run: node scripts/transcription-benchmark.mjs
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
const reference='Please deploy the Kubernetes service after the meeting and check the latency.';
const voices=[['American','Samantha'],['Indian','Aman'],['British','Daniel'],['Australian','Karen'],['Irish','Moira']];
await mkdir('.benchmark-data/audio',{recursive:true});
const samples=[];
if (process.env.CUEFLICK_BENCH_MANIFEST) {
  const supplied=JSON.parse(await readFile(process.env.CUEFLICK_BENCH_MANIFEST,'utf8'));
  if (!Array.isArray(supplied) || supplied.some(s => typeof s.name !== 'string' || typeof s.reference !== 'string' || !s.reference.trim() || typeof s.file !== 'string' || !/^[a-zA-Z0-9_.-]+\.wav$/.test(s.file))) throw new Error('Manifest must be an array of {name, reference, file}; file must be a WAV basename in .benchmark-data/audio.');
  samples.push(...supplied);
} else for(const [name,voice] of voices){
  const file=`${name.toLowerCase()}.wav`, aiff=`.benchmark-data/audio/${name.toLowerCase()}.aiff`;
  try { execFileSync('say',['-v',voice,'-o',aiff,reference]); execFileSync('afconvert',['-f','WAVE','-d','LEI16@16000','-c','1',aiff,`.benchmark-data/audio/${file}`]); samples.push({name,voice,file,reference}); }
  catch(e){ console.error(`Voice ${voice} unavailable: ${e.message}`); }
}
const server=await createServer({configFile:false,root:process.cwd(),publicDir:'public',server:{host:'127.0.0.1',port:5187,strictPort:true}}); await server.listen();
const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
const results=[];
try {
  for(const [device,model,overlap] of [['wasm','tiny',false],['wasm','base',false],['wasm','small',false],['webgpu','tiny',false],['wasm','tiny',true]]){
    const page=await browser.newPage(); await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort()); page.on('console', msg=> { if(msg.type()==='error') console.error(msg.text()); });
    await page.goto('http://127.0.0.1:5187/scripts/transcription-benchmark.html'); await page.waitForFunction('window.runBenchmark');
    console.log(`Running ${model} ${device} overlap=${overlap}`);
    const result=await page.evaluate(arg=>window.runBenchmark(arg),{model,device,samples,overlap}); results.push(result); console.log(JSON.stringify(result)); await page.close();
    await writeFile('.benchmark-data/results.json',JSON.stringify({date:new Date().toISOString(),samples,results},null,2));
  }
} finally { await browser.close(); await server.close(); }
