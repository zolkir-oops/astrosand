"""ASTROSAND — local offline Piper TTS microservice (stdlib-only HTTP server).

Lazy-downloads official Russian Piper voices (~60 MB each) into VOICES_DIR on
first use, keeps only ONE ONNX model loaded in RAM (~150-200 MB), and outputs
Ogg/Opus (for Telegram sendVoice), MP3 (for mobile web chat), or WAV.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import subprocess
import threading
import urllib.request
import wave

from piper.voice import PiperVoice

VOICES_DIR = Path(os.environ.get("VOICES_DIR", "/voices"))
PORT = int(os.environ.get("PORT", "5000"))

HF_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0"
VOICE_MAP = {
    "ruslan": "ru/ru_RU/ruslan/medium/ru_RU-ruslan-medium",
    "dmitri": "ru/ru_RU/dmitri/medium/ru_RU-dmitri-medium",
    "denis": "ru/ru_RU/denis/medium/ru_RU-denis-medium",
    "irina": "ru/ru_RU/irina/medium/ru_RU-irina-medium",
}

LOCK = threading.Lock()
CURRENT_VOICE_ID = None
CURRENT_VOICE = None


def _download_file(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    headers = {"User-Agent": "astrosand-piper/1.0"}
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp, open(tmp, "wb") as out:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                out.write(chunk)
    except Exception:
        # Retry bypassing HTTP_PROXY/HTTPS_PROXY if proxy failed
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(req, timeout=120) as resp, open(tmp, "wb") as out:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                out.write(chunk)
    os.replace(tmp, dest)


def _ensure_voice_files(voice_id: str) -> Path:
    VOICES_DIR.mkdir(parents=True, exist_ok=True)
    rel = VOICE_MAP[voice_id]
    base_name = rel.rsplit("/", 1)[-1]
    onnx_path = VOICES_DIR / f"{base_name}.onnx"
    json_path = VOICES_DIR / f"{base_name}.onnx.json"
    if not onnx_path.exists() or onnx_path.stat().st_size < 1_000_000:
        print(f"[piper] downloading {voice_id} model...", flush=True)
        _download_file(f"{HF_BASE}/{rel}.onnx", onnx_path)
    if not json_path.exists() or json_path.stat().st_size < 100:
        _download_file(f"{HF_BASE}/{rel}.onnx.json", json_path)
    return onnx_path


def _get_voice(voice_id: str) -> PiperVoice:
    global CURRENT_VOICE_ID, CURRENT_VOICE
    if CURRENT_VOICE_ID == voice_id and CURRENT_VOICE is not None:
        return CURRENT_VOICE
    # Unload previous model before loading next to stay light on RAM
    CURRENT_VOICE = None
    CURRENT_VOICE_ID = None
    onnx_path = _ensure_voice_files(voice_id)
    print(f"[piper] loading {voice_id} from {onnx_path}", flush=True)
    model = PiperVoice.load(str(onnx_path))
    CURRENT_VOICE_ID = voice_id
    CURRENT_VOICE = model
    return model


def _synthesize_wav(voice: PiperVoice, text: str) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav_file:
        if hasattr(voice, "synthesize_wav"):
            voice.synthesize_wav(text, wav_file)
        else:
            voice.synthesize(text, wav_file)
    return buf.getvalue()


def _transcode(wav_bytes: bytes, fmt: str) -> tuple[bytes, str]:
    if fmt == "opus":
        proc = subprocess.run(
            ["opusenc", "--quiet", "--bitrate", "48", "-", "-"],
            input=wav_bytes,
            capture_output=True,
            timeout=30,
        )
        if proc.returncode == 0 and proc.stdout.startswith(b"OggS"):
            return proc.stdout, "audio/ogg"
    if fmt == "mp3":
        proc = subprocess.run(
            ["lame", "--silent", "-b", "96", "-", "-"],
            input=wav_bytes,
            capture_output=True,
            timeout=30,
        )
        if proc.returncode == 0 and len(proc.stdout) > 256:
            return proc.stdout, "audio/mpeg"
    return wav_bytes, "audio/wav"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args) -> None:
        pass

    def _send_json(self, status: int, data: dict) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path.split("?")[0] == "/health":
            return self._send_json(
                200,
                {
                    "ok": True,
                    "voices": list(VOICE_MAP.keys()),
                    "loaded": CURRENT_VOICE_ID,
                },
            )
        return self._send_json(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:
        if self.path.split("?")[0] != "/tts":
            return self._send_json(404, {"ok": False, "error": "not found"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(min(length, 100_000))
            payload = json.loads(raw.decode("utf-8") or "{}")
            text = str(payload.get("text", "")).strip()[:2000]
            voice_id = str(payload.get("voice", "ruslan")).strip().lower()
            fmt = str(payload.get("format", "mp3")).strip().lower()
            if not text:
                return self._send_json(400, {"ok": False, "error": "empty text"})
            if voice_id not in VOICE_MAP:
                return self._send_json(400, {"ok": False, "error": f"unknown voice: {voice_id}"})
            with LOCK:
                voice = _get_voice(voice_id)
                wav_bytes = _synthesize_wav(voice, text)
            out_bytes, mime = _transcode(wav_bytes, fmt)
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(out_bytes)))
            self.end_headers()
            self.wfile.write(out_bytes)
        except Exception as exc:
            print(f"[piper] error: {exc}", flush=True)
            return self._send_json(500, {"ok": False, "error": str(exc)[:300]})


if __name__ == "__main__":
    print(f"[piper] listening on :{PORT} (voices: {VOICES_DIR})", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
