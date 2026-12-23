#!/usr/bin/env python3
"""
CodePlus — автообновление снимка репозиториев (data.js).

Источники (в порядке приоритета):
  1. Курируемый манифест repos.json — ручные репозитории с категориями и
     русскими пометками (приоритет при дублях).
  2. Все публичные репозитории владельца (mine_owner) — подхватываются сами.
  3. Авто-дискавери: поисковые запросы GitHub API из секции "discovery"
     в repos.json (topic:/language: + порог звёзд, сортировка по звёздам).
     Цель — target_total (по умолчанию 1000) уникальных репозиториев.

Для курируемых делается точный GET /repos/{owner}/{repo} (полные данные),
для авто-дискавери данные берутся из выдачи Search API (1 запрос = до 100
репозиториев, поля лицензии добираются в браузере при открытии карточки).
Если прежний снимок уже содержал репозиторий — недостающие поля (лицензия,
размер и т.д.) наследуются из него.

Запуск локально:  python scripts/update_repos.py     (токен — GH_TOKEN/GITHUB_TOKEN)
В GitHub Actions токен подхватывается из GITHUB_TOKEN автоматически.
Только стандартная библиотека, зависимостей нет.
"""
import json
import os
import sys
import time
from datetime import datetime, timezone
import urllib.error
import urllib.parse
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


def api_get(path, retries=3, pace=0.0):
    """GET JSON; возвращает None при недоступности после ретраев."""
    url = path if path.startswith("http") else API + path
    for attempt in range(retries + 1):
        if pace:
            time.sleep(pace)
        req = urllib.request.Request(url, headers=HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.load(resp)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code in (403, 429) and attempt < retries:
                wait = int(e.headers.get("Retry-After", "20"))
                print(f"  rate-limit {e.code} на {url}, пауза {wait}s", flush=True)
                time.sleep(min(wait, 90))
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


def slim(d, category, note, is_mine, old=None):
    lic = d.get("license") or {}
    old = old or {}
    topics = d.get("topics") or old.get("topics") or []
    return {
        "name": d.get("name") or old.get("name"),
        "full_name": d.get("full_name") or old.get("full_name"),
        "description": d.get("description", old.get("description")),
        "html_url": d.get("html_url") or old.get("html_url"),
        "clone_url": d.get("clone_url") or old.get("clone_url"),
        "homepage": d.get("homepage", old.get("homepage")),
        "language": d.get("language", old.get("language")),
        "topics": topics[:8],
        "stargazers_count": d.get("stargazers_count", old.get("stargazers_count", 0)),
        "forks_count": d.get("forks_count", old.get("forks_count", 0)),
        "watchers_count": d.get("watchers_count", old.get("watchers_count", 0)),
        "open_issues_count": d.get("open_issues_count", old.get("open_issues_count", 0)),
        "size": d.get("size", old.get("size", 0)) or 0,
        "license": ({"key": lic.get("key"), "name": lic.get("name")} if lic else old.get("license")),
        "default_branch": d.get("default_branch", old.get("default_branch")),
        "created_at": d.get("created_at", old.get("created_at")),
        "pushed_at": d.get("pushed_at", old.get("pushed_at")),
        "updated_at": d.get("updated_at", old.get("updated_at")),
        "archived": bool(d.get("archived", old.get("archived", False))),
        "fork": bool(d.get("fork", old.get("fork", False))),
        "owner_avatar": (d.get("owner") or {}).get("avatar_url") or old.get("owner_avatar"),
        "owner_login": (d.get("owner") or {}).get("login") or old.get("owner_login"),
        "category": category,
        "note": note,
        "is_mine": bool(is_mine),
    }


def discovery_search(query_spec, exclude, taken):
    """Одна страница выдачи за запрос; возвращает список slim-объектов."""
    category = query_spec["category"]
    limit = int(query_spec.get("limit", 50))
    collected = []
    page = 1
    while len(collected) < limit and page <= 10:  # Search API: максимум 1000 результатов на запрос
        qs = urllib.parse.urlencode({
            "q": query_spec["query"],
            "sort": "stars",
            "order": "desc",
            "per_page": 100,
            "page": page,
        })
        # Search API: 30 запросов/мин с токеном — держим паузу между страницами
        data = api_get(f"/search/repositories?{qs}", pace=2.2 if page > 1 or collected else 0.0)
        if not data or not data.get("items"):
            break
        for item in data["items"]:
            full = item.get("full_name", "")
            key = full.lower()
            if not full or key in exclude or key in taken:
                continue
            taken.add(key)
            collected.append((full, item))
            if len(collected) >= limit:
                break
        page += 1
    print(f"  [{category}] {query_spec['query']!r}: +{len(collected)}")
    return collected


def main():
    manifest = json.load(open(MANIFEST, encoding="utf-8"))
    old = load_old_snapshot()
    mine_owner = manifest.get("mine_owner", "")
    exclude = {x.lower() for x in manifest.get("exclude_repos", [])}
    discovery = manifest.get("discovery") or {}
    target_total = int(discovery.get("target_total", 1000))

    entries = {}  # full_name.lower() -> dict(full_name, category, note, is_mine)

    # 1) Курируемые
    for r in manifest.get("repos", []):
        entries[r["full_name"].lower()] = {
            "full_name": r["full_name"],
            "category": r.get("category", "Инструменты"),
            "note": r.get("note", ""),
            "is_mine": r["full_name"].split("/")[0].lower() == mine_owner.lower(),
        }

    # 2) Все публичные репозитории владельца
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

    # Точные данные по курируемым (+все мои), недостающие — прошлый снимок
    out = []
    taken = set()
    for key in sorted(entries):
        e = entries[key]
        d = api_get(f"/repos/{e['full_name']}")
        if d and d.get("full_name"):
            out.append(slim(d, e["category"], e["note"], e["is_mine"], old.get(e["full_name"])))
            taken.add(key)
            taken.add(d["full_name"].lower())  # canonical после редиректов (facebook/react -> react/react)
        elif e["full_name"] in old:
            out.append(old[e["full_name"]])
            taken.add(key)
            print(f"  оставлен прошлый снимок: {e['full_name']}")
        else:
            print(f"  пропущен (нет данных): {e['full_name']}", file=sys.stderr)

    # 3) Авто-дискавери: запросы идут по кругу по категориям (1-й запрос каждой
    # категории, 2-й, ...), чтобы ни одна категория не осталась пустой.
    curated_keys = {r["full_name"].lower() for r in out}
    if discovery.get("queries"):
        per_cat_idx = {}
        indexed = []
        for spec in discovery["queries"]:
            idx = per_cat_idx.get(spec["category"], 0)
            per_cat_idx[spec["category"]] = idx + 1
            indexed.append((idx, spec))
        indexed.sort(key=lambda t: t[0])  # стабильно: внутри раунда — порядок манифеста
        print(f"авто-дискавери: цель {target_total}, сейчас {len(out)}")
        for _, spec in indexed:
            found = discovery_search(spec, exclude, taken)
            for full, item in found:
                out.append(slim(item, spec["category"], "", full.split("/")[0].lower() == mine_owner.lower(), old.get(full)))

    # Страховка от дублей по canonical-имени (редиректы/org-переезды): первый побеждает (курируемые раньше)
    seen = set()
    unique_out = []
    for r in out:
        k = (r.get("full_name") or "").lower()
        if k and k not in seen:
            seen.add(k)
            unique_out.append(r)
    out = unique_out

    # Обрезка до target_total: курируемые не трогаем; режем самую большую
    # категорию по самым низким звёздам — баланс категорий не ломается.
    while len(out) > target_total:
        from collections import Counter
        counts = Counter(r["category"] for r in out)
        biggest = counts.most_common(1)[0][0]
        candidates = [r for r in out if r["category"] == biggest and r["full_name"].lower() not in curated_keys]
        if not candidates:
            break
        weakest = min(candidates, key=lambda r: r.get("stargazers_count") or 0)
        out.remove(weakest)

    # Страховка от просадки: если в этот раз API/дискавери дали меньше, чем в
    # прошлом снимке (лимиты, сбои сети) — добираем недостающие из старого
    # снимка, чтобы каталог никогда не уменьшался из-за транзиентных ошибок.
    floor_count = min(target_total, len(old))
    if len(out) < floor_count:
        have = {r["full_name"].lower() for r in out}
        for r in sorted(old.values(), key=lambda x: -(x.get("stargazers_count") or 0)):
            if len(out) >= floor_count:
                break
            k = (r.get("full_name") or "").lower()
            if k and k not in have:
                out.append(r)
                have.add(k)

    out.sort(key=lambda r: -(r.get("stargazers_count") or 0))
    stamp = datetime.now(timezone.utc).isoformat()
    js = ("window.CODEPLUS_SNAPSHOT_AT = " + json.dumps(stamp) + ";\n"
          "window.CODEPLUS_FALLBACK = " + json.dumps(out, ensure_ascii=False, indent=1) + ";\n")
    with open(OUT_JS, "w", encoding="utf-8") as f:
        f.write(js)
    from collections import Counter
    cats = Counter(r["category"] for r in out)
    print(f"data.js: {len(out)} репозиториев | по категориям: {dict(cats)}")


if __name__ == "__main__":
    main()
