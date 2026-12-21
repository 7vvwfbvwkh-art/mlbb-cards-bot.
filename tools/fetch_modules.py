"""Скачивает исходники Lua-модулей вики с данными скинов и героев."""
import json, os, urllib.parse, urllib.request

API = "https://mobile-legends.fandom.com/api.php"
OUT = "data/raw"
os.makedirs(OUT, exist_ok=True)

def get(**params):
    params["format"] = "json"
    req = urllib.request.Request(API + "?" + urllib.parse.urlencode(params),
                                 headers={"User-Agent": "mlbb-cards-bot/0.1 (fan project)"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)

for page in ["Module:Skin/data", "Module:Skin", "Module:Hero/data", "Module:Filename"]:
    d = get(action="query", prop="revisions", titles=page, rvprop="content", rvslots="main")
    p = next(iter(d["query"]["pages"].values()))
    text = p["revisions"][0]["slots"]["main"]["*"] if "revisions" in p else ""
    with open(f"{OUT}/{page.replace(':', '_').replace('/', '__')}.lua", "w", encoding="utf-8") as f:
        f.write(text)
    print(page, len(text))
