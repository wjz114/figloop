"""Render an HTML or SVG figure to a PNG preview with the Chrome or Edge
already installed on the machine. No extra dependency.

The preview is what thumbnails, note crops and agents (which can read PNG
files) look at. If no browser is found the version still works; it just has
no preview.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def find_browser() -> str | None:
    """FIGBOARD_BROWSER wins, then the usual install locations."""
    override = os.environ.get("FIGBOARD_BROWSER")
    if override:
        return override
    if sys.platform == "win32":
        roots = [os.environ.get(k) for k in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
        tails = [r"Google\Chrome\Application\chrome.exe", r"Microsoft\Edge\Application\msedge.exe"]
        candidates = [os.path.join(root, tail) for tail in tails for root in roots if root]
    elif sys.platform == "darwin":
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
    else:
        candidates = []
    for path in candidates:
        if os.path.isfile(path):
            return path
    for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge", "chrome", "msedge"):
        found = shutil.which(name)
        if found:
            return found
    return None


def _run(browser: str, work: Path, *options, timeout: int) -> bytes:
    """Start the browser without a window, with a throwaway profile. Returns what it printed."""
    # Chrome cannot set up its own sandbox inside the one Codex runs commands in, and then does nothing.
    # There, and only there, it goes without: Codex's sandbox still holds it.
    inside = any(os.environ.get(k) for k in ("CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED"))
    command = [
        browser,
        *(["--no-sandbox"] if inside else []),
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        f"--user-data-dir={work / 'profile'}",
        "--virtual-time-budget=5000",
        *options,
    ]
    return subprocess.run(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout, check=False).stdout


def page_dom(src: Path, timeout: int = 90) -> str | None:
    """Open a local page, let its scripts run, and return the resulting HTML."""
    browser = find_browser()
    if not browser:
        return None
    work = Path(tempfile.mkdtemp(prefix="figboard-"))
    try:
        return _run(browser, work, "--dump-dom", Path(src).resolve().as_uri(), timeout=timeout).decode("utf-8", "replace")
    except (OSError, subprocess.TimeoutExpired):
        return None
    finally:
        shutil.rmtree(work, ignore_errors=True)


def screenshot(src: Path, out: Path, size, scale: float | None = None, timeout: int = 90) -> bool:
    """Screenshot `src` at its natural `size` (CSS px). Returns True on success."""
    browser = find_browser()
    if not browser:
        return False
    width, height = max(1, round(size[0])), max(1, round(size[1]))
    if scale is None:  # aim for a preview about 3000 px wide
        scale = min(3.0, max(1.0, round(3000 / width * 2) / 2))
    work = Path(tempfile.mkdtemp(prefix="figboard-"))
    shot = work / "shot.png"
    try:
        _run(browser, work, f"--force-device-scale-factor={scale}", f"--window-size={width},{height}",
             f"--screenshot={shot}", Path(src).resolve().as_uri(), timeout=timeout)
        if shot.is_file() and shot.stat().st_size > 0:
            shutil.copyfile(shot, out)
            return True
        return False
    except (OSError, subprocess.TimeoutExpired):
        return False
    finally:
        shutil.rmtree(work, ignore_errors=True)


def print_pdf(src: Path, out: Path, timeout: int = 90) -> bool:
    """Print a local page to a PDF. The paper size comes from the page's own `@page` rule."""
    browser = find_browser()
    if not browser:
        return False
    work = Path(tempfile.mkdtemp(prefix="figboard-"))
    made = work / "page.pdf"
    try:
        _run(browser, work, "--no-pdf-header-footer", f"--print-to-pdf={made}", Path(src).resolve().as_uri(), timeout=timeout)
        if made.is_file() and made.stat().st_size > 0:
            shutil.copyfile(made, out)
            return True
        return False
    except (OSError, subprocess.TimeoutExpired):
        return False
    finally:
        shutil.rmtree(work, ignore_errors=True)
