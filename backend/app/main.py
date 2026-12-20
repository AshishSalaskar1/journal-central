from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .routers import entries, export, imports, recordings, vault

app = FastAPI(title="Journal Central")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)
app.include_router(vault.router, prefix="/api")
app.include_router(imports.router, prefix="/api")
app.include_router(entries.router, prefix="/api")
app.include_router(export.router, prefix="/api")
app.include_router(recordings.router, prefix="/api")


@app.get("/api/health")
def health():
    return {"ok": True}
