"""Находит URL портретов всех скинов (Hero<id>-portrait.png) через API вики."""
import json, os, sys, time, urllib.parse, urllib.request
sys.path.insert(0, os.path.dirname(__file__))
from lua import parse

API = "https://mobile-legends.fandom.com/api.php"
data = parse(open("data/raw/Module_Skin__data.lua", encoding="utf-8").read())
files = sorted({f"File:Hero{key}-portrait.png"
                for h in data.values()
                for part in ("skins", "painted-skins")
                for key in h.get(part, {})})
print("files:", len(files))

def get(**params):
    params["format"] = "json"
    req = urllib.request.Request(API + "?" + urllib.parse.urlencode(params),
                                 headers={"User-Agent": "mlbb-cards-bot/0.1 (fan project)"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)

out = {}
for i in range(0, len(files), 50):
    d = get(action="query", titles="|".join(files[i:i + 50]), prop="imageinfo", iiprop="url|size")
    norm = {n["to"]: n["from"] for n in d["query"].get("normalized", [])}
    for p in d["query"]["pages"].values():
        title = norm.get(p["title"], p["title"])
        ii = p.get("imageinfo")
        out[title] = {"url": ii[0]["url"], "w": ii[0]["width"], "h": ii[0]["height"]} if ii else None
    time.sleep(0.5)
os.makedirs("data/raw", exist_ok=True)
json.dump(out, open("data/raw/images.json", "w", encoding="utf-8"), ensure_ascii=False, indent=0)
print("found:", sum(1 for v in out.values() if v), "missing:", sum(1 for v in out.values() if not v))
