import sys, subprocess, urllib.request, wave, numpy as np
from pathlib import Path
from piper import PiperVoice, SynthesisConfig
sys.path.insert(0, str(Path(__file__).parent)); from corpus import CASES
S = Path(__file__).resolve().parent.parent
BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/main/"
VOICES = {
 "ru": [("ru/ru_RU/irina/medium/ru_RU-irina-medium",None),("ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium",None),
        ("ru/ru_RU/ruslan/medium/ru_RU-ruslan-medium",None),("ru/ru_RU/denis/medium/ru_RU-denis-medium",None)],
 "uk": [("uk/uk_UA/ukrainian_tts/medium/uk_UA-ukrainian_tts-medium",0),("uk/uk_UA/ukrainian_tts/medium/uk_UA-ukrainian_tts-medium",1),
        ("uk/uk_UA/ukrainian_tts/medium/uk_UA-ukrainian_tts-medium",2)],
 "es": [("es/es_ES/davefx/medium/es_ES-davefx-medium",None),("es/es_ES/sharvard/medium/es_ES-sharvard-medium",0),
        ("es/es_ES/sharvard/medium/es_ES-sharvard-medium",1),("es/es_MX/ald/medium/es_MX-ald-medium",None)],
}
loaded = {}
def voice(path):
    name = path.split("/")[-1]
    f = S/"voices"/(name+".onnx")
    for url, dst in ((BASE+path+".onnx", f), (BASE+path+".onnx.json", Path(str(f)+".json"))):
        if not dst.exists(): urllib.request.urlretrieve(url, dst)
    if name not in loaded: loaded[name] = PiperVoice.load(f)
    return loaded[name]

rng = np.random.default_rng(78)
def field_noise(n):  # brown-ish wind/engine rumble plus some hiss
    b = np.cumsum(rng.standard_normal(n)); b -= np.convolve(b, np.ones(400)/400, "same")
    b /= np.sqrt(np.mean(b**2)); h = rng.standard_normal(n)
    return b*0.85 + h*0.35
def write(p, x, rate=16000):
    with wave.open(str(p), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes((np.clip(x,-1,1)*32767).astype("<i2").tobytes())
def ff(args, data=None):
    return subprocess.run(["ffmpeg","-nostdin","-y","-loglevel","error",*args], check=True, capture_output=True).stdout

count = {}
for c in CASES:
    i = count.get(c["lang"], 0); count[c["lang"]] = i+1
    path, spk = VOICES[c["lang"]][i % len(VOICES[c["lang"]])]
    raw = S/"audio"/(c["id"]+".raw.wav")
    with wave.open(str(raw), "wb") as w:
        voice(path).synthesize_wav(c["text"].lower() if c["lang"]=="uk" else c["text"], w, syn_config=SynthesisConfig(speaker_id=spk))
    x = np.frombuffer(ff(["-i",str(raw),"-ac","1","-ar","16000","-f","s16le","-"]), "<i2").astype(np.float32)/32768
    x = np.concatenate([np.zeros(4800), x*0.7/max(1e-3,np.abs(x).max()), np.zeros(4800)])
    write(S/"audio"/(c["id"]+".clean.wav"), x)
    # field: noise at 10 dB SNR, then phone-style opus 24k like the browser recorder
    speech = np.sqrt(np.mean(x[np.abs(x)>0.02]**2))
    y = x + field_noise(len(x)) * speech / (10**(10/20))
    tmp = S/"audio"/(c["id"]+".tmp.wav"); write(tmp, y)
    opus = S/"audio"/(c["id"]+".noisy.webm")
    ff(["-i",str(tmp),"-c:a","libopus","-b:a","24k",str(opus)])
    ff(["-i",str(opus),"-ac","1","-ar","16000","-c:a","pcm_s16le",str(S/"audio"/(c["id"]+".noisy.wav"))])
    tmp.unlink(); raw.unlink(); opus.unlink()
print("done", len(CASES))
