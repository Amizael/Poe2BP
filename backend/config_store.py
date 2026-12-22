# SPDX-License-Identifier: GPL-3.0-only
# Poe2BP Desktop — User configuration & saved builds store in %LOCALAPPDATA%/Poe2BP
from __future__ import annotations

import json
import os
import subprocess
import tempfile
import threading
import time
from datetime import datetime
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


def get_gemini_usage_path() -> Path:
    return get_app_data_dir() / "gemini_usage.json"


QuotaTier = Literal["free", "tier1", "custom"]

MODEL_QUOTA_PRESETS: dict[str, dict[str, dict[str, int]]] = {
    "free": {
        "gemini-4-hydrogen": {"rpd": 250, "rpm": 10, "tpm": 250_000, "tpd": 1_500_000},
        "gemini-3.5-flash-lite": {"rpd": 1000, "rpm": 15, "tpm": 250_000, "tpd": 2_500_000},
        "gemini-4-argon": {"rpd": 100, "rpm": 5, "tpm": 250_000, "tpd": 1_000_000},
        "gemini-4-carbon": {"rpd": 50, "rpm": 2, "tpm": 250_000, "tpd": 500_000},
    },
    "tier1": {
        "gemini-4-hydrogen": {"rpd": 10_000, "rpm": 1000, "tpm": 4_000_000, "tpd": 50_000_000},
        "gemini-3.5-flash-lite": {"rpd": 20_000, "rpm": 2000, "tpm": 4_000_000, "tpd": 80_000_000},
        "gemini-4-argon": {"rpd": 5_000, "rpm": 300, "tpm": 2_000_000, "tpd": 25_000_000},
        "gemini-4-carbon": {"rpd": 2_000, "rpm": 150, "tpm": 2_000_000, "tpd": 15_000_000},
    },
}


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
        quota_tier: QuotaTier = (
            raw.get("quota_tier")
            if raw.get("quota_tier") in ("free", "tier1", "custom")
            else "free"
        )
        custom_rpd_raw = raw.get("custom_daily_requests")
        custom_rpd: int | None = None
        if isinstance(custom_rpd_raw, (int, float)) and int(custom_rpd_raw) > 0:
            custom_rpd = int(custom_rpd_raw)

        return {
            "gemini_api_key": api_key,
            "gemini_model": model,
            "auto_route_lite": bool(raw.get("auto_route_lite", True)),
            "default_profile": (
                raw.get("default_profile")
                if raw.get("default_profile") in ("clear", "boss", "compare")
                else "boss"
            ),
            "quota_tier": quota_tier,
            "custom_daily_requests": custom_rpd,
        }


def _today_key() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def _load_raw_usage_locked() -> dict[str, Any]:
    path = get_gemini_usage_path()
    today = _today_key()
    data: dict[str, Any] = {
        "day": today,
        "requests_today": 0,
        "input_tokens_today": 0,
        "output_tokens_today": 0,
        "tokens_today": 0,
        "by_model": {},
        "recent_events": [],
    }
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and loaded.get("day") == today:
                data.update(loaded)
        except (OSError, ValueError):
            pass
    now_ts = time.time()
    recent = [
        ev
        for ev in (data.get("recent_events") or [])
        if isinstance(ev, dict) and (now_ts - float(ev.get("ts") or 0.0)) < 60.0
    ]
    data["recent_events"] = recent
    return data


def record_gemini_usage(
    *,
    model: str,
    input_tokens: int = 0,
    output_tokens: int = 0,
    total_tokens: int = 0,
    api_calls: int = 1,
) -> dict[str, Any]:
    """Persist real-time Gemini request & token counters (minute + daily) in %LOCALAPPDATA%/Poe2BP."""
    eff_total = max(0, int(total_tokens or (input_tokens + output_tokens)))
    eff_calls = max(1, int(api_calls))
    norm_model, _ = normalize_gemini_model(model)
    with _STORE_LOCK:
        data = _load_raw_usage_locked()
        data["requests_today"] = int(data.get("requests_today") or 0) + eff_calls
        data["input_tokens_today"] = int(data.get("input_tokens_today") or 0) + max(0, int(input_tokens))
        data["output_tokens_today"] = int(data.get("output_tokens_today") or 0) + max(0, int(output_tokens))
        data["tokens_today"] = int(data.get("tokens_today") or 0) + eff_total

        by_m = dict(data.get("by_model") or {})
        m_entry = dict(by_m.get(norm_model) or {"requests": 0, "tokens": 0})
        m_entry["requests"] = int(m_entry.get("requests") or 0) + eff_calls
        m_entry["tokens"] = int(m_entry.get("tokens") or 0) + eff_total
        by_m[norm_model] = m_entry
        data["by_model"] = by_m

        recent = list(data.get("recent_events") or [])
        recent.append({"ts": round(time.time(), 3), "requests": eff_calls, "tokens": eff_total, "model": norm_model})
        data["recent_events"] = recent[-120:]
        _atomic_write_json(get_gemini_usage_path(), data, restricted=False)
    return get_gemini_usage_summary(norm_model)


def get_gemini_usage_summary(active_model: str | None = None) -> dict[str, Any]:
    """Compute used and remaining daily/minute Gemini quotas for the configured tier & model."""
    cfg = load_user_config()
    norm_model, _ = normalize_gemini_model(active_model or cfg["gemini_model"])
    tier: str = cfg.get("quota_tier") or "free"
    custom_rpd: int | None = cfg.get("custom_daily_requests")

    preset_tier = "tier1" if tier == "tier1" else "free"
    limits = dict(
        MODEL_QUOTA_PRESETS.get(preset_tier, MODEL_QUOTA_PRESETS["free"]).get(
            norm_model, MODEL_QUOTA_PRESETS["free"]["gemini-4-hydrogen"]
        )
    )
    if custom_rpd and (tier == "custom" or custom_rpd > 0):
        limits["rpd"] = int(custom_rpd)
        if tier == "custom":
            limits["tpd"] = max(limits["tpd"], int(custom_rpd) * 8000)

    with _STORE_LOCK:
        data = _load_raw_usage_locked()

    m_stats = (data.get("by_model") or {}).get(norm_model) or {}
    model_req_today = int(m_stats.get("requests") or 0)
    total_req_today = int(data.get("requests_today") or 0)
    # Use model-specific requests against per-model Free Tier RPD, or total requests for custom global limit
    used_rpd = total_req_today if (tier == "custom" or custom_rpd) else model_req_today
    rpd_limit = max(1, int(limits["rpd"]))
    rpd_rem = max(0, rpd_limit - used_rpd)

    tokens_today = int(data.get("tokens_today") or 0)
    tpd_limit = max(1000, int(limits["tpd"]))
    tpd_rem = max(0, tpd_limit - tokens_today)

    recent = data.get("recent_events") or []
    rpm_used = sum(int(ev.get("requests") or 0) for ev in recent)
    tpm_used = sum(int(ev.get("tokens") or 0) for ev in recent)
    rpm_limit = max(1, int(limits["rpm"]))
    tpm_limit = max(1000, int(limits["tpm"]))
    rpm_rem = max(0, rpm_limit - rpm_used)
    tpm_rem = max(0, tpm_limit - tpm_used)

    daily_pct = round(min(100.0, (used_rpd / rpd_limit) * 100.0), 1)
    token_pct = round(min(100.0, (tokens_today / tpd_limit) * 100.0), 1)
    effective_pct = max(daily_pct, token_pct)

    warning_level: Literal["ok", "warn", "critical"] = "ok"
    if effective_pct >= 90.0 or rpd_rem <= 3 or rpm_rem == 0:
        warning_level = "critical"
    elif effective_pct >= 70.0 or rpm_rem <= 2:
        warning_level = "warn"

    return {
        "day": data.get("day"),
        "tier": tier,
        "model": norm_model,
        "requests_today": used_rpd,
        "total_requests_all_models_today": total_req_today,
        "daily_request_limit": rpd_limit,
        "requests_remaining_today": rpd_rem,
        "daily_used_pct": effective_pct,
        "requests_last_minute": rpm_used,
        "rpm_limit": rpm_limit,
        "rpm_remaining": rpm_rem,
        "tokens_today": tokens_today,
        "daily_token_limit": tpd_limit,
        "tokens_remaining_today": tpd_rem,
        "tokens_last_minute": tpm_used,
        "tpm_limit": tpm_limit,
        "tpm_remaining": tpm_rem,
        "by_model": data.get("by_model") or {},
        "warning_level": warning_level,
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
        "quota_tier": cfg["quota_tier"],
        "custom_daily_requests": cfg["custom_daily_requests"],
        "quota": get_gemini_usage_summary(cfg["gemini_model"]),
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
    quota_tier: str | None = None,
    custom_daily_requests: int | None = None,
    clear_custom_daily_requests: bool = False,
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

        if quota_tier in ("free", "tier1", "custom"):
            existing["quota_tier"] = quota_tier
        if clear_custom_daily_requests:
            existing.pop("custom_daily_requests", None)
        elif custom_daily_requests is not None and int(custom_daily_requests) > 0:
            existing["custom_daily_requests"] = int(custom_daily_requests)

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
