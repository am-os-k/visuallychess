#!/usr/bin/env python3
"""Find short games that end in mate (or with a forced mate of at most N moves on the board) in the
free player databases of pgnmentor.com, and write a preview page to pick them from.

Three jobs in one run:
  1. Short wins by the players in SCAN (Fischer, Kasparov, Shirov, Judit Polgar, Carlsen):
     at most --max-moves moves, ending in checkmate or with a forced mate in at most --mate-in
     moves for the winner (Stockfish). Nothing else is shown.
  2. The 50 games of Karpov's "Miniatures from the World Champions" (contents in BOOK), matched by
     players and year, with the same rule. Entries that don't pass are only listed with the reason.
  3. The visuallychess Memorisation games (public/games.json on main = the live app) compared with
     the database scores: same / differs from move N / not in these files.

Run from the blind-tactics folder (python-chess and Stockfish are already there):
    .venv/bin/python3 tools/minis_scan.py
Writes overnight/minis/minis-preview.html (opened in your browser), minis-scan.json, minis-report.txt.
Downloads go to minis-data/ (kept, so a second run is quick). Nothing is uploaded anywhere.

Options: --max-moves 20  --mate-in 5  --players Fischer,Kasparov  --no-open  --offline
Moves only: the database scores carry no annotations, and none are added.
"""
import argparse, hashlib, io, json, os, re, shutil, subprocess, sys, time, unicodedata, urllib.request, zipfile
from datetime import datetime

import chess, chess.engine, chess.svg

PGNMENTOR = "https://www.pgnmentor.com/players/{}.zip"
APP_GAMES = "https://raw.githubusercontent.com/am-os-k/visuallychess/main/public/games.json"
FIRST_NUMBER = 45  # the miniature lists use 1-44 already

# (section key, title, pgnmentor file, regex for the player's name in a PGN header)
SCAN = [
    ("fischer", "Bobby Fischer", "Fischer", r"Fischer"),
    ("kasparov", "Garry Kasparov", "Kasparov", r"Kasparov,?\s*G|^Kasparov$|Garry Kasparov"),
    ("shirov", "Alexei Shirov", "Shirov", r"Shirov"),
    ("polgar", "Judit Polgar", "PolgarJ", r"Polgar,?\s*J|Judit"),
    ("carlsen", "Magnus Carlsen", "Carlsen", r"Carlsen"),
]

# Karpov (with Roshal?), "Miniatures from the World Champions": number, title, White, Black, place, years.
# Entries 32 and 43: titles read from a cut-off line of the contents photo.
BOOK = [
    (1, "The Paul Morphy enigma", "Bird", "Morphy", "London", [1858]),
    (2, "A game with an addendum", "Saint-Amant", "Morphy", "Paris", [1858]),
    (3, "Infallible intuition", "Morphy", "Anderssen", "Paris", [1858]),
    (4, "The aim of his life", "Steinitz", "Pillsbury", "New York", [1894]),
    (5, "In the modern key", "Pillsbury", "Tarrasch", "Monte Carlo", [1902]),
    (6, "Calculated reject", "Blackburne", "Ward", "London", [1907]),
    (7, "Aiming for brilliance", "Janowski", "Marshall", "Match", [1912]),
    (8, "In the good old style", "Marshall", "Gladstone", "New York", [1932]),
    (9, "Twice on the same square", "Steinitz", "Mongredien", "London", [1862]),
    (10, "The favourite move of the first chess king", "Steinitz", "Rosenthal", "Baden-Baden", [1870]),
    (11, "Master of the seventh rank", "Steinitz", "Bardeleben", "Hastings", [1895]),
    (12, "The final battle", "Steinitz", "Lasker", "London", [1899]),
    (13, "The central queen", "Lasker", "Mieses", "Paris", [1900]),
    (14, "A miniature match", "Lasker", "Tarrasch", "Berlin", [1916]),
    (15, "A move of genius", "Bernstein", "Capablanca", "Moscow", [1914]),
    (16, "A little bit of history", "Tartakower", "Capablanca", "New York", [1924]),
    (17, "The secret of this book", "Capablanca", "Mikenas", "Buenos Aires", [1939]),
    (18, "How to attack the king", "Alekhine", "Bogoljubow", "Triberg", [1921]),
    (19, "The heroic bishop", "Alekhine", "Sterk", "Budapest", [1921]),
    (20, "A queen sacrifice in a game of two kings", "Alekhine", "Lasker", "Zurich", [1934]),
    (21, "A defeat for the drawing king", "Euwe", "Flohr", "Amsterdam", [1932]),
    (22, "Five World Champions", "Vidmar", "Euwe", "Nottingham", [1936]),
    (23, "An inevitable sacrifice", "Donner", "Euwe", "Paignton", [1951]),
    (24, "A record amongst records", "Botvinnik", "Spielmann", "Moscow", [1935]),
    (25, "The problem of the isolated pawn", "Botvinnik", "Vidmar", "Nottingham", [1936]),
    (26, "Adventures in the Botvinnik Variation", "Denker", "Botvinnik", "Radio match", [1945]),
    (27, "A rare finish", "Smyslov", "Florian", "Moscow v. Budapest", [1949]),
    (28, "Three miniatures in three matches", "Smyslov", "Botvinnik", "Moscow", [1954, 1957, 1958]),
    (29, "A competitive feat", "Smyslov", "Timman", "Moscow", [1981]),
    (30, "Under threat of smothered mate", "Tal", "Smyslov", "Yugoslavia", [1959]),
    (31, "A collection of miniatures", "Toran", "Tal", "Oberhausen", [1961]),
    (32, "Charge of the bishop's pawn", "Tal", "Van der Wiel", "Moscow", [1982]),
    (33, "A drastic finish", "Petrosian", "Pachman", "Bled", [1961]),
    (34, "A strange World Championship cycle", "Petrosian", "Korchnoi", "Curacao", [1962]),
    (35, "A cascade of sacrifices", "Petrosian", "Spassky", "Moscow", [1966]),
    (36, "Only one can triumph", "Spassky", "Bronstein", "Leningrad", [1960]),
    (37, "Triple revenge", "Spassky", "Petrosian", "Moscow", [1969]),
    (38, "His most important miniature", "Spassky", "Petrosian", "Moscow", [1969]),
    (39, "A little gem", "Fischer", "Benko", "USA", [1963, 1964]),
    (40, "Half a century later", "Fischer", "Gligoric", "Havana", [1966]),
    (41, "The turning point", "Spassky", "Fischer", "Reykjavik", [1972]),
    (42, "Ten years before Merano", "Karpov", "Savon", "Moscow", [1971]),
    (43, "Battle with the Dragon", "Karpov", "Korchnoi", "Moscow", [1974]),
    (44, "Three English Openings", "Karpov", "Miles", "Tilburg", [1977]),
    (45, "A compromised position", "Karpov", "Hort", "Bugojno", [1978]),
    (46, "Without leaving my own territory", "Karpov", "Nunn", "Tilburg", [1982]),
    (47, "An opening trilogy", "Karpov", "Portisch", "Lucerne", [1982]),
    (48, "The knight in mid-air", "Karpov", "Geller", "Moscow", [1983]),
    (49, "How to trap the bishop?", "Karpov", "Rogers", "Bath", [1983]),
    (50, "The Italian Game in England", "Chandler", "Karpov", "Bath", [1983]),
]
BOOK_FILES = ["Morphy", "Anderssen", "Steinitz", "Pillsbury", "Blackburne", "Janowski", "Marshall", "Lasker",
              "Capablanca", "Alekhine", "Euwe", "Botvinnik", "Smyslov", "Tal", "Petrosian", "Spassky", "Fischer", "Karpov"]
APP_FILES = ["Reti", "Tartakower", "Chigorin", "Nimzowitsch", "Keres"]
# other spellings in databases (normalised: lower case, letters only)
SPELL = {"bogoljubow": ["bogoljubow", "bogoljubov", "bogoljuboff"], "saintamant": ["saintamant", "stamant"],
         "korchnoi": ["korchnoi", "kortschnoj", "korchnoy"], "gligoric": ["gligoric"], "toran": ["toran"],
         "vanderwiel": ["vanderwiel", "wiel"], "bardeleben": ["bardeleben"], "benko": ["benko"]}

# ------------------------------------------------------------------ names, files, PGN --
def norm(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.replace("ø", "o").replace("ł", "l").replace("ß", "ss").replace("đ", "d").replace("Đ", "D")
    return re.sub(r"[^a-z]", "", s.lower())

def surname(name):
    name = name or ""
    part = name.split(",")[0] if "," in name else (name.split()[-1] if name.split() else "")
    return norm(part)

def has(sn, target):
    """sn: a normalised surname (see surname); target: a surname from BOOK."""
    return any(v in sn for v in SPELL.get(norm(target), [norm(target)]))

def fetch(url, timeout=120):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (pgn download script)"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()

def load_file(key, data_dir, offline):
    pgn_path = os.path.join(data_dir, key + ".pgn")
    if not os.path.exists(pgn_path):
        if offline:
            print(f"  {key}: not downloaded (offline)"); return None
        try:
            raw = fetch(PGNMENTOR.format(key))
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                names = [n for n in z.namelist() if n.lower().endswith(".pgn")]
                data = b"\n\n".join(z.read(n) for n in names)
            with open(pgn_path, "wb") as f:
                f.write(data)
        except Exception as e:
            print(f"  {key}: download failed ({e})"); return None
    raw = open(pgn_path, "rb").read()
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin-1")

HDR = re.compile(r'^\[(\w+)\s+"(.*)"\]\s*$')

def split_games(text):
    heads, moves, in_moves = {}, [], False
    for line in text.splitlines():
        s = line.strip()
        m = HDR.match(s) if s.startswith("[") else None
        if m:
            if in_moves:
                yield heads, " ".join(moves)
                heads, moves, in_moves = {}, [], False
            heads[m.group(1)] = m.group(2)
        elif s:
            in_moves = True
            moves.append(s)
    if heads or moves:
        yield heads, " ".join(moves)

def tokens(movetext):
    t = re.sub(r"\{[^}]*\}", " ", movetext)
    t = re.sub(r";[^\n]*", " ", t)
    while True:
        t2 = re.sub(r"\([^()]*\)", " ", t)
        if t2 == t:
            break
        t = t2
    t = re.sub(r"\$\d+", " ", t)
    t = re.sub(r"\d+\.(\.\.)?", " ", t)
    out = []
    for x in t.split():
        if x in ("1-0", "0-1", "1/2-1/2", "*"):
            continue
        x = x.rstrip("!?")
        if x:
            out.append(x)
    return out

def key_of(toks):
    return " ".join(x.rstrip("+#").replace("0-0-0", "O-O-O").replace("0-0", "O-O") for x in toks)

def year_of(h):
    m = re.match(r"(\d{4})", h.get("Date", ""))
    return int(m.group(1)) if m else None

def kind_of(h):
    e = " ".join(h.get(k, "") for k in ("Event", "Site", "Round")).lower()
    tc = h.get("TimeControl", "")
    if re.search(r"blind", e): return "Blindfold"
    if re.search(r"simul|simultan|exhib|tandem|\bsim\b|\bsimul\b", e): return "Simul"
    if re.search(r"online|internet|titled|banter|\bicc\b|chess\.com|lichess|playchess|chess24|lindores|meltwater|champions chess tour|"
                 r"carlsen inv|chessable masters|airthings|opera euro|goldmoney|ftx|skilling|aimchess|clutch|legends of chess|"
                 r"julius baer|speed ?chess|pro chess league|nations cup|charity cup|esports|play magnus", e): return "Online"
    seg = tc.split(":")[0]
    seg = seg.split("/")[1] if "/" in seg else seg.split("+")[0]
    if seg.isdigit():
        base = int(seg)
        if base < 600: return "Blitz"
        if base < 3600: return "Rapid"
    if re.search(r"blitz|bullet|lightning|armageddon|\bbl\b", e): return "Blitz"
    if re.search(r"rapid|active|quick|amber|\bkoth\b|tie-?break|playoff|\bmatch tb\b", e): return "Rapid"
    if re.search(r"casual|offhand|off-hand|training|friendly|consult|odds|thematic|exhibition|play live", e): return "Casual"
    return "Classical"

VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
def material(board, color):
    return sum(VAL[p.piece_type] for p in board.piece_map().values() if p.color == color)

def b64(board):
    s = ""
    for r in range(7, -1, -1):
        for f in range(8):
            p = board.piece_at(chess.square(f, r)); s += p.symbol() if p else "."
    return s

def idx(sq):
    return (7 - chess.square_rank(sq)) * 8 + chess.square_file(sq)

# ------------------------------------------------------------------ the rule --
class Judge:
    def __init__(self, mate_in, depth):
        self.mate_in, self.depth, self.engine, self.cache, self.checked = mate_in, depth, None, {}, 0
        path = shutil.which("stockfish")
        for p in ("/opt/homebrew/bin/stockfish", "/usr/local/bin/stockfish", "/usr/games/stockfish"):
            if not path and os.path.exists(p):
                path = p
        if path:
            self.engine = chess.engine.SimpleEngine.popen_uci(path)
            try:
                self.engine.configure({"Threads": max(1, (os.cpu_count() or 2) - 1), "Hash": 256})
            except Exception:
                pass
            print(f"Stockfish: {path}")
        else:
            print("!! Stockfish not found (install it with: brew install stockfish). Only mates on the board count.")

    def close(self):
        if self.engine:
            self.engine.quit()

    def mate_for(self, board, winner):
        """Mate in N (moves of the winner) from this position, or None."""
        if not self.engine:
            return None, ""
        k = board.fen()
        if k in self.cache:
            return self.cache[k]
        res = (None, "")
        info = self.engine.analyse(board, chess.engine.Limit(depth=self.depth, time=2.0))
        m = info["score"].pov(winner).mate()
        if m is not None and 0 < m <= self.mate_in:
            res = (m, board.variation_san(info.get("pv", [])[: 2 * m]))
        self.checked += 1
        if self.checked % 25 == 0:
            print(f"    {self.checked} final positions checked with Stockfish", flush=True)
        self.cache[k] = res
        return res

def replay(toks, fen=None):
    b = chess.Board(fen) if fen else chess.Board()
    san, boards, lm = [], [b64(b)], []
    for t in toks:
        m = b.parse_san(t)
        san.append(b.san(m)); b.push(m); boards.append(b64(b)); lm.append([idx(m.from_square), idx(m.to_square)])
    return b, san, boards, lm

def winner_of(h):
    return {"1-0": chess.WHITE, "0-1": chess.BLACK}.get(h.get("Result"))

def judge_game(g, judge, max_moves):
    """None if it fails the rule, else a dict with the finish."""
    h, toks = g["h"], g["t"]
    w = winner_of(h)
    if w is None:
        return None, "draw or no result"
    if (len(toks) + 1) // 2 > max_moves:
        return None, f"{(len(toks) + 1) // 2} moves"
    if h.get("Variant", "Standard").lower() not in ("standard", "", "normal"):
        return None, "variant"
    try:
        b, san, boards, lm = replay(toks, h.get("FEN"))
    except Exception as e:
        return None, "bad move list"
    if b.is_checkmate():
        if b.turn == w:
            return None, "the loser gave mate?"
        return dict(b=b, san=san, boards=boards, lm=lm, ending="mate", mateIn=0, pv="", mk=idx(b.king(b.turn))), ""
    if b.is_game_over():
        return None, "game over without mate"
    m, pv = judge.mate_for(b, w)
    if m:
        return dict(b=b, san=san, boards=boards, lm=lm, ending="mate-in", mateIn=m, pv=pv, mk=None), ""
    return None, "no mate in %d" % judge.mate_in

def sacrifice(toks, h, w):
    """Most material (pawns) the winner was down after his own moves, and a queen-sacrifice flag."""
    b = chess.Board(h["FEN"]) if h.get("FEN") else chess.Board()
    lo, q0, oq0 = 0, len(b.pieces(chess.QUEEN, w)), len(b.pieces(chess.QUEEN, not w))
    for t in toks:
        b.push_san(t)
        if b.turn != w:   # the winner just moved
            lo = min(lo, material(b, w) - material(b, not w))
    lo = min(lo, material(b, w) - material(b, not w))
    qs = len(b.pieces(chess.QUEEN, w)) < q0 and len(b.pieces(chess.QUEEN, not w)) >= oq0
    return -lo, qs

# ------------------------------------------------------------------ output --
def pgn_text(h, san):
    keys = ["Event", "Site", "Date", "Round", "White", "Black", "Result", "WhiteElo", "BlackElo", "FEN", "SetUp"]
    out = "".join(f'[{k} "{h[k]}"]\n' for k in keys if h.get(k))
    mv = []
    start_black = bool(h.get("FEN")) and h["FEN"].split()[1] == "b"
    for i, s in enumerate(san):
        j = i + (1 if start_black else 0)
        if j % 2 == 0:
            mv.append(f"{j // 2 + 1}.{s}")
        elif i == 0:
            mv.append(f"{j // 2 + 1}...{s}")
        else:
            mv.append(s)
    return out + "\n" + " ".join(mv) + " " + h.get("Result", "*") + "\n"

def nice(name):
    if "," in name:
        last, first = name.split(",", 1)
        return (first.strip() + " " + last.strip()).strip()
    return name

APP_KEYS = set()

def item(g, r, sec, extra_note=""):
    h = g["h"]
    w = winner_of(h)
    sac, qs = sacrifice(g["t"], h, w)
    kind = kind_of(h)
    tags = [kind] + (["Already in Memorisation"] if key_of(g["t"]) in APP_KEYS else [])
    if qs: tags.append("Queen sacrifice")
    elif sac >= 3: tags.append(f"Gave up {sac} points")
    elo = h.get("BlackElo" if w == chess.WHITE else "WhiteElo", "")
    if elo and elo not in ("0", "?", "-"): tags.append(f"Opponent {elo}")
    total = (len(r["san"]) + 1) // 2
    ev = ", ".join(x for x in (h.get("Event", ""), h.get("Site", "")) if x and x != "?")
    rnd = h.get("Round", "")
    note = (extra_note + " " if extra_note else "") + (f"Round {rnd}." if rnd and rnd not in ("?", "-") else "")
    gid = re.sub(r"[^a-z0-9]+", "-", f"{surname(h.get('White'))}-{surname(h.get('Black'))}-{year_of(h) or ''}") + \
        "-" + hashlib.sha1(key_of(g["t"]).encode()).hexdigest()[:5]
    return dict(id=gid, sec=sec, w=nice(h.get("White", "?")), b=nice(h.get("Black", "?")), year=str(year_of(h) or "?"),
                event=ev or "?", res=h.get("Result"), ending=r["ending"], mateIn=r["mateIn"], pv=r["pv"], kind=kind,
                tags=tags, sac=sac, qs=qs, note=note.strip(), san=r["san"], fen=r["boards"], lm=r["lm"], mk=r["mk"],
                total=total, pgn=pgn_text(h, r["san"]), src=g["src"], startFen=h.get("FEN", ""))

# ------------------------------------------------------------------ main --
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--max-moves", type=int, default=20)
    ap.add_argument("--mate-in", type=int, default=5)
    ap.add_argument("--depth", type=int, default=18, help="Stockfish depth for the mate check (max 2 s a position)")
    ap.add_argument("--players", default=",".join(s[2] for s in SCAN), help="pgnmentor names, e.g. Fischer,Carlsen")
    ap.add_argument("--data", default="minis-data")
    ap.add_argument("--out", default=os.path.join("overnight", "minis"))
    ap.add_argument("--app-games", default=APP_GAMES, help="URL or file of the app's games.json")
    ap.add_argument("--book-max-moves", type=int, default=0, help="move limit for the Karpov book games (default: --max-moves)")
    ap.add_argument("--no-book", action="store_true")
    ap.add_argument("--only-book", action="store_true", help="skip the player scans (quick)")
    ap.add_argument("--no-open", action="store_true")
    ap.add_argument("--offline", action="store_true", help="use only files already in --data")
    a = ap.parse_args()
    a.book_max_moves = a.book_max_moves or a.max_moves
    t0 = time.time()
    os.makedirs(a.data, exist_ok=True); os.makedirs(a.out, exist_ok=True)
    scan = [] if a.only_book else [s for s in SCAN if s[2].lower() in [p.strip().lower() for p in a.players.split(",")]]
    files = []
    for f in [s[2] for s in scan] + ([] if a.no_book else BOOK_FILES) + APP_FILES:
        if f not in files:
            files.append(f)

    print(f"Reading {len(files)} pgnmentor files into {a.data}/ (downloads only the missing ones)")
    db, by_file, seen = [], {}, set()
    for f in files:
        text = load_file(f, a.data, a.offline)
        if text is None:
            continue
        n = 0
        for h, mt in split_games(text):
            g = dict(h=h, t=tokens(mt), src=f, ws=surname(h.get("White")), bs=surname(h.get("Black")))
            by_file.setdefault(f, []).append(g); n += 1
            k = (key_of(g["t"]), h.get("Result"), g["ws"], g["bs"])
            if k not in seen:
                seen.add(k); db.append(g)
        print(f"  {f}: {n} games")
    print(f"{len(db)} different games in all ({time.time() - t0:.0f} s)\n")

    try:
        raw = open(a.app_games, "rb").read() if os.path.exists(a.app_games) else fetch(a.app_games, 30)
        app = json.loads(raw.decode("utf-8"))["games"]
    except Exception as e:
        app = []
        print(f"Could not read the app's games ({e})")
    APP_KEYS.update(key_of(x["moves"]) for x in app)

    judge = Judge(a.mate_in, a.depth)
    games, shown_keys, report = [], set(), []
    book_missing, sections = [], []

    # 2. Karpov's book first (its games are not repeated in the player sections)
    if not a.no_book:
        sections.append(dict(key="book", title="Karpov: Miniatures from the World Champions"))
        print("Karpov book:")
        for bn, title, wn, bn2, place, years in BOOK:
            def pair(g, ys):
                h = g["h"]; y = year_of(h)
                if y is None or y not in ys: return False
                return (has(g["ws"], wn) and has(g["bs"], bn2)) or (has(g["ws"], bn2) and has(g["bs"], wn))
            found = [g for g in db if pair(g, years)]
            if not found:
                found = [g for g in db if pair(g, [y + d for y in years for d in (-1, 1)])]
            passed, why_not = [], []
            for g in found:
                r, why = judge_game(g, judge, a.book_max_moves)
                if r:
                    passed.append((g, r))
                else:
                    why_not.append(why)
            decisive = [g for g in found if winner_of(g["h"]) is not None]
            dlen = sorted((len(g["t"]) + 1) // 2 for g in decisive)
            label = f"{bn}. {title} ({wn}-{bn2}, {place} {'/'.join(map(str, years))})"
            if passed:
                for g, r in sorted(passed, key=lambda x: len(x[0]["t"])):
                    k = key_of(g["t"])
                    if k in shown_keys: continue
                    shown_keys.add(k)
                    games.append(item(g, r, "book", f"Book game {bn}: “{title}”."))
                print(f"  {label}: {len(found)} found, {len(passed)} shown")
            else:
                if not found:
                    cat, reason = "missing", "not in these database files"
                elif not decisive:
                    cat, reason = "draws", f"{len(found)} game{'s' if len(found) > 1 else ''} found, all draws"
                elif dlen[0] > a.book_max_moves:
                    cat, reason = "long", f"{len(found)} found; shortest decisive game {dlen[0]} moves"
                else:
                    short = ", ".join(str(x) for x in dlen if x <= a.book_max_moves)
                    cat, reason = "nomate", f"{len(found)} found; decisive games of {short} moves, no mate in {a.mate_in} at the end"
                book_missing.append(dict(n=bn, title=title, players=f"{wn}-{bn2}, {place} {'/'.join(map(str, years))}", reason=reason, cat=cat))
                print(f"  {label}: {reason}")
        print()

    # 1. Short wins by the players in SCAN
    for key, title, fkey, rx in scan:
        print(f"{title}: checking…", flush=True)
        prx = re.compile(rx, re.I)
        cands, shown = 0, []
        for g in by_file.get(fkey, []):
            h = g["h"]; w = winner_of(h)
            if w is None or (len(g["t"]) + 1) // 2 > a.max_moves or not g["t"]:
                continue
            if not prx.search(h.get("White" if w == chess.WHITE else "Black", "")):
                continue
            k = key_of(g["t"])
            if k in shown_keys:
                continue
            cands += 1
            r, _ = judge_game(g, judge, a.max_moves)
            if r:
                shown_keys.add(k)
                shown.append(item(g, r, key))
        rank = {"Classical": 0, "Rapid": 1, "Casual": 2, "Simul": 3, "Blindfold": 3, "Blitz": 4, "Online": 5}
        shown.sort(key=lambda x: (rank.get(x["kind"], 9), -(x["sac"] + (6 if x["qs"] else 0)), x["ending"] != "mate", x["total"]))
        games += shown
        sections.append(dict(key=key, title=title))
        kinds = {}
        for x in shown: kinds[x["kind"]] = kinds.get(x["kind"], 0) + 1
        line = f"{title}: {len(shown)} shown of {cands} short wins"
        if shown:
            line += f" ({sum(1 for x in shown if x['ending'] == 'mate')} mate on the board; " + \
                    ", ".join(f"{v} {k.lower()}" for k, v in sorted(kinds.items(), key=lambda kv: rank.get(kv[0], 9))) + ")"
        print(line); report.append(line)
    judge.close()

    # 3. The app's games against the database
    app_check = []
    if app and not a.only_book:
        print("\nMemorisation games against the database:")
        index = {}
        for g in db:
            index.setdefault(key_of(g["t"][:10]), []).append(g)
        for ag in app:
            name = f"{ag['white']} vs {ag['black']}, {ag['year']}"
            k = key_of(ag["moves"])
            pref = index.get(key_of(ag["moves"][:10]), [])
            same = [g for g in pref if key_of(g["t"]) == k]
            sn = [norm(x.split()[-1]) for x in (ag["white"], ag["black"]) if x.split()]
            ym = re.search(r"\d{4}", str(ag.get("year", "")))
            ay = int(ym.group(0)) if ym else None
            named = [g for g in db if len(sn) == 2 and sn[0] and sn[1] and sn[0] in g["ws"] and sn[1] in g["bs"]
                     and (ay is None or year_of(g["h"]) is None or abs(year_of(g["h"]) - ay) <= 2)]
            known = [x for x in sn if x not in ("nn", "")]
            def shares_name(g):
                return bool(known) and all(x in g["ws"] or x in g["bs"] for x in known)
            if same:
                g0 = next((g for g in same if shares_name(g)), same[0])
                h = g0["h"]
                who = f"{nice(h.get('White', ''))} vs {nice(h.get('Black', ''))}, {h.get('Event', '')} {year_of(h) or ''} ({g0['src']})"
                st, det = "same", (who if shares_name(g0) else "same moves, listed as " + who)
            else:
                near = [g for g in pref if shares_name(g)]
                ids = set(map(id, near))
                near += [g for g in named if id(g) not in ids]
                best, bi = None, -1
                for g in near:
                    i = 0
                    while i < min(len(g["t"]), len(ag["moves"])) and key_of(g["t"][i:i + 1]) == key_of(ag["moves"][i:i + 1]):
                        i += 1
                    if i > bi: best, bi = g, i
                if best is not None and bi >= 10:
                    h = best["h"]
                    mv = f"{bi // 2 + 1}{'.' if bi % 2 == 0 else '...'}"
                    app_mv = ag["moves"][bi] if bi < len(ag["moves"]) else "(end)"
                    db_mv = best["t"][bi] if bi < len(best["t"]) else "(end)"
                    st = "differs"
                    det = (f"from move {mv}: app {app_mv}, database {db_mv} — {nice(h.get('White', ''))} vs "
                           f"{nice(h.get('Black', ''))}, {h.get('Event', '')} {year_of(h) or ''}, {(len(best['t']) + 1) // 2} moves ({best['src']})")
                else:
                    st, det = "missing", "not in these database files" + \
                        (f" (the files have {len(named)} other game{'s' if len(named) > 1 else ''} of this pair around that year)" if named else "")
            app_check.append(dict(name=name, status=st, detail=det))
            print(f"  {st:8s} {name}: {det}")

    # numbering and output
    order = [s["key"] for s in sections]
    games.sort(key=lambda x: order.index(x["sec"]))   # stable: keeps the order inside each section
    for i, x in enumerate(games):
        x["n"] = FIRST_NUMBER + i
    for s in sections:
        s["count"] = sum(1 for x in games if x["sec"] == s["key"])
    stamp = datetime.now().strftime("%Y-%m-%d %H:%M")
    data = dict(games=games, sections=sections, bookMissing=book_missing, appCheck=app_check, stamp=stamp,
                maxMoves=a.max_moves, bookMaxMoves=a.book_max_moves, mateIn=a.mate_in)
    out_json = os.path.join(a.out, "minis-scan.json")
    with open(out_json, "w", encoding="utf-8") as f:
        json.dump(dict(data, games=[{k: v for k, v in x.items() if k not in ("fen", "lm", "mk")} for x in games]), f, ensure_ascii=False, indent=1)
    defs = "".join(chess.svg.PIECES[k] for k in chess.svg.PIECES)
    html = TEMPLATE.replace("/*DATA*/null", json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")).replace("<!--PIECES-->", defs)
    out_html = os.path.join(a.out, "minis-preview.html")
    with open(out_html, "w", encoding="utf-8") as f:
        f.write(html)
    lines = [f"visuallychess miniature scan {stamp}: up to {a.max_moves} moves, mate or mate in {a.mate_in} or less" +
             (" (Karpov book only)" if a.only_book else ""), ""]
    for s in sections:
        lines.append(f"{s['title']}: {s['count']} shown")
    lines += [""] + report
    if book_missing:
        lines += ["", f"Karpov book entries not shown: {len(book_missing)} of {len(BOOK)}"]
        lines += [f"  {m['n']}. {m['title']} ({m['players']}): {m['reason']}" for m in book_missing]
    if app_check:
        lines += ["", "Memorisation games vs database: " + ", ".join(f"{sum(1 for c in app_check if c['status'] == s)} {s}" for s in ("same", "differs", "missing"))]
        lines += [f"  {c['status']:8s} {c['name']}: {c['detail']}" for c in app_check if c["status"] != "same"]
    with open(os.path.join(a.out, "minis-report.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    short = [lines[0]]
    if not a.no_book:
        short.append(f"Karpov book (up to {a.book_max_moves} moves): {sum(1 for x in games if x['sec'] == 'book')} shown; {len(book_missing)} of {len(BOOK)} entries without a game that passes:")
        for cat, label in (("missing", "not in the files"), ("draws", "only draws"), ("long", f"longer than {a.book_max_moves} moves"), ("nomate", f"short, but no mate in {a.mate_in}")):
            ms = [m for m in book_missing if m["cat"] == cat]
            if ms:
                short.append(f"  {label}: {len(ms)} ({', '.join(str(m['n']) for m in ms)})")
        for m in book_missing:
            if m["cat"] == "nomate":
                short.append(f"    {m['n']}. {m['players']}: {m['reason']}")
    short += report
    if app_check:
        short += [l for l in lines if l.startswith("Memorisation games vs")]
        short += [f"  {c['status']}: {c['name']}: {c['detail']}" for c in app_check if c["status"] != "same"]
    print("\n" + "=" * 30 + " copy from here " + "=" * 30)
    print("\n".join(short))
    print("=" * 30 + " to here " + "=" * 37)
    print(f"\nPreview: {os.path.abspath(out_html)}  ({time.time() - t0:.0f} s)")
    print("Paste the lines between the two marks back to Claude. The preview opens in your browser.")
    if not a.no_open and sys.platform == "darwin":
        subprocess.call(["open", out_html])

TEMPLATE = r"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Database miniatures</title>
<style>
:root{color-scheme:light dark;--bg:light-dark(#ffffff,#16100b);--ink:light-dark(#1f1711,#f2e9de);--mut:light-dark(#6d5d50,#b8a796);--line:light-dark(#e9e0d5,#35281e);--card:light-dark(#faf6f1,#1f1710);--wood:light-dark(#4a2e1c,#2b1b10);--wink:#f6ecdf;--wmut:#d7c3ad;--ls:#ecd6b3;--ds:#b07f55;--red:light-dark(#c8102e,#ff5a6e);--hl:rgba(255,206,40,.5)}
*{box-sizing:border-box;min-width:0}
html,body{margin:0}
body{background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;overflow-x:clip}
h1,h2,h3{font-family:Georgia,"Iowan Old Style",serif;letter-spacing:-.01em;line-height:1.1;margin:0}
.band{padding-block:clamp(20px,3vw,36px);padding-left:max(4vw,16px);padding-right:max(4vw,16px)}
.wrap{max-width:1240px;margin:0 auto}
header h1{font-size:clamp(30px,4vw,44px)}
header p{margin:8px 0 0;color:var(--mut);max-width:70ch}
.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:16px}
.chip{font:600 15px/1 system-ui,sans-serif;min-height:42px;padding:0 15px;border-radius:21px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.chip[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.chip:focus-visible,.ctl:focus-visible,.g:focus-visible,.star:focus-visible,.mv:focus-visible{outline:3px solid var(--red);outline-offset:2px}
.picks{margin-left:auto;display:flex;gap:10px;align-items:center;flex-wrap:wrap;color:var(--mut);font-size:15px}
.picks b{color:var(--ink)}
#copybox{width:100%;min-height:140px;margin-top:10px;font:13px/1.4 ui-monospace,monospace}
main.wrap{display:grid;grid-template-columns:minmax(0,1fr);gap:28px;padding-top:0}
@media(min-width:900px){main.wrap{grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);align-items:start}.panel{position:sticky;top:12px}}
.panel{background:var(--wood);color:var(--wink);border-radius:14px;padding:clamp(14px,2vw,22px);display:grid;gap:14px}
.board{width:100%;max-width:560px;margin:0 auto;aspect-ratio:1;display:block;border-radius:4px;box-shadow:0 0 0 6px #2a190e,0 10px 24px rgba(0,0,0,.35)}
.ctls{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;align-items:center}
.ctl{min-width:52px;min-height:44px;border-radius:10px;border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.08);color:var(--wink);font:600 15px/1 system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 12px}
.ctl:hover{background:rgba(255,255,255,.16)}
.ctl svg{width:18px;height:18px;fill:currentColor}
.ply{min-width:9.5em;text-align:center;font-variant-numeric:tabular-nums;color:var(--wmut);font-size:15px}
.info h2{font-size:clamp(22px,2.4vw,30px)}
.meta{color:var(--wmut);margin-top:6px}
.why{margin:8px 0 0}
.note{margin:6px 0 0;color:var(--wmut);font-size:15px}
.pv{margin:6px 0 0;font-size:15px}
.pv button{background:none;border:1px solid rgba(255,255,255,.3);color:var(--wink);border-radius:8px;padding:3px 10px;font:600 14px system-ui,sans-serif;cursor:pointer}
.moves{display:grid;grid-template-columns:2.4em minmax(0,1fr) minmax(0,1fr);gap:2px 6px;background:rgba(0,0,0,.18);border-radius:10px;padding:10px 12px;max-height:260px;overflow:auto;font-variant-numeric:tabular-nums}
.moves .no{color:var(--wmut);text-align:right;padding:4px 0}
.mv{border:0;background:none;color:var(--wink);font:600 16px/1.2 system-ui,sans-serif;text-align:left;padding:4px 6px;border-radius:6px;cursor:pointer;white-space:nowrap}
.mv:hover{background:rgba(255,255,255,.1)}
.mv.on{background:var(--wink);color:var(--wood)}
.mv.mt{color:#ff8a98}
.mv.mt.on{color:#a00d24}
.list{display:grid;gap:26px}
.list h3{font-size:22px;margin:0 0 10px}
#ls h3{margin-top:26px}
#ls h3:first-child{margin-top:0}
.list h3 small{font:400 16px system-ui,sans-serif;color:var(--mut)}
.cards{display:grid;gap:8px}
.row{display:grid;grid-template-columns:minmax(0,1fr) 48px;align-items:stretch;border:1px solid var(--line);border-radius:12px;background:var(--card)}
.row.on{border-color:var(--ink);box-shadow:inset 4px 0 0 var(--ink)}
.g{display:grid;grid-template-columns:2.4em minmax(0,1fr) auto;gap:2px 10px;align-items:baseline;text-align:left;border:0;background:none;color:var(--ink);font:inherit;padding:11px 4px 11px 14px;cursor:pointer;border-radius:12px}
.g .n{font:700 17px Georgia,serif;color:var(--mut)}
.g .p{font-weight:700;font-size:16px}
.g .d{grid-column:2/4;color:var(--mut);font-size:14px}
.g .len{font-variant-numeric:tabular-nums;white-space:nowrap;font-size:14px;color:var(--mut)}
.tag{display:inline-block;font-size:12px;font-weight:700;padding:1px 8px;border-radius:9px;margin-left:6px;vertical-align:1px;background:color-mix(in srgb,var(--red) 14%,transparent);color:var(--red)}
.tag.in{background:color-mix(in srgb,var(--mut) 16%,transparent);color:var(--mut)}
.star{border:0;background:none;cursor:pointer;color:var(--mut);display:flex;align-items:center;justify-content:center;border-radius:12px}
.star svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8}
.star[aria-pressed=true]{color:var(--red)}
.star[aria-pressed=true] svg{fill:currentColor}
.empty{color:var(--mut);padding:8px 0}
.near{border-top:1px solid var(--line);padding-top:10px}
.near ul{margin:10px 0 0;padding-left:1.2em}
.near li{margin:0 0 6px}
.st-same{color:light-dark(#2e7d32,#7bd88a);font-weight:700}
.st-differs{color:var(--red);font-weight:700}
.st-missing{color:var(--mut);font-weight:700}
.foot{color:var(--mut);font-size:14px}
@media(max-width:600px){.ply{flex-basis:100%;order:-1}.g{grid-template-columns:2.2em minmax(0,1fr)}.g .len,.g .d{grid-column:2}}
</style>
</head>
<body>
<header class="band"><div class="wrap">
  <h1>Database miniatures</h1>
  <p id="intro"></p>
  <div class="bar" role="group" aria-label="Filter games">
    <button class="chip" data-f="all" aria-pressed="true">All</button>
    <button class="chip" data-f="mate" aria-pressed="false">Mate on the board</button>
    <button class="chip" data-f="classical" aria-pressed="false">Classical only</button>
    <button class="chip" data-f="sac" aria-pressed="false">With a sacrifice</button>
    <button class="chip" data-f="star" aria-pressed="false">Starred</button>
    <div class="picks"><span id="pk">No games starred yet.</span><button class="chip" id="copy" hidden>Copy picks</button></div>
  </div>
  <textarea id="copybox" hidden readonly></textarea>
</div></header>
<main class="wrap band">
  <section class="panel" aria-label="Game viewer">
    <svg class="board" id="bd" viewBox="0 0 360 360" role="img" aria-label="Chess board"><defs><!--PIECES--></defs><g id="sq"></g><g id="pc"></g></svg>
    <div class="ctls">
      <button class="ctl" id="b-start" aria-label="Start"><svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg></button>
      <button class="ctl" id="b-prev" aria-label="Back one move"><svg viewBox="0 0 24 24"><path d="M17 5v14L6 12z"/></svg></button>
      <span class="ply" id="ply" aria-live="polite"></span>
      <button class="ctl" id="b-next" aria-label="Forward one move"><svg viewBox="0 0 24 24"><path d="M7 5v14l11-7z"/></svg></button>
      <button class="ctl" id="b-end" aria-label="End"><svg viewBox="0 0 24 24"><path d="M4 5v14l11-7zM16 5h2v14h-2z"/></svg></button>
      <button class="ctl" id="b-flip" aria-label="Flip board">Flip</button>
    </div>
    <div class="info">
      <h2 id="ti"></h2>
      <div class="meta" id="me"></div>
      <p class="why" id="wy"></p>
      <p class="note" id="nt"></p>
      <p class="pv" id="pv"></p>
    </div>
    <div class="moves" id="mv" aria-label="Moves"></div>
  </section>
  <section class="list" aria-label="Games">
    <div id="ls"></div>
    <div class="near" id="bookmiss"></div>
    <div class="near" id="appcheck"></div>
    <p class="foot" id="foot"></p>
  </section>
</main>
<script>
{
const D=/*DATA*/null, G=D.games;
const NAME={K:"white-king",Q:"white-queen",R:"white-rook",B:"white-bishop",N:"white-knight",P:"white-pawn",k:"black-king",q:"black-queen",r:"black-rook",b:"black-bishop",n:"black-knight",p:"black-pawn"};
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
$("intro").textContent=`Short wins from the free pgnmentor.com databases, scanned on your Mac on ${D.stamp}: at most ${D.maxMoves} moves${D.bookMaxMoves!==D.maxMoves?` (Karpov's book: ${D.bookMaxMoves})`:""}, ending in checkmate or with a forced mate in ${D.mateIn} or less on the board (Stockfish). Games end where they ended; no moves are added. Star the ones you like, then Copy picks: it copies the numbers and the moves.`;
$("foot").textContent="Event types (classical, rapid, blitz, simul, online) are read from the event names, so a few may be wrong. Sorted per player: classical first, then by how much material the winner gave up.";
let cur=G[0],ply=cur?cur.san.length:0,flip=false,filter="all",picks=[],pvOpen=false;
try{picks=JSON.parse(localStorage.getItem("minis-scan-picks")||"[]").filter(id=>G.some(g=>g.id===id))}catch(e){picks=[]}
const save=()=>{try{localStorage.setItem("minis-scan-picks",JSON.stringify(picks))}catch(e){}};
const xy=i=>{let r=Math.floor(i/8),f=i%8;if(flip){r=7-r;f=7-f}return[f*45,r*45]};
function drawBoard(){
  if(!cur)return;
  let s="";
  for(let i=0;i<64;i++){const[x,y]=xy(i),r=Math.floor(i/8),f=i%8;s+=`<rect x="${x}" y="${y}" width="45" height="45" fill="${(r+f)%2?"var(--ds)":"var(--ls)"}"/>`}
  if(ply>0){for(const i of cur.lm[ply-1]){const[x,y]=xy(i);s+=`<rect x="${x}" y="${y}" width="45" height="45" fill="var(--hl)"/>`}}
  if(cur.mk!=null&&ply===cur.san.length){const[x,y]=xy(cur.mk);s+=`<rect x="${x+2}" y="${y+2}" width="41" height="41" rx="6" fill="none" stroke="#d0102c" stroke-width="4"/>`}
  for(let k=0;k<8;k++){
    const file="abcdefgh"[flip?7-k:k],rank=flip?k+1:8-k;
    s+=`<text x="${k*45+42}" y="357" font-size="9.5" text-anchor="end" font-family="system-ui,sans-serif" font-weight="700" fill="${k%2?"var(--ls)":"var(--ds)"}">${file}</text>`;
    s+=`<text x="2.5" y="${k*45+11}" font-size="9.5" font-family="system-ui,sans-serif" font-weight="700" fill="${k%2?"var(--ls)":"var(--ds)"}">${rank}</text>`;
  }
  $("sq").innerHTML=s;
  const b=cur.fen[ply];let p="";
  for(let i=0;i<64;i++){const c=b[i];if(c!=="."){const[x,y]=xy(i);p+=`<use href="#${NAME[c]}" transform="translate(${x} ${y})"/>`}}
  $("pc").innerHTML=p;
  $("ply").textContent=ply===0?"Start position":`Move ${Math.ceil(ply/2)}${ply%2?"":"..."} of ${cur.total}`;
  document.querySelectorAll(".mv").forEach(m=>m.classList.toggle("on",+m.dataset.p===ply));
  const on=document.querySelector(".mv.on");if(on){const box=$("mv"),t=on.offsetTop-box.offsetTop;if(t<box.scrollTop||t>box.scrollTop+box.clientHeight-30)box.scrollTop=t-box.clientHeight/2}
}
const side=g=>g.res==="1-0"?"White":"Black", other=g=>g.res==="1-0"?"Black":"White";
function drawInfo(){
  if(!cur)return;
  $("ti").textContent=`${cur.n}. ${cur.w} vs ${cur.b}`;
  $("me").textContent=`${cur.event}, ${cur.year}. ${cur.res}, `+(cur.ending==="mate"?`mate on move ${cur.total}.`:`${cur.total} moves; ${side(cur)} has mate in ${cur.mateIn} on the board.`);
  $("wy").textContent=cur.tags.join(" · ");
  $("nt").textContent=(cur.note?cur.note+" ":"")+`From ${cur.src}.pgn (pgnmentor.com).`;
  $("pv").innerHTML=cur.pv?(pvOpen?`Stockfish: ${esc(cur.pv)} <button id="pvb">Hide</button>`:`<button id="pvb">Show Stockfish's mate</button>`):"";
  let h="";
  for(let i=0;i<cur.san.length;i+=2){
    h+=`<span class="no">${i/2+1}.</span>`;
    for(const j of [i,i+1]){if(j<cur.san.length){const m=cur.san[j];h+=`<button class="mv${m.endsWith("#")?" mt":""}" data-p="${j+1}">${esc(m)}</button>`}else h+="<span></span>"}
  }
  $("mv").innerHTML=h;
}
function show(g){cur=g;flip=g.res==="0-1";ply=g.san.length;pvOpen=false;drawInfo();drawBoard();drawList();try{history.replaceState(null,"","#"+g.id)}catch(e){}}
function drawList(){
  const ok=g=>filter==="all"||(filter==="mate"&&g.ending==="mate")||(filter==="classical"&&g.kind==="Classical")||(filter==="sac"&&(g.qs||g.sac>=3))||(filter==="star"&&picks.includes(g.id));
  let h="";
  for(const sec of D.sections){
    const gs=G.filter(g=>g.sec===sec.key&&ok(g));
    h+=`<h3>${esc(sec.title)} <small>${gs.length}${gs.length!==sec.count?" of "+sec.count:""}</small></h3>`;
    if(!gs.length){h+=`<p class="empty">${sec.count?"None with this filter.":"No games pass the rule."}</p>`;continue}
    h+=`<div class="cards">`;
    for(const g of gs){
      const st=picks.includes(g.id);
      h+=`<div class="row${g===cur?" on":""}"><button class="g" data-id="${esc(g.id)}"><span class="n">${g.n}</span><span class="p">${esc(g.w)} vs ${esc(g.b)}</span><span class="len">${g.total} moves<span class="tag${g.ending==="mate"?"":" in"}">${g.ending==="mate"?side(g)+" mates":"Mate in "+g.mateIn}</span></span><span class="d">${esc(g.event)}, ${esc(g.year)} · ${esc(g.tags.join(" · "))}</span></button><button class="star" data-id="${esc(g.id)}" aria-pressed="${st}" aria-label="Star game ${g.n}"><svg viewBox="0 0 24 24"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9l-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/></svg></button></div>`;
    }
    h+="</div>";
  }
  $("ls").innerHTML=h;
  const sel=G.filter(g=>picks.includes(g.id));
  $("pk").innerHTML=sel.length?`Starred: <b>${sel.map(g=>g.n).join(", ")}</b>`:"No games starred yet.";
  $("copy").hidden=!sel.length;
}
if(D.bookMissing.length)$("bookmiss").innerHTML=`<h3>Karpov's book: not shown <small>${D.bookMissing.length}</small></h3><ul>`+D.bookMissing.map(m=>`<li>${m.n}. ${esc(m.title)} (${esc(m.players)}): ${esc(m.reason)}</li>`).join("")+"</ul>";
if(D.appCheck.length)$("appcheck").innerHTML=`<h3>Memorisation games vs the database</h3><ul>`+D.appCheck.map(c=>`<li><span class="st-${c.status}">${c.status==="same"?"Same":c.status==="differs"?"Differs":"Not found"}</span> ${esc(c.name)}: ${esc(c.detail)}</li>`).join("")+"</ul>";
const step=d=>{if(!cur)return;ply=Math.max(0,Math.min(cur.san.length,ply+d));drawBoard()};
$("b-start").onclick=()=>{ply=0;drawBoard()};
$("b-end").onclick=()=>{if(cur){ply=cur.san.length;drawBoard()}};
$("b-prev").onclick=()=>step(-1);
$("b-next").onclick=()=>step(1);
$("b-flip").onclick=()=>{flip=!flip;drawBoard()};
$("mv").onclick=e=>{const b=e.target.closest(".mv");if(b){ply=+b.dataset.p;drawBoard()}};
$("pv").onclick=e=>{if(e.target.id==="pvb"){pvOpen=!pvOpen;drawInfo();drawBoard()}};
$("ls").onclick=e=>{
  const s=e.target.closest(".star");
  if(s){const id=s.dataset.id;picks=picks.includes(id)?picks.filter(x=>x!==id):[...picks,id];save();drawList();return}
  const b=e.target.closest(".g");
  if(b){const g=G.find(x=>x.id===b.dataset.id);if(g){show(g);if(window.innerWidth<900)document.querySelector(".panel").scrollIntoView({behavior:"smooth",block:"start"})}}
};
document.querySelectorAll(".chip[data-f]").forEach(c=>c.onclick=()=>{filter=c.dataset.f;document.querySelectorAll(".chip[data-f]").forEach(x=>x.setAttribute("aria-pressed",x===c));drawList()});
$("copy").onclick=()=>{
  const sel=G.filter(g=>picks.includes(g.id));
  const t="Database miniatures I like: "+sel.map(g=>`${g.n} (${g.w} vs ${g.b}, ${g.year})`).join(", ")+"\n\n"+sel.map(g=>g.pgn).join("\n");
  const box=$("copybox");
  const fallback=()=>{box.hidden=false;box.value=t;box.focus();box.select();$("copy").textContent="Select all and copy below"};
  if(navigator.clipboard&&window.isSecureContext)navigator.clipboard.writeText(t).then(()=>{$("copy").textContent="Copied";box.hidden=true},fallback).finally(()=>setTimeout(()=>{$("copy").textContent="Copy picks"},2500));
  else fallback();
};
document.addEventListener("keydown",e=>{if(e.target.closest("input,textarea"))return;if(e.key==="ArrowLeft"){step(-1);e.preventDefault()}if(e.key==="ArrowRight"){step(1);e.preventDefault()}});
const h0=G.find(x=>"#"+x.id===location.hash);
if(cur)show(h0||cur);else{$("ti").textContent="No games passed the rule";drawList()}
}
</script>
</body>
</html>
"""

if __name__ == "__main__":
    main()
