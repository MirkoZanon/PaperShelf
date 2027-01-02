"""Who is online, and what is being written right now.

A group's data lives in one file per member (see sharing.py). That file is complete, so it is also large: reading and writing
it for every few words made working together slow. This module adds a small second gist per person, "PaperShelf online", with one
short file per computer:

    {"papershelf_live": 1, "user": "alice", "tag": "1a2b3c4d", "name": "Alice", "at": 1780000000, "on": true,
     "where": {"sid": group, "did": document, "a": [character the cursor is after]},
     "rtc": {"win": window, "pk": public key, "sig": {"bob~5e6f7a8b": "encrypted for bob"}},
     "rev": {group: number},                       it changes when Alice's complete copy of the group has something new of hers
     "docs": {group: {document: {log: {"from": n, "ops": [...]}}}}}     what she wrote in the last moments

The others look at it every second or two while they work with her (an unchanged file costs nothing: GitHub answers 304), and get
the complete copy only when "rev" says there is something in it. The complete copy stays the only record: whatever is missed here
arrives with it. Nothing is written or read while no PaperShelf window is visible.

Those who have the same document open also try to open a direct line between their two windows (static/direct.js): then each letter goes
straight from one to the other, and GitHub only has to keep the record. "rtc" is what the two windows need to find each other; the
network addresses in it are encrypted, so that only the person they are for can read them.

The address of the small gist travels in the group ("live" in the state). A reader is in no list of the group: they tell its
creator with a comment, as those who join do. GitHub says who owns a gist, so nobody can appear online as somebody else.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor

import sharing
import vault

DESCRIPTION = "PaperShelf online (managed by the PaperShelf app – who is online and the latest edits)"
FRESH = 300            # seconds after which somebody who says nothing is no longer online
HEARTBEAT = 110
DIRECT_EVERY = 15      # seconds between two writes of the small file when everybody who is in the document gets the words directly
LATE = 6               # seconds after which words that have not reached the others yet are late, and the window says so
MAX_TAIL = 250_000     # characters of recent edits in the small file; what is longer travels with the complete copy
TAG_RE = re.compile(r"^[a-z0-9]{3,12}$")
FILE_RE = re.compile(r"^live-([a-z0-9]{3,12})\.json$")
KEY_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})~[a-z0-9]{3,12}$")
B64_RE = re.compile(r"^[A-Za-z0-9+/]+={0,2}$")
log = logging.getLogger("papershelf")


def clean_rtc(x):
    """What a window needs to be reached directly by the others (see static/direct.js), checked, or None."""
    if not isinstance(x, dict) or not re.match(r"^[a-z0-9]{4,20}$", str(x.get("win") or "")):
        return None
    pk = x.get("pk")
    if not isinstance(pk, str) or len(pk) > 200 or not B64_RE.match(pk):
        return None
    sig = x.get("sig") if isinstance(x.get("sig"), dict) else {}
    ok = {k: v for k, v in list(sig.items())[:40] if KEY_RE.match(str(k)) and isinstance(v, str) and len(v) <= 12_000 and B64_RE.match(v)}
    return {"win": x["win"], "pk": pk, "sig": dict(list(ok.items())[:8])}


def clean(raw, user: str, tag: str, keys=None, born=()):
    """A file read from somebody's small gist, checked (never trust it blindly), or None. What belongs to an encrypted group is in
    "sealed" and is opened with the keys of this computer {group: key}; `born`: groups in which nothing else is accepted."""
    try:
        d = json.loads(raw)
    except (TypeError, ValueError, RecursionError):
        return None
    if not isinstance(d, dict) or d.get("papershelf_live") != 1 or d.get("tag") != tag:
        return None
    for part in ("where", "docs"):
        if isinstance(d.get(part), dict) and part == "where" and d[part].get("sid") in born:
            d["where"] = None
        elif isinstance(d.get(part), dict) and part == "docs":
            d["docs"] = {k: v for k, v in d["docs"].items() if k not in born}
    for sid, box in list((d.get("sealed") if isinstance(d.get("sealed"), dict) else {}).items())[:20]:
        if sid not in (keys or {}):
            continue
        try:
            x = vault.unseal(keys[sid], box, vault.live_ctx(sid, user, tag))
        except vault.VaultError:
            continue
        if not isinstance(x, dict):
            continue
        d["name"] = x.get("name") or d.get("name")
        if isinstance(x.get("where"), dict) and x["where"].get("sid") == sid:
            d["where"], d["rtc"] = x["where"], x.get("rtc")
        if isinstance(x.get("docs"), dict):
            d["docs"] = {**(d["docs"] if isinstance(d.get("docs"), dict) else {}), sid: x["docs"]}
    at = d.get("at")
    out = {"user": user, "tag": tag, "name": " ".join(str(d.get("name") or "").split())[:60], "on": d.get("on") is True,
           "at": at if isinstance(at, (int, float)) and not isinstance(at, bool) and 0 <= at < 1e11 else 0, "where": None, "rtc": None, "rev": {}, "docs": {}}
    w = d.get("where")
    if isinstance(w, dict) and sharing.ID_RE.match(str(w.get("sid") or "")) and re.match(r"^[a-f0-9]{8,32}$", str(w.get("did") or "")):
        a = w.get("a")
        out["where"] = {"sid": w["sid"], "did": w["did"], "a": [a[0], a[1]] if sharing._id_ok(a) else None, "t": str(w.get("t") or "")[:30]}
        out["rtc"] = clean_rtc(d.get("rtc"))
    for sid, r in list((d.get("rev") if isinstance(d.get("rev"), dict) else {}).items())[:300]:
        if sharing.ID_RE.match(str(sid)) and isinstance(r, int):
            out["rev"][sid] = r
    for sid, docs in list((d.get("docs") if isinstance(d.get("docs"), dict) else {}).items())[:20]:
        if not (sharing.ID_RE.match(str(sid)) and isinstance(docs, dict)):
            continue
        for did, x in list(docs.items())[:20]:
            t = x.get(f"{user}~{tag}") if isinstance(x, dict) else None       # only their own log of that computer
            if isinstance(t, dict) and isinstance(t.get("from"), int) and t["from"] >= 0 and isinstance(t.get("ops"), list) and t["ops"]:
                out["docs"].setdefault(sid, {})[str(did)] = {"from": t["from"], "ops": t["ops"][:2000]}
    return out


class Live:
    """hooks: identity(), groups(), save_gist(user, gid), get_gist(user), tell(group, user, gid), tail(sid, {(did, log): from}), apply(sid, did, log, from, ops), kick(sid)"""

    def __init__(self, hooks, stop: threading.Event):
        self.h, self.stop = hooks, stop
        self.lock = threading.RLock()
        self.wake, self.look = threading.Event(), threading.Event()
        self.ui = {}                       # window -> what it shows
        self.seen_ui = 0.0                 # when a window was last visible
        self.recs = {}                     # (user, tag) -> what they said last
        self.raw, self.rev_seen, self.todo = {}, {}, set()
        self.v, self.g = {}, {}            # group -> how many times something changed (anything / other than documents)
        self.edited, self.cur, self.sent, self.pub = {}, {}, {}, {}      # my logs: (sid, did, log) -> numbers of operations
        self.rev, self.rev_sent = {}, {}
        self.last, self.last_on, self.last_where, self.last_rtc, self.last_write, self.hold = None, False, None, None, -1e9, 0.0
        self.cache, self.cache_t = None, -1e9
        self.polled = {}
        self.mine = None                   # (user, tag) of this computer
        self.waiting, self.took = {}, {}   # my log -> since when something in it waits to be sent; group -> (how long the last words took, when)
        self.calls, self.bad, self.why = {}, None, ""      # the requests to GitHub going on now; since when none gets an answer, and the reason
        self.reads = 0.0                   # seconds of the last looks at the others
        self.since = {}                    # (group, document) -> since when somebody else is in it

    # ------------------------------------------------------------- what the windows tell
    def ping(self, win, vis, sid=None, did=None, a=None, at="", rtc=None, direct=()):
        with self.lock:
            old = self.ui.get(win)
            self.ui[win] = {"t": time.monotonic(), "vis": bool(vis), "sid": sid, "did": did, "a": a, "at": at, "rtc": rtc, "direct": set(direct)}
            if vis:
                self.seen_ui = time.monotonic()
            if len(self.ui) > 30:
                self.ui = {k: v for k, v in self.ui.items() if time.monotonic() - v["t"] < 300}
        if not old or old["vis"] != bool(vis) or old["did"] != did or self._new_rtc(old["rtc"], rtc):
            self.wake.set()
            if vis:
                self.look.set()

    def visible(self) -> bool:
        return time.monotonic() - self.seen_ui < 25

    def here(self):
        """The document open in a visible window, or None."""
        with self.lock:
            c = [w for w in self.ui.values() if w["vis"] and w["sid"] and w["did"] and time.monotonic() - w["t"] < 25]
        return max(c, key=lambda w: (w["at"] or "", w["t"])) if c else None        # of two windows, the one whose cursor moved last

    @staticmethod
    def _new_rtc(old, new) -> bool:
        """Is there something in `new` that the others have not seen yet? (What only disappears can wait.)"""
        if not new:
            return False
        return not old or old["pk"] != new["pk"] or any(old["sig"].get(k) != v for k, v in new["sig"].items())

    # ------------------------------------------------------------- what the app tells
    def bump(self, sid, other=False):
        with self.lock:
            self.v[sid] = self.v.get(sid, 0) + 1
            if other:
                self.g[sid] = self.g.get(sid, 0) + 1

    def forget(self):
        """Groups, people or the account changed: look at them again."""
        self.cache = None

    def wrote(self, sid, did, key, frm, n):
        """I wrote in a document: operations frm..n of my log."""
        with self.lock:
            k = (sid, did, key)
            if k not in self.edited:
                self.edited[k] = min(frm, self.pub.get(k, (frm, frm))[0])
            self.cur[k] = n
            self.waiting.setdefault(k, time.monotonic())
        self.wake.set()

    def published(self, sid, lens, news=True):
        """My complete copy is on GitHub with these lengths of my logs {(did, log): n}. What it held the time before stays in the
        small file, for those who have not read the new copy yet."""
        with self.lock:
            for (did, key), n in lens.items():
                k = (sid, did, key)
                before = self.pub.get(k, (0, self.edited.get(k, n)))[1]
                self.pub[k] = (before, n)
                if k in self.waiting:
                    if n >= self.cur.get(k, n):
                        self.waiting.pop(k)
                    else:
                        self.waiting[k] = time.monotonic()
                if k in self.edited:
                    if before >= self.cur.get(k, n):
                        self.edited.pop(k)
                    else:
                        self.edited[k] = max(self.edited[k], min(before, n))
            if news:
                self.rev[sid] = int(time.time() * 1000)
        self.wake.set()

    # ------------------------------------------------------------- the groups
    def groups(self):
        if self.cache is None or time.monotonic() - self.cache_t > 60:
            self.cache = self.h.groups()
            self.cache_t = time.monotonic()
        return self.cache

    def _fresh(self, r) -> bool:
        return r["on"] and sharing.github_time() - r["at"] < FRESH

    def online(self, sid) -> list:
        """The others who are online in this group: [{id, name, reader, did, a, k, t}]."""
        g = next((x for x in self.groups() if x["sid"] == sid), None)
        if not g:
            return []
        out = {}
        with self.lock:
            recs = list(self.recs.values())
        for r in recs:
            u = r["user"]
            if u == g["me"] or u not in g["live"] or not self._fresh(r):
                continue
            w = r["where"] if r["where"] and r["where"]["sid"] == sid else None
            if u in out and (out[u]["did"] or not w):
                continue
            out[u] = {"id": u, "name": g["names"].get(u) or r["name"] or u, "reader": u not in g["members"], "k": f"{u}~{r['tag']}",
                      "did": w["did"] if w else "", "a": w["a"] if w else None, "t": w["t"] if w else ""}
        return sorted(out.values(), key=lambda x: (x["reader"], x["name"].lower()))

    def peers(self, sid, did) -> list:
        """Every computer that has this document open now, my other ones too: [{k, name, reader, rtc}]."""
        g = next((x for x in self.groups() if x["sid"] == sid), None)
        with self.lock:
            recs = [r for r in self.recs.values() if r["where"] and r["where"]["sid"] == sid and r["where"]["did"] == did]
        return sorted(({"k": f"{r['user']}~{r['tag']}", "name": g["names"].get(r["user"]) or r["name"] or r["user"], "reader": r["user"] not in g["members"], "rtc": r["rtc"]}
                       for r in recs if g and self._fresh(r) and (r["user"] in g["live"] or r["user"] == g["me"])), key=lambda x: x["k"])

    def known(self, user) -> bool:
        with self.lock:
            return any(k[0] == user for k in self.recs)

    # ------------------------------------------------------------- is it late?
    @contextmanager
    def _call(self, read=False):
        """Around a request to GitHub: how long it takes, and whether there is an answer at all."""
        me, t = object(), time.monotonic()
        self.calls[me] = t
        try:
            yield
        except sharing.RateLimited:
            self.bad, self.why = self.bad or t, "limit"
            raise
        except sharing.Unreachable:
            self.bad, self.why = self.bad or t, "off"
            raise
        else:
            self.bad = None
            if read:
                self.reads = (self.reads + time.monotonic() - t) / 2
        finally:
            self.calls.pop(me, None)

    def late(self, sid, did):
        """Do the words in this document reach the others later than they should? {"s": seconds, "why": "off" no connection, "limit" GitHub
        asks to slow down, "net" a slow connection}, or None. Who has a direct line gets them at once, whatever GitHub does."""
        g = next((x for x in self.groups() if x["sid"] == sid), None)
        if not g or not g["others"] or not self.h.identity():
            return None
        t, h = time.monotonic(), self.here()
        direct = h["direct"] if h and h["did"] == did else set()
        there = [p["k"] for p in self.peers(sid, did) if p["k"].split("~")[0] != g["me"]]
        if there and direct.issuperset(there):
            return None
        with self.lock:
            came = self.since.setdefault((sid, did), t) if there else self.since.pop((sid, did), t)      # (before that, nobody was waiting)
            wait = max([t - max(x, came) if there else t - x for k, x in self.waiting.items() if k[0] == sid and k[1] == did] or [0])
            took, when = self.took.get(sid, (0, -1e9))
            hang = max([t - x for x in list(self.calls.values())] or [0])
        if self.bad is not None and t - self.bad > 4:
            return {"s": round(max(wait, t - self.bad)), "why": self.why}
        if not there or t - came < 8:
            return None                      # nobody is waiting for the words, or they have just arrived
        s = max(wait, took if t - when < 20 else 0, hang, self.reads)
        if s < LATE:
            return None
        return {"s": round(s), "why": "limit" if max(hang, self.reads) < 4 and (sharing.BUDGET.gap() >= 4 or self.hold > t) else "net"}

    # ------------------------------------------------------------- telling the others
    def _due(self, on, where, groups, h=None):
        since, gap = time.monotonic() - self.last_write, sharing.BUDGET.gap()
        if on != self.last_on:
            return since >= 1
        if not on:
            return False
        busy = {g["sid"]: self.online(g["sid"]) for g in groups}
        key = (where or {}).get("sid"), (where or {}).get("did")
        if key != ((self.last_where or {}).get("sid"), (self.last_where or {}).get("did")):
            return since >= (max(gap, 1.5) if any(busy.values()) else 8)
        if where and any(busy.values()) and self._new_rtc(self.last_rtc, h and h["rtc"]):
            return since >= max(gap, 1.0)                    # somebody is waiting for this to open the direct line
        direct = h["direct"] if h else set()
        others = [p["k"] for p in self.peers(where["sid"], where["did"])] if where and direct else []
        fed = (where["sid"], where["did"]) if others and direct.issuperset(others) else None      # everybody who is in it already has the words
        with self.lock:
            new = [k for k in self.edited if busy.get(k[0]) and self.cur.get(k, 0) > self.sent.get(k, 0)]
            ops = any(k[:2] != fed for k in new)
            rev = any(busy.get(s) and r != self.rev_sent.get(s) for s, r in self.rev.items())
        if ops or rev:
            return since >= gap
        if new:
            return since >= max(gap, DIRECT_EVERY)
        if where and not fed and where.get("a") != (self.last_where or {}).get("a") and any(p["did"] == where["did"] for p in busy.get(where["sid"], [])):
            return since >= max(3.0, gap * 2)
        return since >= HEARTBEAT

    def write_step(self, leaving=False):
        ident = self.h.identity()
        if not ident:
            self.last_on = False
            return
        on = not leaving and time.monotonic() - self.seen_ui < 180
        if not on and not self.last_on:
            return
        groups = [g for g in self.groups() if g["others"]]
        if not groups or time.monotonic() < self.hold and not leaving:
            return
        h = self.here() if on else None
        where = {"sid": h["sid"], "did": h["did"], "a": h["a"], "t": h["at"]} if h and any(g["sid"] == h["sid"] for g in groups) else None
        if not leaving and not self._due(on, where, groups, h):
            return
        gh = sharing.GitHub(ident["token"], timeout=4 if leaving else 15)
        gid = self.h.get_gist(ident["user"])
        if not gid:
            if leaving:
                return
            gid = gh.find_or_create_gist(DESCRIPTION, {f"live-{ident['tag']}.json": {"papershelf_live": 1}})
            self.h.save_gist(ident["user"], gid)
        for g in groups:                       # say where to look for me
            if g["live"].get(ident["user"]) != gid and not leaving:
                self.h.tell(g, ident["user"], gid)
        with self.lock:
            want, rev = {}, dict(self.rev)
            cur, asked = dict(self.cur), time.monotonic()
            for (sid, did, key), base in self.edited.items():
                want.setdefault(sid, {})[(did, key)] = base
        docs, size, short = {}, 0, []
        for sid, w in want.items():
            if not self.online(sid) or not any(g["sid"] == sid for g in groups):
                continue
            for (did, key), (frm, ops) in self.h.tail(sid, w).items():
                n = len(json.dumps(ops, ensure_ascii=False))
                if size + n <= MAX_TAIL:
                    size += n
                    docs.setdefault(sid, {}).setdefault(did, {})[key] = {"from": frm, "ops": ops}
                short.append(((sid, did, key), frm + len(ops)))
        body = {"papershelf_live": 1, "user": ident["user"], "tag": ident["tag"], "name": ident["name"], "at": round(sharing.github_time()),
                "on": on, "where": where, "rev": rev, "docs": docs}
        rtc = h["rtc"] if where else None
        if rtc:
            body["rtc"] = rtc
        keys = {g["sid"]: g["key"] for g in groups if g.get("key")}
        for sid in {*docs, *([where["sid"]] if where else [])} & set(keys):          # an encrypted group: only its people can read this
            x = {"name": ident["name"], "docs": docs.get(sid) or {}}
            if where and where["sid"] == sid:
                x["where"], x["rtc"] = where, rtc
                body["where"] = None
                body.pop("rtc", None)
            body.setdefault("sealed", {})[sid] = vault.seal(keys[sid], x, vault.live_ctx(sid, ident["user"], ident["tag"]))
        body["docs"] = {sid: x for sid, x in docs.items() if sid not in keys}
        if len(keys) == len(groups):
            body["name"] = ""
        text = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
        self.last_write = time.monotonic()
        with self._call():
            r = gh._req("PATCH", f"{sharing.API}/gists/{gid}", headers=gh._headers(), json={"files": {f"live-{ident['tag']}.json": {"content": text}}})
        self.last_write = time.monotonic()
        if r.status_code == 404:
            self.h.save_gist(ident["user"], "")          # deleted on GitHub: a new one next time
            self.hold = time.monotonic() + 30
            return
        if r.status_code not in (200, 201):
            self.hold = time.monotonic() + (2 if r.status_code == 409 else 60)
            return
        with self.lock:
            self.last_on, self.last_where, self.last_rtc, self.rev_sent = on, where, rtc, rev
            for k, n in short:
                self.sent[k] = max(self.sent.get(k, 0), n)
            for k in cur:
                if k not in self.edited:
                    self.sent[k] = max(self.sent.get(k, 0), cur[k])
            for k, since in list(self.waiting.items()):
                if self.sent.get(k, 0) >= cur.get(k, 1 << 60):
                    came = self.since.get(k[:2])         # (who was not there did not wait)
                    if came is not None:
                        self.took[k[0]] = (time.monotonic() - max(since, came), time.monotonic())
                    if self.cur.get(k, 0) > self.sent[k]:
                        self.waiting[k] = max(since, asked)      # written while this was on its way
                    else:
                        self.waiting.pop(k)

    def write_loop(self):
        while not self.stop.is_set():
            self.wake.wait(0.3)
            self.wake.clear()
            try:
                self.write_step()
            except sharing.RateLimited:
                self.hold = time.monotonic() + 15
            except sharing.ShareError:
                self.hold = time.monotonic() + 10
            except Exception as exc:  # noqa: BLE001 - background task
                log.warning("telling the group that you are online failed: %s", exc)
                self.hold = time.monotonic() + 30

    def goodbye(self):
        """PaperShelf is closing: disappear at once instead of after a few minutes."""
        try:
            self.write_step(leaving=True)
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------------------- looking at the others
    def take(self, user, files):
        """The files of `user`'s small gist (its owner is already checked)."""
        for name, raw in (files or {}).items():
            m = FILE_RE.match(name)
            k = (user, m.group(1)) if m else None
            if not k or k == self.mine or self.raw.get(k) == raw:
                continue
            self.raw[k] = raw
            G = self.groups()
            r = clean(raw, user, k[1], {g["sid"]: g["key"] for g in G if g.get("key")}, {g["sid"] for g in G if g.get("born")})
            if not r:
                continue
            with self.lock:
                old = self.recs.get(k)
                self.recs[k] = r
            seen = lambda x: x and (self._fresh(x), x["where"], x["name"])
            if seen(old) != seen(r):
                for g in self.groups():
                    if user in g["live"]:
                        self.bump(g["sid"])
            if r["docs"]:
                self.todo.add(k)
            for sid, n in r["rev"].items():
                if self.rev_seen.get((k, sid)) != n:
                    self.rev_seen[(k, sid)] = n
                    if any(g["sid"] == sid and user in g["members"] for g in self.groups()):
                        self.h.kick(sid)

    def settle(self):
        """Add to the documents what the others wrote in the last moments."""
        for k in list(self.todo):
            r, left = self.recs.get(k), False
            for sid, docs in (r["docs"] if r else {}).items():
                if not any(g["sid"] == sid and k[0] in g["members"] for g in self.groups()):
                    continue
                for did, t in docs.items():
                    if not self.h.apply(sid, did, f"{k[0]}~{k[1]}", t["from"], t["ops"]):
                        left = True            # something before it is missing: the complete copy brings it
                        self.h.kick(sid)
            if not left:
                self.todo.discard(k)

    def read_step(self):
        """Look at the small gists that are due. True if somebody was looked at."""
        ident = self.h.identity()
        if not ident or not self.visible():
            return False
        self.mine = (ident["user"], ident["tag"])
        h, t = self.here(), time.monotonic()
        want = {}
        for g in self.groups():
            on = {p["id"] for p in self.online(g["sid"])}
            for u, gid in g["live"].items():
                near = h and h["sid"] == g["sid"]
                every = (1.2 if near else 6.0) if u in on else (4.0 if near else 15.0)
                if u == ident["user"]:
                    every = 4.0 if near else 30.0         # my other computers
                want[(u, gid)] = min(every, want.get((u, gid), 1e9))
        slow = max(1.0, len(want) / 8)
        due = [x for x, every in want.items() if t - self.polled.get(x, -1e9) >= every * slow]
        if not due:
            return False
        gh = sharing.GitHub(ident["token"], timeout=15)

        def one(x):
            try:
                with self._call(read=True):
                    files = gh._gist_get(x[1])
            except sharing.ShareError:
                self.polled[x] = time.monotonic() + 8     # not now: a little later
                return x, None
            self.polled[x] = t
            return x, files if (gh._owners.get(x[1]) or "").lower() == x[0].lower() else None
        if len(due) == 1:
            got = [one(due[0])]
        else:
            with ThreadPoolExecutor(max_workers=min(8, len(due))) as ex:
                got = list(ex.map(one, due))
        for (u, _gid), files in got:
            if files:
                self.take(u, files)
        self.settle()
        return True

    def read_loop(self):
        while not self.stop.is_set():
            self.look.wait(0.2 if self.visible() else 2)
            self.look.clear()
            try:
                self.read_step()
            except Exception as exc:  # noqa: BLE001 - background task
                log.warning("looking at who is online failed: %s", exc)
                self.stop.wait(10)

    def start(self):
        for f in (self.write_loop, self.read_loop):
            threading.Thread(target=f, daemon=True).start()
