"""Local HTTP API for Base64-encoded audio transcription."""

import argparse
import base64
import binascii
import io
import json
import logging
import os
import threading
import time
from contextlib import asynccontextmanager
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request as URLRequest, urlopen

import soundfile as sf
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from transcribe import MAX_SECONDS, MODEL_REPO, Transcriber, read_audio

MAX_AUDIO_BYTES = 64 * 1024 * 1024
MAX_BASE64_LENGTH = 4 * ((MAX_AUDIO_BYTES + 2) // 3)
logger = logging.getLogger("uvicorn.error")


class QuietProbeAccessFilter(logging.Filter):
    """Suppress access logs for frequent health and model discovery probes."""

    def filter(self, record):
        args = record.args
        return not (
            isinstance(args, tuple)
            and len(args) >= 3
            and args[1] == "GET"
            and str(args[2]).split("?", 1)[0] in {"/health", "/v1/models"}
        )


class TranscriptionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    audio_base64: str = Field(
        min_length=1,
        max_length=MAX_BASE64_LENGTH,
        description="Standard Base64 of a complete WAV, FLAC, OGG or MP3 file. No data URI prefix.",
    )


class TranscriptionResponse(BaseModel):
    text: str
    audio_seconds: float
    inference_seconds: float
    session_id: str


class OpenCodeDispatchError(Exception):
    def __init__(self, stage, reason, session_id=None):
        super().__init__(reason)
        self.stage = stage
        self.reason = reason
        self.session_id = session_id


def send_to_opencode(text):
    """Create a session and send the transcript with the required personal skill."""
    base_url = os.environ.get("OPENCODE_URL", "http://127.0.0.1:4096").rstrip("/")
    password = os.environ.get("OPENCODE_PASSWORD", "")
    headers = {"Content-Type": "application/json"}
    if password:
        token = base64.b64encode(f"opencode:{password}".encode()).decode("ascii")
        headers["Authorization"] = f"Basic {token}"

    def request(stage, path, payload=None, session_id=None):
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = URLRequest(base_url + path, data=data, headers=headers, method="POST" if data else "GET")
        try:
            with urlopen(req, timeout=30) as response:
                return json.load(response)
        except HTTPError as exc:
            raise OpenCodeDispatchError(stage, f"OpenCode returned HTTP {exc.code}.", session_id) from exc
        except (URLError, TimeoutError, OSError) as exc:
            raise OpenCodeDispatchError(stage, "Could not reach OpenCode or the request timed out.", session_id) from exc
        except ValueError as exc:
            raise OpenCodeDispatchError(stage, "OpenCode returned an invalid JSON response.", session_id) from exc

    skill = None
    logger.info("Checking the personal skill in OpenCode")
    for attempt in range(20):
        result = request("skill", "/api/skill")
        skills = result.get("data") if isinstance(result, dict) else None
        if not isinstance(skills, list):
            raise OpenCodeDispatchError("skill", "OpenCode returned an invalid skill list.")
        skill = next((item for item in skills if isinstance(item, dict) and
                      (item.get("id") == "personal" or item.get("name") == "personal") and item.get("id")), None)
        if skill:
            break
        if attempt < 19:
            time.sleep(0.5)
    if not skill:
        raise OpenCodeDispatchError("skill", "OpenCode does not expose the personal skill.")
    logger.info("Creating an OpenCode session")
    result = request("session", "/api/session", {})
    try:
        session_id = result["data"]["id"]
    except (KeyError, TypeError) as exc:
        raise OpenCodeDispatchError("session", "OpenCode returned an invalid session response.") from exc
    if not isinstance(session_id, str) or not session_id:
        raise OpenCodeDispatchError("session", "OpenCode returned an invalid session ID.")
    logger.info("Sending prompt to OpenCode session %s", session_id)
    request("prompt", f"/api/session/{quote(session_id, safe='')}/prompt",
            {"text": text, "skills": [{"id": skill["id"]}]}, session_id)
    return session_id


def create_app(threads=4):
    @asynccontextmanager
    async def lifespan(app):
        logger.info("Loading Parakeet v3 INT8 on CPU with %s threads…", threads)
        app.state.transcriber = Transcriber(threads)
        app.state.inference_lock = threading.Lock()
        logger.info("Model ready (load/download: %.2f s).", app.state.transcriber.load_seconds)
        yield
        del app.state.transcriber

    app = FastAPI(
        title="Parakeet Voice API",
        description=f"Transcribe Base64 audio files up to {MAX_SECONDS} seconds using Parakeet TDT v3 INT8 on CPU.",
        version="0.1.0",
        lifespan=lifespan,
    )

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        # Keep rejected audio payloads out of error responses.
        errors = [{key: error[key] for key in ("loc", "msg", "type")} for error in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": errors})

    @app.get("/health")
    async def health():
        return {
            "status": "ready",
            "model": MODEL_REPO,
            "quantization": "int8",
            "provider": "CPUExecutionProvider",
            "threads": threads,
            "max_audio_seconds": MAX_SECONDS,
        }

    @app.post("/transcribe", response_model=TranscriptionResponse)
    def transcribe(payload: TranscriptionRequest, request: Request):
        logger.info("Received transcription request")
        try:
            audio_bytes = base64.b64decode(payload.audio_base64, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(400, "audio_base64 must contain valid standard Base64.") from None
        if len(audio_bytes) > MAX_AUDIO_BYTES:
            raise HTTPException(413, "Decoded audio must not exceed 64 MiB.")
        try:
            waveform, sample_rate = read_audio(io.BytesIO(audio_bytes))
        except sf.LibsndfileError:
            raise HTTPException(415, "Unsupported or invalid audio file. Use WAV, FLAC, OGG or MP3.") from None
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

        # The shared decoder handles one clip at a time, bounding inference memory.
        logger.info("Waiting for the transcription model")
        with request.app.state.inference_lock:
            logger.info("Transcribing %.2f seconds of audio", len(waveform) / sample_rate)
            text, elapsed = request.app.state.transcriber.transcribe(waveform, sample_rate)
        logger.info("Transcription completed in %.2f seconds", elapsed)
        if not text.strip():
            raise HTTPException(422, "No speech was recognized.")
        logger.info("Transcript: %s", text)
        try:
            session_id = send_to_opencode(text)
        except OpenCodeDispatchError as exc:
            logger.warning("OpenCode %s failed: %s", exc.stage, exc.reason)
            detail = {"message": "Could not send the transcript to OpenCode with the personal skill.",
                      "stage": exc.stage, "reason": exc.reason, "text": text}
            if exc.session_id:
                detail["session_id"] = exc.session_id
            raise HTTPException(502, detail) from None
        logger.info("OpenCode accepted the prompt for session %s", session_id)
        return TranscriptionResponse(
            text=text,
            audio_seconds=len(waveform) / sample_rate,
            inference_seconds=elapsed,
            session_id=session_id,
        )

    return app


def positive_int(value):
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("Must be an integer greater than zero.")
    return number


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--threads", type=positive_int, default=4)
    args = parser.parse_args()
    logging.getLogger("uvicorn.access").addFilter(QuietProbeAccessFilter())
    uvicorn.run(create_app(args.threads), host=args.host, port=args.port, workers=1, limit_concurrency=8)
