# SPDX-License-Identifier: GPL-3.0-only
# Stage 4 Acceptance Tests: Self-Updating Isolated Poe2BP-Launcher.exe against %LOCALAPPDATA%/Poe2BP-Test
from __future__ import annotations

import http.server
import json
import os
import shutil
import socket
import struct
import subprocess
import threading
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any


def _find_uv_binary() -> Path:
    candidates = [
        Path.home() / ".local" / "bin" / "uv.exe",
        Path(shutil.which("uv") or ""),
    ]
    for c in candidates:
        if c and c.is_file():
            return c.resolve()
    raise RuntimeError("uv.exe not found on test host to serve in local clean-room bootstrap mirror.")


def _build_repo_archive_zip(repo_root: Path, dest_zip: Path, *, extra_marker: str | None = None) -> None:
    skip_top_dirs = {".git", ".venv", "__pycache__", ".pytest_cache", "node_modules", "dist", "build"}
    with zipfile.ZipFile(dest_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in repo_root.rglob("*"):
            rel = path.relative_to(repo_root)
            if any(part in skip_top_dirs for part in rel.parts):
                continue
            if path.is_dir():
                continue
            if rel.parts[0] == "launcher" and path.suffix.lower() in {".exe", ".pdb", ".sha256"}:
                continue
            arcname = f"Poe2BP-main/{rel.as_posix()}"
            zf.write(path, arcname)
        if extra_marker is not None:
            zf.writestr("Poe2BP-main/UPDATED_COMMIT_MARKER.txt", extra_marker)


def _build_uv_zip(uv_exe: Path, dest_zip: Path) -> None:
    with zipfile.ZipFile(dest_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(uv_exe, "uv-x86_64-pc-windows-msvc/uv.exe")


def _kill_pid_tree(pid: int) -> None:
    if pid <= 0:
        return
    try:
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            capture_output=True,
            timeout=8.0,
            check=False,
        )
    except Exception:
        pass


def _read_pe_subsystem(exe_path: Path) -> int:
    data = exe_path.read_bytes()
    assert data[:2] == b"MZ"
    pe_offset = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[pe_offset : pe_offset + 4] == b"PE\x00\x00"
    opt_header_offset = pe_offset + 4 + 20
    # Subsystem is at offset 68 in both PE32 and PE32+ Optional Header
    return struct.unpack_from("<H", data, opt_header_offset + 68)[0]


def test_stage4_cleanroom_launcher_bootstrap_fast_second_run_and_atomic_update(tmp_path) -> None:
    repo_root = Path(__file__).resolve().parent.parent
    build_script = repo_root / "launcher" / "build_launcher.ps1"
    launcher_exe = tmp_path / "dist" / "Poe2BP-Launcher.exe"

    # 1) Compile Poe2BP-Launcher.exe via native Windows csc.exe and verify GUI subsystem (no black terminal!)
    comp = subprocess.run(
        [
            "powershell",
            "-ExecutionPolicy",
            "Bypass",
            "-File",
            str(build_script),
            "-OutputPath",
            str(launcher_exe),
        ],
        capture_output=True,
        text=True,
        timeout=30.0,
        check=True,
    )
    assert launcher_exe.is_file(), comp.stdout + comp.stderr
    assert (tmp_path / "dist" / "Poe2BP-Launcher.exe.sha256").is_file()
    size_bytes = launcher_exe.stat().st_size
    assert 15_000 <= size_bytes <= 5_500_000
    # IMAGE_SUBSYSTEM_WINDOWS_GUI == 2 guarantees Windows never opens a console window
    assert _read_pe_subsystem(launcher_exe) == 2

    # Prepare local HTTP mirror simulating GitHub Releases & Commits API
    mirror_dir = tmp_path / "mirror"
    mirror_dir.mkdir(parents=True, exist_ok=True)
    uv_zip = mirror_dir / "uv.zip"
    app_v1_zip = mirror_dir / "app_v1.zip"
    app_v2_zip = mirror_dir / "app_v2.zip"

    _build_uv_zip(_find_uv_binary(), uv_zip)
    _build_repo_archive_zip(repo_root, app_v1_zip)
    _build_repo_archive_zip(repo_root, app_v2_zip, extra_marker="commit-v2-applied-cleanly\n")

    sha_v1 = "1111111111111111111111111111111111111111"
    sha_v2 = "2222222222222222222222222222222222222222"
    server_state: dict[str, str] = {"sha": sha_v1, "app_zip_name": "app_v1.zip"}

    class _MirrorHandler(http.server.BaseHTTPRequestHandler):
        def log_message(self, fmt: str, *args: Any) -> None:  # noqa: D401
            return

        def do_GET(self) -> None:  # noqa: N802
            if self.path.startswith("/commits/main"):
                body = json.dumps({"sha": server_state["sha"]}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if self.path.startswith("/uv.zip"):
                target = uv_zip
            elif self.path.startswith("/app.zip"):
                target = mirror_dir / server_state["app_zip_name"]
            else:
                self.send_error(404)
                return

            payload = target.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = int(sock.getsockname()[1])
    sock.close()

    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), _MirrorHandler)
    http_thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    http_thread.start()

    local_appdata = Path(os.environ.get("LOCALAPPDATA") or (Path.home() / "AppData" / "Local")).resolve()
    cleanroom_dir = local_appdata / "Poe2BP-Test"
    spawned_pids: list[int] = []

    junc_pre = cleanroom_dir / "cache" / "pob2"
    if junc_pre.exists() or junc_pre.is_symlink():
        subprocess.run(["cmd", "/c", "rmdir", str(junc_pre)], capture_output=True, check=False)
    if cleanroom_dir.exists():
        shutil.rmtree(cleanroom_dir, ignore_errors=True)

    try:
        # Pre-seed pob2 cache directory junction/copy ONLY if host already has ~/.cache/poe2brain/pob2
        # so the desktop window self-test validates immediately without re-downloading 40MB from GitHub
        host_pob2 = Path.home() / ".cache" / "poe2brain" / "pob2"
        if host_pob2.is_dir():
            target_pob2 = cleanroom_dir / "cache" / "pob2"
            target_pob2.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(target_pob2), str(host_pob2)],
                capture_output=True,
                check=False,
            )

        base_url = f"http://127.0.0.1:{port}"

        # ---------------- RUN 1: Clean-Room 1st Launch (Bootstrap + Native Window Open) ----------------
        rep1_path = tmp_path / "run1_launcher.json"
        ui1_path = tmp_path / "run1_desktop_ui.json"
        shortcut_dir = cleanroom_dir / "shortcuts_test"

        proc1 = subprocess.run(
            [
                str(launcher_exe),
                "--data-dir",
                str(cleanroom_dir),
                "--uv-zip-url",
                f"{base_url}/uv.zip",
                "--app-zip-url",
                f"{base_url}/app.zip",
                "--commits-api-url",
                f"{base_url}/commits/main",
                "--create-shortcut-dir",
                str(shortcut_dir),
                "--report-file",
                str(rep1_path),
                "--app-arg",
                "--self-test-desktop",
                "--app-arg",
                str(ui1_path),
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=240.0,
            check=False,
        )
        assert rep1_path.is_file(), f"Run 1 report missing (rc={proc1.returncode})"
        rep1 = json.loads(rep1_path.read_text(encoding="utf-8"))
        if rep1.get("child_pid"):
            spawned_pids.append(int(rep1["child_pid"]))
        assert rep1["ok"] is True, rep1
        assert rep1["bootstrapped"] is True
        assert rep1["uv_synced"] is True
        assert rep1["current_sha"] == sha_v1
        assert (cleanroom_dir / "bin" / "uv.exe").is_file()
        assert (cleanroom_dir / "Poe2BP.exe").is_file()
        assert (cleanroom_dir / "poe2bp.ico").is_file()
        assert (cleanroom_dir / "app" / "pyproject.toml").is_file()
        assert (cleanroom_dir / "app" / ".venv" / "Scripts" / "pythonw.exe").is_file()
        assert (shortcut_dir / "Poe2BP.lnk").is_file()

        # Wait for the launched Poe2BP Desktop window to complete its own UI self-test and exit
        t_wait_ui = time.monotonic()
        while time.monotonic() - t_wait_ui < 60.0:
            if ui1_path.is_file():
                break
            time.sleep(0.3)
        assert ui1_path.is_file(), "Launched Poe2BP Desktop window did not write self-test report"
        ui1 = json.loads(ui1_path.read_text(encoding="utf-8"))
        assert ui1["ok"] is True, ui1
        _kill_pid_tree(int(rep1.get("child_pid") or 0))

        # Seed user's personal GEMINI_API_KEY & saved builds in %LOCALAPPDATA%/Poe2BP-Test/
        user_cfg_file = cleanroom_dir / "user_config.json"
        saved_builds_file = cleanroom_dir / "saved_builds.json"
        user_cfg_file.write_text(
            json.dumps(
                {
                    "gemini_api_key": "AIzaSyCleanRoomPreservedKey123456789",
                    "gemini_model": "gemini-4-hydrogen",
                    "auto_route_lite": True,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        saved_builds_file.write_text(
            json.dumps(
                [
                    {
                        "id": "b-cleanroom-1",
                        "name": "Build Salva do Amigo (Nv 92 Deadeye)",
                        "pobCode": "eNrtSavedBuildCodeKeepIntact",
                    }
                ],
                indent=2,
            ),
            encoding="utf-8",
        )

        # ---------------- RUN 2: 2nd Launch (~1-2s Fast Startup, No Re-Download) ----------------
        rep2_path = tmp_path / "run2_launcher.json"
        proc2 = subprocess.run(
            [
                str(launcher_exe),
                "--data-dir",
                str(cleanroom_dir),
                "--uv-zip-url",
                f"{base_url}/uv.zip",
                "--app-zip-url",
                f"{base_url}/app.zip",
                "--commits-api-url",
                f"{base_url}/commits/main",
                "--no-shortcut",
                "--report-file",
                str(rep2_path),
                "--app-arg",
                "--headless",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=30.0,
            check=False,
        )
        assert rep2_path.is_file(), f"Run 2 report missing (rc={proc2.returncode})"
        rep2 = json.loads(rep2_path.read_text(encoding="utf-8"))
        if rep2.get("child_pid"):
            spawned_pids.append(int(rep2["child_pid"]))
        print(f"[Launcher Run 2] elapsed_ms={rep2['elapsed_ms']}ms health={rep2['health_url']}")
        assert rep2["ok"] is True, rep2
        assert rep2["bootstrapped"] is False
        assert rep2["updated"] is False
        assert rep2["uv_synced"] is False
        assert rep2["elapsed_ms"] < 3000, f"2nd run took {rep2['elapsed_ms']}ms (expected ~1-2s)"

        with urllib.request.urlopen(rep2["health_url"], timeout=3.0) as hresp:
            hjson = json.loads(hresp.read().decode("utf-8"))
            assert hjson["status"] == "ok"
            assert hjson["has_gemini_api_key"] is True
            assert "AIzaSyCleanRoomPreservedKey" not in json.dumps(hjson)
        _kill_pid_tree(int(rep2.get("child_pid") or 0))
        time.sleep(0.4)

        # ---------------- RUN 3: Simulated New Commit SHA -> Atomic Update Preserving User Data ----------------
        server_state["sha"] = sha_v2
        server_state["app_zip_name"] = "app_v2.zip"
        rep3_path = tmp_path / "run3_launcher.json"

        proc3 = subprocess.run(
            [
                str(launcher_exe),
                "--data-dir",
                str(cleanroom_dir),
                "--uv-zip-url",
                f"{base_url}/uv.zip",
                "--app-zip-url",
                f"{base_url}/app.zip",
                "--commits-api-url",
                f"{base_url}/commits/main",
                "--no-shortcut",
                "--report-file",
                str(rep3_path),
                "--app-arg",
                "--headless",
            ],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=60.0,
            check=False,
        )
        assert rep3_path.is_file(), f"Run 3 report missing (rc={proc3.returncode})"
        rep3 = json.loads(rep3_path.read_text(encoding="utf-8"))
        if rep3.get("child_pid"):
            spawned_pids.append(int(rep3["child_pid"]))
        print(f"[Launcher Run 3 Update] elapsed_ms={rep3['elapsed_ms']}ms sha={rep3['previous_sha'][:7]}->{rep3['current_sha'][:7]}")
        assert rep3["ok"] is True, rep3
        assert rep3["updated"] is True
        assert rep3["previous_sha"] == sha_v1
        assert rep3["current_sha"] == sha_v2
        assert rep3["uv_synced"] is False  # uv.lock unchanged -> fast swap without re-syncing!
        assert (cleanroom_dir / "app" / "UPDATED_COMMIT_MARKER.txt").is_file()

        # Verify GEMINI_API_KEY and saved_builds.json were 100% preserved across atomic app/ swap!
        preserved_cfg = json.loads(user_cfg_file.read_text(encoding="utf-8"))
        preserved_builds = json.loads(saved_builds_file.read_text(encoding="utf-8"))
        assert preserved_cfg["gemini_api_key"] == "AIzaSyCleanRoomPreservedKey123456789"
        assert preserved_builds[0]["name"] == "Build Salva do Amigo (Nv 92 Deadeye)"

        _kill_pid_tree(int(rep3.get("child_pid") or 0))
    finally:
        httpd.shutdown()
        for pid in spawned_pids:
            _kill_pid_tree(pid)
        time.sleep(0.5)
        # Remove junction safely before rmtree so we never touch host ~/.cache/poe2brain/pob2!
        junc = cleanroom_dir / "cache" / "pob2"
        if junc.exists() or junc.is_symlink():
            subprocess.run(["cmd", "/c", "rmdir", str(junc)], capture_output=True, check=False)
        if cleanroom_dir.exists():
            shutil.rmtree(cleanroom_dir, ignore_errors=True)
