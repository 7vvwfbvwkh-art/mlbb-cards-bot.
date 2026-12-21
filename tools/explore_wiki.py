"""Разведка структуры вики MLBB (fandom) через MediaWiki API."""
import json, os, urllib.parse, urllib.request

API = "https://mobile-legends.fandom.com/api.php"
OUT = "data/explore"
os.makedirs(OUT, exist_ok=True)

def get(**params):
    params["format"] = "json"
    url = API + "?" + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={"User-Agent": "mlbb-cards-bot/0.1 (fan project)"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)

def save(name, data):
    with open(f"{OUT}/{name}.json", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

def safe(name, **p):
    try:
        save(name, get(**p))
    except Exception as e:
        save(name, {"error": repr(e)})

safe("pages_gusion", action="query", list="allpages", apprefix="Gusion", aplimit=100)
safe("cats_skin", action="query", list="allcategories", acprefix="Skin", aclimit=200, acprop="size")
safe("search_cosmetics", action="query", list="search", srsearch="Gusion skins", srlimit=30)
for page in ["Gusion/Cosmetics", "Gusion/Skins", "Gusion", "Skins", "List of skins", "Skin"]:
    safe("wikitext_" + page.replace("/", "__").replace(" ", "_"),
         action="parse", page=page, prop="wikitext|templates|images", redirects=1)
print(sorted(os.listdir(OUT)))
