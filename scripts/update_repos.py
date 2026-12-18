#!/usr/bin/env python3
"""
CodePlus — автообновление снимка репозиториев (data.js).

Что делает:
  1. Читает манифест repos.json (курированный список + категории + пометки).
  2. Дозапрашивает все публичные репозитории владельца (mine_owner) —
     новые проекты подхватываются автоматически, без правок кода.
  3. Для каждого репозитория тянет свежие stars/forks/language/topics/license
     с GitHub REST API и пересобирает data.js.
  4. Если API недоступен / rate-limit — оставляет прошлый снимок для этого репо.

Запуск локально:  python scripts/update_repos.py
В GitHub Actions токен подхватывается из GITHUB_TOKEN автоматически.
Только стандартная библиотека, зависимостей нет.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MANIFEST = os.path.join(ROOT, "repos.json")
OUT_JS = os.path.join(ROOT, "data.js")
API = "https://api.github.com"
TOKEN = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN") or ""

HEADERS = {
    "Accept": "application/vnd.github+json",
    "User-Agent": "codeplus-autoupdate",
    "X-GitHub-Api-Version": "2022-11-28",
}
if TOKEN:
    HEADERS["Authorization"] = f"Bearer {TOKEN}"


def api_get(path, retries=2):
    """GET JSON; возвращает None при недоступности после ретраев."""
    url = path if path.startswith("http") else API + path
    for attempt in range(retries + 1):
        req = urllib.request.Request(url, headers=HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (403, 429) and attempt < retries:
                wait = int(e.headers.get("Retry-After", "20"))
                print(f"  rate-limit {e.code} на {url}, пауза {wait}s", flush=True)
                time.sleep(min(wait, 60))
                continue
            print(f"  HTTP {e.code} на {url}", file=sys.stderr)
            return None
        except Exception as e:  # сеть и прочие ошибки — мягкий фолбэк
            if attempt < retries:
                time.sleep(3 * (attempt + 1))
                continue
            print(f"  ошибка сети на {url}: {e}", file=sys.stderr)
            return None
    return None


def load_old_snapshot():
    old = {}
    if os.path.exists(OUT_JS):
        try:
            text = open(OUT_JS, encoding="utf-8").read()
            start, end = text.index("["), text.rindex("]") + 1
            for repo in json.loads(text[start:end]):
                old[repo["full_name"]] = repo
        except Exception as e:
            print(f"старый снимок не распарсился ({e}), продолжаю без него")
    return old


def slim(d, category, note, is_mine):
    lic = d.get("license") or {}
    return {
        "name": d.get("name"),
        "full_name": d.get("full_name"),
        "description": d.get("description"),
        "html_url": d.get("html_url"),
        "clone_url": d.get("clone_url"),
        "homepage": d.get("homepage"),
        "language": d.get("language"),
        "topics": d.get("topics") or [],
        "stargazers_count": d.get("stargazers_count", 0),
        "forks_count": d.get("forks_count", 0),
        "watchers_count": d.get("watchers_count", 0),
        "open_issues_count": d.get("open_issues_count", 0),
        "size": d.get("size", 0),
        "license": {"key": lic.get("key"), "name": lic.get("name")} if lic else None,
        "default_branch": d.get("default_branch"),
        "created_at": d.get("created_at"),
        "pushed_at": d.get("pushed_at"),
        "updated_at": d.get("updated_at"),
        "archived": bool(d.get("archived")),
        "fork": bool(d.get("fork")),
        "owner_avatar": (d.get("owner") or {}).get("avatar_url"),
        "owner_login": (d.get("owner") or {}).get("login"),
        "category": category,
        "note": note,
        "is_mine": bool(is_mine),
    }


def main():
    manifest = json.load(open(MANIFEST, encoding="utf-8"))
    old = load_old_snapshot()
    mine_owner = manifest.get("mine_owner", "")
    exclude = {x.lower() for x in manifest.get("exclude_repos", [])}

    entries = {}  # full_name.lower() -> dict(full_name, category, note, is_mine)
    for r in manifest.get("repos", []):
        entries[r["full_name"].lower()] = {
            "full_name": r["full_name"],
            "category": r.get("category", "Инструменты"),
            "note": r.get("note", ""),
            "is_mine": r["full_name"].split("/")[0].lower() == mine_owner.lower(),
        }

    # Автоподбор репозиториев владельца: всё публичное, кроме исключённых.
    if mine_owner:
        mine = api_get(f"/users/{mine_owner}/repos?per_page=100&type=owner&sort=pushed")
        if mine:
            for d in mine:
                full = d.get("full_name", "")
                key = full.lower()
                if not full or key in exclude:
                    continue
                if key not in entries:
                    cat = manifest.get("mine_categories", {}).get(full, manifest.get("mine_default_category", "Инструменты"))
                    note = manifest.get("mine_notes", {}).get(full, (old.get(full) or {}).get("note", ""))
                    entries[key] = {"full_name": full, "category": cat, "note": note, "is_mine": True}
                else:
                    entries[key]["is_mine"] = True
                    if not entries[key]["note"]:
                        entries[key]["note"] = (old.get(full) or {}).get("note", "")

    out, fresh, stale = [], 0, 0
    for key in sorted(entries):
        e = entries[key]
        d = api_get(f"/repos/{e['full_name']}")
        if d and d.get("full_name"):
            out.append(slim(d, e["category"], e["note"], e["is_mine"]))
            fresh += 1
        elif e["full_name"] in old:
            out.append(old[e["full_name"]])
            stale += 1
            print(f"  оставлен прошлый снимок: {e['full_name']}")
        else:
            print(f"  пропущен (нет данных): {e['full_name']}", file=sys.stderr)

    out.sort(key=lambda r: -(r.get("stargazers_count") or 0))
    js = "window.CODEPLUS_FALLBACK = " + json.dumps(out, ensure_ascii=False, indent=1) + ";\n"
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write(js)
    print(f"data.js: {len(out)} репозиториев ({fresh} свежих, {stale} из прошлого снимка)")


if __name__ == "__main__":
    main()
