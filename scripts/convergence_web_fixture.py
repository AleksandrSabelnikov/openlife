"""Serve a built Web UI and real API from one ephemeral origin for E2E only."""

from pathlib import Path

from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from openlife.api import app

dist = Path(__file__).resolve().parents[1] / "web/dist"


@app.get("/app/{route:path}", include_in_schema=False)
def page(route: str):
    return FileResponse(dist / "index.html")


app.mount("/", StaticFiles(directory=dist), name="test-web")
