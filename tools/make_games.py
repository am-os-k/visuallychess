"""Build public/games.json: miniatures (short decisive games) with at least one world champion or
other very famous player. Moves and headers only: comments, variations and notes in the sources are
dropped, because the app is about memorising the moves (and annotations belong to their authors,
while the moves of a game are free to use).

Inputs: PGN files (e.g. a player's games from pgnmentor.com, a Lichess study export) and/or an
existing games.json (to re-filter the current set). Duplicates (same moves) are kept once.

    python3 tools/make_games.py [--max-moves 25] [--keep-ids public/games.json] input.pgn|games.json ...

--keep-ids: games already in that file keep their id, so progress saved for them stays attached.
To add or remove a famous player, edit FAMOUS below.
"""
import argparse, io, json, re, sys
import chess, chess.pgn

# (display name, regex on a PGN name). Order = display order isn't needed; the app sorts by surname.
FAMOUS = [
    # unofficial world champions before 1886
    ("Adolf Anderssen", r"Anderssen"), ("Paul Morphy", r"Morphy"),
    # world champions
    ("Wilhelm Steinitz", r"Steinitz"), ("Emanuel Lasker", r"^(Em(anuel|\.)?\s+Lasker|Lasker,?\s*Em)"),
    ("José Raúl Capablanca", r"Capablanca"), ("Alexander Alekhine", r"Alekhine|Aljechin|Alechin"),
    ("Max Euwe", r"Euwe"), ("Mikhail Botvinnik", r"Botvinnik"), ("Vasily Smyslov", r"Smyslov"),
    ("Mikhail Tal", r"(^|\s|,)Tal(,|\s|$)"), ("Tigran Petrosian", r"^(?!.*Levon).*Petrosian(?!.*Levon)"),
    ("Boris Spassky", r"Spassky"), ("Bobby Fischer", r"(Robert|Bobby|R\.)\s+(James\s+)?Fischer|Fischer,\s*(Robert|Bobby|R\b)"),
    ("Anatoly Karpov", r"Anatol[iy]\s+(Yevgenyevich\s+)?Karpov|Karpov,\s*A(n|\b)"),
    ("Garry Kasparov", r"Gar+y\s+(Kimovich\s+)?Kasparov|Kasparov,\s*G"), ("Vladimir Kramnik", r"Kramnik"),
    ("Viswanathan Anand", r"Anand"), ("Magnus Carlsen", r"Carlsen"), ("Ding Liren", r"Ding,?\s*Liren|Liren\s+Ding"),
    ("Gukesh D", r"Gukesh"),
    # FIDE world champions 1993-2006
    ("Alexander Khalifman", r"Khalifman"), ("Ruslan Ponomariov", r"Ponomariov"),
    ("Rustam Kasimdzhanov", r"Kasimdzhanov"), ("Veselin Topalov", r"Topalov"),
    # other very famous players
    ("Mikhail Chigorin", r"Chigorin|Tschigorin"), ("Siegbert Tarrasch", r"Tarrasch"),
    ("Akiba Rubinstein", r"Rubinstein"), ("Aron Nimzowitsch", r"Nimzowitsch|Nimzovich"),
    ("Richard Réti", r"R[ée]ti(\b|$)"), ("Paul Keres", r"Keres"), ("David Bronstein", r"Bronstein"),
    ("Viktor Korchnoi", r"Korchnoi|Kortchnoi"), ("Miguel Najdorf", r"Najdorf"),
    ("Judit Polgar", r"Judit\s+Polgar|Polgar,\s*Judit"),
]
FAMOUS_RE = [(n, re.compile(p, re.I)) for n, p in FAMOUS]

def famous(name):
    for display, rx in FAMOUS_RE:
        if rx.search(name or ""):
            return display
    return None

def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")

def from_pgn(path):
    pgn = io.StringIO(open(path, encoding="utf-8", errors="replace").read())
    while (g := chess.pgn.read_game(pgn)) is not None:
        h = g.headers
        if h.get("FEN") or h.get("Variant", "Standard") not in ("Standard", ""):
            continue
        b = g.board(); moves = []
        for m in g.mainline_moves():
            moves.append(b.san(m)); b.push(m)
        white, black = h.get("White", "?"), h.get("Black", "?")
        title = h.get("ChapterName") or ""
        if white == "?" and " - " in title:
            white, black = [x.strip() for x in title.split(" - ", 1)]
        year = (h.get("Date") or "")[:4]
        event = h.get("Event") or ""
        if "Study" in event or event == "?":
            event = ""
        yield {"white": white, "black": black, "year": year if year.isdigit() else "", "event": event,
               "site": h.get("Site", "") if not h.get("Site", "").startswith("http") else "",
               "result": h.get("Result", "*"), "moves": moves}

def from_json(path):
    for g in json.load(open(path, encoding="utf-8"))["games"]:
        yield {k: g.get(k, "") for k in ("id", "white", "black", "year", "event", "result", "moves")}

def finish(g, max_plies):
    """Check the moves, work out how it ended; None if it isn't a decisive miniature."""
    b = chess.Board(); moves = []
    try:
        for s in g["moves"]:
            moves.append(b.san(b.parse_san(s))); b.push_san(s)
    except ValueError:
        return None
    if not moves or len(moves) > max_plies:
        return None
    if b.is_checkmate():
        g["result"] = "1-0" if b.turn == chess.BLACK else "0-1"; g["ending"] = "mate"
    elif g["result"] in ("1-0", "0-1"):
        g["ending"] = "resign"
    else:
        return None
    g["moves"] = moves
    return g

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("inputs", nargs="+")
    ap.add_argument("--max-moves", type=int, default=25, help="longest game, in moves (default 25)")
    ap.add_argument("--keep-ids", default="public/games.json")
    ap.add_argument("--out", default="public/games.json")
    a = ap.parse_args()
    old_ids = {}
    try:
        for g in json.load(open(a.keep_ids, encoding="utf-8"))["games"]:
            old_ids[" ".join(g["moves"])] = g["id"]
    except (OSError, KeyError, ValueError):
        pass
    out, seen, dropped = [], set(), 0
    for path in a.inputs:
        for g in (from_json(path) if path.endswith(".json") else from_pgn(path)):
            g = finish(g, 2 * a.max_moves)
            if not g:
                continue
            key = " ".join(g["moves"])
            if key in seen:
                continue
            seen.add(key)
            players = [p for p in (famous(g["white"]), famous(g["black"])) if p]
            if not players:
                dropped += 1
                continue
            # famous players get their usual name; others keep the name from the source
            g["white"] = famous(g["white"]) or g["white"]
            g["black"] = famous(g["black"]) or g["black"]
            g["players"] = sorted(set(players))
            g["id"] = old_ids.get(key) or g.get("id") or slug(f"{g['white']} {g['black']} {g['year']}")
            out.append({k: g[k] for k in ("id", "white", "black", "year", "event", "result", "ending", "players", "moves") if g.get(k) is not None})
    out.sort(key=lambda g: (len(g["moves"]), g["id"]))
    json.dump({"version": 2, "games": out}, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} games -> {a.out} ({dropped} without a famous player left out)")
    by = {}
    for g in out:
        for p in g["players"]:
            by[p] = by.get(p, 0) + 1
    for p, n in sorted(by.items(), key=lambda x: -x[1]):
        print(f"  {n:3d}  {p}")

main()
