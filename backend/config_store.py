# SPDX-License-Identifier: GPL-3.0-only
# Poe2BP Desktop — User configuration & saved builds store in %LOCALAPPDATA%/Poe2BP
from __future__ import annotations

import json
import os
import subprocess
import tempfile
import threading
from pathlib import Path
from typing import Any, Literal

from poe2brain._subprocess import windows_no_window_kwargs

AllowedGeminiModel = Literal[
    "gemini-4-hydrogen",
    "gemini-3.5-flash-lite",
    "gemini-4-argon",
    "gemini-4-carbon",
]

ALLOWED_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-4-hydrogen",
    "gemini-3.5-flash-lite",
    "gemini-4-argon",
    "gemini-4-carbon",
)

DEFAULT_GEMINI_MODEL: AllowedGeminiModel = "gemini-4-hydrogen"

_STORE_LOCK = threading.RLock()


def normalize_gemini_model(raw: str | None) -> tuple[AllowedGeminiModel, str | None]:
    """Ensure only current Gemini 3.5 / 4 models are used; substitute deprecated models."""
    val = (raw or "").strip().lower()
    if not val:
        return DEFAULT_GEMINI_MODEL, None
    if val in ALLOWED_GEMINI_MODELS:
        return val, None  # type: ignore[return-value]
    return (
        DEFAULT_GEMINI_MODEL,
        f"Modelo legado ou inválido '{raw}' substituído automaticamente por '{DEFAULT_GEMINI_MODEL}'.",
    )


def get_app_data_dir() -> Path:
    """Return isolated user data directory (%LOCALAPPDATA%/Poe2BP or POE2BP_DATA_DIR)."""
    override = os.environ.get("POE2BP_DATA_DIR", "").strip()
    if override:
        target = Path(override).expanduser().resolve()
    else:
        local_app = os.environ.get("LOCALAPPDATA", "").strip()
        if local_app:
            target = (Path(local_app) / "Poe2BP").resolve()
        else:
            target = (Path.home() / "AppData" / "Local" / "Poe2BP").resolve()
    target.mkdir(parents=True, exist_ok=True)
    return target


def get_user_config_path() -> Path:
    return get_app_data_dir() / "user_config.json"


def get_saved_builds_path() -> Path:
    return get_app_data_dir() / "saved_builds.json"


def get_runtime_state_path() -> Path:
    override = os.environ.get("POE2BP_RUNTIME_FILE", "").strip()
    if override:
        p = Path(override).expanduser().resolve()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    return get_app_data_dir() / "runtime_state.json"


def _restrict_file_permissions(path: Path) -> None:
    """Apply owner-only file permissions best-effort on Windows and POSIX."""
    try:
        os.chmod(path, 0o600)
    except OSError:
        pass
    if os.name == "nt":
        username = os.environ.get("USERNAME", "").strip()
        userdomain = os.environ.get("USERDOMAIN", "").strip()
        principal = f"{userdomain}\\{username}" if (userdomain and username) else username
        if principal:
            try:
                subprocess.run(
                    [
                        "icacls",
                        str(path),
                        "/inheritance:r",
                        "/grant:r",
                        f"{principal}:(R,W)",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=3.0,
                    check=False,
                    **windows_no_window_kwargs(),
                )
            except Exception:
                pass


def _atomic_write_json(path: Path, payload: Any, *, restricted: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        mode="w",
        dir=path.parent,
        prefix=f".{path.name}.",
        suffix=".tmp",
        delete=False,
        encoding="utf-8",
    ) as tmp:
        json.dump(payload, tmp, ensure_ascii=False, indent=2)
        tmp.write("\n")
        tmp_path = Path(tmp.name)
    if restricted:
        _restrict_file_permissions(tmp_path)
    os.replace(tmp_path, path)
    if restricted:
        _restrict_file_permissions(path)


def load_user_config() -> dict[str, Any]:
    with _STORE_LOCK:
        path = get_user_config_path()
        raw: dict[str, Any] = {}
        if path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    raw = loaded
            except (OSError, ValueError):
                raw = {}
        model, _ = normalize_gemini_model(str(raw.get("gemini_model") or ""))
        api_key = str(raw.get("gemini_api_key") or "").strip()
        if not api_key:
            api_key = os.environ.get("GEMINI_API_KEY", "").strip()
        return {
            "gemini_api_key": api_key,
            "gemini_model": model,
            "auto_route_lite": bool(raw.get("auto_route_lite", True)),
            "default_profile": (
                raw.get("default_profile")
                if raw.get("default_profile") in ("clear", "boss", "compare")
                else "boss"
            ),
        }


def get_public_config_summary() -> dict[str, Any]:
    """Return safe config state for UI without ever exposing GEMINI_API_KEY in plaintext."""
    cfg = load_user_config()
    key = cfg["gemini_api_key"]
    masked = ""
    if key:
        masked = f"{key[:4]}…{key[-4:]}" if len(key) >= 10 else "••••••••"
    return {
        "has_gemini_api_key": bool(key),
        "masked_api_key": masked,
        "gemini_model": cfg["gemini_model"],
        "auto_route_lite": cfg["auto_route_lite"],
        "default_profile": cfg["default_profile"],
        "allowed_models": list(ALLOWED_GEMINI_MODELS),
        "config_dir": str(get_app_data_dir()),
    }


def save_user_config(
    *,
    gemini_api_key: str | None = None,
    clear_api_key: bool = False,
    gemini_model: str | None = None,
    auto_route_lite: bool | None = None,
    default_profile: str | None = None,
) -> dict[str, Any]:
    with _STORE_LOCK:
        path = get_user_config_path()
        existing: dict[str, Any] = {}
        if path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    existing = loaded
            except (OSError, ValueError):
                existing = {}

        notice: str | None = None
        if clear_api_key:
            existing["gemini_api_key"] = ""
        elif gemini_api_key is not None:
            existing["gemini_api_key"] = gemini_api_key.strip()

        if gemini_model is not None:
            norm_model, notice = normalize_gemini_model(gemini_model)
            existing["gemini_model"] = norm_model
        elif "gemini_model" not in existing:
            existing["gemini_model"] = DEFAULT_GEMINI_MODEL

        if auto_route_lite is not None:
            existing["auto_route_lite"] = bool(auto_route_lite)
        elif "auto_route_lite" not in existing:
            existing["auto_route_lite"] = True

        if default_profile in ("clear", "boss", "compare"):
            existing["default_profile"] = default_profile

        _atomic_write_json(path, existing, restricted=True)
        summary = get_public_config_summary()
        if notice:
            summary["model_notice"] = notice
        return summary


def load_saved_builds() -> list[dict[str, Any]]:
    with _STORE_LOCK:
        path = get_saved_builds_path()
        if not path.is_file():
            return []
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                return [item for item in loaded if isinstance(item, dict)]
        except (OSError, ValueError):
            pass
        return []


def upsert_saved_build(entry: dict[str, Any], *, max_entries: int = 25) -> list[dict[str, Any]]:
    with _STORE_LOCK:
        builds = load_saved_builds()
        entry_id = str(entry.get("id") or "").strip()
        pob_code = str(entry.get("pobCode") or "").strip()
        filtered = [
            b
            for b in builds
            if (not entry_id or b.get("id") != entry_id)
            and (not pob_code or b.get("pobCode") != pob_code)
        ]
        filtered.insert(0, entry)
        trimmed = filtered[:max_entries]
        _atomic_write_json(get_saved_builds_path(), trimmed, restricted=False)
        return trimmed


def delete_saved_build(build_id: str) -> list[dict[str, Any]]:
    with _STORE_LOCK:
        builds = [b for b in load_saved_builds() if str(b.get("id") or "") != build_id]
        _atomic_write_json(get_saved_builds_path(), builds, restricted=False)
        return builds


def write_runtime_state(payload: dict[str, Any]) -> Path:
    path = get_runtime_state_path()
    _atomic_write_json(path, payload, restricted=True)
    return path
