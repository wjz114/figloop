"""Put the pictures of a web page inside the page, so it can be read offline as one file."""

from __future__ import annotations

import base64
import html
import re
import urllib.request
from pathlib import Path
from urllib.parse import unquote, urlparse

IMG = re.compile(r"""(<img\b[^>]*?\bsrc\s*=\s*)(["'])(.*?)\2""", re.I | re.S)
TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
         ".gif": "image/gif", ".svg": "image/svg+xml"}
LIMIT = 25_000_000  # bytes per picture


def _download(url: str) -> tuple[bytes, str]:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; FigLoop)"})
    with urllib.request.urlopen(request, timeout=40) as reply:
        mime = reply.headers.get_content_type()
        if not mime.startswith("image/"):
            raise ValueError(f"不是图片（{mime}）")
        data = reply.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("图片超过 25 MB")
    return data, mime


def embed_images(page: str, folder: Path, remote: bool) -> tuple[str, int, list[str]]:
    """Return (page, number of pictures embedded, problems).

    Pictures next to the page are always embedded: only the page itself is
    copied into the project. Pictures on the web are embedded when `remote`
    is set. A picture that cannot be fetched keeps its link.
    """
    done: dict[str, str | None] = {}
    problems: list[str] = []
    count = 0

    def fetch(src: str) -> str | None:
        scheme = urlparse(src).scheme.lower()
        try:
            if scheme in ("http", "https"):
                if not remote:
                    return None
                data, mime = _download(src)
            elif scheme in ("", "file") and not src.startswith("//"):
                file = folder / unquote(src.split("?")[0].split("#")[0])
                mime = TYPES.get(file.suffix.lower())
                if not mime or not file.is_file():
                    raise ValueError("找不到这个本地图片")
                data = file.read_bytes()
            else:  # data: and the like are already inside
                return None
        except Exception as exc:
            problems.append(f"{src}：{exc}")
            return None
        return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"

    def replace(match):
        nonlocal count
        src = html.unescape(match.group(3)).strip()
        if src not in done:
            done[src] = fetch(src)
        if not done[src]:
            return match.group(0)
        count += 1
        return f"{match.group(1)}{match.group(2)}{done[src]}{match.group(2)}"

    return IMG.sub(replace, page), count, problems
