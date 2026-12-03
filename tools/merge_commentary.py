"""Merge tools/commentary.json (our own notes) into public/games.json without re-running Stockfish."""
import json
g = json.load(open("public/games.json", encoding="utf-8"))
c = json.load(open("tools/commentary.json", encoding="utf-8"))
ids = {x["id"] for x in g["games"]}
missing = [k for k in c if k not in ids]
assert not missing, missing
for x in g["games"]:
    if x["id"] in c:
        x["intro"] = c[x["id"]].get("intro", "")
        for k, v in c[x["id"]].get("notes", {}).items():
            assert int(k) < len(x["moves"]), (x["id"], k)
            x["notes"][k] = v
json.dump(g, open("public/games.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("merged commentary for", len(c), "games")
