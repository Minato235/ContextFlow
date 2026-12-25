import { env, pipeline } from '@huggingface/transformers';
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = '/.benchmark-data/models/';
env.useBrowserCache = false;
env.useWasmCache = false;
Object.assign(env.backends.onnx.wasm, { numThreads: 1, proxy: false, wasmPaths: {
  mjs: '/.benchmark-data/onnx/ort-wasm-simd-threaded.asyncify.mjs', wasm: '/.benchmark-data/onnx/ort-wasm-simd-threaded.asyncify.wasm',
}});
const words = s => s.toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim().split(/\s+/).filter(Boolean);
function distance(a,b) { let p=Array.from({length:b.length+1},(_,i)=>i); for(let i=1;i<=a.length;i++){let n=[i]; for(let j=1;j<=b.length;j++) n[j]=Math.min(n[j-1]+1,p[j]+1,p[j-1]+(a[i-1]===b[j-1]?0:1)); p=n;} return p[b.length]; }
function stitch(parts) { let result=[]; for(const part of parts){const next=words(part); let overlap=0; for(let n=1;n<=Math.min(result.length,next.length);n++) if(result.slice(-n).join(' ')===next.slice(0,n).join(' ')) overlap=n; result.push(...next.slice(overlap));} return result.join(' '); }
window.runBenchmark = async ({model,device, samples, overlap=false}) => {
  const out={model,device,overlap,samples:[],webgpu:!!navigator.gpu};
  try {
    const begin=performance.now();
    const transcriber=await pipeline('automatic-speech-recognition', `Xenova/whisper-${model}.en`, {dtype:'q8',device});
    out.loadMs=performance.now()-begin;
    const context=new AudioContext({sampleRate:16000});
    for(const sample of samples){
      const buffer=await (await fetch('/.benchmark-data/audio/'+sample.file)).arrayBuffer();
      const decoded=await context.decodeAudioData(buffer); const audio=decoded.getChannelData(0); const duration=audio.length/16000;
      const pieces=[]; const times=[]; const chunkSize=overlap? 3*16000:5*16000; const step=overlap? 2.5*16000:chunkSize;
      for(let start=0;start<audio.length;start+=step){
        const chunk=audio.slice(start,Math.min(start+chunkSize,audio.length)); if(overlap && start>0 && chunk.length<=8000) break;
        const startTime=performance.now(); const output=await transcriber(chunk,{sampling_rate:16000,return_timestamps:false}); times.push(performance.now()-startTime); pieces.push(output.text);
      }
      const text=overlap?stitch(pieces):pieces.join(' '); const ref=words(sample.reference); const errors=distance(ref,words(text));
      out.samples.push({name:sample.name,duration,reference:sample.reference,text,errors,referenceWords:ref.length,wer:errors/ref.length,inferenceMs:times.reduce((a,b)=>a+b,0),chunkMs:times});
    }
    await context.close(); await transcriber.dispose();
  } catch(e) { out.error=String(e?.stack || e); }
  return out;
};
