"""Make a deterministic, synthetic 10 dB SNR smoke sample from the American voice."""
import json
import math
import random
import struct
import wave
from pathlib import Path

root = Path('.benchmark-data')
with wave.open(str(root / 'audio/american.wav'), 'rb') as source:
    params = source.getparams()
    if params.nchannels != 1 or params.sampwidth != 2:
        raise ValueError('Expected mono 16-bit PCM WAV')
    samples = struct.unpack(f'<{source.getnframes()}h', source.readframes(source.getnframes()))
rng = random.Random(1234)
rms = math.sqrt(sum(value * value for value in samples) / len(samples))
sigma = rms / (10 ** (10 / 20))
noisy = [max(-32768, min(32767, round(value + rng.gauss(0, sigma)))) for value in samples]
with wave.open(str(root / 'audio/american-noise.wav'), 'wb') as destination:
    destination.setparams(params)
    destination.writeframes(struct.pack(f'<{len(noisy)}h', *noisy))
(root / 'noise-manifest.json').write_text(json.dumps([{
    'name': 'American synthetic white noise 10 dB',
    'file': 'american-noise.wav',
    'reference': 'Please deploy the Kubernetes service after the meeting and check the latency.',
}]))
