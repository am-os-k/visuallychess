"""Build public/openings.json (SAN move string -> [ECO, name]) from lichess-org/chess-openings (CC0).
Run from the app folder: python3 tools/make_openings.py"""
import csv, io, json, re, urllib.request
d = {}
for f in "abcde":
    url = f"https://raw.githubusercontent.com/lichess-org/chess-openings/master/{f}.tsv"
    text = urllib.request.urlopen(url).read().decode()
    for r in csv.DictReader(io.StringIO(text), delimiter="\t"):
        moves = [m for m in r["pgn"].split() if not re.match(r"^\d+\.+$", m)]
        d[" ".join(moves)] = [r["eco"], r["name"]]
json.dump(d, open("public/openings.json", "w"), separators=(",", ":"), ensure_ascii=False)
print(len(d), "opening lines")
