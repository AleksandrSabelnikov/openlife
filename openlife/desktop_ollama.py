"""Desktop only: inspect installed Ollama models before handing over any text."""

import re

import httpx

from .config import DESKTOP_OLLAMA
from .remote_asr import json_response

ROOT = DESKTOP_OLLAMA.removesuffix("/v1")


def installed():
    with httpx.Client(timeout=5, trust_env=False, follow_redirects=False) as client:
        with client.stream("GET", ROOT + "/api/tags") as response:
            data = json_response(response)
    if not isinstance(data, dict) or not isinstance(data.get("models"), list):
        raise ValueError("invalid catalogue")
    names = set()
    for row in data["models"]:
        if not isinstance(row, dict) or row.get("remote_host") or row.get("remote_model"):
            continue
        name = row.get("name")
        if (
            isinstance(name, str)
            and re.fullmatch(r"[\w./:-]{1,256}", name)
            and row.get("model", name) == name
            and not re.search(r"cloud|embed|rerank", name, re.I)
            and isinstance(row.get("size"), int)
            and row["size"] > 0
        ):
            names.add(name)
    return names


def check_local(model):
    if model not in installed():
        raise ValueError("model not installed")
    with httpx.Client(timeout=8, trust_env=False, follow_redirects=False) as client:
        with client.stream("POST", ROOT + "/api/show", json={"model": model}) as response:
            info = json_response(response)
    if (
        not isinstance(info, dict)
        or info.get("remote_host")
        or info.get("remote_model")
        or not isinstance(info.get("capabilities"), list)
        or "completion" not in info["capabilities"]
        or not isinstance(info.get("model_info"), dict)
        or not info["model_info"]
    ):
        raise ValueError("local completion model required")
