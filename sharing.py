"""
sharing.py - shared paper lists between PaperShelf users.

What is shared
--------------
Only the bibliographic details of the papers in a list (DOI, title, authors, year, journal, link).
Never PDFs, notes, highlights or anything else from your library.

Where
-----
Each person who shares has one SECRET gist on GitHub, created automatically by PaperShelf with the
same token used for library sync (it needs the "Gists" permission). A secret gist is not listed
anywhere: only people who have its code can read it. It holds:

    index.json            the shared labels kept there (name, number of papers, date)
    list-<list-id>.json   one file per shared label: its papers and its members

Everybody's PaperShelf reads the gists of all the members of a list, merges them with its own copy
and writes the result back to its own gist. Following a list needs no account; editing it needs the
token. When someone joins as a member, their PaperShelf leaves a short comment on the inviting
person's gist with the address of its own gist (GitHub signs comments with the author's account, so
nobody can pretend to be someone else); that is how the members find each other.

(Version 1.9 used a public repository "<name>/papershelf-shared" instead; lists stored there can still
be read.)

With encryption on (vault.py) a list file holds the same data, readable only with the group's key, and the index
says nothing but the list's id.

Merging (why the order of updates never matters)
------------------------------------------------
Every change is stamped with a logical clock (a "Lamport" counter, plus the author's name to break
ties): adding a paper, removing it from the list, renaming the list, adding or removing a member.
For each paper the list keeps the stamp of the last "add" and of the last "remove"; the paper is in
the list when its latest add is newer than its latest remove. Merging two copies just keeps, for every
paper and every member, the newest stamps. This merge gives the same result whatever the order in
which copies are combined, and combining a copy twice changes nothing - so updates can travel along
any chain of people (x <-> y <-> z) and in any order without losing papers or resurrecting
removed ones. Computer clocks are not used, so a wrong clock can't cause trouble.

What happens in your library
----------------------------
Papers that arrive through a list are added to YOUR library with the list's label. If someone later
removes a paper from the list, your copy only loses the label: the paper stays in your library until
you delete it yourself.
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
import threading
import time
import unicodedata
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlparse

import requests

import docexport
import submission

FORMAT = 1
DEFAULT_REPO_NAME = "papershelf-shared"
MAX_ITEMS = 20000
MAX_MEMBERS = 200
API = "https://api.github.com"
RAW = "https://raw.githubusercontent.com"
NAME_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")       # GitHub user names
REPO_RE = re.compile(r"^[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]{1,100}$")
GIST_RE = re.compile(r"^[a-f0-9]{20,40}$")
SRC_RE = re.compile(r"^gist:[a-f0-9]{20,40}$")
ID_RE = re.compile(r"^[a-f0-9]{12}$")
GIST_DESCRIPTION = "PaperShelf shared labels (managed by the PaperShelf app – titles and DOIs only)"
JOIN_PREFIX = "PaperShelf sharing:"
META_KEYS = ("doi", "title", "authors", "year", "journal", "journal_abbr", "volume", "issue", "pages", "publisher", "arxiv_id", "url", "type")
META_EXTRA = ("isbn", "edition", "editors")      # 4.55: only when there is something, so the papers of older versions stay the same


class ShareError(Exception):
    """Shown to the user as is."""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def norm_title(s: str) -> str:
    s = unicodedata.normalize("NFKD", (s or "").lower())
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def item_key(meta: dict) -> str:
    """Stable identity of a paper in a list: its DOI, else arXiv id, else title + year."""
    doi = (meta.get("doi") or "").strip().lower()
    if doi:
        return "doi:" + doi
    ax = (meta.get("arxiv_id") or "").strip().lower()
    if ax:
        return "arxiv:" + re.sub(r"v\d+$", "", ax)
    return "t:" + norm_title(meta.get("title"))[:160] + "|" + str(meta.get("year") or "")


def clean_meta(meta: dict) -> dict:
    """Only bibliographic details travel - nothing else from the library."""
    out = {}
    for k in META_KEYS:
        v = meta.get(k)
        if k == "authors":
            authors = []
            for a in (v or [])[:1000]:
                if isinstance(a, dict):
                    authors.append({"family": str(a.get("family") or "")[:120], "given": str(a.get("given") or "")[:120]})
                elif isinstance(a, str):
                    authors.append({"family": a[:120], "given": ""})
            out[k] = authors
        elif k == "year":
            try:
                out[k] = int(v) if v not in (None, "") else None
            except (TypeError, ValueError):
                out[k] = None
        else:
            out[k] = str(v or "")[:600 if k == "title" else 300]
    out.update({k: str(meta[k])[:300] for k in META_EXTRA if meta.get(k)})
    return out


# --------------------------------------------------------------------------- stamps
def _stamp(v):
    """A stamp is [lamport_counter, author]; None means 'never'."""
    if isinstance(v, (list, tuple)) and len(v) == 2:
        try:
            return [int(v[0]), str(v[1])[:60]]
        except (TypeError, ValueError):
            return None
    return None


def newer(a, b) -> bool:
    """Is stamp a newer than stamp b?"""
    if a is None:
        return False
    if b is None:
        return True
    return (a[0], a[1]) > (b[0], b[1])


def latest(a, b):
    return a if newer(a, b) or b is None else b


def present(entry: dict) -> bool:
    return bool(entry) and entry.get("add") is not None and newer(entry.get("add"), entry.get("rem"))


# --------------------------------------------------------------------------- state
def new_state(name: str, author: str, repo: str = "", list_id: str | None = None, display_name: str = "", kind: str = "") -> dict:
    st = {"papershelf_shared": FORMAT, "id": list_id or new_id(), "clock": 0,
          "name": {"v": "", "s": None}, "description": {"v": "", "s": None},
          "members": {}, "items": {}, "updated_at": _now(), "publisher": author}
    if kind == "doc":       # one document shared with some people, not a group (its only papers are the ones it cites; not in the sidebar); set once, never changes
        st["kind"] = "doc"
    set_name(st, author, name or "Shared list")
    set_member(st, author, author, repo)
    st["creator"] = {"by": author, "name": (display_name or "")[:60], "at": _now()}
    return st


def clock(st: dict) -> int:
    c = int(st.get("clock") or 0)
    for e in list(st.get("items", {}).values()) + list(st.get("members", {}).values()):
        for k in ("add", "rem"):
            if e.get(k):
                c = max(c, e[k][0])
    for k in ("name", "description"):
        if (st.get(k) or {}).get("s"):
            c = max(c, st[k]["s"][0])
    for e in st.get("items", {}).values():
        for n in (e.get("notes") or {}).values():
            if n.get("s"):
                c = max(c, n["s"][0])
    for pr in (st.get("profiles") or {}).values():
        if pr.get("s"):
            c = max(c, pr["s"][0])
    for col in (st.get("cols") or {}).values():
        if col.get("s"):
            c = max(c, col["s"][0])
    if st.get("lab"):
        c = max(c, _lab_stamps(st["lab"]))
    if st.get("docs"):
        c = max(c, _doc_stamps(st["docs"]))
    for x in list((st.get("aliases") or {}).values()) + list((st.get("live") or {}).values()):
        c = max(c, (x.get("s") or [0])[0])
    for e in st.get("items", {}).values():
        for cell in (e.get("cells") or {}).values():
            for n in cell.values():
                if n.get("s"):
                    c = max(c, n["s"][0])
    return c


def tick(st: dict, author: str):
    n = clock(st) + 1
    st["clock"] = n
    st["updated_at"] = _now()
    return [n, author]


def set_name(st, author, name):
    st["name"] = {"v": str(name or "").strip()[:120] or "Shared list", "s": tick(st, author)}


def set_description(st, author, text):
    st["description"] = {"v": str(text or "").strip()[:1000], "s": tick(st, author)}


def set_member(st, author, member, repo="", remove=False):
    m = st["members"].setdefault(member, {"repo": "", "add": None, "rem": None})
    s = tick(st, author)
    if remove:
        m["rem"] = s
    else:
        m["add"] = s
        if repo:
            m["repo"] = repo


def set_profile(st, author, name) -> bool:
    """The name `author` shows to the other members (each member sets only their own). True if changed."""
    name = " ".join(str(name or "").split())[:60]
    cur = (st.get("profiles") or {}).get(author) or {}
    if cur.get("name") == name:
        return False
    st.setdefault("profiles", {})[author] = {"name": name, "since": cur.get("since") or _now(), "s": tick(st, author)}
    return True


def set_live(st, author, who, gid) -> bool:
    """Where `who` tells the group that they are online: a small gist of theirs (see live.py). True if changed."""
    cur = (st.get("live") or {}).get(who) or {}
    if not GIST_RE.match(gid or "") or cur.get("g") == gid:
        return False
    if len(st.get("live") or {}) >= MAX_MEMBERS and who not in st["live"]:
        return False
    st.setdefault("live", {})[who] = {"g": gid, "s": tick(st, author)}
    return True


def live_of(st) -> dict:
    """{person: gist id} of the members and readers who can show that they are online (not of people who left)."""
    raw = st.get("members") or {}
    return {w: x["g"] for w, x in (st.get("live") or {}).items() if w not in raw or present(raw[w])}


def profiles(st) -> dict:
    out = {k: v.get("name") or "" for k, v in (st.get("profiles") or {}).items()}
    for loc, a in (st.get("aliases") or {}).items():   # what you wrote before publishing shows your name
        if a.get("v"):
            out.setdefault(loc, out.get(a["v"]) or a["v"])
    return out


# --------------------------------------------------------------------------- your computer's placeholder
# A group created before you set up GitHub has you as "local-<computer>". When you start publishing,
# that placeholder becomes you: it leaves the members and everything it wrote shows your name.
# If two people ever claim the same placeholder, nobody gets it (it stays a nameless placeholder).
def adopt_local(st, user, local) -> bool:
    if not local.startswith("local-") or not NAME_RE.match(user):
        return False
    changed = False
    al = st.setdefault("aliases", {})
    if local not in al:
        al[local] = {"v": user, "s": tick(st, user)}
        changed = True
    m = (st.get("members") or {}).get(local)
    if m and present(m):
        set_member(st, user, local, remove=True)
        changed = True
    return changed


def canon(st, a) -> str:
    """The real member behind an author id (a computer's placeholder → its owner)."""
    return ((st.get("aliases") or {}).get(a) or {}).get("v") or a


def add_item(st, author, meta) -> str:
    meta = clean_meta(meta)
    key = item_key(meta)
    e = st["items"].setdefault(key, {"meta": meta, "add": None, "rem": None})
    e["add"] = tick(st, author)
    e["meta"] = meta
    return key


def remove_item(st, author, key):
    e = st["items"].get(key)
    if e is not None:
        e["rem"] = tick(st, author)


# --------------------------------------------------------------------------- public notes
# Each paper of a shared label can carry notes. A note belongs to its author: only versions written
# by the author (stamp author == note author) are accepted when merging, so nobody can change or
# delete someone else's note for everybody (others can only hide it on their own computer).
MAX_NOTE = 20000


def add_note(st, author, key, body, name="") -> str:
    e = st["items"].get(key)
    if e is None:
        raise ShareError("This paper is not in the group.")
    nid = uuid.uuid4().hex[:16]
    e.setdefault("notes", {})[nid] = {"by": author, "name": (name or "")[:60], "body": (body or "")[:MAX_NOTE],
                                      "created": _now(), "at": _now(), "del": False, "s": tick(st, author)}
    e["notes"][nid]["c"] = e["notes"][nid]["s"][0]  # creation order (stays when the note is edited)
    return nid


def edit_note(st, author, key, nid, body=None, name=None, delete=False):
    n = ((st["items"].get(key) or {}).get("notes") or {}).get(nid)
    if not n:
        raise ShareError("Note not found.")
    if n.get("by") != author and canon(st, n.get("by")) != author:
        raise ShareError("Only the author can change this note for everybody.")
    n["by"] = author
    n.update(at=_now(), s=tick(st, author))
    if delete:
        n.update(body="", **{"del": True})
    else:
        if body is not None:
            n["body"] = body[:MAX_NOTE]
        if name:
            n["name"] = name[:60]


def notes_of(e) -> list:
    """Visible notes of an item, oldest first."""
    return sorted((dict(v, id=k) for k, v in (e.get("notes") or {}).items() if not v.get("del")),
                  key=lambda n: (n.get("created") or "", n.get("c") or (n.get("s") or [0])[0], n.get("id")))


def _merge_notes(x: dict, y: dict) -> dict:
    out = {}
    for nid in set(x) | set(y):
        cands = [n for n in (x.get(nid), y.get(nid)) if n and n.get("s") and n["s"][1] == n.get("by")]
        if not cands:
            continue
        best = cands[0]
        for c in cands[1:]:
            if newer(c.get("s"), best.get("s")):
                best = c
        out[nid] = dict(best)
    return out


# --------------------------------------------------------------------------- the group's table
# A review table shared by the group: columns any editor can add, rename, move or delete (the newest
# change wins), and in each cell (paper × column) a list of entries, like messages: each entry belongs
# to its author – only versions written by the author are accepted, exactly like public notes.
MAX_CELL = 5000
MAX_COLS = 24
DEFAULT_COLS = ["Question / aim", "Method", "Data / sample", "Main result", "Limitations"]
COL_RE = re.compile(r"^[a-z0-9]{1,16}$")


def set_col(st, author, cid, name=None, pos=None, delete=False):
    cols = st.setdefault("cols", {})
    cur = dict(cols.get(cid) or {"name": "Column", "pos": float(len(cols) + 1), "del": False})
    if name is not None:
        cur["name"] = " ".join(str(name).split())[:60] or "Column"
    if pos is not None:
        cur["pos"] = float(pos)
    cur["del"] = bool(delete)
    cur["s"] = tick(st, author)
    cols[cid] = cur


def ensure_cols(st, author) -> bool:
    """The usual first columns, with fixed ids so that two editors starting at once don't duplicate them."""
    if st.get("cols"):
        return False
    for i, n in enumerate(DEFAULT_COLS, 1):
        set_col(st, author, f"c{i}", name=n, pos=i)
    return True


def table_cols(st) -> list:
    return sorted(({"id": k, "name": v.get("name") or "Column", "pos": v.get("pos") or 0}
                   for k, v in (st.get("cols") or {}).items() if not v.get("del")), key=lambda c: (c["pos"], c["id"]))


def add_cell(st, author, key, cid, body, name="") -> str:
    e = st["items"].get(key)
    if e is None:
        raise ShareError("This paper is not in the group.")
    if cid not in (st.get("cols") or {}) or st["cols"][cid].get("del"):
        raise ShareError("That column doesn't exist any more.")
    eid = uuid.uuid4().hex[:16]
    s = tick(st, author)
    e.setdefault("cells", {}).setdefault(cid, {})[eid] = {"by": author, "name": (name or "")[:60], "body": (body or "")[:MAX_CELL],
                                                         "created": _now(), "at": _now(), "del": False, "s": s, "c": s[0]}
    return eid


def edit_cell(st, author, key, cid, eid, body=None, name=None, delete=False):
    n = (((st["items"].get(key) or {}).get("cells") or {}).get(cid) or {}).get(eid)
    if not n:
        raise ShareError("Entry not found.")
    if n.get("by") != author and canon(st, n.get("by")) != author:
        raise ShareError("Only the author can change this entry.")
    n["by"] = author
    n.update(at=_now(), s=tick(st, author))
    if delete:
        n.update(body="", **{"del": True})
    else:
        if body is not None:
            n["body"] = body[:MAX_CELL]
        if name:
            n["name"] = name[:60]


def cell_entries(e, cid) -> list:
    return notes_of({"notes": ((e.get("cells") or {}).get(cid) or {})})


def _merge_cols(x: dict, y: dict) -> dict:
    out = {}
    for cid in set(x) | set(y):
        a, b = x.get(cid), y.get(cid)
        out[cid] = dict(b if a is None or (b is not None and newer(b.get("s"), a.get("s"))) else a)
    return out


# --------------------------------------------------------------------------- the group's lab
# A place for the group's own research, beyond single papers:
#  - posts (ideas, experiments, questions, results, decisions…) with comments – each belongs to its
#    author, exactly like public notes; members can 👍 support a post (one vote each) and pin it;
#  - plans (milestones) and tasks (to do / doing / done, who, by when) that any editor can change:
#    every field on its own, the newest change wins.
LAB_KINDS = ("idea", "experiment", "question", "result", "decision", "protocol", "note")
TASK_STATUS = ("todo", "doing", "done")
TASK_PRIO = ("high", "normal", "low")
MAX_POST, MAX_COMMENT = 20000, 5000
LAB_LIMITS = {"posts": 2000, "comments": 10000, "plans": 300, "tasks": 3000, "checks": 20000, "remarks": 20000, "events": 5000}
OID_RE = re.compile(r"^[a-f0-9]{8,32}$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _lab(st) -> dict:
    lab = st.setdefault("lab", {})
    for k in ("posts", "comments", "votes", "pins", "plans", "tasks", "checks", "remarks", "events"):
        lab.setdefault(k, {})
    return lab


def clean_people(v) -> list:
    """A list of members (who a task is for, or who a post or comment is addressed to)."""
    out = []
    for a in (v if isinstance(v, list) else [])[:12]:
        a = str(a)[:60]
        if (NAME_RE.match(a) or a.startswith("local-")) and a not in out:
            out.append(a)
    return out


def task_people(t) -> list:
    """Who a task is for (several people since 2.13.1; one before)."""
    return t.get("assignees") if isinstance(t.get("assignees"), list) else ([t["assignee"]] if t.get("assignee") else [])


def _clean_tags(tags) -> list:
    out = []
    for t in (tags or [])[:8]:
        t = " ".join(str(t).replace("#", "").split())[:30]
        if t and t.lower() not in [x.lower() for x in out]:
            out.append(t)
    return out


def add_post(st, author, name, kind, title, body, tags=(), papers=(), to=()) -> str:
    lab = _lab(st)
    if len(lab["posts"]) >= LAB_LIMITS["posts"]:
        raise ShareError("This group has too many posts.")
    pid = uuid.uuid4().hex[:16]
    s = tick(st, author)
    lab["posts"][pid] = {"by": author, "name": (name or "")[:60], "kind": kind if kind in LAB_KINDS else "idea",
                         "title": " ".join(str(title or "").split())[:200], "body": str(body or "")[:MAX_POST],
                         "tags": _clean_tags(tags), "papers": [str(k)[:80] for k in (papers or [])][:20],
                         "to": clean_people(list(to or [])), "created": _now(), "at": _now(), "del": False, "s": s, "c": s[0]}
    return pid


def edit_post(st, author, pid, delete=False, **fields):
    n = _lab(st)["posts"].get(pid)
    if not n or n.get("del"):
        raise ShareError("Post not found.")
    if n.get("by") != author and canon(st, n.get("by")) != author:
        raise ShareError("Only the author can change this post.")
    n["by"] = author
    if delete:
        n.update(body="", title="", tags=[], papers=[], **{"del": True})
    else:
        if "kind" in fields and fields["kind"] in LAB_KINDS:
            n["kind"] = fields["kind"]
        if fields.get("title") is not None:
            n["title"] = " ".join(str(fields["title"]).split())[:200]
        if fields.get("body") is not None:
            n["body"] = str(fields["body"])[:MAX_POST]
        if fields.get("tags") is not None:
            n["tags"] = _clean_tags(fields["tags"])
        if fields.get("papers") is not None:
            n["papers"] = [str(k)[:80] for k in fields["papers"]][:20]
        if fields.get("to") is not None:
            n["to"] = clean_people(fields["to"])
        if fields.get("name"):
            n["name"] = str(fields["name"])[:60]
    n.update(at=_now(), s=tick(st, author))


def add_comment(st, author, name, post, body, to=()) -> str:
    lab = _lab(st)
    if post not in lab["posts"] or lab["posts"][post].get("del"):
        raise ShareError("That post doesn't exist any more.")
    if len(lab["comments"]) >= LAB_LIMITS["comments"]:
        raise ShareError("This group has too many comments.")
    cid = uuid.uuid4().hex[:16]
    s = tick(st, author)
    lab["comments"][cid] = {"post": post, "by": author, "name": (name or "")[:60], "body": str(body or "")[:MAX_COMMENT],
                            "to": clean_people(list(to or [])),
                            "created": _now(), "at": _now(), "del": False, "s": s, "c": s[0]}
    return cid


def edit_comment(st, author, cid, body=None, delete=False, to=None):
    n = _lab(st)["comments"].get(cid)
    if not n or n.get("del"):
        raise ShareError("Comment not found.")
    if n.get("by") != author and canon(st, n.get("by")) != author:
        raise ShareError("Only the author can change this comment.")
    n["by"] = author
    if delete:
        n.update(body="", **{"del": True})
    else:
        if body is not None:
            n["body"] = str(body)[:MAX_COMMENT]
        if to is not None:
            n["to"] = clean_people(to)
    n.update(at=_now(), s=tick(st, author))


# Notes on a task or on a plan: a small discussion, each note signed by its author (like comments).
def add_remark(st, author, name, on, ref, body, to=()) -> str:
    lab = _lab(st)
    coll = {"task": "tasks", "plan": "plans"}.get(on)
    if not coll or ref not in lab[coll] or obj_fields(lab[coll][ref]).get("del"):
        raise ShareError("That " + (on if coll else "item") + " doesn't exist any more.")
    if len(lab["remarks"]) >= LAB_LIMITS["remarks"]:
        raise ShareError("This group has too many notes.")
    rid = uuid.uuid4().hex[:16]
    s = tick(st, author)
    lab["remarks"][rid] = {"on": on, "ref": ref, "by": author, "name": (name or "")[:60], "body": str(body or "")[:MAX_COMMENT],
                           "to": clean_people(list(to or [])),
                           "created": _now(), "at": _now(), "del": False, "s": s, "c": s[0]}
    return rid


def edit_remark(st, author, rid, body=None, delete=False):
    n = _lab(st)["remarks"].get(rid)
    if not n or n.get("del"):
        raise ShareError("Note not found.")
    if n.get("by") != author and canon(st, n.get("by")) != author:
        raise ShareError("Only the author can change this note.")
    n["by"] = author
    if delete:
        n.update(body="", **{"del": True})
    elif body is not None:
        n["body"] = str(body)[:MAX_COMMENT]
    n.update(at=_now(), s=tick(st, author))


def set_vote(st, author, post, v: bool):
    _lab(st)["votes"].setdefault(post, {})[author] = {"v": bool(v), "s": tick(st, author)}


def set_pin(st, author, post, v: bool):
    _lab(st)["pins"][post] = {"v": bool(v), "s": tick(st, author)}


# "arch": archived – kept, but out of the way (an archived plan takes its tasks with it)
PLAN_FIELDS = {"name": 120, "goal": 3000, "due": 10, "owners": None, "pos": None, "del": None, "done": None, "arch": None}
# the checklist of a task: each item on its own, so two people ticking different items never clash
CHECK_FIELDS = {"task": 32, "text": 300, "due": 10, "done": None, "pos": None, "del": None}
# calendar events (experiments, meetings, deadlines): date YYYY-MM-DD, optional start/end HH:MM, who is involved, a link to a
# discussion post / plan / task; "remind" = minutes before the start (or before 09:00 for an all-day event)
EVENT_KINDS = ("experiment", "meeting", "deadline", "other")
EVENT_REMIND = (0, 10, 30, 60, 120, 1440, 2880)
EVENT_FIELDS = {"title": 200, "kind": None, "date": 10, "start": 5, "end": 5, "place": 160, "desc": 5000, "people": None, "post": 32,
                "plan": 32, "task": 32, "remind": None, "del": None}
TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
SPECS = {"plans": PLAN_FIELDS, "tasks": None, "checks": CHECK_FIELDS, "events": EVENT_FIELDS}
TASK_FIELDS = {"title": 300, "notes": 5000, "status": None, "assignee": 60, "assignees": None, "due": 10, "plan": 32, "paper": 80,
               "post": 32, "prio": None, "pos": None, "del": None, "arch": None}


def _field_ok(coll, k, v):
    """The cleaned value of a field of a plan or task, or raise ValueError."""
    spec = {"plans": PLAN_FIELDS, "checks": CHECK_FIELDS, "events": EVENT_FIELDS}.get(coll, TASK_FIELDS)
    if k not in spec:
        raise ValueError(k)
    if k in ("del", "done", "arch"):
        return bool(v)
    if k == "pos":
        return float(v or 0)
    if k == "status":
        if v not in TASK_STATUS:
            raise ValueError(k)
        return v
    if k == "prio":
        return v if v in TASK_PRIO else "normal"
    if k in ("assignees", "owners", "people"):
        return clean_people(v)
    if k == "kind":
        return v if v in EVENT_KINDS else "other"
    if k == "remind":
        try:
            n = int(v) if v not in (None, "") else -1
        except (ValueError, TypeError):
            n = -1
        return n if n in EVENT_REMIND else -1          # -1 = no reminder
    if k in ("start", "end"):
        v = str(v or "")
        if v and not TIME_RE.match(v):
            raise ValueError(k)
        return v
    v = str(v or "")
    if k in ("due", "date") and v and not DATE_RE.match(v):
        raise ValueError(k)
    if k in ("plan", "post", "task") and v and not OID_RE.match(v):
        raise ValueError(k)
    return (" ".join(v.split()) if k in ("title", "name", "assignee", "text", "place") else v)[:spec[k]]


def set_fields(st, author, coll, oid=None, **fields) -> str:
    """Create (oid None) or change a plan or a task: each field keeps its newest value."""
    lab = _lab(st)
    if oid is None:
        if len(lab[coll]) >= LAB_LIMITS[coll]:
            raise ShareError("This group has too many " + coll + ".")
        oid = uuid.uuid4().hex[:16]
        lab[coll][oid] = {"by": author, "created": _now(), "f": {}}
    o = lab[coll].get(oid)
    if not o:
        raise ShareError("Not found.")
    s = tick(st, author)
    for k, v in fields.items():
        try:
            o["f"][k] = {"v": _field_ok(coll, k, v), "s": s}
        except (ValueError, TypeError):
            raise ShareError(f"Invalid value for {k}.")
    return oid


def obj_fields(o) -> dict:
    return {k: f.get("v") for k, f in (o.get("f") or {}).items()}


def lab_view(st) -> dict:
    """Everything visible in the lab, ready for the app."""
    lab = st.get("lab") or {}
    alive = lambda d: {k: dict(v, id=k) for k, v in (d or {}).items() if not v.get("del")}
    posts, comments = alive(lab.get("posts")), alive(lab.get("comments"))
    for c in comments.values():
        if c["post"] in posts:
            posts[c["post"]].setdefault("comments", []).append(c)
    for pid, p in posts.items():
        p["comments"] = sorted(p.get("comments") or [], key=lambda c: (c.get("created") or "", c.get("c") or 0))
        p["votes"] = sorted(a for a, v in ((lab.get("votes") or {}).get(pid) or {}).items() if v.get("v"))
        p["pinned"] = bool(((lab.get("pins") or {}).get(pid) or {}).get("v"))
    objs = lambda d: [dict(obj_fields(o), id=k, by=o.get("by"), created=o.get("created")) for k, o in (d or {}).items()
                      if not obj_fields(o).get("del")]
    tasks = sorted(objs(lab.get("tasks")), key=lambda t: (t.get("pos") or 0, t.get("created") or ""))
    checks = {}
    for c in sorted(objs(lab.get("checks")), key=lambda c: (c.get("pos") or 0, c.get("created") or "")):
        checks.setdefault(c.get("task") or "", []).append({"id": c["id"], "text": c.get("text") or "", "done": bool(c.get("done")), "due": c.get("due") or "", "pos": c.get("pos") or 0})
    remarks = {}
    for r in sorted(alive(lab.get("remarks")).values(), key=lambda r: (r.get("created") or "", r.get("c") or 0)):
        remarks.setdefault((r.get("on"), r.get("ref")), []).append(r)
    for t in tasks:
        t["checklist"] = checks.get(t["id"], [])
        t["remarks"] = remarks.get(("task", t["id"]), [])
    events = sorted(objs(lab.get("events")), key=lambda e: (e.get("date") or "", e.get("start") or "", e.get("created") or ""))
    plans = sorted(objs(lab.get("plans")), key=lambda p: (p.get("pos") or 0, p.get("created") or ""))
    for pl in plans:
        pl["remarks"] = remarks.get(("plan", pl["id"]), [])
    return {"posts": sorted(posts.values(), key=lambda p: (p.get("created") or ""), reverse=True),
            "plans": plans, "tasks": tasks, "events": events}


def _merge_fields(x: dict, y: dict) -> dict:
    out = {}
    for oid in set(x) | set(y):
        a, b = x.get(oid), y.get(oid)
        if not a or not b:
            out[oid] = json.loads(json.dumps(a or b))
            continue
        first = a if (a.get("created") or "9") <= (b.get("created") or "9") else b
        f = {}
        for k in set(a.get("f") or {}) | set(b.get("f") or {}):
            fa, fb = (a.get("f") or {}).get(k), (b.get("f") or {}).get(k)
            f[k] = dict(fb if fa is None or (fb is not None and newer(fb.get("s"), fa.get("s"))) else fa)
        out[oid] = {"by": first.get("by"), "created": first.get("created"), "f": f}
    return out


def _merge_lab(a: dict, b: dict) -> dict:
    a, b = a or {}, b or {}
    out = {"posts": _merge_notes(a.get("posts") or {}, b.get("posts") or {}),
           "comments": _merge_notes(a.get("comments") or {}, b.get("comments") or {}),
           "remarks": _merge_notes(a.get("remarks") or {}, b.get("remarks") or {}),
           "plans": _merge_fields(a.get("plans") or {}, b.get("plans") or {}),
           "tasks": _merge_fields(a.get("tasks") or {}, b.get("tasks") or {}),
           "checks": _merge_fields(a.get("checks") or {}, b.get("checks") or {}),
           "events": _merge_fields(a.get("events") or {}, b.get("events") or {}), "votes": {}, "pins": {}}
    for pid in set(a.get("votes") or {}) | set(b.get("votes") or {}):
        va, vb = (a.get("votes") or {}).get(pid) or {}, (b.get("votes") or {}).get(pid) or {}
        d = {}
        for who in set(va) | set(vb):
            cands = [v for v in (va.get(who), vb.get(who)) if v and v.get("s") and v["s"][1] == who]
            if cands:
                d[who] = dict(max(cands, key=lambda v: tuple(v["s"])))
        if d:
            out["votes"][pid] = d
    for pid in set(a.get("pins") or {}) | set(b.get("pins") or {}):
        x, y = (a.get("pins") or {}).get(pid), (b.get("pins") or {}).get(pid)
        out["pins"][pid] = dict(y if x is None or (y is not None and newer(y.get("s"), x.get("s"))) else x)
    return out


def _lab_stamps(lab) -> int:
    c = 0
    for k in ("posts", "comments", "remarks"):
        for n in (lab.get(k) or {}).values():
            c = max(c, (n.get("s") or [0])[0])
    for k in ("plans", "tasks", "checks", "events"):
        for o in (lab.get(k) or {}).values():
            for f in (o.get("f") or {}).values():
                c = max(c, (f.get("s") or [0])[0])
    for d in (lab.get("votes") or {}).values():
        for v in d.values():
            c = max(c, (v.get("s") or [0])[0])
    for v in (lab.get("pins") or {}).values():
        c = max(c, (v.get("s") or [0])[0])
    return c


def _validate_lab(raw) -> dict:
    lab = {"posts": {}, "comments": {}, "votes": {}, "pins": {}, "plans": {}, "tasks": {}, "checks": {}, "remarks": {}, "events": {}}
    if not isinstance(raw, dict):
        return lab
    ok_name = lambda a: bool(NAME_RE.match(a) or a.startswith("local-"))
    for coll, lim in (("posts", MAX_POST), ("comments", MAX_COMMENT), ("remarks", MAX_COMMENT)):
        src = raw.get(coll) if isinstance(raw.get(coll), dict) else {}
        for oid, n in list(src.items())[:LAB_LIMITS[coll]]:
            if not (isinstance(n, dict) and OID_RE.match(str(oid))):
                continue
            by, stp = str(n.get("by") or ""), _stamp(n.get("s"))
            if not ok_name(by) or not stp or stp[1] != by:
                continue
            o = {"by": by, "name": str(n.get("name") or "")[:60], "body": str(n.get("body") or "")[:lim],
                 "created": str(n.get("created") or "")[:40], "at": str(n.get("at") or "")[:40], "del": bool(n.get("del")), "s": stp,
                 "c": n["c"] if isinstance(n.get("c"), int) and 0 <= n["c"] <= stp[0] else stp[0]}
            if n.get("to"):
                o["to"] = clean_people(n.get("to"))
            if coll == "posts":
                o.update(kind=n.get("kind") if n.get("kind") in LAB_KINDS else "idea", title=" ".join(str(n.get("title") or "").split())[:200],
                         tags=_clean_tags(n.get("tags") if isinstance(n.get("tags"), list) else []),
                         papers=[str(k)[:80] for k in (n.get("papers") if isinstance(n.get("papers"), list) else [])][:20])
            elif coll == "remarks":
                if n.get("on") not in ("task", "plan") or not OID_RE.match(str(n.get("ref") or "")):
                    continue
                o.update(on=n["on"], ref=str(n["ref"]))
            else:
                if not OID_RE.match(str(n.get("post") or "")):
                    continue
                o["post"] = str(n["post"])
            lab[coll][str(oid)] = o
    for coll in ("plans", "tasks", "checks", "events"):
        src = raw.get(coll) if isinstance(raw.get(coll), dict) else {}
        for oid, o in list(src.items())[:LAB_LIMITS[coll]]:
            if not (isinstance(o, dict) and OID_RE.match(str(oid)) and isinstance(o.get("f"), dict)):
                continue
            f = {}
            for k, fv in o["f"].items():
                stp = _stamp(fv.get("s")) if isinstance(fv, dict) else None
                if not stp or not ok_name(stp[1]):
                    continue
                try:
                    f[str(k)] = {"v": _field_ok(coll, k, fv.get("v")), "s": stp}
                except (ValueError, TypeError):
                    continue
            if f:
                by = str(o.get("by") or "")
                lab[coll][str(oid)] = {"by": by if ok_name(by) else "", "created": str(o.get("created") or "")[:40], "f": f}
    votes = raw.get("votes") if isinstance(raw.get("votes"), dict) else {}
    for pid, d in list(votes.items())[:LAB_LIMITS["posts"]]:
        if not (OID_RE.match(str(pid)) and isinstance(d, dict)):
            continue
        ok = {}
        for who, v in list(d.items())[:MAX_MEMBERS * 2]:
            stp = _stamp(v.get("s")) if isinstance(v, dict) else None
            if stp and stp[1] == who and ok_name(str(who)):
                ok[str(who)] = {"v": bool(v.get("v")), "s": stp}
        if ok:
            lab["votes"][str(pid)] = ok
    pins = raw.get("pins") if isinstance(raw.get("pins"), dict) else {}
    for pid, v in list(pins.items())[:LAB_LIMITS["posts"]]:
        stp = _stamp(v.get("s")) if isinstance(v, dict) else None
        if stp and OID_RE.match(str(pid)) and ok_name(stp[1]):
            lab["pins"][str(pid)] = {"v": bool(v.get("v")), "s": stp}
    return lab


def trust_author_copy(st: dict, owner: str, copy: dict, logs=True):
    """The copy published by `owner` (read from owner's own gist) is the authority on owner's notes:
    a version of one of owner's notes found in someone else's copy but not in owner's is dropped,
    so a member can't forge or change another member's note by editing their own copy by hand."""
    theirs_p = (copy.get("profiles") or {}).get(owner)
    if theirs_p and (st.get("profiles") or {}).get(owner) != theirs_p:
        st.setdefault("profiles", {})[owner] = dict(theirs_p)
    if st.get("lab"):   # the same for the owner's posts, comments and votes in the lab
        their_lab = copy.get("lab") or {}
        for coll in ("posts", "comments", "remarks"):
            theirs_l = their_lab.get(coll) or {}
            for oid, n in list((st["lab"].get(coll) or {}).items()):
                if n.get("by") != owner:
                    continue
                if oid not in theirs_l:
                    del st["lab"][coll][oid]
                elif n != theirs_l[oid]:
                    st["lab"][coll][oid] = dict(theirs_l[oid])
        for pid, d in (st["lab"].get("votes") or {}).items():
            tv = ((their_lab.get("votes") or {}).get(pid) or {}).get(owner)
            if owner in d and d[owner] != tv:
                if tv:
                    d[owner] = dict(tv)
                else:
                    del d[owner]
    if st.get("docs"):
        _trust_docs(st, owner, copy, logs)
    for key, e in (st.get("items") or {}).items():
        mine = ((copy.get("items") or {}).get(key) or {})
        if not mine:
            continue  # owner doesn't have this paper: nothing to compare with
        theirs = mine.get("notes") or {}
        for nid, n in list((e.get("notes") or {}).items()):
            if n.get("by") != owner:
                continue
            if nid not in theirs:
                del e["notes"][nid]
            elif n != theirs[nid]:
                e["notes"][nid] = dict(theirs[nid])
        for cid, cell in list((e.get("cells") or {}).items()):   # the same for the table entries
            theirs_c = (mine.get("cells") or {}).get(cid) or {}
            for eid, n in list(cell.items()):
                if n.get("by") != owner:
                    continue
                if eid not in theirs_c:
                    del cell[eid]
                elif n != theirs_c[eid]:
                    cell[eid] = dict(theirs_c[eid])


# --------------------------------------------------------------------------- shared documents
# A document is a character-level sequence CRDT (RGA). Each member appends operations to their OWN log and
# nobody else's, so two people typing at the same time never overwrite each other: the text is rebuilt from
# all the logs, always in the same order, whatever the order in which copies are merged. Comments,
# suggestions and named versions are entries owned by their author, like the notes.
DOC_LIMITS = {"docs": 300, "ops": 30000, "insert": 20000, "chars": 2_000_000, "comments": 3000, "body": 5000, "title": 150, "ranges": 400, "img_bytes": 250_000, "imgs": 24, "img_total": 2_000_000}
DOC_KINDS = ("c", "res", "snap", "asg")
RES_STATES = ("resolved", "open", "accepted", "rejected")
# Every computer writes its OWN log: "name~<computer tag>" (the same person on a Mac and on a PC must never share
# one log, or their counters collide and the copies drift apart). Older documents have a plain "name" log.
DOC_AU_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:~[a-z0-9]{3,12})?$")


def au_ok(a) -> bool:
    a = str(a)
    return bool(DOC_AU_RE.match(a)) or a.startswith("local-")


def au_base(a: str) -> str:
    """The person behind an operation log: 'alice~ab12cd' -> 'alice'."""
    return str(a).split("~", 1)[0]


_SURR = re.compile("[\ud800-\udfff]")
_CTRL = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def clean_text(t) -> str:
    """Text typed in a document: no carriage returns, no control characters, no lone surrogates (1 character stays 1 character)."""
    t = str(t or "").replace("\r\n", "\n").replace("\r", "\n")
    return _CTRL.sub("�", _SURR.sub("�", t))


def _docs(st) -> dict:
    return st.setdefault("docs", {})


def _id_ok(v):
    return (isinstance(v, (list, tuple)) and len(v) == 2 and isinstance(v[0], int) and not isinstance(v[0], bool)
            and 0 < v[0] < 10 ** 10 and isinstance(v[1], str) and au_ok(v[1]))


def _clean_op(op, owner, last_end):
    """A cleaned copy of one operation of `owner`, or None. `last_end` is the last character counter owner used."""
    if not isinstance(op, dict) or not isinstance(op.get("c"), int) or isinstance(op.get("c"), bool):
        return None
    c = op["c"]
    if not (last_end < c < 10 ** 10):
        return None
    at = str(op.get("at") or "")[:30]
    if op.get("k") == "i":
        t = clean_text(op.get("t"))
        if not t or len(t) > DOC_LIMITS["insert"]:
            return None
        a = op.get("a")
        if a is not None and not _id_ok(a):
            return None
        out = {"k": "i", "c": c, "a": [a[0], a[1]] if a else None, "t": t, "at": at}
        if op.get("p") and len(t) >= 20:
            out["p"] = 1          # written by pasting or dropping text (set by the author's own PaperShelf; only informative)
        return out
    if op.get("k") == "d":
        rs = []
        for r in (op.get("r") or [])[:DOC_LIMITS["ranges"]]:
            if (isinstance(r, (list, tuple)) and len(r) == 3 and _id_ok(r[:2]) and isinstance(r[2], int) and 0 < r[2] <= DOC_LIMITS["chars"]):
                rs.append([r[0], r[1], r[2]])
        return {"k": "d", "c": c, "r": rs, "at": at} if rs else None
    return None


def _op_end(op) -> int:
    return op["c"] + (len(op["t"]) - 1 if op["k"] == "i" else 0)


def doc_nodes(doc: dict, upto: int | None = None) -> list:
    """The whole sequence, deleted characters included: [[(counter, author), char, deleted], ...]. Deterministic:
    operations are replayed in (counter, author) order, which is a causal order, so every copy gets the same result."""
    ops = []
    for a, log in (doc.get("ops") or {}).items():
        for i, op in enumerate(log):
            if upto is None or op["c"] <= upto:
                ops.append((op["c"], a, i, op))
    ops.sort(key=lambda x: (x[0], x[1], x[2]))
    head = (0, "")
    nxt, chars = {head: None}, {}
    for c, a, _i, op in ops:
        if op["k"] != "i":
            continue
        anchor = tuple(op["a"]) if op.get("a") else head
        if anchor not in nxt or (c, a) in chars:
            continue
        p = anchor
        while nxt[p] is not None and nxt[p] > (c, a):
            p = nxt[p]
        after, prev = nxt[p], p
        for j, ch in enumerate(op["t"]):
            nid = (c + j, a)
            nxt[prev] = nid
            nxt[nid] = None
            chars[nid] = ch
            prev = nid
        nxt[prev] = after
    dead = set()
    for _c, _a, _i, op in ops:
        if op["k"] == "d":
            for c0, a0, n in op["r"]:
                for k in range(n):
                    if (c0 + k, a0) in chars:
                        dead.add((c0 + k, a0))
    out, p = [], nxt[head]
    while p is not None:
        out.append([p, chars[p], p in dead])
        p = nxt[p]
    return out


def doc_text(doc: dict, upto: int | None = None) -> str:
    return "".join(ch for _i, ch, dead in doc_nodes(doc, upto) if not dead)


def _tail(log) -> int:
    return _op_end(log[-1]) if log else 0


_IMG_MAGIC = ((b"\xff\xd8\xff", "image/jpeg"), (b"\x89PNG\r\n\x1a\n", "image/png"), (b"GIF87a", "image/gif"), (b"GIF89a", "image/gif"))


def img_mime(raw: bytes):
    for m, mime in _IMG_MAGIC:
        if raw.startswith(m):
            return mime
    return "image/webp" if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP" else None


def _img_id(raw: bytes) -> str:
    return hashlib.sha1(raw).hexdigest()[:16]


def add_doc_image(st, author, did, raw: bytes, name="") -> str:
    """Store a (client-downscaled) picture in the document; the id is a hash of the bytes, so the same picture is stored once."""
    d = doc_of(st, did)
    if is_gone(d):
        raise ShareError("This document was deleted by its creator.")
    mime = img_mime(raw)
    if not mime:
        raise ShareError("Only JPEG, PNG, GIF and WebP pictures can be inserted.")
    if len(raw) > DOC_LIMITS["img_bytes"]:
        raise ShareError("This picture is too big (more than 250 KB after resizing).")
    iid = _img_id(raw)
    imgs = d.setdefault("img", {})
    live = {k: v for k, v in imgs.items() if not v.get("gone")}
    if iid in live:
        return iid
    if len(live) >= DOC_LIMITS["imgs"] or sum(i["n"] for i in live.values()) + len(raw) > DOC_LIMITS["img_total"]:
        raise ShareError("This document already has as many pictures as it can hold (24, 2 MB in all). Remove unused ones first.")
    imgs[iid] = {"mime": mime, "b64": base64.b64encode(raw).decode(), "n": len(raw), "by": author, "at": _now(),
                 "name": " ".join(str(name or "").split())[:80]}
    return iid


def del_doc_image(st, author, did, iid):
    d = doc_of(st, did)
    i = (d.get("img") or {}).get(iid)
    if not i or i.get("gone"):
        return
    # any writer of the document may remove a picture (the app asks first, and says if the text uses it). A marker stays,
    # so that the copies of the other members (which still have the picture) do not bring it back when they merge.
    d["img"][iid] = {"gone": True, "at": _now()}


def doc_image(st, did, iid):
    i = ((doc_of(st, did).get("img") or {}).get(iid))
    return (i["mime"], base64.b64decode(i["b64"])) if i and not i.get("gone") else None


def is_diagram(i) -> bool:
    """A picture drawn in PaperShelf (static/diagram.js): what it is made of is in a tEXt block, right after the header of the PNG."""
    try:
        return base64.b64decode(i["b64"][:84])[37:].startswith(b"tEXtpapershelf-diagram\0")
    except (KeyError, TypeError, ValueError):
        return False


def live_images(d) -> dict:
    return {k: v for k, v in (d.get("img") or {}).items() if not v.get("gone")}


def _validate_imgs(raw) -> dict:
    out = {}
    # the pictures first, then the markers of the removed ones, from the latest: many of those (a diagram changed many times) never push a picture out
    raw = {k: i for k, i in (raw if isinstance(raw, dict) else {}).items() if isinstance(i, dict)}
    order = sorted(raw.items(), key=lambda kv: str(kv[1].get("at") or ""), reverse=True)
    for iid, i in sorted(order, key=lambda kv: bool(kv[1].get("gone")))[:DOC_LIMITS["imgs"] * 4]:
        if not isinstance(i, dict):
            continue
        if i.get("gone"):          # a removed picture: only the marker travels
            if re.fullmatch(r"[0-9a-f]{16}", str(iid)):
                out[iid] = {"gone": True, "at": str(i.get("at") or "")[:40]}
            continue
        try:
            data = base64.b64decode(str(i.get("b64") or ""), validate=True)
        except Exception:
            continue
        if not data or len(data) > DOC_LIMITS["img_bytes"] or _img_id(data) != iid or img_mime(data) != i.get("mime"):
            continue
        by = str(i.get("by") or "")
        if not (NAME_RE.match(by) or by.startswith("local-")):
            continue
        out[iid] = {"mime": i["mime"], "b64": base64.b64encode(data).decode(), "n": len(data), "by": by,
                    "at": str(i.get("at") or "")[:40], "name": str(i.get("name") or "")[:80]}
    return out


def new_doc(st, author, title="") -> str:
    docs = _docs(st)
    if len(docs) >= DOC_LIMITS["docs"]:
        raise ShareError("This group has too many documents.")
    did = uuid.uuid4().hex[:12]
    s = tick(st, author)
    docs[did] = {"by": author, "created": _now(), "title": {"v": " ".join(str(title or "").split())[:DOC_LIMITS["title"]] or "Untitled document", "s": s},
                 "arch": {"v": False, "s": s}, "gone": {"v": False, "s": s}, "rs": {"v": "", "s": [0, ""]}, "sub": {"v": {}, "s": [0, ""]}, "lay": {"v": {}, "s": [0, ""]}, "ops": {}, "cm": {}, "img": {}}
    return did


def doc_of(st, did) -> dict:
    d = (st.get("docs") or {}).get(did)
    if not d:
        raise ShareError("That document doesn't exist any more.")
    return d


def set_doc(st, author, did, title=None, arch=None, style=None, sub=None, lay=None):
    d = doc_of(st, did)
    if title is not None:
        d["title"] = {"v": " ".join(str(title).split())[:DOC_LIMITS["title"]] or "Untitled document", "s": tick(st, author)}
    if arch is not None:
        d["arch"] = {"v": bool(arch), "s": tick(st, author)}
    if style is not None:      # the reference style of this document ("" = the default one)
        sid = str(style).strip()[:24]
        if sid and not re.fullmatch(r"[a-z0-9_-]+", sid):
            raise ShareError("Unknown reference style.")
        d["rs"] = {"v": sid, "s": tick(st, author)}
    if sub is not None:        # author list with affiliations, for the submission block
        d["sub"] = {"v": submission.clean_sub(sub), "s": tick(st, author)}
    if lay is not None:        # the layout of the whole document (justified text, font, margins…)
        d["lay"] = {"v": docexport.clean_layout(lay), "s": tick(st, author)}


def delete_doc(st, author, did, ids=()):
    """The creator deletes the document for the group: a marker travels, the text stops being published. The other
    members keep their own copy on their computer until they remove it themselves."""
    d = doc_of(st, did)
    if d["by"] != author and d["by"] not in ids and len(people(st)) > 1:
        raise ShareError("Only the person who created the document can delete it for the group.")
    d["gone"] = {"v": True, "s": tick(st, author)}
    d["ops"], d["cm"] = {}, {}


def purge_doc(st, did):
    """Remove the text of a deleted document from this computer."""
    d = doc_of(st, did)
    if not (d.get("gone") or {}).get("v"):
        raise ShareError("Only a deleted document can be removed from your computer. Ask its creator to delete it first.")
    d["ops"], d["cm"], d["img"] = {}, {}, {}


def is_gone(d) -> bool:
    return bool((d.get("gone") or {}).get("v"))


def for_publish(st: dict) -> dict:
    """The copy that goes to the group's gists: deleted documents are no longer synchronised (only the marker)."""
    docs = st.get("docs") or {}
    if not any(is_gone(d) for d in docs.values()):
        return st
    out = dict(st)
    out["docs"] = {k: (dict(d, ops={}, cm={}, img={}, pres={}) if is_gone(d) else d) for k, d in docs.items()}
    return out


def doc_append(st, author, did, frm, ops) -> int:
    """Append operations to the author's own log. `frm` is how many of the author's operations the sender already
    had stored; a resend of operations already stored is accepted (idempotent). Returns the new length of the log."""
    d = doc_of(st, did)
    if is_gone(d):
        raise ShareError("This document was deleted by its creator.")
    log = d.setdefault("ops", {}).setdefault(author, [])
    if not isinstance(ops, list) or not isinstance(frm, int) or frm < 0 or frm > len(log):
        raise ShareError("Your copy of this document is out of date. It has been refreshed: try again.")
    ops = ops[:2000]
    total = sum(len(o["t"]) for lg in d["ops"].values() for o in lg if o["k"] == "i")
    for i, raw in enumerate(ops):
        pos = frm + i
        if pos < len(log):
            clean = _clean_op(raw, author, _tail(log[:pos]) if pos else 0)
            if clean != log[pos]:
                raise ShareError("Your copy of this document is out of date. It has been refreshed: try again.")
            continue
        clean = _clean_op(raw, author, _tail(log))
        if not clean:
            raise ShareError("An edit was not valid and was refused.")
        if len(log) >= DOC_LIMITS["ops"] or (clean["k"] == "i" and total + len(clean["t"]) > DOC_LIMITS["chars"]):
            raise ShareError("This document is full. Export it and continue in a new document.")
        log.append(clean)
        if clean["k"] == "i":
            total += len(clean["t"])
    return len(log)


def swap_labels(st, author, key, did, swap: dict) -> bool:
    """[@Anon2020] becomes [@Rossi2020] in the text and in the author's own open suggestions: swap = {old label: new label}. The operations go
    in a log of their own (`key`), because the author's window may be adding to the usual one right now."""
    d = doc_of(st, did)
    if is_gone(d) or not swap:
        return False
    rx = re.compile(r"(?<![\w@./])@(" + "|".join(sorted(map(re.escape, swap), key=len, reverse=True)) + r")(?![\w@])")
    done = False
    for c in _cm_view(d)["comments"]:
        if c["by"] == author and c["state"] == "open" and c.get("rep") and rx.search(c["rep"]):
            edit_doc_comment(st, author, did, c["id"], rep=rx.sub(lambda m: "@" + swap[m[1]], c["rep"]))
            done = True
    live = [(i, ch) for i, ch, dead in doc_nodes(d) if not dead]
    found = list(rx.finditer("".join(ch for _i, ch in live)))
    if not found:
        return done
    c, at, ops = max([_op_end(o) for lg in d["ops"].values() for o in lg] or [0]) + 1, _now(), []
    for m in found:
        new, runs = swap[m[1]], []
        ops.append({"k": "i", "c": c, "a": list(live[m.start()][0]), "t": new, "at": at})
        c += len(new)
        for (n, a), _ch in live[m.start(1):m.end(1)]:
            if runs and runs[-1][1] == a and runs[-1][0] + runs[-1][2] == n:
                runs[-1][2] += 1
            else:
                runs.append([n, a, 1])
        ops.append({"k": "d", "c": c, "r": runs, "at": at})
        c += 1
    for k in range(0, len(ops), 2000):
        doc_append(st, key, did, len(d["ops"].get(key) or []), ops[k:k + 2000])
    return True


def doc_presence(st, opkey, did, anchor):
    """Report where this computer's cursor is (the character before it), or None. Informative only."""
    d = doc_of(st, did)
    if is_gone(d):
        return
    pres = d.setdefault("pres", {})
    a = [anchor[0], anchor[1]] if isinstance(anchor, (list, tuple)) and _id_ok(anchor) else None
    pres[opkey] = {"at": _now(), "a": a}
    if len(pres) > 40:                      # forget the oldest reports
        for k in sorted(pres, key=lambda k: pres[k].get("at") or "")[:len(pres) - 40]:
            del pres[k]


def _anchor_ok(v):
    return v is None or (isinstance(v, (list, tuple)) and len(v) == 2 and _id_ok(v[0]) and _id_ok(v[1]))


def _dcm(st, author, name, did, kind, cid=None, **f) -> str:
    d = doc_of(st, did)
    if len(d.setdefault("cm", {})) >= DOC_LIMITS["comments"]:
        raise ShareError("This document has too many comments.")
    if cid and (not OID_RE.match(str(cid)) or cid in d["cm"]):
        raise ShareError("That comment already exists.")
    cid = cid or uuid.uuid4().hex[:16]
    s = tick(st, author)
    d["cm"][cid] = {"k": kind, "by": author, "name": (name or "")[:60], "created": _now(), "at": _now(), "del": False, "s": s, "c": s[0], **f}
    return cid


def add_doc_comment(st, author, name, did, body, anchor=None, quote="", rep=None, parent=None, ins=False, cid=None, task=False) -> str:
    body = str(body or "").strip()[:DOC_LIMITS["body"]]
    if rep is None and not body and not (task and anchor and quote):     # a marked section can be a task without a note
        raise ShareError("Write a comment first.")
    if not _anchor_ok(anchor):
        raise ShareError("That selection is not valid.")
    d = doc_of(st, did)
    if is_gone(d):
        raise ShareError("This document was deleted by its creator.")
    if ins and (rep is None or not str(rep)):
        raise ShareError("Write the text to insert.")
    if parent and (d.get("cm") or {}).get(parent, {}).get("k") != "c":
        raise ShareError("That comment doesn't exist any more.")
    return _dcm(st, author, name, did, "c", cid=cid, body=body, anchor=[list(anchor[0]), list(anchor[1])] if anchor else None,
                quote=str(quote or "")[:300], rep=None if rep is None else clean_text(rep)[:DOC_LIMITS["body"]], parent=parent or None, ins=bool(ins))


def edit_doc_comment(st, author, did, cid, body=None, delete=False, **f):
    """Change one of your own comments or suggestions (a suggestion being typed grows: rep, anchor, quote, ins)."""
    e = (doc_of(st, did).get("cm") or {}).get(cid)
    if not e or e.get("k") != "c" or e["by"] != author:
        raise ShareError("You can only change your own comments.")
    if body is not None:
        e["body"] = str(body).strip()[:DOC_LIMITS["body"]]
    if "rep" in f:
        e["rep"] = None if f["rep"] is None else clean_text(f["rep"])[:DOC_LIMITS["body"]]
    if "anchor" in f:
        if not _anchor_ok(f["anchor"]):
            raise ShareError("That selection is not valid.")
        e["anchor"] = [list(f["anchor"][0]), list(f["anchor"][1])] if f["anchor"] else None
    if "quote" in f:
        e["quote"] = str(f["quote"] or "")[:300]
    if "ins" in f:
        e["ins"] = bool(f["ins"])
    if delete:
        e["del"] = True
    e["at"] = _now()
    e["s"] = tick(st, author)


def resolve_doc_comment(st, author, name, did, cid, state):
    d = doc_of(st, did)
    if (d.get("cm") or {}).get(cid, {}).get("k") != "c" or state not in RES_STATES:
        raise ShareError("That comment doesn't exist any more.")
    return _dcm(st, author, name, did, "res", on=cid, v=state)


def assign_doc_comment(st, author, name, did, cid, to=None, due=""):
    """Make a comment (or a marked section of the text) a task: for some members of the group, with a deadline.
    Anyone who can write may do it; the newest assignment of a comment is the one that counts. Empty = no assignment."""
    d = doc_of(st, did)
    c = (d.get("cm") or {}).get(cid)
    if not c or c.get("k") != "c" or c.get("del"):
        raise ShareError("That comment doesn't exist any more.")
    ppl = clean_people(to)[:6]
    due = str(due or "").strip()
    if due and (not DATE_RE.match(due) or not _valid_date(due)):
        raise ShareError("That deadline is not a valid date.")
    for e in d["cm"].values():       # my earlier assignment of this comment is changed in place (the log stays small)
        if e.get("k") == "asg" and e.get("on") == cid and e.get("by") == author:
            e.update(to=ppl, due=due, **{"del": False})
            e["at"] = _now()
            e["s"] = tick(st, author)
            return
    _dcm(st, author, name, did, "asg", on=cid, to=ppl, due=due)


def _valid_date(v) -> bool:
    try:
        datetime.strptime(v, "%Y-%m-%d")
        return True
    except ValueError:
        return False


def add_snap(st, author, name, did, label) -> str:
    d = doc_of(st, did)
    upto = max([_op_end(o) for lg in (d.get("ops") or {}).values() for o in lg] or [0])
    return _dcm(st, author, name, did, "snap", label=" ".join(str(label or "").split())[:80] or "Saved version", upto=upto)


def _cm_view(d) -> dict:
    """Comments with replies, suggestions and their state; and the named versions."""
    cm = {k: v for k, v in (d.get("cm") or {}).items()}
    state = {}
    for k, v in sorted(cm.items(), key=lambda kv: (kv[1].get("s") or [0, ""])[0:2]):
        if v.get("k") == "res" and not v.get("del"):
            state[v.get("on")] = v.get("v")
    asg = {}
    for k, v in sorted(cm.items(), key=lambda kv: (kv[1].get("s") or [0, ""])[0:2]):
        if v.get("k") == "asg" and not v.get("del"):
            asg[v.get("on")] = {"to": v.get("to") or [], "due": v.get("due") or "", "by": v.get("by"), "at": v.get("at")}
    out, snaps = [], []
    for k, v in cm.items():
        if v.get("del"):
            continue
        if v.get("k") == "c":
            a = asg.get(k)
            out.append({**v, "id": k, "state": state.get(k) or "open", "assign": a if a and (a["to"] or a["due"]) else None})
        elif v.get("k") == "snap":
            snaps.append({**v, "id": k})
    key = lambda x: (x.get("created") or "", x["id"])
    return {"comments": sorted(out, key=key), "snaps": sorted(snaps, key=key)}


def doc_stats(d) -> dict:
    nodes = doc_nodes(d)
    text = "".join(ch for _i, ch, dead in nodes if not dead)
    ats = [o.get("at") or "" for lg in (d.get("ops") or {}).values() for o in lg]
    return {"chars": len(text), "words": len(docexport.no_layout(text).split()), "authors": sorted({au_base(a) for a, lg in (d.get("ops") or {}).items() if lg}),
            "updated": max(ats or [d.get("created") or ""])}


def _merge_docs(a: dict, b: dict) -> dict:
    out = {}
    for did in set(a) | set(b):
        x, y = a.get(did), b.get(did)
        if not x or not y:
            out[did] = json.loads(json.dumps(x or y))
            continue
        m = {"by": min(x.get("by") or "", y.get("by") or "") or x.get("by") or y.get("by"),
             "created": min(x.get("created") or "9", y.get("created") or "9")}
        for k in ("title", "arch", "gone", "rs", "sub", "lay"):
            p, q = x.get(k) or {}, y.get(k) or {}
            m[k] = dict(q if newer(q.get("s"), p.get("s")) else p)
        m["ops"] = {}
        for au in set(x.get("ops") or {}) | set(y.get("ops") or {}):
            lx, ly = (x.get("ops") or {}).get(au) or [], (y.get("ops") or {}).get(au) or []
            if len(lx) != len(ly):
                best = lx if len(lx) > len(ly) else ly
            else:
                best = lx if json.dumps(lx, sort_keys=True) >= json.dumps(ly, sort_keys=True) else ly
            m["ops"][au] = [dict(o) for o in best]
        m["pres"] = {}                      # who is where (only informative): the newest report of each computer wins
        for k in set(x.get("pres") or {}) | set(y.get("pres") or {}):
            p, q = (x.get("pres") or {}).get(k), (y.get("pres") or {}).get(k)
            m["pres"][k] = dict(q if q and (not p or (q.get("at") or "") > (p.get("at") or "")) else p)
        m["cm"] = _merge_notes(x.get("cm") or {}, y.get("cm") or {})
        m["img"] = {}
        for iid in set(x.get("img") or {}) | set(y.get("img") or {}):
            p, q = (x.get("img") or {}).get(iid), (y.get("img") or {}).get(iid)
            m["img"][iid] = dict(p if p and (not q or (p.get("at") or "") >= (q.get("at") or "")) else q)     # the newest word wins: added, or removed
        out[did] = m
    return out


def _doc_stamps(docs) -> int:
    c = 0
    for d in docs.values():
        for k in ("title", "arch", "gone", "rs", "sub", "lay"):
            c = max(c, ((d.get(k) or {}).get("s") or [0])[0])
        for n in (d.get("cm") or {}).values():
            c = max(c, (n.get("s") or [0])[0])
    return c


def _validate_docs(raw) -> dict:
    out = {}
    for did, d in list((raw if isinstance(raw, dict) else {}).items())[:DOC_LIMITS["docs"]]:
        if not (ID_RE.match(str(did)) and isinstance(d, dict)):
            continue
        by = str(d.get("by") or "")
        if not (NAME_RE.match(by) or by.startswith("local-")):
            continue
        doc = {"by": by, "created": str(d.get("created") or "")[:40], "ops": {}, "cm": {}, "img": _validate_imgs(d.get("img"))}
        for k, dflt in (("title", "Untitled document"), ("arch", False), ("gone", False)):
            v = d.get(k) if isinstance(d.get(k), dict) else {}
            stp = _stamp(v.get("s"))
            if k == "title":
                doc[k] = {"v": " ".join(str(v.get("v") or "").split())[:DOC_LIMITS["title"]] or dflt, "s": stp}
            else:
                doc[k] = {"v": bool(v.get("v")), "s": stp}
        rsv = d.get("rs") if isinstance(d.get("rs"), dict) else {}
        sbv = d.get("sub") if isinstance(d.get("sub"), dict) else {}
        doc["sub"] = {"v": submission.clean_sub(sbv.get("v")), "s": _stamp(sbv.get("s"))}
        lyv = d.get("lay") if isinstance(d.get("lay"), dict) else {}
        doc["lay"] = {"v": docexport.clean_layout(lyv.get("v")), "s": _stamp(lyv.get("s"))}
        doc["rs"] = {"v": (str(rsv.get("v") or "")[:24] if re.fullmatch(r"[a-z0-9_-]*", str(rsv.get("v") or "")) else ""), "s": _stamp(rsv.get("s"))}
        for au, log in list((d.get("ops") if isinstance(d.get("ops"), dict) else {}).items())[:MAX_MEMBERS * 4]:
            if not au_ok(au) or not isinstance(log, list):
                continue
            ok, last = [], 0
            for raw_op in log[:DOC_LIMITS["ops"]]:
                op = _clean_op(raw_op, au, last)
                if not op:
                    break          # a log is cut at its first invalid operation
                ok.append(op)
                last = _op_end(op)
            if ok:
                doc["ops"][str(au)] = ok
        doc["pres"] = {}
        for k, p in list((d.get("pres") if isinstance(d.get("pres"), dict) else {}).items())[:MAX_MEMBERS]:
            if au_ok(k) and isinstance(p, dict) and isinstance(p.get("at"), str):
                an = p.get("a")
                doc["pres"][str(k)] = {"at": p["at"][:30], "a": [an[0], an[1]] if isinstance(an, (list, tuple)) and _id_ok(an) else None}
        for cid, n in list((d.get("cm") if isinstance(d.get("cm"), dict) else {}).items())[:DOC_LIMITS["comments"]]:
            if not (isinstance(n, dict) and OID_RE.match(str(cid)) and n.get("k") in DOC_KINDS):
                continue
            who, stp = str(n.get("by") or ""), _stamp(n.get("s"))
            if not (NAME_RE.match(who) or who.startswith("local-")) or not stp or stp[1] != who:
                continue
            e = {"k": n["k"], "by": who, "name": str(n.get("name") or "")[:60], "created": str(n.get("created") or "")[:40],
                 "at": str(n.get("at") or "")[:40], "del": bool(n.get("del")), "s": stp,
                 "c": n["c"] if isinstance(n.get("c"), int) and 0 <= n["c"] <= stp[0] else stp[0]}
            if n["k"] == "c":
                an = n.get("anchor")
                e.update(body=str(n.get("body") or "")[:DOC_LIMITS["body"]], quote=str(n.get("quote") or "")[:300],
                         anchor=[list(an[0]), list(an[1])] if _anchor_ok(an) and an else None,
                         rep=None if n.get("rep") is None else clean_text(n.get("rep"))[:DOC_LIMITS["body"]],
                         parent=str(n["parent"]) if OID_RE.match(str(n.get("parent") or "")) else None, ins=bool(n.get("ins")))
            elif n["k"] == "asg":
                if not OID_RE.match(str(n.get("on") or "")) or not isinstance(n.get("to"), list):
                    continue
                dd = str(n.get("due") or "")
                if dd and not (DATE_RE.match(dd) and _valid_date(dd)):
                    continue
                e.update(on=str(n["on"]), to=clean_people(n["to"])[:6], due=dd)
            elif n["k"] == "res":
                if n.get("v") not in RES_STATES or not OID_RE.match(str(n.get("on") or "")):
                    continue
                e.update(on=str(n["on"]), v=n["v"])
            else:
                e.update(label=" ".join(str(n.get("label") or "").split())[:80],
                         upto=n["upto"] if isinstance(n.get("upto"), int) and 0 <= n["upto"] < 10 ** 10 else 0)
            doc["cm"][str(cid)] = e
        out[str(did)] = doc
    return out


def _trust_docs(st, owner, copy, logs=True):
    their = copy.get("docs") or {}
    for did, d in (st.get("docs") or {}).items():
        t = their.get(did) or {}
        if is_gone(d) or is_gone(t):
            continue        # a deleted document is no longer synchronised: everybody keeps what they have
        for k in list((d.get("ops") or {}) if logs else ()):
            if k == owner:                      # the old shared log of this person: their own copy decides
                if k in (t.get("ops") or {}):
                    d["ops"][k] = [dict(o) for o in t["ops"][k]]
                else:
                    del d["ops"][k]
            elif k.startswith(owner + "~"):     # one log per computer: never roll back to an older copy, never drop one
                mine, theirs = d["ops"][k], (t.get("ops") or {}).get(k)
                if theirs is not None and (len(theirs) >= len(mine) or mine[:len(theirs)] != theirs):
                    d["ops"][k] = [dict(o) for o in theirs]
        for iid, e in list((d.get("img") or {}).items()):
            if e.get("by") == owner and iid not in (t.get("img") or {}):
                del d["img"][iid]
        for cid, e in list((d.get("cm") or {}).items()):
            if e.get("by") != owner:
                continue
            te = (t.get("cm") or {}).get(cid)
            if te is None:
                del d["cm"][cid]
            elif e != te:
                d["cm"][cid] = dict(te)


def members(st) -> dict:
    """Current members: {name: repo}."""
    return {k: v.get("repo", "") for k, v in st.get("members", {}).items() if present(v)}


def items(st) -> dict:
    return {k: e for k, e in st.get("items", {}).items() if present(e)}


def merge(a: dict, b: dict) -> dict:
    """Combine two copies of the same list. Commutative, associative and idempotent."""
    if a.get("id") != b.get("id"):
        raise ShareError("These are two different groups.")
    out = {"papershelf_shared": FORMAT, "id": a["id"], "clock": max(clock(a), clock(b)),
           "updated_at": max(a.get("updated_at") or "", b.get("updated_at") or ""),
           "publisher": a.get("publisher") or b.get("publisher") or ""}
    if a.get("kind") == "doc" or b.get("kind") == "doc":
        out["kind"] = "doc"
    if a.get("sealed") or b.get("sealed"):
        out["sealed"] = dict(min([x["sealed"] for x in (a, b) if x.get("sealed")], key=lambda x: (x["at"], x["by"], x["born"])))
    for k in ("name", "description"):
        x, y = a.get(k) or {"v": "", "s": None}, b.get(k) or {"v": "", "s": None}
        out[k] = dict(x if not newer(y.get("s"), x.get("s")) else y)
    out["members"] = {}
    for name in set(a.get("members", {})) | set(b.get("members", {})):
        x, y = a["members"].get(name), b["members"].get(name)
        if not x or not y:
            out["members"][name] = dict(x or y)
            continue
        out["members"][name] = {"add": latest(x.get("add"), y.get("add")), "rem": latest(x.get("rem"), y.get("rem")),
                                "repo": (y if newer(y.get("add"), x.get("add")) else x).get("repo") or x.get("repo") or y.get("repo") or ""}
    ca, cb = a.get("creator"), b.get("creator")
    if ca or cb:
        out["creator"] = dict(min([c for c in (ca, cb) if c], key=lambda c: c.get("at") or "9"))
    pa, pb = a.get("profiles") or {}, b.get("profiles") or {}
    if pa or pb:
        out["profiles"] = {}
        for who in set(pa) | set(pb):
            cands = [p for p in (pa.get(who), pb.get(who)) if p and p.get("s") and p["s"][1] == who]
            if cands:
                best = cands[0]
                for c in cands[1:]:
                    if newer(c.get("s"), best.get("s")):
                        best = c
                out["profiles"][who] = dict(best)
    if a.get("live") or b.get("live"):
        la, lb = a.get("live") or {}, b.get("live") or {}
        out["live"] = {}
        for who in set(la) | set(lb):
            x, y = la.get(who), lb.get(who)
            out["live"][who] = dict(y if y and (not x or newer(y.get("s"), x.get("s"))) else x)
    out["items"] = {}
    for key in set(a.get("items", {})) | set(b.get("items", {})):
        x, y = a["items"].get(key), b["items"].get(key)
        if not x or not y:
            out["items"][key] = dict(x or y)
            continue
        n_au = lambda e: len((e.get("meta") or {}).get("authors") or [])
        src = y if newer(y.get("add"), x.get("add")) or (x.get("add") == y.get("add") and n_au(y) > n_au(x)) else x          # versions before 4.18 keep only 40 authors
        out["items"][key] = {"meta": src.get("meta") or x.get("meta") or y.get("meta"),
                             "add": latest(x.get("add"), y.get("add")), "rem": latest(x.get("rem"), y.get("rem"))}
        notes = _merge_notes(x.get("notes") or {}, y.get("notes") or {})
        if notes:
            out["items"][key]["notes"] = notes
        cells = {}
        for cid in set(x.get("cells") or {}) | set(y.get("cells") or {}):
            c = _merge_notes((x.get("cells") or {}).get(cid) or {}, (y.get("cells") or {}).get(cid) or {})
            if c:
                cells[cid] = c
        if cells:
            out["items"][key]["cells"] = cells
    cols = _merge_cols(a.get("cols") or {}, b.get("cols") or {})
    if cols:
        out["cols"] = cols
    if a.get("lab") or b.get("lab"):
        out["lab"] = _merge_lab(a.get("lab"), b.get("lab"))
    if a.get("docs") or b.get("docs"):
        out["docs"] = _merge_docs(a.get("docs") or {}, b.get("docs") or {})
    if a.get("aliases") or b.get("aliases"):
        out["aliases"] = {}
        for loc in set(a.get("aliases") or {}) | set(b.get("aliases") or {}):
            c = [x for x in ((a.get("aliases") or {}).get(loc), (b.get("aliases") or {}).get(loc)) if x]
            if len({x.get("v") for x in c}) > 1 or any(x.get("x") for x in c):   # two people claim it: nobody gets it
                out["aliases"][loc] = {"v": "", "x": True, "s": max((x["s"] for x in c), key=tuple)}
            else:
                out["aliases"][loc] = dict(c[0])
    return out


def validate(data) -> dict:
    """Check and clean a list file read from someone else's repository (never trust it blindly)."""
    if not isinstance(data, dict) or data.get("papershelf_shared") != FORMAT:
        raise ShareError("This is not a PaperShelf group.")
    lid = str(data.get("id") or "")
    if not ID_RE.match(lid):
        raise ShareError("This group has an invalid id.")
    st = {"papershelf_shared": FORMAT, "id": lid, "clock": 0, "updated_at": str(data.get("updated_at") or "")[:40],
          "publisher": str(data.get("publisher") or "")[:60], "members": {}, "items": {}}
    if data.get("kind") == "doc":
        st["kind"] = "doc"
    if isinstance(data.get("sealed"), dict):
        z = data["sealed"]
        st["sealed"] = {"at": str(z.get("at") or "")[:40], "by": str(z.get("by") or "")[:60], "born": z.get("born") is True}
    for k, lim in (("name", 120), ("description", 1000)):
        v = data.get(k) if isinstance(data.get(k), dict) else {}
        st[k] = {"v": str(v.get("v") or "")[:lim], "s": _stamp(v.get("s"))}
    raw_members = data.get("members") if isinstance(data.get("members"), dict) else {}
    for name, m in list(raw_members.items())[:MAX_MEMBERS]:
        if not isinstance(m, dict) or not (NAME_RE.match(str(name)) or str(name).startswith("local-")):
            continue
        repo = str(m.get("repo") or "")
        st["members"][str(name)] = {"repo": repo if (REPO_RE.match(repo) or SRC_RE.match(repo)) else "", "add": _stamp(m.get("add")),
                                    "rem": _stamp(m.get("rem"))}
    raw_items = data.get("items") if isinstance(data.get("items"), dict) else {}
    for key, e in list(raw_items.items())[:MAX_ITEMS]:
        if not isinstance(e, dict) or not isinstance(e.get("meta"), dict):
            continue
        meta = clean_meta(e["meta"])
        if not (meta.get("title") or meta.get("doi")):
            continue
        item = {"meta": meta, "add": _stamp(e.get("add")), "rem": _stamp(e.get("rem"))}
        raw_notes = e.get("notes") if isinstance(e.get("notes"), dict) else {}
        notes = {}
        for nid, n in list(raw_notes.items())[:300]:
            if not (isinstance(n, dict) and re.match(r"^[a-f0-9]{8,32}$", str(nid))):
                continue
            by = str(n.get("by") or "")
            stp = _stamp(n.get("s"))
            if not (NAME_RE.match(by) or by.startswith("local-")) or not stp or stp[1] != by:
                continue  # a version not written by the note's author is ignored
            notes[str(nid)] = {"by": by, "name": str(n.get("name") or "")[:60], "body": str(n.get("body") or "")[:MAX_NOTE],
                               "created": str(n.get("created") or "")[:40], "at": str(n.get("at") or "")[:40],
                               "del": bool(n.get("del")), "s": stp,
                               "c": n["c"] if isinstance(n.get("c"), int) and 0 <= n["c"] <= stp[0] else stp[0]}
        if notes:
            item["notes"] = notes
        raw_cells = e.get("cells") if isinstance(e.get("cells"), dict) else {}
        cells = {}
        for cid, cell in list(raw_cells.items())[:MAX_COLS * 2]:
            if not (COL_RE.match(str(cid)) and isinstance(cell, dict)):
                continue
            ok = {}
            for eid, n in list(cell.items())[:200]:
                if not (isinstance(n, dict) and re.match(r"^[a-f0-9]{8,32}$", str(eid))):
                    continue
                by, stp = str(n.get("by") or ""), _stamp(n.get("s"))
                if not (NAME_RE.match(by) or by.startswith("local-")) or not stp or stp[1] != by:
                    continue
                ok[str(eid)] = {"by": by, "name": str(n.get("name") or "")[:60], "body": str(n.get("body") or "")[:MAX_CELL],
                                "created": str(n.get("created") or "")[:40], "at": str(n.get("at") or "")[:40],
                                "del": bool(n.get("del")), "s": stp,
                                "c": n["c"] if isinstance(n.get("c"), int) and 0 <= n["c"] <= stp[0] else stp[0]}
            if ok:
                cells[str(cid)] = ok
        if cells:
            item["cells"] = cells
        st["items"][item_key(meta)] = item
    raw_p = data.get("profiles") if isinstance(data.get("profiles"), dict) else {}
    for who, pr in list(raw_p.items())[:MAX_MEMBERS]:
        stp = _stamp(pr.get("s")) if isinstance(pr, dict) else None
        if stp and stp[1] == who and (NAME_RE.match(str(who)) or str(who).startswith("local-")):
            st.setdefault("profiles", {})[str(who)] = {"name": " ".join(str(pr.get("name") or "").split())[:60],
                                                       "since": str(pr.get("since") or "")[:40], "s": stp}
    raw_live = data.get("live") if isinstance(data.get("live"), dict) else {}
    for who, x in list(raw_live.items())[:MAX_MEMBERS]:
        stp = _stamp(x.get("s")) if isinstance(x, dict) else None
        if stp and NAME_RE.match(str(who)) and GIST_RE.match(str(x.get("g") or "")):
            st.setdefault("live", {})[str(who)] = {"g": str(x["g"]), "s": stp}
    raw_cols = data.get("cols") if isinstance(data.get("cols"), dict) else {}
    for cid, col in list(raw_cols.items())[:MAX_COLS * 2]:
        stp = _stamp(col.get("s")) if isinstance(col, dict) else None
        if stp and COL_RE.match(str(cid)) and (NAME_RE.match(stp[1]) or stp[1].startswith("local-")):
            try:
                pos = float(col.get("pos") or 0)
            except (TypeError, ValueError):
                pos = 0.0
            st.setdefault("cols", {})[str(cid)] = {"name": " ".join(str(col.get("name") or "").split())[:60] or "Column",
                                                   "pos": pos, "del": bool(col.get("del")), "s": stp}
    c = data.get("creator") if isinstance(data.get("creator"), dict) else None
    if c and (NAME_RE.match(str(c.get("by") or "")) or str(c.get("by") or "").startswith("local-")):
        st["creator"] = {"by": str(c["by"])[:60], "name": str(c.get("name") or "")[:60], "at": str(c.get("at") or "")[:40]}
    if data.get("lab"):
        st["lab"] = _validate_lab(data.get("lab"))
    if data.get("docs"):
        st["docs"] = _validate_docs(data.get("docs"))
    raw_al = data.get("aliases") if isinstance(data.get("aliases"), dict) else {}
    for loc, x in list(raw_al.items())[:MAX_MEMBERS * 2]:
        stp = _stamp(x.get("s")) if isinstance(x, dict) else None
        v = str((x or {}).get("v") or "") if isinstance(x, dict) else ""
        if stp and str(loc).startswith("local-") and len(str(loc)) <= 40 and NAME_RE.match(v) and stp[1] == v:
            st.setdefault("aliases", {})[str(loc)] = {"v": v, "s": stp}
        elif stp and str(loc).startswith("local-") and len(str(loc)) <= 40 and x.get("x"):
            st.setdefault("aliases", {})[str(loc)] = {"v": "", "x": True, "s": stp}
    st["clock"] = clock(st)
    return st


def summary(st: dict) -> dict:
    its = items(st)
    return {"id": st["id"], "name": st["name"]["v"], "description": (st.get("description") or {}).get("v", ""), "kind": st.get("kind") or "",
            "papers": len(its), "members": members(st), "updated_at": st.get("updated_at"),
            "creator": ({**st["creator"], "by": canon(st, st["creator"].get("by")),
                         "name": st["creator"].get("name") or profiles(st).get(st["creator"].get("by")) or ""} if st.get("creator") else {}),
            "notes": sum(len(notes_of(e)) for e in its.values()),
            "people": people(st)}


def people(st: dict) -> list:
    """Who takes part: every member with the name they chose, when they joined and what they contributed."""
    its, prof = items(st), st.get("profiles") or {}
    added, notes = {}, {}
    for e in its.values():
        a = canon(st, (e.get("add") or [0, ""])[1])
        added[a] = added.get(a, 0) + 1
        for n in notes_of(e):
            notes[canon(st, n["by"])] = notes.get(canon(st, n["by"]), 0) + 1
    creator = canon(st, (st.get("creator") or {}).get("by"))
    out = []
    for name, m in members(st).items():
        pr = prof.get(name) or {}
        out.append({"id": name, "name": pr.get("name") or "", "since": pr.get("since") or "", "joined": bool(m),
                    "creator": name == creator, "papers": added.get(name, 0), "notes": notes.get(name, 0)})
    return sorted(out, key=lambda p: (not p["creator"], not p["joined"], (p["name"] or p["id"]).lower()))


# --------------------------------------------------------------------------- where lists live
# A "source" is where a member keeps their copies: "gist:<id>" (current) or "owner/repo" (version 1.9).
def is_gist(src: str) -> bool:
    return bool(SRC_RE.match(src or ""))


def file_for(src: str, kind: str, list_id: str = "") -> str:
    if is_gist(src):
        return "index.json" if kind == "index" else f"list-{list_id}.json"
    return "index.json" if kind == "index" else f"collections/{list_id}.json"


def list_path(list_id: str) -> str:  # version 1.9 layout
    return f"collections/{list_id}.json"


def parse_code(text: str):
    """What the user typed to join -> (owner, source, list_id or None).

    Accepted: "owner/<gist-id>/<list-id>" (the code shown in PaperShelf), "owner/<gist-id>",
    a gist.github.com link, and the version-1.9 forms "owner", "owner/<list-id>", github.com links."""
    t = (text or "").strip().strip("/").removesuffix(".json")
    if t.startswith(("http://", "https://")):
        u = urlparse(t)
        parts = [p for p in u.path.split("/") if p]
        if u.netloc.endswith("gist.github.com") or u.netloc.endswith("gist.githubusercontent.com"):
            gid = next((p for p in parts if GIST_RE.match(p)), None)
            if not gid or not parts:
                raise ShareError("That gist link is incomplete.")
            lid = (u.fragment or "").removeprefix("list-")
            return parts[0], "gist:" + gid, lid if ID_RE.match(lid or "") else None
        if u.netloc.endswith("raw.githubusercontent.com") and len(parts) >= 2:
            lid = parts[-1] if ID_RE.match(parts[-1]) else None
            return parts[0], f"{parts[0]}/{parts[1]}", lid
        if u.netloc.endswith("github.com") and parts:
            owner = parts[0]
            repo = parts[1] if len(parts) > 1 else DEFAULT_REPO_NAME
            lid = parts[-1] if ID_RE.match(parts[-1]) and len(parts) > 2 else None
            return owner, f"{owner}/{repo}", lid
        raise ShareError("That link is not a GitHub address.")
    parts = [p for p in re.split(r"[/:\s#]+", t) if p]
    if not parts or not NAME_RE.match(parts[0]):
        raise ShareError("Paste the code your colleague gave you (it looks like  MarioRossi/1a2b3c…/9f8e…).")
    owner = parts[0]
    if len(parts) >= 2 and GIST_RE.match(parts[1]):
        lid = parts[2] if len(parts) > 2 and ID_RE.match(parts[2]) else None
        return owner, "gist:" + parts[1], lid
    if len(parts) == 1:
        return owner, f"{owner}/{DEFAULT_REPO_NAME}", None
    if ID_RE.match(parts[1]):
        return owner, f"{owner}/{DEFAULT_REPO_NAME}", parts[1]
    return owner, f"{owner}/{parts[1]}", parts[2] if len(parts) > 2 and ID_RE.match(parts[2]) else None


def make_code(owner: str, src: str, list_id: str = "", key: str = "") -> str:
    if is_gist(src):
        return f"{owner}/{src[5:]}" + (f"/{list_id}" if list_id else "") + (f"/{key}" if list_id and key else "")
    return f"{owner}/{list_id}" if list_id else owner


def code_key(text: str) -> str:
    """The key at the end of the code of an encrypted group, '' if there is none."""
    parts = [p for p in re.split(r"[/:\s#]+", (text or "").strip()) if p]
    return parts[3] if len(parts) == 4 and GIST_RE.match(parts[1]) and re.fullmatch(r"[A-Za-z0-9_-]{43}", parts[3]) else ""


def mark_sealed(st, author, born: bool):
    """The group is encrypted on GitHub from now on (see vault.py). born: it never was there in any other way."""
    st["sealed"] = {"at": _now(), "by": author, "born": born}
    tick(st, author)


def join_comment(member: str, src: str, list_id: str) -> str:
    return JOIN_PREFIX + " " + json.dumps({"member": member, "src": src, "list": list_id})


def parse_join_comment(body: str):
    body = (body or "").strip()
    if not body.startswith(JOIN_PREFIX):
        return None
    try:
        d = json.loads(body[len(JOIN_PREFIX):].strip())
    except ValueError:
        return None
    if not (isinstance(d, dict) and NAME_RE.match(str(d.get("member") or "")) and SRC_RE.match(str(d.get("src") or ""))
            and ID_RE.match(str(d.get("list") or ""))):
        return None
    return d


def _wait_text(sec) -> str:
    return f"{max(1, round(sec))} seconds" if sec < 90 else f"{round(sec / 60)} minutes"


LIVE_PREFIX = "PaperShelf online:"


def live_comment(member: str, gid: str, list_id: str) -> str:
    """A reader is in no list of the group: they tell its creator where they show that they are online."""
    return LIVE_PREFIX + " " + json.dumps({"member": member, "live": gid, "list": list_id})


def parse_live_comment(body: str):
    body = (body or "").strip()
    if not body.startswith(LIVE_PREFIX):
        return None
    try:
        d = json.loads(body[len(LIVE_PREFIX):].strip())
    except ValueError:
        return None
    if not (isinstance(d, dict) and NAME_RE.match(str(d.get("member") or "")) and GIST_RE.match(str(d.get("live") or ""))
            and ID_RE.match(str(d.get("list") or ""))):
        return None
    return {"member": d["member"], "live": d["live"], "list": d["list"]}


class RateLimited(ShareError):
    """GitHub asked to slow down: nothing is lost, the work goes on when the pause is over."""


class Unreachable(ShareError):
    """GitHub did not answer: no internet connection, or a very slow one."""


class WriteBudget:
    """GitHub accepts about 500 writes an hour from one account (and 80 a minute). Writes are quick as long as there are few of
    them and get slower while somebody writes without a break, so that GitHub never has to stop them."""
    CAP, PER_HOUR = 110, 370

    def __init__(self):
        self.left, self.t, self.lock = float(self.CAP), time.monotonic(), threading.Lock()

    def _fill(self):
        t = time.monotonic()
        self.left = min(self.CAP, self.left + (t - self.t) * self.PER_HOUR / 3600)
        self.t = t

    def spend(self):
        with self.lock:
            self._fill()
            self.left -= 1

    def gap(self) -> float:
        """Seconds to leave between two writes right now."""
        with self.lock:
            self._fill()
            n = self.left
        return 1.0 if n > 70 else 2.0 if n > 45 else 4.0 if n > 25 else 7.0 if n > 8 else 10.0 if n > 0 else 20.0


BUDGET = WriteBudget()
_HTTP = requests.Session()          # connections stay open: no new handshake for every request
_HTTP.mount("https://", requests.adapters.HTTPAdapter(pool_connections=8, pool_maxsize=24))
_PAUSE = {}                         # token -> until when GitHub asked not to be called
_ETAGS = {}                         # (gist, token) -> (etag, files, owner): what did not change is not downloaded again
_CLOCK = {"off": 0.0}               # GitHub's clock minus this computer's


def github_time() -> float:
    """The time on GitHub's clock: the same for everybody, also when a computer's clock is wrong."""
    return time.time() + _CLOCK["off"]


def pause_left(token: str) -> float:
    return max(0.0, _PAUSE.get(token or "", 0) - time.time())


class GitHub:
    """Reads and writes the small JSON files of the shared labels (gists; 1.9 repositories read-only)."""

    def __init__(self, token: str = "", timeout: int = 20):
        self.token = (token or "").strip()
        self.timeout = timeout
        self._gists = {}  # gist id -> files, cached for one update round
        self._pre = {}     # gist id -> files (or the error), read ahead all together
        self._owners = {}  # gist id -> GitHub login of its owner (checked when reading a member's copy)

    def _headers(self, auth=True):
        h = {"Accept": "application/vnd.github+json", "User-Agent": "PaperShelf-sharing"}
        if auth and self.token:
            h["Authorization"] = f"Bearer {self.token}"
        return h

    def _req(self, method, url, **kw):
        key = self.token if "Authorization" in (kw.get("headers") or {}) else ""
        left = pause_left(key)
        if left:
            raise RateLimited(f"GitHub asked PaperShelf to slow down. It goes on by itself in {_wait_text(left)}; nothing is lost.")
        if method != "GET":
            BUDGET.spend()
        for attempt in (0, 1):
            try:
                r = _HTTP.request(method, url, timeout=self.timeout, **kw)
                break
            except requests.exceptions.ConnectionError as exc:
                if attempt or method == "POST" or isinstance(exc, requests.exceptions.ConnectTimeout):       # (a connection kept open may have been closed by the other side: once more)
                    raise Unreachable(f"Could not reach GitHub ({exc.__class__.__name__}). Check your internet connection.") from exc
            except requests.exceptions.RequestException as exc:
                raise Unreachable(f"Could not reach GitHub ({exc.__class__.__name__}). Check your internet connection.") from exc
        try:
            _CLOCK["off"] = parsedate_to_datetime(r.headers["Date"]).timestamp() - time.time() if abs(
                parsedate_to_datetime(r.headers["Date"]).timestamp() - time.time()) > 3 else 0.0
        except (KeyError, TypeError, ValueError):
            pass
        if r.status_code in (403, 429):
            after, gone = r.headers.get("Retry-After") or "", r.headers.get("X-RateLimit-Remaining") == "0"
            if r.status_code == 429 or after or gone or "rate limit" in r.text[:2000].lower():
                try:
                    wait = float(after) if after else float(r.headers.get("X-RateLimit-Reset") or 0) - time.time() if gone else 60.0
                except ValueError:
                    wait = 60.0
                wait = min(3600.0, max(5.0, wait))
                _PAUSE[key] = time.time() + wait
                raise RateLimited(f"GitHub asked PaperShelf to slow down. It goes on by itself in {_wait_text(wait)}; nothing is lost.")
        return r

    def _json(self, raw, where):
        try:
            return json.loads(raw)
        except (ValueError, TypeError):
            raise ShareError(f"The shared file {where} is damaged.")

    # ---- account and gist
    def whoami(self) -> str:
        if not self.token:
            raise ShareError("Paste your GitHub token first (Settings → Groups).")
        r = self._req("GET", f"{API}/user", headers=self._headers())
        if r.status_code == 401:
            raise ShareError("GitHub doesn't accept this token (wrong or expired).")
        if r.status_code != 200:
            raise ShareError(f"GitHub answered {r.status_code}.")
        return r.json().get("login") or ""

    def find_or_create_gist(self, description: str = GIST_DESCRIPTION, files: dict | None = None) -> str:
        """Your shared-labels gist (or the one with this description): found among your gists, or created (secret)."""
        page = 1
        while page <= 10:
            r = self._req("GET", f"{API}/gists", headers=self._headers(), params={"per_page": 100, "page": page})
            if r.status_code in (401, 403, 404):
                raise ShareError(NEEDS_GISTS)
            if r.status_code != 200:
                raise ShareError(f"GitHub answered {r.status_code}.")
            batch = r.json()
            for g in batch:
                if g.get("description") == description:
                    return g["id"]
            if len(batch) < 100:
                break
            page += 1
        body = {"description": description, "public": False, "files": {n: {"content": json.dumps(d) + "\n"} for n, d in (
            files or {"index.json": {"papershelf_shared": FORMAT, "lists": []}}).items()}}
        r = self._req("POST", f"{API}/gists", headers=self._headers(), json=body)
        if r.status_code in (401, 403, 404, 422):
            raise ShareError(NEEDS_GISTS)
        if r.status_code not in (200, 201):
            raise ShareError(f"GitHub answered {r.status_code} while creating the gist.")
        return r.json()["id"]

    def prefetch(self, gids):
        """Read several gists at the same time; the next read of each one uses what arrived here."""
        gids = [x for x in dict.fromkeys(gids) if x not in self._gists and x not in self._pre]
        if len(gids) < 2 or not self.token:
            return

        def one(gid):
            try:
                return gid, self._gist_get(gid)
            except ShareError as exc:
                return gid, exc
        with ThreadPoolExecutor(max_workers=min(8, len(gids))) as ex:
            self._pre.update(ex.map(one, gids))

    def _gist_files(self, gid: str, fresh: bool):
        if gid in self._pre:
            got = self._pre.pop(gid)
            if isinstance(got, ShareError):
                raise got
            self._gists[gid] = got
            return got
        if gid in self._gists and not fresh:
            return self._gists[gid]
        self._gists[gid] = files = self._gist_get(gid)
        return files

    def _gist_get(self, gid: str):
        """The files of a gist, None if it doesn't exist. What did not change since the last time costs nothing (ETag)."""
        key, auth = (gid, self.token), True
        old = _ETAGS.get(key)
        h = self._headers()
        r = self._req("GET", f"{API}/gists/{gid}", headers={**h, "If-None-Match": old[0]} if old else h)
        if r.status_code == 304 and old:
            self._owners[gid] = old[2]
            return old[1]
        if r.status_code == 401 and self.token:      # the saved token is refused: a secret gist can still be read without it
            self.token_refused, auth = True, False
            r = self._req("GET", f"{API}/gists/{gid}", headers=self._headers(auth=False))
            if r.status_code == 401:
                raise ShareError(TOKEN_REFUSED)
        if r.status_code == 404:
            return None
        if r.status_code != 200:
            raise ShareError(f"GitHub answered {r.status_code}")
        files, data = {}, r.json()
        self._owners[gid] = ((data.get("owner") or {}).get("login") or "")
        whole = True
        for name, f in (data.get("files") or {}).items():
            if f.get("truncated") and f.get("raw_url"):
                rr = self._req("GET", f["raw_url"], headers={"User-Agent": "PaperShelf-sharing"})
                files[name] = rr.text if rr.status_code == 200 else None
                whole = whole and rr.status_code == 200
            else:
                files[name] = f.get("content")
        if auth and whole and r.headers.get("ETag"):
            if len(_ETAGS) > 300:
                _ETAGS.clear()
            _ETAGS[key] = (r.headers["ETag"], files, self._owners[gid])
        return files

    def read_src(self, owner: str, src: str, kind: str, list_id: str = "", fresh: bool = False):
        """A shared file (index or list) from a member's gist (or 1.9 repository); None if missing."""
        name = file_for(src, kind, list_id)
        if is_gist(src):
            gid = src[5:]
            if self.token or fresh:
                files = self._gist_files(gid, fresh)
                if files is None or files.get(name) is None:
                    return None
                real = self._owners.get(gid) or ""
                if owner and real and real.lower() != owner.lower():
                    raise ShareError(f"the copy said to be {owner}'s is in a gist of {real} - ignored.")
                return self._json(files[name], name)
            r = self._req("GET", f"https://gist.githubusercontent.com/{owner}/{gid}/raw/{name}",
                          headers={"User-Agent": "PaperShelf-sharing"})
            if r.status_code == 404:
                return None
            if r.status_code != 200:
                raise ShareError(f"GitHub answered {r.status_code} for {owner}'s groups.")
            return self._json(r.content, name)
        if not REPO_RE.match(src or ""):
            return None
        return self.read(src, name, fresh)

    def publish(self, src: str, files: dict):
        """Write {filename: data} into your own gist in one go."""
        if not (self.token and is_gist(src)):
            raise ShareError("GitHub is not connected for groups (Settings → Groups).")
        gid = src[5:]
        body = {"files": {n: {"content": json.dumps(d, separators=(",", ":"), sort_keys=True, ensure_ascii=False) + "\n"} for n, d in files.items()}}
        r = self._req("PATCH", f"{API}/gists/{gid}", headers=self._headers(), json=body)
        if r.status_code == 409:                # two writes at the same moment
            time.sleep(0.8)
            r = self._req("PATCH", f"{API}/gists/{gid}", headers=self._headers(), json=body)
        if r.status_code in (200, 201):
            self._gists.pop(gid, None)
            return True
        if r.status_code == 401:
            raise ShareError(TOKEN_REFUSED)
        if r.status_code == 403:
            raise ShareError(NEEDS_GISTS)
        if r.status_code == 404:
            raise ShareError("Your groups gist was not found – in Settings → Groups click Disconnect, then connect again.")
        raise ShareError(f"GitHub answered {r.status_code} while publishing.")

    def comment(self, src: str, body: str):
        if is_gist(src) and self.token:
            r = self._req("POST", f"{API}/gists/{src[5:]}/comments", headers=self._headers(), json={"body": body})
            if r.status_code not in (200, 201):
                raise ShareError(f"GitHub answered {r.status_code} while announcing you to the list.")

    def comments(self, src: str) -> list:
        if not (is_gist(src) and self.token):
            return []
        r = self._req("GET", f"{API}/gists/{src[5:]}/comments", headers=self._headers(), params={"per_page": 100})
        if r.status_code != 200:
            return []
        return [{"id": c.get("id"), "user": (c.get("user") or {}).get("login") or "", "body": c.get("body") or ""}
                for c in r.json() if isinstance(c, dict)]

    def delete_comment(self, src: str, cid):
        if is_gist(src) and self.token and cid:
            self._req("DELETE", f"{API}/gists/{src[5:]}/comments/{cid}", headers=self._headers())

    # ---- version 1.9 repositories (read only now)
    def read(self, repo: str, path: str, fresh: bool = False):
        if not REPO_RE.match(repo or ""):
            return None
        if fresh or self.token:
            r = self._req("GET", f"{API}/repos/{repo}/contents/{path}", headers=self._headers())
            if r.status_code == 200:
                try:
                    return json.loads(base64.b64decode(r.json().get("content") or ""))
                except (ValueError, TypeError):
                    raise ShareError(f"The file {path} in {repo} is damaged.")
            if r.status_code == 404:
                return None
            if r.status_code not in (401, 403):
                raise ShareError(f"GitHub answered {r.status_code} for {repo}.")
        r = self._req("GET", f"{RAW}/{repo}/HEAD/{path}", headers={"User-Agent": "PaperShelf-sharing"})
        if r.status_code == 404:
            return None
        if r.status_code != 200:
            raise ShareError(f"GitHub answered {r.status_code} for {repo}.")
        return self._json(r.content, path)


TOKEN_REFUSED = ("GitHub refused the login saved on this computer (401: the token expired or was revoked). On GitHub create a new token "
                 "(Settings → Developer settings → Personal access tokens), then paste it in PaperShelf → Settings → Groups and click Connect. "
                 "Groups can still be read meanwhile, but your changes are not sent.")
NEEDS_GISTS = ("Your GitHub token can't use gists. Edit the token on GitHub (Settings → Developer settings → "
               "Personal access tokens → Fine-grained tokens → your token → Edit) and under Account permissions set "
               "“Gists” to Read and write, then click Update – no new token needed. See the guide (Groups).")
