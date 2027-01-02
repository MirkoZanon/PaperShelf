#!/usr/bin/env python3
"""
PaperShelf - a small, local reference manager for scientific papers.

Run it with:   python3 app.py      (or double-click start.command / start.bat)
It opens in your browser at http://127.0.0.1:5055 . The app runs on your own
computer: the database and the PDFs are stored in ~/PaperShelf by default.
"""
from __future__ import annotations

import base64
import argparse
import json
import logging
import mimetypes
import os
import hashlib
import io
import unicodedata
import re
import secrets
import requests
import shutil
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode

from flask import Flask, Response, g, jsonify, redirect, request, send_file

import citations
import refcheck
import submission
import coauth
import fulltext
import concepts
import insights
import journals
import metadata
import abstracts
import pdffinder
import people
import report
import sharing
import inbox
import live as livemod
import notes as notesmod
import pdfshare
import sync as syncmod
import vault
import launcher
import updater
import ghlogin
import labcal
import watcher as watchermod

# Some systems (notably Windows) map .js/.mjs to the wrong type, which stops the page from loading
for _ext, _type in ((".js", "text/javascript"), (".mjs", "text/javascript"), (".css", "text/css")):
    mimetypes.add_type(_type, _ext)

APP_VERSION = updater.read_version()
BASE_DIR = Path(__file__).resolve().parent
HOME = Path(os.environ.get("PAPERSHELF_HOME", Path.home() / "PaperShelf")).expanduser()
DB_PATH = HOME / "library.db"
DEFAULT_PDF_DIR = HOME / "PDFs"
PORT = int(os.environ.get("PAPERSHELF_PORT", "5055"))
LOG_PATH = HOME / "papershelf.log"

if sys.stdout is None or sys.stderr is None:  # started without a console (Windows icon, pythonw)
    try:
        HOME.mkdir(parents=True, exist_ok=True)
        sys.stdout = sys.stderr = open(LOG_PATH, "a", encoding="utf-8", buffering=1)
    except OSError:
        sys.stdout = sys.stderr = open(os.devnull, "w")

TEXT_FIELDS = ["title", "journal", "journal_abbr", "volume", "issue", "pages", "publisher", "type", "doi",
               "arxiv_id", "url", "abstract", "pdf_url", "notes", "status", "isbn", "edition", "editors"]
JSON_FIELDS = ["authors", "keywords"]
STATUSES = {"to_read", "reading", "read"}
META_FIELDS = ["title", "authors", "year", "journal", "journal_abbr", "volume", "issue", "pages", "publisher",
               "type", "doi", "arxiv_id", "url", "abstract", "pdf_url", "isbn", "edition", "editors"]
CITATION_FIELDS = ["openalex_id", "refs", "related", "cited_by_count"]
SECRET_SETTINGS = {"sync_token", "openalex_key", "core_key", "share_token", "share_accounts", "inbox", "inbox_pending", "vault"}
LOCAL_HOSTS = {"127.0.0.1", "localhost", "[::1]"}
PROXY_TEST_DOI = "10.1126/science.1127647"  # a subscription-only Science article, to test library access

SCHEMA = """
CREATE TABLE IF NOT EXISTS papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT, title TEXT NOT NULL DEFAULT '', authors TEXT NOT NULL DEFAULT '[]', year INTEGER,
    journal TEXT NOT NULL DEFAULT '', journal_abbr TEXT NOT NULL DEFAULT '', volume TEXT NOT NULL DEFAULT '',
    issue TEXT NOT NULL DEFAULT '', pages TEXT NOT NULL DEFAULT '', publisher TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'article', doi TEXT NOT NULL DEFAULT '', arxiv_id TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '', abstract TEXT NOT NULL DEFAULT '', keywords TEXT NOT NULL DEFAULT '[]',
    pdf_path TEXT NOT NULL DEFAULT '', pdf_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'to_read',
    starred INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
    openalex_id TEXT NOT NULL DEFAULT '', refs TEXT NOT NULL DEFAULT '[]', related TEXT NOT NULL DEFAULT '[]',
    cited_by_count INTEGER, citations_at TEXT NOT NULL DEFAULT '',
    added_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, name TEXT NOT NULL,
    parent_id INTEGER REFERENCES collections(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS paper_collections (
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    PRIMARY KEY (paper_id, collection_id)
);
CREATE TABLE IF NOT EXISTS annotations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL,
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    page INTEGER NOT NULL, rects TEXT NOT NULL DEFAULT '[]', text TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT 'yellow',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deletions (uid TEXT PRIMARY KEY, kind TEXT NOT NULL, deleted_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS oa_cache (id TEXT PRIMARY KEY, data TEXT NOT NULL, fetched_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS shares (
    id TEXT PRIMARY KEY, state TEXT NOT NULL, origin TEXT NOT NULL DEFAULT '', group_id INTEGER,
    last_pull TEXT NOT NULL DEFAULT '', last_push TEXT NOT NULL DEFAULT '', last_error TEXT NOT NULL DEFAULT '',
    published_hash TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS paper_shares (
    paper_id INTEGER NOT NULL REFERENCES papers(id) ON DELETE CASCADE,
    share_id TEXT NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL, PRIMARY KEY (paper_id, share_id)
);
-- PDFs passed to a group through a folder (this computer only, see pdfshare.py)
CREATE TABLE IF NOT EXISTS share_pdf (share_id TEXT PRIMARY KEY, folder TEXT NOT NULL DEFAULT '', auto INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS share_pdf_files (share_id TEXT NOT NULL, paper_id INTEGER NOT NULL, file TEXT NOT NULL DEFAULT '', PRIMARY KEY (share_id, paper_id));
CREATE TABLE IF NOT EXISTS note_hidden (share_id TEXT NOT NULL, note_id TEXT NOT NULL, PRIMARY KEY (share_id, note_id));
CREATE TABLE IF NOT EXISTS share_dismissed (share_id TEXT NOT NULL, item_key TEXT NOT NULL, lamport INTEGER NOT NULL,
    PRIMARY KEY (share_id, item_key));
CREATE TABLE IF NOT EXISTS reading_log (day TEXT NOT NULL, paper_id INTEGER NOT NULL, seconds INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, paper_id));
CREATE TABLE IF NOT EXISTS feed (id TEXT PRIMARY KEY, data TEXT NOT NULL, why TEXT NOT NULL DEFAULT '{}',
    pub_date TEXT NOT NULL DEFAULT '', found_at TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new');
CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY AUTOINCREMENT, orcid TEXT, openalex_id TEXT, name TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}', overrides TEXT NOT NULL DEFAULT '{}', excluded TEXT NOT NULL DEFAULT '[]',
    is_me INTEGER NOT NULL DEFAULT 0, fetched_at TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS cvs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, person_id INTEGER NOT NULL, name TEXT NOT NULL DEFAULT '',
    data TEXT NOT NULL DEFAULT '{}', file_name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ref TEXT UNIQUE, share_id TEXT NOT NULL, kind TEXT NOT NULL,
    who TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', item_key TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
    col TEXT NOT NULL DEFAULT '', excerpt TEXT NOT NULL DEFAULT '', at TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0
);
"""
# Columns added after the first release (added to old databases automatically)
NEW_PAPER_COLUMNS = {
    "uid": "TEXT", "journal_abbr": "TEXT NOT NULL DEFAULT ''", "openalex_id": "TEXT NOT NULL DEFAULT ''",
    "refs": "TEXT NOT NULL DEFAULT '[]'", "related": "TEXT NOT NULL DEFAULT '[]'", "cited_by_count": "INTEGER",
    "citations_at": "TEXT NOT NULL DEFAULT ''", "note_list": "TEXT NOT NULL DEFAULT '[]'",
    # 2.5: when the status last changed / when it was finished, where you stopped reading,
    # retraction & correction notices, the published version of a preprint, last check
    "status_at": "TEXT NOT NULL DEFAULT ''", "read_at": "TEXT NOT NULL DEFAULT ''", "read_page": "INTEGER",
    "read_pages": "INTEGER", "alerts": "TEXT NOT NULL DEFAULT ''", "published": "TEXT NOT NULL DEFAULT ''",
    "checked_at": "TEXT NOT NULL DEFAULT ''",
    # 4.39: the place in "My order" of the reading list; empty = by when it was added (see queueKey in app.js)
    "queue": "REAL",
    # 4.12: "new …" = its abstract is to be looked for, otherwise when it was last looked for
    "abstract_at": "TEXT NOT NULL DEFAULT ''",
    # 4.55: details of books and chapters; editors = "Smith, Anna; Jones, B."
    "isbn": "TEXT NOT NULL DEFAULT ''", "edition": "TEXT NOT NULL DEFAULT ''", "editors": "TEXT NOT NULL DEFAULT ''",
}
NEW_GROUP_COLUMNS = {"uid": "TEXT", "updated_at": "TEXT NOT NULL DEFAULT ''", "color": "TEXT NOT NULL DEFAULT ''",
                     "review": "TEXT NOT NULL DEFAULT ''"}
LABEL_COLORS = {"", "red", "coral", "orange", "amber", "yellow", "olive", "lime", "green", "mint", "teal", "cyan", "sky", "blue",
                "navy", "indigo", "violet", "purple", "magenta", "pink", "rose", "brown", "sand", "grey", "slate"}
NEW_PEOPLE_COLUMNS = {"scholar": "TEXT NOT NULL DEFAULT ''", "roles_extra": "TEXT NOT NULL DEFAULT '{}'",
                      "updated_at": "TEXT NOT NULL DEFAULT ''"}   # 3.38: profiles travel with "Sync my computers"
NEW_CV_COLUMNS = {"uid": "TEXT"}

app = Flask(__name__, static_folder=str(BASE_DIR / "static"), static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024
app.json.sort_keys = False
sync_lock = threading.Lock()


# --------------------------------------------------------------------------- #
# Database
# --------------------------------------------------------------------------- #
def connect():
    db = sqlite3.connect(DB_PATH, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


def init_db():
    HOME.mkdir(parents=True, exist_ok=True)
    db = connect()
    db.executescript(SCHEMA)
    journals.init(db)
    fulltext.init(db)
    for table, cols in (("papers", NEW_PAPER_COLUMNS), ("collections", NEW_GROUP_COLUMNS), ("people", NEW_PEOPLE_COLUMNS),
                        ("cvs", NEW_CV_COLUMNS)):
        have = {r[1] for r in db.execute(f"PRAGMA table_info({table})")}
        for name, ddl in cols.items():
            if name not in have:
                db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {ddl}")
        if table == "people":
            continue
        for (rid,) in db.execute(f"SELECT id FROM {table} WHERE uid IS NULL OR uid = ''").fetchall():
            db.execute(f"UPDATE {table} SET uid=? WHERE id=?", (uuid.uuid4().hex, rid))
    # every change to a profile or a CV gets a time stamp, so "Sync my computers" knows which copy is the newest
    db.executescript("""
        UPDATE people SET updated_at = COALESCE(NULLIF(fetched_at, ''), added_at, '') WHERE updated_at = '';
        CREATE TRIGGER IF NOT EXISTS people_touch AFTER UPDATE ON people WHEN NEW.updated_at = OLD.updated_at
          BEGIN UPDATE people SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS people_born AFTER INSERT ON people WHEN NEW.updated_at = ''
          BEGIN UPDATE people SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS people_gone AFTER DELETE ON people
          BEGIN INSERT OR REPLACE INTO deletions (uid, kind, deleted_at) VALUES (
            CASE WHEN COALESCE(OLD.orcid, '') != '' THEN 'orcid-' || upper(OLD.orcid)
                 WHEN COALESCE(OLD.openalex_id, '') != '' THEN 'openalex-' || upper(OLD.openalex_id)
                 ELSE 'name-' || lower(replace(OLD.name, ' ', '-')) END,
            'person', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
        CREATE TRIGGER IF NOT EXISTS cvs_born AFTER INSERT ON cvs WHEN NEW.uid IS NULL OR NEW.uid = ''
          BEGIN UPDATE cvs SET uid = lower(hex(randomblob(16))) WHERE id = NEW.id; END;
        CREATE TRIGGER IF NOT EXISTS cvs_gone AFTER DELETE ON cvs WHEN COALESCE(OLD.uid, '') != ''
          BEGIN INSERT OR REPLACE INTO deletions (uid, kind, deleted_at) VALUES (OLD.uid, 'cv', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')); END;
    """)
    have_sh = {r[1] for r in db.execute("PRAGMA table_info(shares)")}
    if "color" not in have_sh:
        db.execute("ALTER TABLE shares ADD COLUMN color TEXT NOT NULL DEFAULT ''")  # your own colour for a shared label
    if "review" not in have_sh:
        db.execute("ALTER TABLE shares ADD COLUMN review TEXT NOT NULL DEFAULT ''")  # your review table (local)
    db.execute("UPDATE papers SET status_at=added_at WHERE status_at=''")
    # notes became a list of separate notes (version 1.14): the old single text becomes the first note
    for r in db.execute("SELECT id, notes, added_at, updated_at FROM papers WHERE notes != '' AND (note_list = '[]' OR note_list = '')").fetchall():
        db.execute("UPDATE papers SET note_list=? WHERE id=?", (json.dumps([{"id": uuid.uuid4().hex[:16], "body": r["notes"],
                   "created": r["added_at"], "at": r["updated_at"]}], ensure_ascii=False), r["id"]))
    db.executescript("""
        CREATE INDEX IF NOT EXISTS idx_papers_doi ON papers(doi);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_papers_uid ON papers(uid);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_groups_uid ON collections(uid);
        CREATE INDEX IF NOT EXISTS idx_ann_paper ON annotations(paper_id);
    """)
    db.commit()
    db.close()


def get_db() -> sqlite3.Connection:
    if "db" not in g:
        g.db = connect()
    return g.db


@app.before_request
def _local_only():
    """Privacy/safety: only this computer may use PaperShelf, and other websites can't make it act."""
    host = (request.host or "").rsplit(":", 1)[0] if not (request.host or "").startswith("[") else "[::1]"
    if host not in LOCAL_HOSTS:
        return "PaperShelf only answers on this computer.", 403
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        origin = request.headers.get("Origin")
        if origin and origin != "null":
            from urllib.parse import urlparse as _up
            if (_up(origin).hostname or "") not in {"127.0.0.1", "localhost", "::1"}:
                return jsonify(error="Requests from other websites are not allowed."), 403


@app.before_request
def _openalex_key():
    if request.path.startswith("/api/") or request.path == "/quickadd":
        metadata.OPENALEX_KEY = get_settings().get("openalex_key", "")


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def new_uid() -> str:
    return uuid.uuid4().hex


def _accounts_of(raw) -> dict:
    """GitHub accounts remembered on this computer only: {user: {"token", "gist"}} (never leaves this computer)."""
    try:
        d = json.loads(raw or "{}")
    except ValueError:
        return {}
    return {u: v for u, v in d.items() if isinstance(v, dict) and v.get("token")} if isinstance(d, dict) else {}


def get_settings(db=None, secrets=True) -> dict:
    db = db or get_db()
    s = {"email": "", "pdf_dir": str(DEFAULT_PDF_DIR), "default_style": "apa", "sync_repo": "", "sync_token": "",
         "sync_pdfs": "", "sync_auto": "", "last_sync": "", "last_sync_error": "", "proxies": "[]",
         "auto_import": "", "remove_downloads": "", "watch_dir": str(Path.home() / "Downloads"), "openalex_key": "",
         "core_key": "", "sjr_auto": "", "update_check": "1", "update_cache": "",
         "update_auto": "1", "just_updated": "", "own_window": "1",
         "share_repo": "", "share_token": "", "share_accounts": "", "share_auto": "1", "share_presence": "1", "share_inbox": "1", "inbox": "", "inbox_pending": "", "vault": "", "vault_locked": "", "install_id": "", "share_user": "", "share_gist": "",
         "display_name": "", "list_checkboxes": "", "start_page": "home", "stale_days": "60",
         "cal_notify": "1", "cal_done": "{}", "feed_topics": "[]", "feed_last": "", "lib_check": "1", "feed_muted": "[]", "look": "glass", "accent": "green"}
    for row in db.execute("SELECT key, value FROM settings"):
        if row["value"] != "" or row["key"] in ("email", "sync_repo", "sync_token", "sync_pdfs", "sync_auto",
                                                "auto_import", "remove_downloads", "openalex_key", "core_key", "sjr_auto",
                                                "update_check", "update_cache", "update_auto", "just_updated", "own_window",
                                                "share_repo", "share_token", "share_auto", "share_user", "share_gist", "display_name",
                                                "list_checkboxes", "stale_days", "lib_check", "share_presence", "share_inbox"):
            s[row["key"]] = row["value"]
    try:
        s["proxies"] = json.loads(s["proxies"] or "[]")
    except ValueError:
        s["proxies"] = []
    accts = _accounts_of(s.get("share_accounts"))
    if not secrets:
        for key in SECRET_SETTINGS:
            s["has_" + key] = bool(s.pop(key))
        s["has_git"] = bool(shutil.which("git"))   # needed by "Sync my computers"
        s["accounts"] = [{"user": u, "active": u == s.get("share_user") and bool(s.get("share_gist"))} for u in accts]
    return s


def set_setting(db, key, value):
    db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", (key, str(value)))


def _int(v):
    try:
        return int(v) if v not in (None, "", "null") else None
    except (TypeError, ValueError):
        return None


def group_map(db, paper_id=None) -> dict:
    sql = "SELECT paper_id, collection_id FROM paper_collections"
    rows = db.execute(sql + " WHERE paper_id=?", (paper_id,)) if paper_id else db.execute(sql)
    out: dict[int, list[int]] = {}
    for r in rows:
        out.setdefault(r["paper_id"], []).append(r["collection_id"])
    return out


def annotation_counts(db) -> dict:
    return {r[0]: r[1] for r in db.execute("SELECT paper_id, COUNT(*) FROM annotations GROUP BY paper_id")}


def share_map(db, paper_id=None) -> dict:
    sql = "SELECT paper_id, share_id FROM paper_shares"
    rows = db.execute(sql + " WHERE paper_id=?", (paper_id,)) if paper_id else db.execute(sql)
    out: dict[int, list[str]] = {}
    for r in rows:
        out.setdefault(r["paper_id"], []).append(r["share_id"])
    return out


def pdf_shared_map(db, paper_id=None) -> dict:
    """paper id -> the groups in whose PDF folder you put its PDF."""
    sql = "SELECT paper_id, share_id FROM share_pdf_files"
    rows = db.execute(sql + " WHERE paper_id=?", (paper_id,)) if paper_id else db.execute(sql)
    out: dict[int, list[str]] = {}
    for r in rows:
        out.setdefault(r["paper_id"], []).append(r["share_id"])
    return out


def row_to_paper(row, gmap, acounts=None, smap=None, pdfmap=None) -> dict:
    p = dict(row)
    for f in JSON_FIELDS + ["refs", "related", "note_list"]:
        try:
            p[f] = json.loads(p.get(f) or "[]")
        except ValueError:
            p[f] = []
    for f in ("alerts", "published"):
        p[f] = insights.json_or(p.get(f), None)
    p["starred"] = bool(p["starred"])
    p["group_ids"] = gmap.get(p["id"], [])
    p["share_ids"] = (smap or {}).get(p["id"], [])
    p["pdf_shared"] = (pdfmap or {}).get(p["id"], [])
    p["pdf_exists"] = bool(p["pdf_path"]) and os.path.isfile(p["pdf_path"])
    if acounts is not None:
        p["annotation_count"] = acounts.get(p["id"], 0)
    return p


def load_paper(db, pid):
    row = db.execute("SELECT * FROM papers WHERE id=?", (pid,)).fetchone()
    if not row:
        return None
    p = row_to_paper(row, group_map(db, pid), annotation_counts(db), share_map(db, pid), pdf_shared_map(db, pid))
    _add_note_counts([p], public_note_counts(db) if p["share_ids"] else {})
    return p


def _add_note_counts(papers, pub):
    for p in papers:
        p["note_counts"] = {"private": len(p.get("note_list") or []), "public": pub.get(p["id"], 0)}


def load_papers(db, ids) -> list[dict]:
    ids = [int(i) for i in ids]
    out, gmap, ac, sm, pm = [], group_map(db), annotation_counts(db), share_map(db), pdf_shared_map(db)
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        q = f"SELECT * FROM papers WHERE id IN ({','.join('?' * len(chunk))})"
        out += [row_to_paper(r, gmap, ac, sm, pm) for r in db.execute(q, chunk)]
    _add_note_counts(out, public_note_counts(db) if sm else {})
    order = {pid: n for n, pid in enumerate(ids)}
    return sorted(out, key=lambda p: order.get(p["id"], 0))


def group_exists(db, gid) -> bool:
    return bool(gid) and db.execute("SELECT 1 FROM collections WHERE id=?", (gid,)).fetchone() is not None


def group_descendants(db, gid) -> set:
    out, stack = {gid}, [gid]
    while stack:
        cur = stack.pop()
        for (cid,) in db.execute("SELECT id FROM collections WHERE parent_id=?", (cur,)):
            if cid not in out:
                out.add(cid)
                stack.append(cid)
    return out


def group_paths(db) -> dict:
    rows = {r["id"]: dict(r) for r in db.execute("SELECT id, name, parent_id FROM collections")}

    def path(gid, depth=0):
        g_ = rows.get(gid)
        if not g_ or depth > 50:
            return ""
        parent = path(g_["parent_id"], depth + 1) if g_["parent_id"] else ""
        return f"{parent}/{g_['name']}" if parent else g_["name"]

    return {gid: path(gid) for gid in rows}


def touch_papers(db, ids):
    ts = now()
    for pid in ids:
        db.execute("UPDATE papers SET updated_at=? WHERE id=?", (ts, pid))


def find_duplicate(db, meta):
    doi = (meta.get("doi") or "").strip().lower()
    if doi:
        r = db.execute("SELECT id FROM papers WHERE lower(doi)=?", (doi,)).fetchone()
        if r:
            return r["id"]
    aid = (meta.get("arxiv_id") or "").strip()
    if aid:
        r = db.execute("SELECT id FROM papers WHERE arxiv_id=?", (aid,)).fetchone()
        if r:
            return r["id"]
    return None


def store_citation_data(db, pid, data: dict):
    if not data or not data.get("openalex_id"):
        return
    db.execute("UPDATE papers SET openalex_id=?, refs=?, related=?, cited_by_count=?, citations_at=? WHERE id=?",
               (data["openalex_id"], json.dumps(data.get("refs") or []), json.dumps(data.get("related") or []),
                data.get("cited_by_count"), now(), pid))


ABS_WAKE = threading.Event()     # there are abstracts to look for (see abstracts_loop)


def want_abstract(db, pid):
    """Look for the abstract of this paper in the background, if it has none. To be called before the commit."""
    db.execute("UPDATE papers SET abstract_at=? WHERE id=? AND trim(abstract)=''", ("new " + now(), pid))
    ABS_WAKE.set()


def insert_paper(db, meta, group_id=None):
    """Insert (or find the existing copy of) a paper. Returns (id, was_duplicate)."""
    dup = find_duplicate(db, meta)
    if dup:
        pid, duplicate = dup, True
    else:
        meta = {**meta, **refcheck.tidy(meta)}      # imported records in ALL CAPS get normal capitals
        ts = now()
        vals = {f: str(meta.get(f) or "") for f in TEXT_FIELDS}
        vals["type"] = vals["type"] or "article"
        vals["status"] = vals["status"] if vals["status"] in STATUSES else "to_read"
        cols = TEXT_FIELDS + ["uid", "authors", "keywords", "year", "starred", "added_at", "updated_at", "status_at"]
        values = [vals[f] for f in TEXT_FIELDS] + [
            new_uid(), json.dumps(meta.get("authors") or [], ensure_ascii=False),
            json.dumps(meta.get("keywords") or [], ensure_ascii=False),
            _int(meta.get("year")), 1 if meta.get("starred") else 0, ts, ts, ts]
        cur = db.execute(f"INSERT INTO papers ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})", values)
        pid, duplicate = cur.lastrowid, False
        if vals["notes"].strip():
            lst = []
            notesmod.add(lst, vals["notes"])
            db.execute("UPDATE papers SET note_list=? WHERE id=?", (json.dumps(lst, ensure_ascii=False), pid))
        store_citation_data(db, pid, meta)
    if group_exists(db, group_id):
        db.execute("INSERT OR IGNORE INTO paper_collections VALUES (?, ?)", (pid, group_id))
        if duplicate:
            touch_papers(db, [pid])
    pdf_bytes = meta.get("_pdf_bytes")
    if pdf_bytes:
        row = db.execute("SELECT pdf_path FROM papers WHERE id=?", (pid,)).fetchone()
        if not (row["pdf_path"] and os.path.isfile(row["pdf_path"])):
            path = pdffinder.save_pdf(pdf_bytes, meta, get_settings(db)["pdf_dir"])
            db.execute("UPDATE papers SET pdf_path=? WHERE id=?", (str(path), pid))
    want_abstract(db, pid)
    db.commit()
    return pid, duplicate


def apply_changes(db, pid, body: dict):
    sets, vals, touched = [], [], False
    for f in TEXT_FIELDS:
        if f == "notes":
            continue  # notes are separate notes now (see /api/papers/<id>/notes)
        if f in body:
            v = str(body[f] or "")
            v = v if f in ("abstract", "notes") else " ".join(v.split()) if f == "title" else v.strip()
            if f == "status" and v not in STATUSES:
                continue
            sets.append(f"{f}=?")
            vals.append(v)
    for f in JSON_FIELDS:
        if f in body and isinstance(body[f], list):
            sets.append(f"{f}=?")
            vals.append(json.dumps(body[f], ensure_ascii=False))
    if "year" in body:
        sets.append("year=?")
        vals.append(_int(body["year"]))
    if "starred" in body:
        sets.append("starred=?")
        vals.append(1 if body["starred"] else 0)
    if isinstance(body.get("queue"), (int, float)):
        sets.append("queue=?")
        vals.append(float(body["queue"]))
    if "pdf_path" in body and not body["pdf_path"]:
        sets.append("pdf_path=?")
        vals.append("")
    if body.get("status") in STATUSES:
        cur = db.execute("SELECT status FROM papers WHERE id=?", (pid,)).fetchone()
        if cur and cur["status"] != body["status"]:
            sets.append("status_at=?")
            vals.append(now())
            if body["status"] == "read":   # finished (or only put away: "shelve")
                sets.append("read_at=?")
                vals.append("" if body.get("shelve") else now())
    if body.get("snooze") and "status_at=?" not in sets:   # "still want to read it": remind me later
        sets.append("status_at=?")
        vals.append(now())
    if "group_ids" in body and isinstance(body["group_ids"], list):
        db.execute("DELETE FROM paper_collections WHERE paper_id=?", (pid,))
        for gid in body["group_ids"]:
            if group_exists(db, _int(gid)):
                db.execute("INSERT OR IGNORE INTO paper_collections VALUES (?, ?)", (pid, _int(gid)))
        touched = True
    if sets or touched:
        sets.append("updated_at=?")
        vals.append(now())
        db.execute(f"UPDATE papers SET {', '.join(sets)} WHERE id=?", vals + [pid])


def record_deletion(db, uid, kind):
    if uid:
        db.execute("INSERT OR REPLACE INTO deletions (uid, kind, deleted_at) VALUES (?, ?, ?)", (uid, kind, now()))


def move_to_trash(path: str):
    """Move a file to the Trash / Recycle Bin."""
    if not path or not os.path.isfile(path):
        return
    try:
        from send2trash import send2trash
        send2trash(path)
        return
    except ImportError:
        pass
    trash = Path.home() / ".Trash"
    if sys.platform == "darwin" and trash.is_dir():
        target, i = trash / Path(path).name, 2
        while target.exists():
            target = trash / f"{Path(path).stem} {i}{Path(path).suffix}"
            i += 1
        shutil.move(path, target)
    else:
        os.remove(path)


def open_path(path: str, reveal: bool = False):
    if sys.platform == "darwin":
        subprocess.run(["open", "-R", path] if reveal else ["open", path], check=False)
    elif os.name == "nt":
        if reveal:
            subprocess.run(["explorer", "/select,", os.path.normpath(path)], check=False)
        else:
            os.startfile(path)  # type: ignore[attr-defined]
    else:
        subprocess.run(["xdg-open", os.path.dirname(path) if reveal else path], check=False)


def error(msg, status=400, **extra):
    return jsonify(error=msg, **extra), status


def lookup_error(exc):
    return error(str(exc), 502 if isinstance(exc, metadata.NetworkError) else 422,
                 nomatch=isinstance(exc, metadata.NoMatch))


def try_download(db, pid) -> dict:
    paper = load_paper(db, pid)
    if paper["pdf_exists"]:
        return {"ok": True, "already": True, "source": "already saved", "path": paper["pdf_path"]}
    s = get_settings(db)
    landing = paper.get("url") or (f"https://doi.org/{paper['doi']}" if paper.get("doi") else "")
    try:
        res = pdffinder.find_and_download(paper, s["pdf_dir"], s["email"], s.get("core_key", ""))
    except pdffinder.PdfNotFound as exc:
        return {"ok": False, "error": str(exc), "tried": exc.tried, "landing": landing}
    except OSError as exc:
        return {"ok": False, "error": f"Could not save the PDF: {exc}", "tried": [], "landing": landing}
    db.execute("UPDATE papers SET pdf_path=?, updated_at=? WHERE id=?", (res["path"], now(), pid))
    want_abstract(db, pid)
    db.commit()
    return {"ok": True, **res}


# --------------------------------------------------------------------------- #
# Pages
# --------------------------------------------------------------------------- #
def _icon_version() -> str:
    """Changes when the icon changes: the browser then fetches the new icon instead of keeping the
    one it saved (also when the app is installed again)."""
    try:
        return hashlib.sha1((BASE_DIR / "static" / "icons" / "icon-512.png").read_bytes()).hexdigest()[:10]
    except OSError:
        return APP_VERSION


@app.get("/")
def index():
    html = (BASE_DIR / "static" / "index.html").read_text(encoding="utf-8")
    html = re.sub(r'(/static/icons/icon-\d+\.png)"', lambda m: f'{m.group(1)}?v={_icon_version()}"', html)
    html = re.sub(r'(/static/[A-Za-z0-9_./-]+\.(?:js|css))"', lambda m: f'{m.group(1)}?v={APP_VERSION}"', html)   # a new version = new addresses, so no browser keeps old scripts
    return Response(html, mimetype="text/html", headers={"Cache-Control": "no-cache"})


@app.after_request
def _static_fresh(resp):
    if request.path.startswith("/static/") and not request.path.startswith("/static/icons/"):
        resp.headers["Cache-Control"] = "no-cache"   # always ask; unchanged files answer "304 not modified" (fast)
    return resp


@app.get("/quickadd")
def quickadd():
    """Target of the browser bookmarklets: /quickadd?url=...&pdf=1"""
    target = request.args.get("url", "").strip()
    db = get_db()
    s = get_settings(db)
    try:
        meta = metadata.resolve(target, s["email"])
    except metadata.MetadataError as exc:
        return redirect("/#" + urlencode({"error": f"Could not add this page: {exc}"}))
    pid, dup = insert_paper(db, meta)
    msg = "Already in your library" if dup else "Added to your library"
    if request.args.get("pdf") == "1":
        res = try_download(db, pid)
        if res["ok"]:
            msg += " - PDF saved"
        else:
            WATCHER.expect(pid)
            msg += (" - no free PDF found. If you have access, download the PDF from the article page: "
                    "PaperShelf will attach it automatically")
    return redirect("/#" + urlencode({"paper": pid, "msg": msg}))


@app.get("/pdf/<int:pid>")
def view_pdf(pid):
    p = load_paper(get_db(), pid)
    if not p or not p["pdf_exists"]:
        return "PDF not found", 404
    return send_file(p["pdf_path"], mimetype="application/pdf", download_name=Path(p["pdf_path"]).name,
                     max_age=0)


# --------------------------------------------------------------------------- #
# API: library and papers
# --------------------------------------------------------------------------- #
@app.get("/api/library")
def library():
    db = get_db()
    gmap, ac, sm = group_map(db), annotation_counts(db), share_map(db)
    pub = public_note_counts(db)
    papers = []
    for r in db.execute("SELECT * FROM papers ORDER BY added_at DESC, id DESC"):
        p = row_to_paper(r, gmap, ac, sm)
        _add_note_counts([p], pub)
        p.pop("related", None)  # only needed on the server
        papers.append(p)
    groups = [dict(r) for r in db.execute(
        "SELECT id, uid, name, parent_id, position, color FROM collections ORDER BY position, name COLLATE NOCASE")]
    return jsonify(papers=papers, groups=groups, shares=shares_summary(db), settings=get_settings(db, secrets=False), data_dir=str(HOME),
                   styles=citations.style_list(), platform=sys.platform, version=APP_VERSION, app_dir=str(BASE_DIR))


@app.post("/api/papers")
def add_paper():
    body = request.get_json(silent=True) or {}
    db = get_db()
    settings = get_settings(db)
    if body.get("manual") is not None:
        meta = metadata.empty_meta()
        meta.update({k: v for k, v in (body.get("manual") or {}).items() if k in meta})
        meta["title"] = meta["title"] or "Untitled paper"
    else:
        try:
            meta = metadata.resolve(body.get("input", ""), settings["email"])
        except metadata.MetadataError as exc:
            return lookup_error(exc)
        except Exception as exc:  # never crash the UI on an unexpected page
            app.logger.exception("lookup failed")
            return error(f"Unexpected error while looking this up: {exc}", 500)
    pid, dup = insert_paper(db, meta, _int(body.get("group_id")))
    pdf = try_download(db, pid) if body.get("download_pdf") else None
    return jsonify(paper=load_paper(db, pid), duplicate=dup, pdf=pdf)


@app.get("/api/fulltext")
def fulltext_search():
    """Papers whose PDF contains all the words of the query, with snippets."""
    db = get_db()
    q = (request.args.get("q") or "").strip()
    hits = fulltext.search(db, q) if len(q) >= 2 else {}
    dois = {r["id"]: r["doi"] for r in db.execute(
        f"SELECT id, doi FROM papers WHERE id IN ({','.join('?' * len(hits))})", list(hits))} if hits else {}
    return jsonify(hits={str(k): dict(v, doi=dois.get(k, "")) for k, v in hits.items()}, status=fulltext.status(db))


def fulltext_loop():
    """Index the text of new or changed PDFs in the background (a few at a time)."""
    if STOP.wait(10):
        return
    while not STOP.is_set():
        db = connect()
        try:
            n = fulltext.index_pending(db, limit=5, stop=STOP)
        except Exception as exc:  # noqa: BLE001 - background task
            logging.getLogger("papershelf").warning("PDF text index failed: %s", exc)
            n = 0
        finally:
            db.close()
        STOP.wait(2 if n else 60)


# ---- abstracts (see abstracts.py)
# What the loop is doing, for the window "Check for abstracts": how many papers were asked for and found
ABS_RUN = {"total": 0, "online": 0, "pdf": 0, "silent": [], "offline": False}


def _abstracts_step(db) -> int | None:
    """Look for the next abstracts. Returns how many papers were looked at, None when offline."""
    rows = db.execute("SELECT * FROM papers WHERE abstract_at LIKE 'new%' AND trim(abstract)='' ORDER BY id DESC LIMIT ?",
                      (abstracts.BATCH,)).fetchall()
    if not rows:
        return 0
    papers = [row_to_paper(r, {}) for r in rows]

    def tell(p, text, source):
        ts = now()
        if text:    # never over an abstract written in the meantime
            n = db.execute("UPDATE papers SET abstract=?, abstract_at=?, updated_at=? WHERE id=? AND trim(abstract)=''",
                           (text, ts, ts, p["id"])).rowcount
            ABS_RUN["pdf" if source == abstracts.FROM_PDF else "online"] += n
        else:       # asked again in the meantime (e.g. a PDF was attached): it stays in the queue
            db.execute("UPDATE papers SET abstract_at=? WHERE id=? AND abstract_at=?", (ts, p["id"], p["abstract_at"]))
        db.commit()

    try:
        silent = abstracts.find(papers, get_settings(db)["email"], tell)
    except abstracts.Offline:
        return None
    ABS_RUN["silent"] = sorted({*ABS_RUN["silent"], *silent})
    return len(papers)


def abstracts_loop():
    """Look for the missing abstracts in the background: papers just added, and the whole library when asked."""
    pause = 60
    while not STOP.is_set():
        ABS_WAKE.clear()
        db = connect()
        try:
            n = _abstracts_step(db)
        except Exception as exc:  # noqa: BLE001 - background task
            logging.getLogger("papershelf").warning("looking for abstracts failed: %s", exc)
            n = None
        finally:
            db.close()
        ABS_RUN["offline"] = n is None
        if n:
            pause = 60
            continue
        if ABS_WAKE.wait(pause if n is None else 60):
            STOP.wait(0.7)      # the paper is being saved; others may be coming too
        pause = min(pause * 2, 900) if n is None else 60


@app.get("/api/library/abstracts")
def library_abstracts():
    """The papers without abstract, and how the search is going."""
    db = get_db()
    rows = db.execute("SELECT id, title, authors, year, doi, abstract_at FROM papers WHERE trim(abstract)='' ORDER BY id DESC").fetchall()
    total = db.execute("SELECT COUNT(*) FROM papers").fetchone()[0]
    return jsonify(total=total, run=ABS_RUN, waiting=sum(r["abstract_at"].startswith("new") for r in rows),
                   missing=[{"id": r["id"], "title": r["title"], "doi": bool(r["doi"]), "looked": bool(r["abstract_at"]),
                             "label": refcheck.label({"authors": json.loads(r["authors"] or "[]"), "year": r["year"]})} for r in rows])


@app.post("/api/library/abstracts/check")
def library_abstracts_check():
    """Look for the abstracts of all the papers that have none (or of the ids given). {"stop": true} ends the search."""
    body = request.get_json(silent=True) or {}
    db = get_db()
    if body.get("stop"):
        db.execute("UPDATE papers SET abstract_at='' WHERE abstract_at LIKE 'new%'")
        db.commit()
        return jsonify(ok=True)
    ids = [int(i) for i in body.get("ids") or []] or [r[0] for r in db.execute("SELECT id FROM papers WHERE trim(abstract)=''")]
    ABS_RUN.update(total=len(ids), online=0, pdf=0, silent=[])
    for pid in ids:
        want_abstract(db, pid)
    db.commit()
    ABS_WAKE.set()
    return jsonify(ok=True, total=len(ids))


@app.post("/api/library/abstracts/news")
def library_abstracts_news():
    """Of these papers, the ones whose search has ended."""
    db = get_db()
    ids = [int(i) for i in (request.get_json(silent=True) or {}).get("ids") or []]
    return jsonify(papers=[p for p in load_papers(db, ids) if not p["abstract_at"].startswith("new")])


@app.get("/api/search-topic")
def search_topic():
    """Search OpenAlex by meaning (semantic search on titles and abstracts) or by words."""
    q = (request.args.get("q") or "").strip()[:2000]
    if len(q) < 3:
        return error("Describe what you are looking for (a few words or a sentence).")
    mode = request.args.get("mode") or "semantic"
    filters = []
    y = _int(request.args.get("from"))
    if y:
        filters.append(f"publication_year:>{y - 1}")
    if request.args.get("oa") == "1":
        filters.append("is_oa:true")
    if request.args.get("type") == "articles":
        filters.append("type:article|review")
    if request.args.get("type") == "reviews":
        filters.append("type:review")
    params = {"per_page": 30 if mode == "semantic" else 40,
              "select": "id,doi,display_name,publication_year,authorships,primary_location,cited_by_count,type,open_access,abstract_inverted_index"}
    if filters:
        params["filter"] = ",".join(filters)
    note = ""
    try:
        r = metadata.http_get("https://api.openalex.org/works", params={**params, ("search.semantic" if mode == "semantic" else "search"): q})
        if mode == "semantic" and r.status_code != 200:
            note = "Search by meaning isn't available right now – showing results by words instead."
            r = metadata.http_get("https://api.openalex.org/works", params={**params, "search": q})
        if r.status_code != 200:
            return error(f"OpenAlex answered {r.status_code}. Try again in a moment.", 502)
        results = r.json().get("results") or []
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    db = get_db()
    have_doi = {(x["doi"] or "").lower(): x["id"] for x in db.execute("SELECT id, doi FROM papers WHERE doi != ''")}
    have_oa = {x["openalex_id"]: x["id"] for x in db.execute("SELECT id, openalex_id FROM papers WHERE openalex_id != ''")}
    out = []
    for w in results:
        wid = metadata.openalex_short(w.get("id"))
        doi = metadata.clean_doi((w.get("doi") or "").replace("https://doi.org/", ""))
        names = [((a.get("author") or {}).get("display_name") or "") for a in w.get("authorships") or []]
        names = [n for n in names if n]
        abstract = ""
        inv = w.get("abstract_inverted_index") or {}
        if inv:
            pos = sorted((i, word) for word, idx in inv.items() for i in idx)
            abstract = " ".join(word for _, word in pos)
        out.append({"id": wid, "doi": doi, "title": metadata.clean_text(w.get("display_name") or "", ""),
                    "authors": (", ".join(names[:3]) + (" et al." if len(names) > 3 else "")),
                    "venue": ((w.get("primary_location") or {}).get("source") or {}).get("display_name") or "",
                    "year": w.get("publication_year"), "cited_by_count": w.get("cited_by_count") or 0,
                    "type": w.get("type") or "", "oa": bool((w.get("open_access") or {}).get("is_oa")),
                    "abstract": abstract[:700], "in_library": have_doi.get(doi.lower()) or have_oa.get(wid)})
    return jsonify(results=out, mode="keyword" if note else mode, note=note)


@app.get("/api/search-online")
def search_online():
    """Suggestions for the "Add paper" box: likely papers for a few words of a title."""
    q = (request.args.get("q") or "").strip()
    try:
        cands = metadata.search_candidates(q, limit=min(_int(request.args.get("n")) or 8, 15))
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    db = get_db()
    have = {r[0].lower(): r[1] for r in db.execute("SELECT doi, id FROM papers WHERE doi != ''")}
    for c in cands:
        c["in_library"] = have.get((c.get("doi") or "").lower())
    return jsonify(results=cands, query=q)


def _kw_norm(k: str) -> str:
    """Variants of the same keyword share this form: case, accents, hyphens and simple plurals ignored."""
    import unicodedata
    k = unicodedata.normalize("NFKD", (k or "").lower())
    k = re.sub(r"[^a-z0-9]+", " ", k).strip()
    words = [w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w for w in k.split()]
    return " ".join(words)


@app.get("/api/keywords")
def list_keywords():
    """All keywords of the library with their counts, and groups of likely variants to merge."""
    db = get_db()
    counts, forms = Counter(), {}
    for (raw,) in db.execute("SELECT keywords FROM papers"):
        try:
            kws = json.loads(raw or "[]")
        except ValueError:
            continue
        seen = set()
        for k in kws:
            k = " ".join(str(k).split())
            if not k or k.lower() in seen:
                continue
            seen.add(k.lower())
            counts[k] += 1
    by_norm = {}
    for k, n in counts.items():
        by_norm.setdefault(_kw_norm(k), []).append(k)
    variants = [sorted(v, key=lambda x: -counts[x]) for v in by_norm.values() if len(v) > 1]
    return jsonify(keywords=[{"keyword": k, "count": n} for k, n in counts.most_common()],
                   variants=sorted(variants, key=lambda v: -sum(counts[x] for x in v)))


@app.post("/api/keywords")
def edit_keywords():
    """Rename, merge or delete keywords in the whole library."""
    b = request.get_json(silent=True) or {}
    action = b.get("action")
    targets = {" ".join(str(k).split()).lower() for k in b.get("keywords") or [] if str(k).strip()}
    to = " ".join(str(b.get("to") or "").split())
    if action not in ("rename", "merge", "delete") or not targets:
        return error("Choose the keywords first.")
    if action in ("rename", "merge") and not to:
        return error("Type the new keyword.")
    db = get_db()
    changed = 0
    ts = now()
    for r in db.execute("SELECT id, keywords FROM papers").fetchall():
        try:
            kws = json.loads(r["keywords"] or "[]")
        except ValueError:
            continue
        if not any(" ".join(str(k).split()).lower() in targets for k in kws):
            continue
        out, seen = [], set()
        for k in kws:
            k2 = to if " ".join(str(k).split()).lower() in targets else k
            if action == "delete" and k2 is to and not to:
                continue
            if action == "delete" and " ".join(str(k).split()).lower() in targets:
                continue
            if k2.lower() not in seen:
                seen.add(k2.lower())
                out.append(k2)
        db.execute("UPDATE papers SET keywords=?, updated_at=? WHERE id=?", (json.dumps(out, ensure_ascii=False), ts, r["id"]))
        changed += 1
    db.commit()
    return jsonify(ok=True, papers=changed)


_RESYNCED = False


def _resync_shared_meta(db, pids):
    """A paper of a group keeps the details it had when it was added. When you correct them in your library (authors, year,
    title, DOI…), the group's copy follows, so that citations show the right names. If the identity of the paper changes
    (a title or year for a paper without DOI), it moves to its new key."""
    ident = share_identity(db)
    touched = set()
    for pid in pids:
        p = load_paper(db, int(pid))
        if not p:
            continue
        for r in db.execute("SELECT share_id, item_key FROM paper_shares WHERE paper_id=?", (p["id"],)).fetchall():
            sid, key = r["share_id"], r["item_key"]
            row, st = _load_share(db, sid)
            author = _my_author(st, ident) if st else None
            e = (st or {}).get("items", {}).get(key)
            if not author or not e:
                continue
            meta = sharing.clean_meta(_share_meta(p))
            if meta == e.get("meta"):
                continue
            new = sharing.item_key(meta)
            before = docexport.labels(_doc_items(st))
            if new != key:
                shared_by_other = db.execute("SELECT COUNT(*) FROM paper_shares WHERE share_id=? AND item_key=? AND paper_id<>?", (sid, key, p["id"])).fetchone()[0]
                if not shared_by_other:
                    sharing.remove_item(st, author, key)
                new = sharing.add_item(st, author, meta)
                db.execute("UPDATE paper_shares SET item_key=? WHERE paper_id=? AND share_id=?", (new, p["id"], sid))
            else:
                sharing.add_item(st, author, meta)
            _follow_labels(st, author, ident, before, {key: new})
            _save_share(db, sid, st)
            touched.add(sid)
    db.commit()
    for sid in touched:
        publish_soon(sid)


def _follow_labels(st, author, ident, before, moved):
    """A citation is written with a label made of the first author and the year (@Anon2020). When these are corrected the label changes, and here
    the citations in the documents follow. before: the labels as they were; moved: {old key: new key} of a paper that has another key now."""
    now_ = docexport.labels(_doc_items(st))
    swap = {}
    for k, old in before.items():
        new = now_.get(k) or now_.get(moved.get(k))
        if new and new != old:
            swap[old] = new
    if not swap:
        return
    key = f"{author}~{ident['tag']}cite"
    for did in st.get("docs") or {}:
        try:
            sharing.swap_labels(st, author, key, did, swap)
        except sharing.ShareError as exc:      # a full document: its citations stay as they were
            app.logger.warning("labels of the citations: %s", exc)


def _names(au) -> str:
    return "; ".join((f"{x.get('family', '')}, {x.get('given', '')}".strip(", ") if isinstance(x, dict) else str(x)) for x in (au or [])[:4]) + (" …" if len(au or []) > 4 else "")


@app.get("/api/library/refcheck")
def library_refcheck():
    """What is wrong or missing in the references of the library (all on this computer): ALL-CAPS text, and what a copy-editor would query."""
    db = get_db()
    ids = [r["id"] for r in db.execute("SELECT id FROM papers ORDER BY id")]
    out = []
    for p in load_papers(db, ids):
        fx = refcheck.tidy(p)
        iss = [i for i in citations.check_meta(p, "") if i["sev"] == "miss"]
        if fx or iss:
            out.append({"id": p["id"], "title": p["title"], "label": refcheck.label(p), "type": p.get("type") or "article", "doi": bool(p.get("doi")),
                        "fixes": [{"f": f, "old": _names(p.get("authors")) if f == "authors" else p.get(f), "new": _names(v) if f == "authors" else v} for f, v in fx.items()],
                        "issues": [{"f": i["f"], "msg": i["msg"]} for i in iss]})
    return jsonify(total=len(ids), papers=out)


@app.post("/api/library/refcheck/apply")
def library_refcheck_apply():
    """Writes the capital-letter fixes (all papers, or the ids given)."""
    body = request.get_json(silent=True) or {}
    db = get_db()
    only = {int(i) for i in body.get("ids") or []}
    done = []
    for p in load_papers(db, [r["id"] for r in db.execute("SELECT id FROM papers")]):
        if only and p["id"] not in only:
            continue
        fx = refcheck.tidy(p)
        if fx:
            apply_changes(db, p["id"], fx)
            done.append(p["id"])
    db.commit()
    _resync_shared_meta(db, done)
    return jsonify(fixed=len(done))


@app.post("/api/library/refcheck/fill")
def library_refcheck_fill():
    """Fills empty volume, issue, pages, publisher, journal and year from the public record of the paper's DOI (only the DOI is sent), never overwriting what is there."""
    body = request.get_json(silent=True) or {}
    db = get_db()
    email = get_settings(db)["email"]
    ids = [int(i) for i in (body.get("ids") or [])][:12]
    filled, failed = [], 0
    for p in load_papers(db, ids):
        miss = {i["f"] for i in citations.check_meta(p, "") if i["sev"] == "miss"}
        want = [f for f in ("volume", "issue", "pages", "publisher", "journal", "year") if (f in miss or (f == "issue" and not p.get(f))) and not p.get(f)]
        if not (p.get("doi") and want):
            continue
        try:
            meta = metadata.from_doi(p["doi"], email)
        except metadata.MetadataError:
            failed += 1
            continue
        got = {f: meta[f] for f in want if meta.get(f)}
        if got:
            apply_changes(db, p["id"], {**got, **refcheck.tidy({**p, **got})})
            filled.append({"id": p["id"], "fields": sorted(got)})
    db.commit()
    _resync_shared_meta(db, [x["id"] for x in filled])
    return jsonify(filled=filled, failed=failed)


@app.put("/api/papers/<int:pid>")
def update_paper(pid):
    db = get_db()
    old = load_paper(db, pid)
    if not old:
        return error("Paper not found", 404)
    apply_changes(db, pid, request.get_json(silent=True) or {})
    new = load_paper(db, pid)
    if any(new[f] != old[f] for f in ("doi", "arxiv_id", "url")) or (new["title"] != old["title"] and not new["doi"]):
        want_abstract(db, pid)      # now it can be found
    db.commit()
    _resync_shared_meta(db, [pid])
    return jsonify(paper=load_paper(db, pid))


@app.post("/api/papers/bulk")
def bulk_update():
    body = request.get_json(silent=True) or {}
    db = get_db()
    changes = body.get("changes") or {}
    for pid in body.get("ids") or []:
        apply_changes(db, int(pid), changes)
    db.commit()
    _resync_shared_meta(db, body.get("ids") or [])
    return jsonify(papers=load_papers(db, body.get("ids") or []))


@app.post("/api/papers/order")
def order_papers():
    """Papers moved in the reading list: their place, and the status when they went to the other part of the list."""
    db, items = get_db(), [x for x in (request.get_json(silent=True) or {}).get("items") or [] if isinstance(x, dict) and _int(x.get("id"))]
    for x in items:
        apply_changes(db, _int(x["id"]), {k: x[k] for k in ("queue", "status") if k in x})
    db.commit()
    return jsonify(papers=load_papers(db, [x["id"] for x in items]))


@app.delete("/api/papers/<int:pid>")
def delete_paper(pid):
    return _delete([pid], request.args.get("files") == "1", request.args.get("unshare", "1") == "1")


@app.post("/api/papers/delete")
def delete_papers():
    body = request.get_json(silent=True) or {}
    return _delete(body.get("ids") or [], bool(body.get("delete_files")), body.get("unshare", True) is not False)


def _delete(ids, delete_files, unshare=True):
    db = get_db()
    errors = []
    touched_shares = share_forget_papers(db, [int(i) for i in ids], unshare)
    for p in load_papers(db, ids):
        if delete_files and p["pdf_exists"]:
            try:
                move_to_trash(p["pdf_path"])
            except OSError as exc:
                errors.append(str(exc))
        record_deletion(db, p["uid"], "paper")
        db.execute("DELETE FROM papers WHERE id=?", (p["id"],))
    db.commit()
    for sid in touched_shares:
        publish_soon(sid)
    return jsonify(ok=True, errors=errors)


@app.post("/api/papers/<int:pid>/refresh")
def refresh_paper(pid):
    db = get_db()
    p = load_paper(db, pid)
    if not p:
        return error("Paper not found", 404)
    body = request.get_json(silent=True) or {}
    query = (body.get("input") or "").strip() or p["doi"] or p["arxiv_id"] or p["isbn"] or p["url"] or p["title"]
    try:
        meta = metadata.resolve(query, get_settings(db)["email"])
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    changes = {k: meta[k] for k in META_FIELDS if meta.get(k) not in (None, "", [])}
    changes["keywords"] = metadata.merge_keywords(p["keywords"], meta.get("keywords"), limit=30)
    apply_changes(db, pid, changes)
    store_citation_data(db, pid, meta)
    if meta.get("_pdf_bytes") and not p["pdf_exists"]:
        path = pdffinder.save_pdf(meta["_pdf_bytes"], meta, get_settings(db)["pdf_dir"])
        db.execute("UPDATE papers SET pdf_path=? WHERE id=?", (str(path), pid))
    want_abstract(db, pid)
    db.commit()
    _resync_shared_meta(db, [pid])
    return jsonify(paper=load_paper(db, pid))


@app.get("/api/papers/<int:pid>/cite")
def cite(pid):
    p = load_paper(get_db(), pid)
    if not p:
        return error("Paper not found", 404)
    style = request.args.get("style") or get_settings()["default_style"]
    return jsonify(text=citations.cite_text(p, style), html=citations.cite_html(p, style), style=style)


@app.get("/api/styles")
def styles():
    return jsonify(styles=citations.style_list())


# --------------------------------------------------------------------------- #
# API: PDFs and highlights
# --------------------------------------------------------------------------- #
@app.post("/api/papers/<int:pid>/pdf")
def download_pdf(pid):
    db = get_db()
    if not load_paper(db, pid):
        return error("Paper not found", 404)
    res = try_download(db, pid)
    paper = load_paper(db, pid)
    if not res["ok"]:
        return error(res["error"], 404, tried=res.get("tried", []), landing=res.get("landing", ""), paper=paper)
    return jsonify(paper=paper, pdf=res)


@app.post("/api/papers/<int:pid>/pdf/upload")
def upload_pdf(pid):
    db = get_db()
    p = load_paper(db, pid)
    if not p:
        return error("Paper not found", 404)
    f = request.files.get("file")
    data = f.read() if f else b""
    if b"%PDF-" not in data[:1024]:
        return error("That file doesn't look like a PDF.")
    path = pdffinder.save_pdf(data, p, get_settings(db)["pdf_dir"])
    db.execute("UPDATE papers SET pdf_path=?, updated_at=? WHERE id=?", (str(path), now(), pid))
    want_abstract(db, pid)
    db.commit()
    return jsonify(paper=load_paper(db, pid))


def _delete_pdfs(db, ids) -> tuple[int, list]:
    """Move the PDF files of these papers to the Trash and unlink them. Papers, notes and highlights stay."""
    n, errors = 0, []
    for p in load_papers(db, ids):
        if not p["pdf_path"]:
            continue
        try:
            move_to_trash(p["pdf_path"])
        except OSError as exc:
            errors.append(f"{p['title'][:60]}: {exc}")
            continue
        db.execute("UPDATE papers SET pdf_path='', updated_at=? WHERE id=?", (now(), p["id"]))
        fulltext.forget(db, p["id"])
        n += 1
    db.commit()
    return n, errors


@app.delete("/api/papers/<int:pid>/pdf")
def delete_pdf(pid):
    db = get_db()
    if not load_paper(db, pid):
        return error("Paper not found", 404)
    n, errors = _delete_pdfs(db, [pid])
    if errors:
        return error("The PDF could not be moved to the Trash: " + errors[0], 500)
    return jsonify(paper=load_paper(db, pid))


@app.get("/api/storage")
def storage():
    """How much room the PDFs take, how full the disk is, and which PDFs could go (read long ago, can be downloaded again)."""
    db = get_db()
    pdf_dir = Path(get_settings(db)["pdf_dir"]).expanduser()
    last = {r[0]: r[1] for r in db.execute("SELECT paper_id, MAX(day) FROM reading_log GROUP BY paper_id")}
    now_d = datetime.now()
    rows, total = [], 0
    for r in db.execute("SELECT id, title, year, doi, arxiv_id, pdf_url, pdf_path, status, added_at, read_at FROM papers WHERE pdf_path != ''"):
        try:
            size = os.path.getsize(r["pdf_path"])
        except OSError:
            continue
        total += size
        used = max([x for x in (r["read_at"] or "", last.get(r["id"]) or "", r["added_at"] or "") if x] or [""])[:10]
        try:
            idle = (now_d - datetime.strptime(used, "%Y-%m-%d")).days
        except ValueError:
            idle = 0
        again = bool(r["doi"] or r["arxiv_id"] or r["pdf_url"])
        rows.append({"id": r["id"], "title": r["title"] or "(untitled)", "year": r["year"], "size": size, "used": used, "idle_days": idle,
                     "again": again, "status": r["status"], "suggest": again and idle >= 90 and r["status"] != "reading"})
    rows.sort(key=lambda x: -x["size"])
    try:
        du = shutil.disk_usage(pdf_dir if pdf_dir.exists() else pdf_dir.anchor or str(Path.home()))
        disk = {"total": du.total, "free": du.free}
    except OSError:
        disk = {"total": 0, "free": 0}
    low = bool(disk["total"]) and (disk["free"] < 5 * 2**30 or disk["free"] / disk["total"] < 0.10)
    return jsonify(pdfs=rows, total=total, count=len(rows), disk=disk, low=low, folder=str(pdf_dir),
                   suggest_bytes=sum(x["size"] for x in rows if x["suggest"]))


@app.post("/api/papers/pdf/delete")
def delete_pdfs():
    db = get_db()
    ids = [int(i) for i in ((request.get_json(silent=True) or {}).get("ids") or []) if _int(i)]
    n, errors = _delete_pdfs(db, ids)
    return jsonify(deleted=n, errors=errors, papers=load_papers(db, ids))


@app.post("/api/papers/<int:pid>/open")
def open_pdf(pid):
    p = load_paper(get_db(), pid)
    if not p or not p["pdf_exists"]:
        return error("No PDF saved for this paper.", 404)
    open_path(p["pdf_path"], reveal=bool((request.get_json(silent=True) or {}).get("reveal")))
    return jsonify(ok=True)


def _annotation(row) -> dict:
    a = dict(row)
    a["rects"] = json.loads(a["rects"] or "[]")
    return a


@app.get("/api/papers/<int:pid>/annotations")
def list_annotations(pid):
    rows = get_db().execute("SELECT * FROM annotations WHERE paper_id=? ORDER BY page, id", (pid,))
    return jsonify(annotations=[_annotation(r) for r in rows])


@app.post("/api/papers/<int:pid>/annotations")
def add_annotation(pid):
    db = get_db()
    if not load_paper(db, pid):
        return error("Paper not found", 404)
    b = request.get_json(silent=True) or {}
    ts = now()
    cur = db.execute("INSERT INTO annotations (uid, paper_id, page, rects, text, note, color, created_at, updated_at) "
                     "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                     (new_uid(), pid, _int(b.get("page")) or 1, json.dumps(b.get("rects") or []),
                      (b.get("text") or "")[:5000], b.get("note") or "", b.get("color") or "yellow", ts, ts))
    touch_papers(db, [pid])
    db.commit()
    return jsonify(annotation=_annotation(db.execute("SELECT * FROM annotations WHERE id=?", (cur.lastrowid,)).fetchone()))


@app.put("/api/annotations/<int:aid>")
def update_annotation(aid):
    db = get_db()
    row = db.execute("SELECT * FROM annotations WHERE id=?", (aid,)).fetchone()
    if not row:
        return error("Highlight not found", 404)
    b = request.get_json(silent=True) or {}
    db.execute("UPDATE annotations SET note=?, color=?, updated_at=? WHERE id=?",
               (b.get("note", row["note"]), b.get("color", row["color"]), now(), aid))
    touch_papers(db, [row["paper_id"]])
    db.commit()
    return jsonify(annotation=_annotation(db.execute("SELECT * FROM annotations WHERE id=?", (aid,)).fetchone()))


@app.delete("/api/annotations/<int:aid>")
def delete_annotation(aid):
    db = get_db()
    row = db.execute("SELECT paper_id FROM annotations WHERE id=?", (aid,)).fetchone()
    if row:
        db.execute("DELETE FROM annotations WHERE id=?", (aid,))
        touch_papers(db, [row["paper_id"]])
        db.commit()
    return jsonify(ok=True)


HIGHLIGHT_COLORS = {"yellow": "ffd400", "green": "5fb236", "blue": "2ea8e5", "red": "ff6666", "purple": "a28ae5"}


@app.post("/api/papers/<int:pid>/annotations/embed")
def embed_annotations(pid):
    """Write the highlights into the PDF file itself (visible in Preview, Acrobat, Zotero...)."""
    db = get_db()
    p = load_paper(db, pid)
    if not p or not p["pdf_exists"]:
        return error("No PDF saved for this paper.", 404)
    anns = [_annotation(r) for r in db.execute("SELECT * FROM annotations WHERE paper_id=?", (pid,))]
    try:
        from pypdf import PdfWriter
        from pypdf.annotations import Highlight
        from pypdf.generic import ArrayObject, FloatObject, NameObject, TextStringObject
    except ImportError:
        return error("The pypdf package is missing. Run: pip install -r requirements.txt")
    path = p["pdf_path"]
    try:
        writer = PdfWriter(clone_from=path)
        for page in writer.pages:  # remove highlights written earlier by PaperShelf
            annots = page.get("/Annots")
            if annots:
                keep = [a for a in annots.get_object() if not str(a.get_object().get("/NM", "")).startswith("papershelf-")]
                page[NameObject("/Annots")] = ArrayObject(keep)
        count = 0
        for a in anns:
            idx = int(a["page"]) - 1
            rects = [r for r in a["rects"] if len(r) == 4]
            if not rects or idx < 0 or idx >= len(writer.pages):
                continue
            quads = []
            for x1, y1, x2, y2 in rects:
                quads += [x1, y2, x2, y2, x1, y1, x2, y1]
            box = (min(r[0] for r in rects), min(r[1] for r in rects), max(r[2] for r in rects), max(r[3] for r in rects))
            annot = Highlight(rect=box, quad_points=ArrayObject([FloatObject(v) for v in quads]),
                              highlight_color=HIGHLIGHT_COLORS.get(a["color"], "ffd400"))
            annot[NameObject("/NM")] = TextStringObject(f"papershelf-{a['uid']}")
            annot[NameObject("/T")] = TextStringObject("PaperShelf")
            if a["note"]:
                annot[NameObject("/Contents")] = TextStringObject(a["note"])
            writer.add_annotation(page_number=idx, annotation=annot)
            count += 1
        tmp = path + ".papershelf-tmp"
        with open(tmp, "wb") as fh:
            writer.write(fh)
        os.replace(tmp, path)
    except Exception as exc:
        return error(f"Could not write the highlights into the PDF: {exc}", 500)
    return jsonify(ok=True, count=count)


@app.post("/api/import-pdf")
def import_pdf():
    """Add a paper from a PDF file on your computer (drag & drop)."""
    db = get_db()
    f = request.files.get("file")
    data = f.read() if f else b""
    if b"%PDF-" not in data[:1024]:
        return error("That file doesn't look like a PDF.")
    s = get_settings(db)
    meta, how = metadata.identify_pdf(data, f.filename or "paper.pdf", s["email"])
    meta["_pdf_bytes"] = data
    pid, dup = insert_paper(db, meta, _int(request.form.get("group_id")))
    return jsonify(paper=load_paper(db, pid), duplicate=dup, identified=how in ("doi", "arxiv", "title"), how=how)


# --------------------------------------------------------------------------- #
# API: citation network and suggestions (OpenAlex)
# --------------------------------------------------------------------------- #
CACHE_DAYS = 30


def cached_works(db, ids, email):
    """OpenAlex summaries for the given IDs, using the local cache when possible."""
    ids = list(dict.fromkeys(i for i in ids if i))
    out, missing = {}, []
    cutoff = time.time() - CACHE_DAYS * 86400
    for i in range(0, len(ids), 500):
        chunk = ids[i:i + 500]
        for r in db.execute(f"SELECT id, data, fetched_at FROM oa_cache WHERE id IN ({','.join('?' * len(chunk))})", chunk):
            if r["fetched_at"] >= cutoff:
                out[r["id"]] = json.loads(r["data"])
    missing = [i for i in ids if i not in out]
    if missing:
        for w in metadata.openalex_works(missing, email):
            out[w["id"]] = w
            db.execute("INSERT OR REPLACE INTO oa_cache VALUES (?, ?, ?)", (w["id"], json.dumps(w), time.time()))
        db.commit()
    return out


@app.post("/api/papers/<int:pid>/citations")
def fetch_citations(pid):
    db = get_db()
    p = load_paper(db, pid)
    if not p:
        return error("Paper not found", 404)
    try:
        w = metadata.openalex_for_paper(p, get_settings(db)["email"])
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    if not w:
        db.execute("UPDATE papers SET citations_at=? WHERE id=?", (now(), pid))
        db.commit()
        return error("This paper isn't in OpenAlex (it needs a DOI or arXiv ID).", 404, paper=load_paper(db, pid))
    store_citation_data(db, pid, metadata.citation_fields(w))
    db.commit()
    return jsonify(paper=load_paper(db, pid))


@app.post("/api/openalex/works")
def openalex_works():
    ids = (request.get_json(silent=True) or {}).get("ids") or []
    db = get_db()
    try:
        works = cached_works(db, [metadata.openalex_short(i) for i in ids[:300]], get_settings(db)["email"])
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    return jsonify(works=works)


@app.get("/api/suggestions")
def suggestions():
    db = get_db()
    email = get_settings(db)["email"]
    gid = _int(request.args.get("group"))
    all_papers = [row_to_paper(r, {}) for r in db.execute("SELECT * FROM papers")]
    if gid:
        ids = group_descendants(db, gid) if request.args.get("sub", "1") == "1" else {gid}
        members = {r[0] for r in db.execute(
            f"SELECT paper_id FROM paper_collections WHERE collection_id IN ({','.join('?' * len(ids))})", list(ids))}
        scope = [p for p in all_papers if p["id"] in members]
    else:
        scope = all_papers
    if request.args.get("reading") == "1":  # the Reading list: papers to read and being read
        scope = [p for p in scope if p["status"] != "read"]
    owned_ids = {p["openalex_id"] for p in all_papers if p["openalex_id"]}
    owned_dois = {p["doi"].lower() for p in all_papers if p["doi"]}
    with_data = [p for p in scope if p["openalex_id"]]
    missing = len(scope) - len(with_data)

    def not_owned(w):
        return w and w["id"] not in owned_ids and (w.get("doi") or "").lower() not in owned_dois

    result = {"scope": len(scope), "with_data": len(with_data), "missing_data": missing,
              "cocited": [], "related": [], "citing": [], "errors": []}
    if not with_data:
        return jsonify(result)

    ref_counts = Counter(r for p in with_data for r in set(p["refs"]) if r not in owned_ids)
    min_count = 1 if len(with_data) <= 3 else 2
    top_refs = [(i, n) for i, n in ref_counts.most_common(60) if n >= min_count][:30]
    rel_counts = Counter(r for p in with_data for r in set(p["related"]) if r not in owned_ids)
    top_rel = rel_counts.most_common(30)
    try:
        works = cached_works(db, [i for i, _ in top_refs] + [i for i, _ in top_rel], email)
        result["cocited"] = [dict(works[i], count=n) for i, n in top_refs if not_owned(works.get(i))][:20]
        result["related"] = [dict(works[i], count=n) for i, n in top_rel if not_owned(works.get(i))][:20]
    except metadata.MetadataError as exc:
        result["errors"].append(str(exc))

    try:
        core = sorted(with_data, key=lambda p: -(p["cited_by_count"] or 0))[:50]
        core_ids = {p["openalex_id"] for p in core}
        citing = metadata.openalex_citing(core_ids, email, since_year=datetime.now().year - 6, limit=200)
        scored = []
        for w in citing:
            if not not_owned(w):
                continue
            overlap = len(core_ids.intersection(w.get("refs") or []))
            scored.append(dict(w, count=overlap))
        scored.sort(key=lambda w: (-w["count"], -(w.get("year") or 0), -(w.get("cited_by_count") or 0)))
        result["citing"] = scored[:20]
    except metadata.MetadataError as exc:
        result["errors"].append(str(exc))
    for lst in ("cocited", "related", "citing"):
        for w in result[lst]:
            w.pop("refs", None)
    return jsonify(result)


# --------------------------------------------------------------------------- #
# API: groups
# --------------------------------------------------------------------------- #
@app.post("/api/groups")
def create_group():
    body = request.get_json(silent=True) or {}
    db = get_db()
    name = " ".join((body.get("name") or "").split()) or "New label"
    parent = _int(body.get("parent_id"))
    if parent and not group_exists(db, parent):
        return error("Parent label not found", 404)
    pos = db.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM collections WHERE parent_id IS ?",
                     (parent,)).fetchone()[0]
    uid = new_uid()
    cur = db.execute("INSERT INTO collections (uid, name, parent_id, position, updated_at) VALUES (?, ?, ?, ?, ?)",
                     (uid, name, parent, pos, now()))
    db.commit()
    return jsonify(group={"id": cur.lastrowid, "uid": uid, "name": name, "parent_id": parent, "position": pos, "color": ""})


@app.put("/api/groups/<int:gid>")
def update_group(gid):
    body = request.get_json(silent=True) or {}
    db = get_db()
    if not group_exists(db, gid):
        return error("Label not found", 404)
    if "name" in body:
        name = " ".join((body.get("name") or "").split())
        if name:
            db.execute("UPDATE collections SET name=? WHERE id=?", (name, gid))
    if "color" in body and (body.get("color") or "") in LABEL_COLORS:
        db.execute("UPDATE collections SET color=? WHERE id=?", (body.get("color") or "", gid))
    if "parent_id" in body:
        parent = _int(body["parent_id"])
        if parent in group_descendants(db, gid):
            return error("A label can't be moved inside itself.")
        if parent and not group_exists(db, parent):
            return error("Parent label not found", 404)
        db.execute("UPDATE collections SET parent_id=? WHERE id=?", (parent, gid))
    db.execute("UPDATE collections SET updated_at=? WHERE id=?", (now(), gid))
    db.commit()
    row = db.execute("SELECT id, uid, name, parent_id, position, color FROM collections WHERE id=?", (gid,)).fetchone()
    return jsonify(group=dict(row))


@app.post("/api/groups/order")
def order_groups():
    """The labels inside one label (or at the top level), in their new order; one of them may come from somewhere else."""
    body, db = request.get_json(silent=True) or {}, get_db()
    parent, ids = _int(body.get("parent_id")) or None, list(dict.fromkeys(_int(i) for i in body.get("ids") or []))
    if parent and not group_exists(db, parent):
        return error("Parent label not found", 404)
    rows = {r["id"]: r for r in db.execute("SELECT id, parent_id, position FROM collections")}
    if any(i not in rows for i in ids):
        return error("Label not found", 404)
    if parent and any(parent in group_descendants(db, i) for i in ids):
        return error("A label can't be moved inside itself.")
    for n, i in enumerate(ids, 1):
        if rows[i]["position"] != n or rows[i]["parent_id"] != parent:      # only what changed: the other computers merge by time
            db.execute("UPDATE collections SET parent_id=?, position=?, updated_at=? WHERE id=?", (parent, n, now(), i))
    db.commit()
    return jsonify(groups=[dict(r) for r in db.execute(
        "SELECT id, uid, name, parent_id, position, color FROM collections ORDER BY position, name COLLATE NOCASE")])


@app.delete("/api/groups/<int:gid>")
def delete_group(gid):
    db = get_db()
    for sub in group_descendants(db, gid):
        row = db.execute("SELECT uid FROM collections WHERE id=?", (sub,)).fetchone()
        if row:
            record_deletion(db, row["uid"], "group")
    affected = [r[0] for r in db.execute("SELECT DISTINCT paper_id FROM paper_collections WHERE collection_id IN "
                                         f"({','.join('?' * len(group_descendants(db, gid)))})",
                                         list(group_descendants(db, gid)))]
    db.execute("DELETE FROM collections WHERE id=?", (gid,))  # subgroups go too (cascade)
    touch_papers(db, affected)
    db.commit()
    return jsonify(ok=True)


@app.post("/api/groups/<int:gid>/papers")
def assign_papers(gid):
    body = request.get_json(silent=True) or {}
    db = get_db()
    if not group_exists(db, gid):
        return error("Label not found", 404)
    ids = [int(i) for i in body.get("paper_ids") or []]
    for pid in ids:
        if body.get("action") == "remove":
            db.execute("DELETE FROM paper_collections WHERE paper_id=? AND collection_id=?", (pid, gid))
        else:
            db.execute("INSERT OR IGNORE INTO paper_collections VALUES (?, ?)", (pid, gid))
    touch_papers(db, ids)
    db.commit()
    return jsonify(papers=load_papers(db, ids))



# --------------------------------------------------------------------------- #
# API: institutional access (library proxy + Downloads folder)
# --------------------------------------------------------------------------- #
WATCHER = watchermod.DownloadWatcher(connect, lambda db: get_settings(db), move_to_trash, want_abstract)


@app.post("/api/papers/<int:pid>/await")
def await_pdf(pid):
    """The user is about to download this paper's PDF in the browser: watch the Downloads folder."""
    db = get_db()
    if not load_paper(db, pid):
        return error("Paper not found", 404)
    WATCHER.expect(pid)
    return jsonify(ok=True, folder=str(WATCHER.folder(get_settings(db))))


@app.get("/api/events")
def watcher_events():
    db = get_db()
    s = get_settings(db)
    return jsonify(events=WATCHER.events_after(_int(request.args.get("after")) or 0),
                   watching=WATCHER.active(s), awaiting=list(WATCHER.awaiting), error=WATCHER.last_error,
                   last_id=WATCHER.next_event - 1)


@app.post("/api/watcher/attach")
def watcher_attach():
    b = request.get_json(silent=True) or {}
    db = get_db()
    path = Path(b.get("path") or "")
    folder = WATCHER.folder(get_settings(db))
    try:
        inside = path.is_file() and path.resolve().parent == folder.resolve()
    except OSError:
        inside = False
    if not inside:
        return error("That file is no longer in your Downloads folder.", 404)
    try:
        WATCHER.attach(db, _int(b.get("paper_id")), path)
    except (OSError, ValueError) as exc:
        return error(str(exc))
    return jsonify(paper=load_paper(db, _int(b.get("paper_id"))))


# --------------------------------------------------------------------------- #
# API: researchers
# --------------------------------------------------------------------------- #
def person_summary(row) -> dict:
    data = json.loads(row["data"] or "{}")
    if not data.get("photo") and "scholar" in row.keys() and row["scholar"]:
        sd = json.loads(row["scholar"]).get("photo_data")
        if sd:
            data["photo"] = {"data": sd}
    return {"id": row["id"], "orcid": row["orcid"], "openalex_id": row["openalex_id"], "name": row["name"],
            "is_me": bool(row["is_me"]), "fetched_at": row["fetched_at"], "photo": data.get("photo"),
            "current": data.get("current") or [], "metrics": data.get("metrics") or {},
            "works": len(data.get("works") or [])}


def person_data(row) -> dict:
    """The stored profile with the Google Scholar list (if captured) merged in."""
    data = json.loads(row["data"] or "{}")
    for w in data.get("works") or []:  # always use the latest classification rules
        w["category"], w["cat_note"] = people.classify_detail(w)
        if "role" not in w:
            w["role"] = people.base_role(w, people.researcher_names(data))
    sch = json.loads(row["scholar"] or "{}") if "scholar" in row.keys() and row["scholar"] else None
    if sch:
        fams = [n.strip().split()[-1].lower() for n in [data.get("name") or sch.get("name") or ""] if n.strip()]
        data["works"], log = people.merge_scholar(data.get("works") or [], sch, fams)
        data["merge_log"] = (data.get("merge_log") or []) + log
        data["scholar"] = {k: v for k, v in sch.items() if k != "pubs"}
        data["scholar"]["pubs_count"] = len(sch.get("pubs") or [])
        # (roles from the paper texts are applied below, after the Scholar merge)
        if not data.get("photo") and sch.get("photo_data"):
            data["photo"] = {"data": sch["photo_data"], "url": None, "page": sch["url"], "source": "Google Scholar"}
        if not any(src["name"] == "Google Scholar" for src in data.get("sources") or []):
            data.setdefault("sources", []).append({"name": "Google Scholar", "url": sch["url"],
                                                   "what": f"public profile page captured by you on {sch['captured_at'][:10]}"})
    extra = json.loads(row["roles_extra"] or "{}") if "roles_extra" in row.keys() else {}
    for w in data.get("works") or []:  # co-first / co-last found in the papers themselves (kept across refreshes)
        e = extra.get(w.get("key"))
        if e:
            w["eq_checked"] = e
            if e.get("role") and w.get("role") in ("middle", "", None):
                w["role"], w["role_source"] = e["role"], e.get("source", "")
    return data


def person_full(db, row) -> dict:
    out = person_summary(row)
    data = person_data(row)
    lib = {d.lower() for (d,) in db.execute("SELECT doi FROM papers WHERE doi != ''")}
    lib_titles = {people.norm_title(t) for (t,) in db.execute("SELECT title FROM papers")}
    out.update(profile=data, overrides=json.loads(row["overrides"] or "{}"), excluded=json.loads(row["excluded"] or "[]"),
               in_library=[w["key"] for w in data.get("works") or []
                           if (w.get("doi") and w["doi"].lower() in lib) or people.norm_title(w["title"]) in lib_titles],
               categories=[{"id": k, "label": v} for k, v in people.CATEGORIES])
    return out


def save_person(db, prof, pid=None):
    ts = now()
    if pid:
        db.execute("UPDATE people SET orcid=?, openalex_id=?, name=?, data=?, fetched_at=? WHERE id=?",
                   (prof["orcid"], prof["openalex_id"], prof["name"], json.dumps(prof, ensure_ascii=False), ts, pid))
    else:
        cur = db.execute("INSERT INTO people (orcid, openalex_id, name, data, fetched_at, added_at) VALUES (?, ?, ?, ?, ?, ?)",
                         (prof["orcid"], prof["openalex_id"], prof["name"], json.dumps(prof, ensure_ascii=False), ts, ts))
        pid = cur.lastrowid
    db.commit()
    sync_soon()
    return pid


@app.get("/api/people")
def list_people():
    rows = get_db().execute("SELECT * FROM people ORDER BY is_me DESC, name COLLATE NOCASE")
    return jsonify(people=[person_summary(r) for r in rows])


@app.post("/api/people/search")
def search_people():
    b = request.get_json(silent=True) or {}
    try:
        return jsonify(results=people.search(b.get("query") or "", get_settings()["email"]))
    except metadata.MetadataError as exc:
        return lookup_error(exc)


@app.post("/api/people")
def add_person():
    b = request.get_json(silent=True) or {}
    db = get_db()
    orcid, oaid = (b.get("orcid") or "").strip() or None, (b.get("openalex_id") or "").strip() or None
    existing = None
    if orcid:
        existing = db.execute("SELECT * FROM people WHERE orcid=?", (orcid.upper(),)).fetchone()
    if not existing and oaid:
        existing = db.execute("SELECT * FROM people WHERE openalex_id=?", (oaid.upper(),)).fetchone()
    if existing:
        return jsonify(person=person_full(db, existing), existing=True)
    try:
        prof = people.build_profile(orcid, oaid, get_settings(db)["email"])
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    pid = save_person(db, prof)
    return jsonify(person=person_full(db, db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()))


@app.get("/api/people/<int:pid>")
def get_person(pid):
    db = get_db()
    row = db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    return jsonify(person=person_full(db, row)) if row else error("Not found", 404)


@app.post("/api/people/<int:pid>/refresh")
def refresh_person(pid):
    db = get_db()
    row = db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    if not row:
        return error("Not found", 404)
    try:
        prof = people.build_profile(row["orcid"], row["openalex_id"], get_settings(db)["email"])
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    save_person(db, prof, pid)
    return jsonify(person=person_full(db, db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()))


@app.post("/api/people/<int:pid>/roles")
def person_roles(pid):
    """Check co-first / co-last authorship (PubMed equal-contribution flags) without a full refresh."""
    db = get_db()
    row = db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    if not row:
        return error("Not found", 404)
    prof = json.loads(row["data"] or "{}")
    if not any(w.get("pmid") for w in prof.get("works") or []):
        prof["warnings"] = [w for w in prof.get("warnings") or [] if "Co-first" not in w]
        people.add_roles(prof, online=False)
        prof["roles_checked"] = now()
        prof.setdefault("warnings", []).append("Co-first/co-last check: PubMed IDs are missing in this saved profile – "
                                               "click ↻ Refresh once to fetch them.")
    else:
        try:
            people.add_roles(prof)
        except metadata.MetadataError as exc:
            return lookup_error(exc)
    db.execute("UPDATE people SET data=? WHERE id=?", (json.dumps(prof, ensure_ascii=False), pid))
    db.commit()
    return jsonify(person=person_full(db, db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()))


@app.post("/api/people/<int:pid>/roles/deep")
def person_roles_deep(pid):
    """Read the papers (Europe PMC full text, open-access PDF, publisher page) to find co-first /
    co-last authorship for the given works. The client calls it a few works at a time."""
    db = get_db()
    row = db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    if not row:
        return error("Not found", 404)
    keys = [k for k in (request.get_json(silent=True) or {}).get("keys") or []][:6]
    data = person_data(row)
    names = people.researcher_names(data)
    extra = json.loads(row["roles_extra"] or "{}")
    by_key = {w.get("key"): w for w in data.get("works") or []}
    out = {}
    for k in keys:
        w = by_key.get(k)
        if not w:
            continue
        idx = people.researcher_index(w, names)
        n = len([a for a in w.get("authors") or [] if a not in ("…", "...")])
        if w.get("role") not in ("middle", "", None) and not (w.get("eq_checked") or {}).get("role"):
            res = {"role": "", "source": w.get("role_source") or "", "note": f"already known: {w.get('role')}"}
        elif idx is None or idx in (0, n - 1):
            res = {"role": "", "source": "", "note": "not in a middle position"}
        else:
            ck = "eq:" + (w.get("doi") or w.get("openalex_id") or k)
            res = _cache_get(ck)
            if res is None:
                try:
                    res = coauth.check(w, idx)
                except Exception as exc:  # noqa: BLE001 - one unreadable paper must not stop the others
                    res = {"role": "", "source": "", "note": f"could not be checked ({exc.__class__.__name__})"}
                _cache_put(ck, res)
        res = dict(res, at=now())
        extra[k] = res
        out[k] = res
    db.execute("UPDATE people SET roles_extra=? WHERE id=?", (json.dumps(extra, ensure_ascii=False), pid))
    db.commit()
    return jsonify(results=out)


@app.put("/api/people/<int:pid>")
def update_person(pid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    if isinstance(b.get("overrides"), dict):
        clean = {k: v for k, v in b["overrides"].items() if v in people.CATEGORY_KEYS}
        db.execute("UPDATE people SET overrides=? WHERE id=?", (json.dumps(clean), pid))
    if isinstance(b.get("excluded"), list):
        db.execute("UPDATE people SET excluded=? WHERE id=?", (json.dumps([str(x) for x in b["excluded"]]), pid))
    if "is_me" in b:
        if b["is_me"]:
            db.execute("UPDATE people SET is_me=0")
        db.execute("UPDATE people SET is_me=? WHERE id=?", (1 if b["is_me"] else 0, pid))
    db.commit()
    sync_soon()
    row = db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    return jsonify(person=person_full(db, row)) if row else error("Not found", 404)


@app.delete("/api/people/<int:pid>")
def delete_person(pid):
    db = get_db()
    db.execute("DELETE FROM people WHERE id=?", (pid,))
    db.commit()
    sync_soon()
    return jsonify(ok=True)


@app.post("/api/people/<int:pid>/export")
def export_person(pid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    row = db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    if not row:
        return error("Not found", 404)
    prof = person_data(row)
    overrides = json.loads(row["overrides"] or "{}")
    keys = b.get("keys")
    items = []
    for w in prof.get("works") or []:
        if keys is not None and w["key"] not in keys:
            continue
        items.append(dict(w, category=overrides.get(w["key"], w["category"])))
    types = b.get("types")
    if isinstance(types, list):
        items = [w for w in items if w["category"] in types]
    opts = report.default_options()
    opts.update({k: v for k, v in (b.get("options") or {}).items() if k in opts})
    if opts.get("year_only"):
        opts["year_only"] = _int(opts["year_only"])
        items = [w for w in items if w.get("year") == opts["year_only"]]
    if opts["group"] not in ("type", "year", "type_year", "none"):
        opts["group"] = "type"
    style = b.get("style") or get_settings(db)["default_style"]
    fmt = b.get("format") or "html"
    metrics = journals.metrics_for(db, [{"key": w["key"], "issns": w.get("issns") or [], "name": w.get("venue"),
                                         "year": w.get("year")} for w in items]) if (opts["include_if"] or fmt == "csv") else {}
    papers = [people.item_to_paper(w) for w in items]
    if fmt == "html":
        content, ext, mime = report.render_html(prof, items, metrics, style, opts), "html", "text/html; charset=utf-8"
    elif fmt == "txt":
        content, ext, mime = report.render_txt(prof, items, metrics, style, opts), "txt", "text/plain; charset=utf-8"
    elif fmt == "rtf":
        content, ext, mime = report.render_rtf(prof, items, metrics, style, opts), "rtf", "application/rtf"
    elif fmt == "ris":
        content, ext, mime = citations.ris(papers), "ris", "application/x-research-info-systems; charset=utf-8"
    elif fmt == "bibtex":
        content, ext, mime = citations.bibtex(papers), "bib", "application/x-bibtex; charset=utf-8"
    else:
        content, ext, mime = report.render_csv(prof, items, metrics, opts), "csv", "text/csv; charset=utf-8"
    fname = report.filename(prof, opts, ext)
    return Response(content, mimetype=mime, headers={"Content-Disposition": f'attachment; filename="{fname}"'})



# --------------------------------------------------------------------------- #
# Google Scholar: import what the user captured from a public profile page
# --------------------------------------------------------------------------- #
@app.get("/scholar-import")
def scholar_import_page():
    return send_file(BASE_DIR / "static" / "scholar-import.html")


@app.post("/api/scholar/import")
def scholar_import():
    b = request.get_json(silent=True) or {}
    db = get_db()
    sch = people.parse_scholar(b.get("data") or {})
    if not sch["name"] or not sch["url"].startswith("https://scholar.google."):
        return error("This doesn't look like data from a Google Scholar profile page.")
    if sch["photo_url"]:
        sch["photo_data"] = people.fetch_photo_data(sch["photo_url"])
    pid = _int(b.get("person_id"))
    if pid:
        if not db.execute("SELECT 1 FROM people WHERE id=?", (pid,)).fetchone():
            return error("Profile not found", 404)
    else:
        prof = people.profile_from_scholar(sch)
        pid = save_person(db, prof)
    db.execute("UPDATE people SET scholar=? WHERE id=?", (json.dumps(sch, ensure_ascii=False), pid))
    db.commit()
    return jsonify(person_id=pid, publications=len(sch["pubs"]))


@app.delete("/api/people/<int:pid>/scholar")
def scholar_remove(pid):
    db = get_db()
    db.execute("UPDATE people SET scholar='' WHERE id=?", (pid,))
    db.commit()
    return jsonify(ok=True)


# --------------------------------------------------------------------------- #
# Scientific CV (Researchers tab, your own profile): see cv.py
# --------------------------------------------------------------------------- #
import cv as cvmod  # noqa: E402

CV_FILES = HOME / "cv-files"
ORIGINALS = HOME / "originals"          # the pictures of the documents as they were added here (_original)
_CV_IMPORTS: dict = {}   # token -> parsed file, kept until the CV is created (this run only)


def _cv_person(db, pid):
    row = db.execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone() if pid else None
    if row is None:
        return None, None, []
    prof = person_data(row)
    works = cvmod.visible_works(prof, json.loads(row["excluded"] or "[]"), json.loads(row["overrides"] or "{}"))
    return row, prof, works


def _cv_row(db, cid):
    return db.execute("SELECT * FROM cvs WHERE id=?", (cid,)).fetchone()


def _cv_github_user(db) -> str:
    u = (get_settings(db).get("share_user") or "").strip()
    return u if re.fullmatch(r"[A-Za-z0-9-]{1,39}", u) else ""


def _cv_github_photo(user: str) -> str:
    """Your GitHub profile picture (large), fetched once and kept on this computer."""
    if not user:
        return ""
    f = HOME / f"avatar-{user.lower()}-cv.img"
    try:
        if not f.exists():
            r = requests.get(f"https://github.com/{user}.png?size=460", timeout=15, headers={"User-Agent": "PaperShelf-cv"})
            if r.status_code != 200 or not r.headers.get("Content-Type", "").startswith("image/") or len(r.content) > 2_000_000:
                return ""
            f.write_bytes(r.content)
            f.with_suffix(".type").write_text(r.headers["Content-Type"].split(";")[0])
        ctype = f.with_suffix(".type").read_text().strip() or "image/png"
        return f"data:{ctype};base64," + base64.b64encode(f.read_bytes()).decode()
    except (requests.exceptions.RequestException, OSError):
        return ""


def _cv_photo_for(db, source: str, prof) -> str:
    if source == "github":
        return _cv_github_photo(_cv_github_user(db))
    if source == "profile":
        return ((prof or {}).get("photo") or {}).get("data") or ""
    return ""


def _cv_out(db, row, cv=None):
    cv = dict(cv or json.loads(row["data"]))
    cv["_hidden"] = _cv_hidden(db, row["person_id"])
    _, prof, works = _cv_person(db, row["person_id"])
    sug = cvmod.suggestions(cv, prof, works if prof else None, github_photo=bool(_cv_github_user(db)))
    return {"id": row["id"], "person_id": row["person_id"], "cv": {k: v for k, v in cv.items() if k != "_hidden"}, "suggestions": sug,
            "has_original": bool(row["file_name"]), "file_name": row["file_name"],
            "github": _cv_github_user(db), "profile_photo": bool(((prof or {}).get("photo") or {}).get("data")),
            "works": [{"key": w.get("key"), "title": w.get("title"), "year": w.get("year"), "venue": w.get("venue"),
                       "category": w.get("category"), "role": w.get("role")} for w in works],
            "review": cvmod.review_info(cv, works) if prof else [],
            "pubs_info": cvmod.pubs_info(cv, works if prof else []),
            "metrics": (prof or {}).get("metrics") or {}}


def _cv_save(db, cid, cv):
    db.execute("UPDATE cvs SET name=?, data=?, updated_at=? WHERE id=?", (cv.get("name") or "CV", json.dumps(cv, ensure_ascii=False), now(), cid))
    db.commit()
    sync_soon()


_SYNC_SOON = {"timer": None}


def sync_soon(delay: float = 40):
    """With "Sync automatically" on, a change to a CV or a profile reaches your other computers within a minute
    (instead of at the next 5-minute round). Several changes in a row make one sync."""
    try:
        db0 = connect()
        try:
            s = get_settings(db0)
        finally:
            db0.close()
        on = s.get("sync_auto") == "1" and bool(s.get("sync_repo"))
    except sqlite3.Error:
        return
    if not on:
        return
    if _SYNC_SOON["timer"]:
        _SYNC_SOON["timer"].cancel()

    def go():
        db = connect()
        try:
            run_sync(db)
        except Exception as exc:  # noqa: BLE001 - background
            logging.getLogger("papershelf").warning("sync after a CV change failed: %s", exc)
        finally:
            db.close()
    t = threading.Timer(delay, go)
    t.daemon = True
    _SYNC_SOON["timer"] = t
    t.start()


def _cv_insert(db, pid, cv, file_name="", raw=b""):
    ts = now()
    cur = db.execute("INSERT INTO cvs (person_id, name, data, file_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                     (pid, cv.get("name") or "CV", json.dumps(cv, ensure_ascii=False), file_name or "", ts, ts))
    db.commit()
    if raw and file_name:
        d = CV_FILES / str(cur.lastrowid)
        d.mkdir(parents=True, exist_ok=True)
        (d / cvmod.safe_name(file_name)).write_bytes(raw)
    sync_soon()
    return cur.lastrowid


@app.get("/api/cv/meta")
def cv_meta():
    return jsonify(styles=cvmod.STYLES, accents=cvmod.ACCENTS, pub_labels=cvmod.PUB_LABELS,
                   types=[{"id": t, **{k: v for k, v in cvmod.SECTION_TYPES[t].items()}} for t in cvmod.ORDER],
                   cite_styles=citations.style_list(), formats=cvmod.FORMAT_NAMES, tex_engines=sorted(cvmod.tex_engines()))


@app.get("/api/cv")
def cv_list():
    db = get_db()
    pid = request.args.get("person", type=int)
    if db.execute("SELECT 1 FROM people WHERE id=? AND is_me=1", (pid,)).fetchone():
        # CVs of a profile that was removed (e.g. added again) go to your current profile
        if db.execute("UPDATE cvs SET person_id=? WHERE person_id NOT IN (SELECT id FROM people)", (pid,)).rowcount:
            db.commit()
    rows = db.execute("SELECT * FROM cvs WHERE person_id=? ORDER BY updated_at DESC", (pid,)).fetchall()
    _, prof, works = _cv_person(db, pid)
    out = []
    for r in rows:
        d = json.loads(r["data"])
        sug = cvmod.suggestions(d, prof, works if prof else None, github_photo=bool(_cv_github_user(db)))
        out.append({"id": r["id"], "name": r["name"], "style": d.get("style"), "updated": r["updated_at"],
                    "updates": len(sug["updates"]), "origin": (d.get("origin") or {}).get("format")})
    return jsonify(cvs=out)


@app.post("/api/cv")
def cv_create():
    db = get_db()
    b = request.get_json(force=True) or {}
    row, prof, works = _cv_person(db, b.get("person"))
    if row is None:
        return error("Profile not found.", 404)
    how = b.get("from") or "profile"
    if how == "copy":
        src = _cv_row(db, b.get("copy_of"))
        if src is None:
            return error("CV not found.", 404)
        cv = json.loads(src["data"])
        cv["name"] = (b.get("name") or f"{cv.get('name') or 'CV'} (copy)")[:120]
        if b.get("style") in cvmod.STYLE_IDS:
            cv["style"] = b["style"]
        cv["created"] = cv["updated"] = now()
        return jsonify(_cv_out(db, db.execute("SELECT * FROM cvs WHERE id=?", (_cv_insert(db, row["id"], cv),)).fetchone()))
    if how == "blank":
        cv = cvmod.blank(b.get("name") or "My CV")
        cv["header"]["name"] = prof.get("name") or ""
        for t in ("summary", "positions", "education", "publications"):
            cv["sections"].append(cvmod.section(t))
        cv["pubs_known"] = [w["key"] for w in works if w.get("key")]
    else:
        gh = _cv_github_user(db)
        photo, src = _cv_github_photo(gh), "github"
        if not photo:
            photo, src = ((prof.get("photo") or {}).get("data") or ""), "profile"
        cv = cvmod.new_from_profile(prof, {"github": gh, "photo": photo, "photo_source": src, "works": works})
    if b.get("name"):
        cv["name"] = b["name"][:120]
    cid = _cv_insert(db, row["id"], cv)
    return jsonify(_cv_out(db, _cv_row(db, cid)))


@app.get("/api/cv/<int:cid>")
def cv_get(cid):
    db = get_db()
    row = _cv_row(db, cid)
    if row is None:
        return error("CV not found.", 404)
    return jsonify(_cv_out(db, row))


@app.put("/api/cv/<int:cid>")
def cv_put(cid):
    db = get_db()
    row = _cv_row(db, cid)
    if row is None:
        return error("CV not found.", 404)
    cv = cvmod.clean_cv((request.get_json(force=True) or {}).get("cv") or {})
    try:
        old = json.loads(row["data"] or "{}")
    except ValueError:
        old = {}
    # the chosen contributions change only through /pubs: a save from the editor (maybe an older copy) keeps them
    for k in ("pubs_list", "pubs_skipped", "pubs_known", "look", "tex"):
        if old.get(k):
            cv[k] = old[k]
    if cvmod.needs_init(cv):   # publications just switched to "chosen one by one": start from the recommended ones
        _, prof, works = _cv_person(db, row["person_id"])
        if works:
            cvmod.curate_init(cv, works)
    _cv_save(db, cid, cv)
    return jsonify(_cv_out(db, _cv_row(db, cid), cv))


@app.delete("/api/cv/<int:cid>")
def cv_delete(cid):
    db = get_db()
    db.execute("DELETE FROM cvs WHERE id=?", (cid,))
    db.commit()
    shutil.rmtree(CV_FILES / str(cid), ignore_errors=True)
    sync_soon()
    return jsonify(ok=True)


@app.post("/api/cv/<int:cid>/apply")
def cv_apply(cid):
    """Apply one or more suggestions (or a photo change): {'ops': [...]} or {'dismiss': id}."""
    db = get_db()
    row = _cv_row(db, cid)
    if row is None:
        return error("CV not found.", 404)
    b = request.get_json(force=True) or {}
    cv = json.loads(row["data"])
    _, prof, works = _cv_person(db, row["person_id"])
    if b.get("dismiss"):
        cv["dismissed"] = list(dict.fromkeys((cv.get("dismissed") or []) + [str(b["dismiss"])]))
    for op in b.get("ops") or []:
        if op.get("op") == "look":   # "Like the original" on a CV imported before PaperShelf kept the file's look
            f = CV_FILES / str(cid) / cvmod.safe_name(row["file_name"] or "x")
            look = cvmod.look_from_file(row["file_name"] or "", f.read_bytes()) if row["file_name"] and f.is_file() else {}
            if not look:
                return error("The look of the original file could not be read (it works with PDF and Word files).", 422)
            cv["look"] = look
            cv["style"] = "original"
            continue
        if op.get("op") == "photo":
            src = op.get("source")
            if src == "none":
                cv["photo"] = {"source": "none", "data": ""}
                continue
            photo = op.get("data") if src == "custom" and str(op.get("data") or "").startswith("data:image/") and len(op["data"]) < 3_000_000 else _cv_photo_for(db, src, prof)
            if not photo and len(b.get("ops") or []) > 1:
                continue   # "apply all": the other updates still go in
            if not photo:
                return error("GitHub didn't send the picture (are you signed in with GitHub in Settings, and online?)." if src == "github"
                             else "No photo available from this source.", 422)
            cvmod.apply(cv, op, prof, photo)
        else:
            cvmod.apply(cv, op, prof)
    if cvmod.needs_init(cv) and works:
        cvmod.curate_init(cv, works)
    cv["updated"] = now()
    _cv_save(db, cid, cv)
    return jsonify(_cv_out(db, _cv_row(db, cid), cv))


@app.post("/api/cv/<int:cid>/pubs")
def cv_pubs(cid):
    """Your choice of contributions: {include: [keys], skip: [keys], remove: [keys], cats: {key: type}, reset: bool}."""
    db = get_db()
    row = _cv_row(db, cid)
    if row is None:
        return error("CV not found.", 404)
    b = request.get_json(force=True) or {}
    cv = json.loads(row["data"])
    _, prof, works = _cv_person(db, row["person_id"])
    if b.get("reset"):
        cvmod.curate_init(cv, works)
    cvmod.pubs_update(cv, works, include=b.get("include") or [], skip=b.get("skip") or [], remove=b.get("remove") or [],
                      cats={k: v for k, v in (b.get("cats") or {}).items() if v in cvmod.PUB_CATS})
    cv["updated"] = now()
    _cv_save(db, cid, cv)
    return jsonify(_cv_out(db, _cv_row(db, cid), cv))


def _cv_hidden(db, pid) -> list:
    """Works you hid in your profile (Researchers tab): they leave the CV too."""
    r = db.execute("SELECT excluded FROM people WHERE id=?", (pid,)).fetchone() if pid else None
    return json.loads(r["excluded"] or "[]") if r else []


def _cv_render_args(db, row):
    cv = json.loads(row["data"])
    _, prof, works = _cv_person(db, row["person_id"])
    cv["_hidden"] = _cv_hidden(db, row["person_id"])
    return cv, prof or {}, works


@app.get("/api/cv/<int:cid>/preview")
def cv_preview(cid):
    db = get_db()
    row = _cv_row(db, cid)
    if row is None:
        return "Not found", 404
    cv, prof, works = _cv_render_args(db, row)
    html_doc = cvmod.render_html(cv, prof, works)
    if request.args.get("print"):
        html_doc = html_doc.replace("</body>", "<script>window.addEventListener('load',()=>setTimeout(()=>print(),300))</script></body>")
    else:   # on screen: show where the A4 pages break
        html_doc = html_doc.replace("</body>", cvmod.PAGINATE_JS + "</body>")
    return Response(html_doc, mimetype="text/html", headers={"Cache-Control": "no-store"})


@app.route("/api/cv/<int:cid>/tex", methods=["POST", "PUT", "DELETE"])
def cv_tex(cid):
    """Your LaTeX CV as template: attach a .tex file (POST), change its source (PUT {source}) or remove it (DELETE)."""
    db = get_db()
    row = _cv_row(db, cid)
    if row is None:
        return error("CV not found.", 404)
    cv = json.loads(row["data"])
    if request.method == "DELETE":
        cv["tex"] = {}
    else:
        if request.method == "POST":
            f = request.files.get("file")
            if not f:
                return error("No file.")
            name, raw = f.filename or "cv.tex", f.read()
        else:
            name = (cv.get("tex") or {}).get("file") or "cv.tex"
            raw = str((request.get_json(force=True) or {}).get("source") or "").encode("utf-8")
        try:
            old = cv.get("tex") or {}
            cvmod.tex_attach(cv, name, raw)
            if request.method == "PUT" and old.get("head"):   # editing the source keeps what the file contained when it came in
                cv["tex"]["head"] = old["head"]
        except cvmod.ImportError_ as exc:
            return error(str(exc), 422)
    cv["updated"] = now()
    _cv_save(db, cid, cv)
    return jsonify(_cv_out(db, _cv_row(db, cid), cv))


@app.get("/api/cv/<int:cid>/export/<fmt>")
def cv_export(cid, fmt):
    db = get_db()
    row = _cv_row(db, cid)
    if row is None:
        return error("CV not found.", 404)
    cv, prof, works = _cv_render_args(db, row)
    base = cvmod.safe_name(f"CV_{cvmod._plain_name(cv['header'].get('name') or '')}_{datetime.now().strftime('%B%Y')}")
    if fmt == "pdf":
        try:
            raw = cvmod.pdf_bytes(cvmod.render_html(cv, prof, works, for_print=True))
        except cvmod.PdfError as exc:
            return error(str(exc) + " Use Print → Save as PDF instead.", 409, fallback=True)
        if request.args.get("check"):
            return jsonify(pages=cvmod.pdf_pages(raw))
        resp = send_file(io.BytesIO(raw), mimetype="application/pdf", as_attachment=not request.args.get("view"), download_name=base + ".pdf")
        resp.headers["X-Pages"] = str(cvmod.pdf_pages(raw))
        return resp
    if fmt in ("mytex", "texpdf") and not (cv.get("tex") or {}).get("source"):
        return error("This CV has no LaTeX template.", 404)
    if fmt == "mytex":   # your own LaTeX file, filled with the CV as it is now
        return send_file(io.BytesIO(cvmod.render_tex_template(cv, prof, works).encode("utf-8")), mimetype="application/x-tex",
                         as_attachment=True, download_name=f"{base}.tex")
    if fmt == "texpdf":
        try:
            raw = cvmod.tex_pdf(cv, prof, works)
        except RuntimeError as exc:
            return error(str(exc), 422)
        return send_file(io.BytesIO(raw), mimetype="application/pdf", as_attachment=not request.args.get("view"), download_name=base + ".pdf")
    makers = {
        "docx": (lambda: cvmod.docx_bytes(cv, prof, works), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "txt": (lambda: cvmod.render_text(cv, prof, works).encode("utf-8"), "text/plain; charset=utf-8"),
        "md": (lambda: cvmod.render_markdown(cv, prof, works).encode("utf-8"), "text/markdown; charset=utf-8"),
        "tex": (lambda: cvmod.render_latex(cv, prof, works).encode("utf-8"), "application/x-tex"),
        "html": (lambda: cvmod.render_html(cv, prof, works, for_print=True).encode("utf-8"), "text/html; charset=utf-8"),
        "json": (lambda: cvmod.export_json(cv).encode("utf-8"), "application/json"),
    }
    if fmt not in makers:
        return error("Unknown format.", 404)
    fn, mt = makers[fmt]
    return send_file(io.BytesIO(fn()), mimetype=mt, as_attachment=True, download_name=f"{base}.{fmt}")


@app.get("/api/cv/<int:cid>/original")
def cv_original(cid):
    db = get_db()
    row = _cv_row(db, cid)
    if row is None or not row["file_name"]:
        return error("No original file.", 404)
    f = CV_FILES / str(cid) / cvmod.safe_name(row["file_name"])
    if not f.exists():
        return error("The original file is no longer on this computer.", 404)
    return send_file(f, as_attachment=True, download_name=row["file_name"])


@app.post("/api/cv/import/parse")
def cv_import_parse():
    f = request.files.get("file")
    if not f:
        return error("No file.")
    raw = f.read()
    if len(raw) > 25 * 1024 * 1024:
        return error("The file is too large (25 MB at most).")
    try:
        parsed = cvmod.parse_file(f.filename or "cv", raw)
    except cvmod.ImportError_ as exc:
        return error(str(exc), 422)
    token = uuid.uuid4().hex
    _CV_IMPORTS.clear()   # one import at a time is enough
    _CV_IMPORTS[token] = {"parsed": parsed, "name": f.filename or "cv", "raw": raw}
    return jsonify(token=token, summary=cvmod.summary_of(parsed))


@app.post("/api/cv/import/create")
def cv_import_create():
    db = get_db()
    b = request.get_json(force=True) or {}
    imp = _CV_IMPORTS.get(b.get("token") or "")
    if not imp:
        return error("The file is no longer in memory: choose it again.", 410)
    row, prof, works = _cv_person(db, b.get("person"))
    if row is None:
        return error("Profile not found.", 404)
    mode = "faithful" if b.get("mode") == "faithful" else "papershelf"
    cv = cvmod.from_parsed(json.loads(json.dumps(imp["parsed"])), mode, imp["name"], prof, works,
                           use_profile_pubs=bool(b.get("profile_pubs")), fill_from_profile=bool(b.get("fill")))
    if (cv.get("photo") or {}).get("source") in (None, "", "none") and b.get("photo") in ("github", "profile"):
        ph = _cv_photo_for(db, b["photo"], prof)
        if ph:
            cv["photo"] = {"source": b["photo"], "data": ph}
    cid = _cv_insert(db, row["id"], cv, imp["name"], imp["raw"])
    return jsonify(_cv_out(db, _cv_row(db, cid)))


# --------------------------------------------------------------------------- #
# Journal metrics (SCImago SJR, OpenAlex, your own impact-factor entries)
# --------------------------------------------------------------------------- #
@app.get("/api/sjr/status")
def sjr_status():
    db = get_db()
    return jsonify(loaded=journals.loaded_years(db), latest=journals.latest_year(), first=journals.FIRST_YEAR,
                   failed={str(k): v for k, v in journals.failed_years(db).items()})


@app.post("/api/sjr/load")
def sjr_load():
    year = _int((request.get_json(silent=True) or {}).get("year"))
    if not year or year < journals.FIRST_YEAR or year > datetime.now().year:
        return error("Invalid year")
    db = get_db()
    try:
        n = journals.download_year(db, year, save_to=SJR_DIR)
        f = SJR_DIR / f"scimagojr {year}.csv"
        if f.exists():  # remember it, so the folder watcher doesn't import it a second time
            try:
                known = json.loads(get_settings(db).get("sjr_files") or "{}")
            except ValueError:
                known = {}
            st = f.stat()
            known[f.name] = f"{int(st.st_mtime)}:{st.st_size}"
            set_setting(db, "sjr_files", json.dumps(known))
            db.commit()
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    return jsonify(year=year, journals=n)


SJR_FILE_RE = re.compile(r"^scimagojr[ _-]*(\d{4})(?:[ _-].*?)?(?: ?\(\d+\))?\.(?:csv|txt|xls)$", re.I)
SJR_DIR = HOME / "journal-metrics"  # PaperShelf's own folder for the SCImago tables
SJR_WAIT = {"until": 0.0}


@app.post("/api/sjr/await")
def sjr_await():
    """The user is downloading SCImago tables in the browser: watch the Downloads folder closely for a while."""
    SJR_WAIT["until"] = time.time() + 60 * 60
    SJR_DIR.mkdir(parents=True, exist_ok=True)
    return jsonify(ok=True, folder=str(WATCHER.folder(get_settings())), tables_dir=str(SJR_DIR))


@app.post("/api/sjr/open-folder")
def sjr_open_folder():
    SJR_DIR.mkdir(parents=True, exist_ok=True)
    open_path(str(SJR_DIR))
    return jsonify(ok=True, folder=str(SJR_DIR))


def sjr_collect(db, sweep_downloads: bool = True) -> list:
    """SCImago tables downloaded by the browser are MOVED from Downloads into PaperShelf's own
    "journal-metrics" folder; every table there is imported once (also files you put there yourself)."""
    s = get_settings(db)
    SJR_DIR.mkdir(parents=True, exist_ok=True)
    if sweep_downloads:
        try:
            files = [f for f in WATCHER.folder(s).iterdir() if f.is_file() and SJR_FILE_RE.match(f.name)]
        except OSError:
            files = []
        for f in files:
            try:
                if time.time() - f.stat().st_mtime < 1.5:
                    continue  # still being written
                m = SJR_FILE_RE.match(f.name)
                name = re.sub(r" ?\(\d+\)(?=\.\w+$)", "", f.name)  # "scimagojr 2019 (1).csv" -> "scimagojr 2019.csv"
                dest = SJR_DIR / name
                if dest.exists():
                    dest.unlink()
                shutil.move(str(f), str(dest))
                logging.getLogger("papershelf").info("SCImago %s moved to %s", m.group(1), dest)
            except OSError as exc:
                logging.getLogger("papershelf").warning("SCImago file %s not moved: %s", f.name, exc)
    try:
        known = json.loads(s.get("sjr_files") or "{}")
    except ValueError:
        known = {}
    done = []
    for f in sorted(SJR_DIR.iterdir()):
        m = SJR_FILE_RE.match(f.name)
        if not (m and f.is_file()):
            continue
        st = f.stat()
        sig = f"{int(st.st_mtime)}:{st.st_size}"
        if known.get(f.name) == sig:
            continue
        known[f.name] = sig
        try:
            journals.import_table(db, int(m.group(1)), f.read_bytes())
            done.append(int(m.group(1)))
        except (ValueError, OSError) as exc:
            logging.getLogger("papershelf").warning("SCImago file %s not imported: %s", f.name, exc)
    if done or known != json.loads(s.get("sjr_files") or "{}"):
        set_setting(db, "sjr_files", json.dumps(known))
        db.commit()
    return done


def sjr_watch_tick(db) -> list:  # kept for the tests of version 1.11
    return sjr_collect(db, sweep_downloads=True)


def sjr_watch_loop():
    """Pick up SCImago tables: every few seconds while you are downloading them, otherwise every 30 s
    (Downloads is looked at only if journal metrics are turned on or you asked for the tables)."""
    last = 0.0
    while not STOP.is_set():
        busy = time.time() < SJR_WAIT["until"]
        if busy or time.time() - last > 30:
            last = time.time()
            db = connect()
            try:
                sweep = busy or get_settings(db).get("sjr_auto") == "1"
                sjr_collect(db, sweep_downloads=sweep)
            except Exception as exc:  # noqa: BLE001 - background task
                logging.getLogger("papershelf").warning("SCImago watch failed: %s", exc)
            finally:
                db.close()
        STOP.wait(2.5)


@app.post("/api/sjr/import")
def sjr_import():
    """Import one or more SCImago tables downloaded by hand. The year is read from the file name
    ("scimagojr 2024.csv") unless given."""
    files = request.files.getlist("file")
    if not files:
        return error("Choose the SCImago file(s) first.")
    given = _int(request.form.get("year"))
    done, problems = [], []
    for f in files:
        year = given if (given and len(files) == 1) else journals.year_from_filename(f.filename)
        if not year:
            problems.append(f"{f.filename}: the year isn't in the file name – import it alone and type the year.")
            continue
        try:
            done.append({"year": year, "journals": journals.import_table(get_db(), year, f.read())})
        except ValueError as exc:
            problems.append(f"{f.filename}: {exc}")
    if not done:
        return error(" ".join(problems) or "Nothing imported.")
    return jsonify(imported=done, problems=problems, year=done[0]["year"], journals=done[0]["journals"])


def _cache_get(key):
    r = get_db().execute("SELECT data, fetched_at FROM oa_cache WHERE id=?", (key,)).fetchone()
    return json.loads(r["data"]) if r and r["fetched_at"] > time.time() - CACHE_DAYS * 86400 else None


def _cache_put(key, value):
    db = get_db()
    db.execute("INSERT OR REPLACE INTO oa_cache VALUES (?, ?, ?)", (key, json.dumps(value), time.time()))
    db.commit()


@app.post("/api/journal-metrics")
def journal_metrics():
    b = request.get_json(silent=True) or {}
    db = get_db()
    items = [i for i in b.get("items") or [] if i.get("key")][:5000]
    out = journals.metrics_for(db, items)
    oa = {}
    sids = list(dict.fromkeys(s for s in b.get("openalex_sources") or [] if s))[:500]
    if sids:
        try:
            oa = journals.openalex_sources(db, sids, _cache_get, _cache_put)
        except (metadata.MetadataError, ValueError):
            oa = {}
    return jsonify(metrics=out, openalex=oa, loaded=journals.loaded_years(db), latest=journals.latest_year(),
                   failed={str(k): v for k, v in journals.failed_years(db).items()})


@app.put("/api/journal-jif")
def journal_jif():
    b = request.get_json(silent=True) or {}
    try:
        journals.set_manual_jif(get_db(), b.get("name"), _int(b.get("year")), b.get("value"))
    except (ValueError, TypeError) as exc:
        return error(str(exc))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- #
# API: export
# --------------------------------------------------------------------------- #
EXPORTS = {
    "txt": ("txt", "text/plain; charset=utf-8"),
    "rtf": ("rtf", "application/rtf"),
    "html": ("html", "text/html; charset=utf-8"),
    "bibtex": ("bib", "application/x-bibtex; charset=utf-8"),
    "ris": ("ris", "application/x-research-info-systems; charset=utf-8"),
    "csljson": ("json", "application/json; charset=utf-8"),
    "csv": ("csv", "text/csv; charset=utf-8"),
    # formats of the first version
    "apa_txt": ("txt", "text/plain; charset=utf-8"),
    "apa_rtf": ("rtf", "application/rtf"),
}


@app.post("/api/export")
def export():
    body = request.get_json(silent=True) or {}
    fmt = body.get("format", "txt")
    if fmt not in EXPORTS:
        return error("Unknown export format")
    db = get_db()
    style = body.get("style") or get_settings(db)["default_style"]
    if fmt.startswith("apa_"):
        style, fmt = "apa", fmt[4:]
    order = "list" if body.get("order") == "list" else "alpha"
    papers = load_papers(db, body.get("ids") or [])
    paths = group_paths(db)

    def tags_for(p):
        return [f"PaperShelf/{paths[g]}" for g in p.get("group_ids") or [] if g in paths] if body.get("group_tags") else []

    if fmt == "txt":
        content = citations.list_text(papers, style, order)
    elif fmt == "rtf":
        content = citations.list_rtf(papers, style, order)
    elif fmt == "html":
        content = citations.list_html(papers, style, order)
    elif fmt == "bibtex":
        content = citations.bibtex(papers, tags_for)
    elif fmt == "ris":
        content = citations.ris(papers, tags_for)
    elif fmt == "csljson":
        content = citations.csl_json(papers)
    else:
        content = citations.csv_export(papers, paths, style)
    ext, mime = EXPORTS[fmt]
    name = re.sub(r"[^\w\- ]+", "", body.get("name") or "references").strip().replace(" ", "_") or "references"
    return Response(content, mimetype=mime,
                    headers={"Content-Disposition": f'attachment; filename="{name}.{ext}"'})


# --------------------------------------------------------------------------- #
# API: settings and sync
# --------------------------------------------------------------------------- #
@app.get("/api/settings")
def read_settings():
    return jsonify(settings=get_settings(secrets=False), data_dir=str(HOME))


@app.put("/api/settings")
def write_settings():
    body = request.get_json(silent=True) or {}
    db = get_db()
    name_changed = False
    if "email" in body:
        email = (body.get("email") or "").strip()
        if email and not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
            return error("That e-mail address doesn't look valid.")
        set_setting(db, "email", email)
    if "pdf_dir" in body:
        folder = Path((body.get("pdf_dir") or "").strip() or DEFAULT_PDF_DIR).expanduser()
        try:
            folder.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            return error(f"Can't use that folder: {exc}")
        set_setting(db, "pdf_dir", str(folder))
    if body.get("default_style") in citations.STYLES:
        set_setting(db, "default_style", body["default_style"])
    if "sync_repo" in body:
        set_setting(db, "sync_repo", (body.get("sync_repo") or "").strip())
    if body.get("sync_token") is not None and body.get("sync_token") != "":
        set_setting(db, "sync_token", body["sync_token"].strip())
    if body.get("clear_sync_token"):
        set_setting(db, "sync_token", "")
    if "share_presence" in body and not body["share_presence"] and get_settings(db).get("share_presence") == "1":
        LIVE.goodbye()          # disappear at once
        LIVE.h._id_t = -1e9
    if "share_inbox" in body and bool(body["share_inbox"]) != (get_settings(db).get("share_inbox") == "1"):
        set_setting(db, "share_inbox", "1" if body["share_inbox"] else "")
        db.commit()
        _inbox_later()          # open or close the mailbox on GitHub
    for key in ("share_presence", "sync_pdfs", "sync_auto", "auto_import", "remove_downloads", "sjr_auto", "update_check", "update_auto", "own_window", "share_auto",
                "list_checkboxes", "lib_check"):
        if key in body:
            set_setting(db, key, "1" if body[key] else "")
    if body.get("openalex_key") is not None and body.get("openalex_key") != "":
        set_setting(db, "openalex_key", body["openalex_key"].strip())
    if body.get("clear_openalex_key"):
        set_setting(db, "openalex_key", "")
    if body.get("core_key") is not None and body.get("core_key") != "":
        set_setting(db, "core_key", body["core_key"].strip())
    if body.get("clear_core_key"):
        set_setting(db, "core_key", "")
    if "stale_days" in body:
        sd = _int(body.get("stale_days"))
        set_setting(db, "stale_days", str(sd) if sd and 7 <= sd <= 730 else "")
    if body.get("look") in ("glass", "metal", "flat"):
        set_setting(db, "look", "glass" if body["look"] == "metal" else body["look"])
    if body.get("accent") in ("green", "teal", "blue", "violet", "rose", "amber", "graphite"):
        set_setting(db, "accent", body["accent"])
    if body.get("start_page") in ("home", "reading", "library", "write", "people", "lab"):
        set_setting(db, "start_page", body["start_page"])
    if "display_name" in body:
        dn = " ".join(str(body.get("display_name") or "").split())[:60]
        if dn != get_settings(db).get("display_name"):
            set_setting(db, "display_name", dn)
            name_changed = True
    if "share_repo" in body:
        repo = _share_repo_value(body.get("share_repo"))
        if repo is None:
            return error("Write your sharing repository as  your-github-name/papershelf-shared")
        set_setting(db, "share_repo", repo)
    if body.get("share_token") is not None and body.get("share_token") != "":
        set_setting(db, "share_token", body["share_token"].strip())
    if body.get("clear_share_token"):
        set_setting(db, "share_token", "")
    if "watch_dir" in body:
        set_setting(db, "watch_dir", str(Path((body.get("watch_dir") or "").strip() or Path.home() / "Downloads").expanduser()))
    if isinstance(body.get("proxies"), list):
        clean = []
        for px in body["proxies"]:
            tpl = (px.get("template") or "").strip()
            if not tpl.startswith(("http://", "https://")):
                return error("A library access address must start with https://")
            clean.append({"id": px.get("id") or new_uid()[:8], "name": (px.get("name") or "My library").strip(),
                          "template": tpl})
        set_setting(db, "proxies", json.dumps(clean))
    db.commit()
    if name_changed:  # your new name reaches the members of your shared labels
        ident = share_identity(db)
        for row in db.execute("SELECT id, state FROM shares").fetchall():
            st = json.loads(row["state"])
            me = _my_author(st, ident)
            if me and sharing.set_profile(st, me, get_settings(db)["display_name"]):
                _save_share(db, row["id"], st)
                db.commit()
                publish_soon(row["id"])
    return jsonify(settings=get_settings(db, secrets=False))


def run_sync(db) -> dict:
    if not sync_lock.acquire(blocking=False):
        raise syncmod.SyncError("A sync is already running.")
    try:
        v = _vault(db)
        stats = syncmod.sync(db, HOME, {**get_settings(db), "vault_codes": [c for c in [v["code"], *v["old"]] if c], "vault_write": v["code"] if v["saved"] and vault.available() else ""})
        set_setting(db, "vault_locked", stats.get("locked") or 0)
        set_setting(db, "last_sync", now())
        set_setting(db, "last_sync_error", "")
        db.commit()
        return stats
    except syncmod.SyncError as exc:
        set_setting(db, "last_sync_error", str(exc))
        db.commit()
        raise
    finally:
        sync_lock.release()


@app.post("/api/sync/test")
def sync_test():
    """Check the GitHub address and token (settings may be passed unsaved, to test before saving)."""
    db = get_db()
    s = get_settings(db)
    b = request.get_json(silent=True) or {}
    if b.get("sync_repo"):
        s["sync_repo"] = b["sync_repo"].strip()
    if b.get("sync_token"):
        s["sync_token"] = b["sync_token"].strip()
    try:
        return jsonify(syncmod.test_connection(HOME, s))
    except syncmod.SyncError as exc:
        return error(str(exc), 502)


@app.get("/api/diagnostics")
def diagnostics():
    """System check shown in Help: what works and what needs attention."""
    db = get_db()
    s = get_settings(db)
    checks = []

    def add(name, ok, detail, help_id=""):
        checks.append({"name": name, "ok": ok, "detail": detail, "help": help_id})

    add("PaperShelf", True, f"version {APP_VERSION}, Python {sys.version.split()[0]}")
    ucfg = updater.config()
    add("Updates", bool(ucfg["repo"]), (f"checked on github.com/{ucfg['repo']}" + (" (git copy: updates with git pull)"
        if updater.is_git_checkout() else "")) if ucfg["repo"] else "no update source set in update.json", "updates")
    n = db.execute("SELECT COUNT(*) FROM papers").fetchone()[0]
    add("Library", True, f"{n} papers in {DB_PATH}")
    pdf_dir = Path(s["pdf_dir"])
    try:
        pdf_dir.mkdir(parents=True, exist_ok=True)
        probe = pdf_dir / ".papershelf-write-test"
        probe.write_text("ok")
        probe.unlink()
        add("PDF folder", True, str(pdf_dir))
    except OSError as exc:
        add("PDF folder", False, f"Can't write to {pdf_dir}: {exc}", "troubleshooting")
    try:
        __import__("pypdf")
        add("PDF reading library", True, "installed")
    except ImportError:
        add("PDF reading library", False, "pypdf is missing: restart with start.command / start.bat", "troubleshooting")
    watch = Path(s.get("watch_dir") or Path.home() / "Downloads")
    try:
        next(iter(os.scandir(watch)), None)
        add("Downloads folder", True, f"{watch} can be read (needed to attach PDFs you download)")
    except OSError as exc:
        add("Downloads folder", False, f"{watch} can't be read ({exc.__class__.__name__}). On a Mac allow Terminal "
            "in System Settings → Privacy & Security → Files and Folders.", "university")
    add("Unpaywall e-mail", bool(s.get("email")), "set" if s.get("email") else "not set – optional, finds more free PDFs", "keys")
    add("OpenAlex key", bool(s.get("openalex_key")), "set" if s.get("openalex_key") else
        "not set – optional, raises the daily limit for citations, suggestions and profiles", "keys")
    ident = share_identity(db)
    nsh = db.execute("SELECT COUNT(*) FROM shares").fetchone()[0]
    bad = [r["last_error"] for r in db.execute("SELECT last_error FROM shares WHERE last_error != ''")]
    add("Groups", not bad, (f"{nsh} group(s)" + (f", connected to GitHub as {ident['user']}" if ident["can_publish"] else
        ", GitHub not connected (reader only)") + (f" – {bad[0]}" if bad else "")) if nsh or ident["repo"] else "not used (optional)", "sharing")
    gs = syncmod.git_status()
    add("Git (for GitHub sync)", gs["ok"], gs["version"] or gs["error"], "sync")
    if s.get("sync_repo"):
        ok = not s.get("last_sync_error")
        add("GitHub sync", ok, (f"last sync {s['last_sync']}" if s.get("last_sync") else "configured, not synced yet")
            if ok else s["last_sync_error"], "sync")
    else:
        add("GitHub sync", True, "not used (optional)", "sync")
    return jsonify(checks=checks, version=APP_VERSION, data_dir=str(HOME), app_dir=str(BASE_DIR))


@app.post("/api/sync")
def sync_now():
    db = get_db()
    try:
        stats = run_sync(db)
    except syncmod.SyncError as exc:
        return error(str(exc), 409 if "already running" in str(exc) else 502)
    return jsonify(stats=stats, settings=get_settings(db, secrets=False))


def auto_sync_loop():
    """Sync at start-up and every 5 minutes when "Sync automatically" is on."""
    if STOP.wait(3):
        return
    while not STOP.is_set():
        db = connect()
        try:
            if get_settings(db).get("sync_auto") == "1" and get_settings(db).get("sync_repo"):
                run_sync(db)
        except Exception as exc:  # noqa: BLE001 - background task must never die
            logging.getLogger("papershelf").warning("auto-sync failed: %s", exc)
        finally:
            db.close()
        STOP.wait(5 * 60)


@app.post("/api/open-folder")
def open_folder():
    folder = Path(get_settings()["pdf_dir"])
    folder.mkdir(parents=True, exist_ok=True)
    open_path(str(folder))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- #
# Start
# --------------------------------------------------------------------------- #


# --------------------------------------------------------------------------- #
# Smart tools (see insights.py): library check, What's new, reading, labels, review tables
# --------------------------------------------------------------------------- #
CHECK_DAYS = 7          # each paper is checked again (retractions, published version) after a week
REVIEW_COLS = ["Question / aim", "Method", "Data / sample", "Main result", "Limitations"]


def _ago(days: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@app.post("/api/checks/run")
def run_checks():
    """Look for retraction / correction notices and for the published version of preprints."""
    b = request.get_json(silent=True) or {}
    db = get_db()
    force, ids = bool(b.get("force")), {int(i) for i in b.get("ids") or []}
    if not force and not ids and get_settings(db).get("lib_check") != "1":
        return jsonify(skipped=True)
    papers = [row_to_paper(r, {}) for r in db.execute("SELECT * FROM papers ORDER BY checked_at, id")]
    if ids:
        papers = [p for p in papers if p["id"] in ids]
    elif not force:
        papers = [p for p in papers if (p["checked_at"] or "") < _ago(CHECK_DAYS)]
    papers = [p for p in papers if p["doi"] or p["arxiv_id"]][:500 if force else 150]   # the rest on the next ⟳ (oldest first)
    errors, alerts, pubs, cr = [], None, None, {}
    dois = [p["doi"].lower() for p in papers if p["doi"] and not p["doi"].lower().startswith("10.48550/")]
    if papers:
        try:
            cr = insights.crossref_works(dois) if dois else {}
            alerts = insights.check_alerts(papers, cr)
        except metadata.MetadataError as exc:
            errors.append(str(exc))
        try:
            pubs = insights.check_published(papers, cr)
        except metadata.MetadataError as exc:
            errors.append(str(exc))
    new_alerts, new_pub, changed, ts = [], [], set(), now()
    for p in papers:
        sets = {}
        if alerts is not None and p["id"] in alerts:
            new, old = alerts[p["id"]], p["alerts"] or {}
            if new:
                if old.get("dismissed") == new["level"]:
                    new["dismissed"] = new["level"]
                if insights.LEVEL[new["level"]] > insights.LEVEL.get(old.get("level"), 0):
                    new_alerts.append(p["id"])
            new_txt = json.dumps(new, ensure_ascii=False) if new else ""
            if new_txt != (json.dumps(p["alerts"], ensure_ascii=False) if p["alerts"] else ""):
                sets["alerts"] = new_txt
        if pubs is not None and p["id"] in pubs and not (p["published"] or {}).get("switched"):
            new, old = pubs[p["id"]], p["published"] or {}
            same = (old.get("doi") or "").lower() == new["doi"].lower()
            if same:
                new["dismissed"], new["found"] = bool(old.get("dismissed")), old.get("found") or new["found"]
            else:
                new_pub.append(p["id"])
            if new != old:
                sets["published"] = json.dumps(new, ensure_ascii=False)
        if alerts is not None and pubs is not None:
            sets["checked_at"] = ts
        if sets:
            db.execute(f"UPDATE papers SET {', '.join(k + '=?' for k in sets)} WHERE id=?", [*sets.values(), p["id"]])
            if set(sets) - {"checked_at"}:
                changed.add(p["id"])
    db.commit()
    if errors and not changed and alerts is None and pubs is None:
        return error("The library check could not reach Crossref / arXiv / OpenAlex: " + errors[0], 502)
    flagged = db.execute("SELECT COUNT(*) FROM papers WHERE alerts != ''").fetchone()[0]
    return jsonify(checked=len(papers), new_alerts=new_alerts, new_published=new_pub, flagged=flagged,
                   papers=load_papers(db, sorted(changed)), errors=errors)


@app.post("/api/papers/<int:pid>/dismiss")
def dismiss_notice(pid):
    """Hide the badge of a correction notice or of a published version (it stays in the details)."""
    db = get_db()
    p = load_paper(db, pid)
    if not p:
        return error("Paper not found", 404)
    what = (request.get_json(silent=True) or {}).get("what")
    if what == "alert" and p["alerts"]:
        p["alerts"]["dismissed"] = p["alerts"]["level"]
        db.execute("UPDATE papers SET alerts=? WHERE id=?", (json.dumps(p["alerts"], ensure_ascii=False), pid))
    elif what == "published" and p["published"]:
        p["published"]["dismissed"] = True
        db.execute("UPDATE papers SET published=? WHERE id=?", (json.dumps(p["published"], ensure_ascii=False), pid))
    db.commit()
    return jsonify(paper=load_paper(db, pid))


@app.post("/api/papers/<int:pid>/use-published")
def use_published(pid):
    """Turn a preprint into its published version: new DOI, journal, pages… – labels, notes,
    highlights, PDF and status stay."""
    db = get_db()
    p = load_paper(db, pid)
    if not p or not (p["published"] or {}).get("doi"):
        return error("No published version is known for this paper.", 404)
    info = p["published"]
    other = db.execute("SELECT id FROM papers WHERE lower(doi)=? AND id!=?", (info["doi"].lower(), pid)).fetchone()
    if other:
        return error("The published version is already in your library as a separate paper.", 409, other_id=other["id"])
    try:
        meta = metadata.from_doi(info["doi"], get_settings(db)["email"])
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    changes = {k: meta[k] for k in META_FIELDS if meta.get(k) not in (None, "", []) and k not in ("arxiv_id", "pdf_url")}
    changes["keywords"] = metadata.merge_keywords(p["keywords"], meta.get("keywords"), limit=30)
    apply_changes(db, pid, changes)
    store_citation_data(db, pid, meta)
    info.update(switched=True, dismissed=True, preprint_doi=p["doi"], preprint_journal=p["journal"], switched_at=now())
    db.execute("UPDATE papers SET published=?, alerts='', checked_at='' WHERE id=?", (json.dumps(info, ensure_ascii=False), pid))
    db.commit()
    return jsonify(paper=load_paper(db, pid))


# ---------------------------------------------------------------- What's new
def _feed_payload(db, new=None):
    s = get_settings(db)
    rows = db.execute("SELECT * FROM feed WHERE state='new' ORDER BY pub_date DESC, found_at DESC LIMIT 400").fetchall()
    items = [dict(insights.json_or(r["data"], {}), why=insights.json_or(r["why"], []), found_at=r["found_at"]) for r in rows]
    muted = set(insights.json_or(s.get("feed_muted"), []))
    followed = [{"id": r["id"], "name": r["name"], "muted": r["id"] in muted} for r in db.execute(
        "SELECT id, name FROM people WHERE is_me=0 AND openalex_id IS NOT NULL AND openalex_id != '' ORDER BY name COLLATE NOCASE")]
    return jsonify(items=items, count=len(items), topics=insights.json_or(s.get("feed_topics"), []), followed=followed,
                   last=s.get("feed_last", ""), new=new)


@app.get("/api/feed")
def feed_list():
    return _feed_payload(get_db())


@app.post("/api/feed/check")
def feed_check():
    db = get_db()
    s = get_settings(db)
    muted = set(insights.json_or(s.get("feed_muted"), []))
    authors = {r["openalex_id"].upper(): r["name"] for r in db.execute(
        "SELECT id, openalex_id, name FROM people WHERE is_me=0 AND openalex_id IS NOT NULL AND openalex_id != ''")
        if r["id"] not in muted}
    topics = insights.json_or(s.get("feed_topics"), [])
    if not authors and not topics:
        return _feed_payload(db, 0)
    today = datetime.now().date()
    try:
        last = datetime.fromisoformat(s["feed_last"]).date() if s.get("feed_last") else None
    except ValueError:
        last = None
    since = max(today - timedelta(days=120), (last - timedelta(days=14)) if last else today - timedelta(days=30))
    try:
        found = insights.fetch_new(authors, topics, since.isoformat())
    except metadata.MetadataError as exc:
        return lookup_error(exc)
    owned_oa = {r[0] for r in db.execute("SELECT openalex_id FROM papers WHERE openalex_id != ''")}
    owned_doi = {r[0].lower() for r in db.execute("SELECT doi FROM papers WHERE doi != ''")}
    known = {r[0] for r in db.execute("SELECT id FROM feed")}
    merged: dict[str, tuple] = {}
    for it, why in found:
        if it["id"] in merged:
            merged[it["id"]][1].append(why)
        else:
            merged[it["id"]] = (it, [why])
    n, ts = 0, now()
    for wid, (it, whys) in merged.items():
        if wid in known or wid in owned_oa or (it.get("doi") or "").lower() in owned_doi or n >= 200:
            continue
        db.execute("INSERT OR IGNORE INTO feed (id, data, why, pub_date, found_at) VALUES (?, ?, ?, ?, ?)",
                   (wid, json.dumps(it, ensure_ascii=False), json.dumps(whys, ensure_ascii=False), it.get("date") or "", ts))
        n += 1
    set_setting(db, "feed_last", today.isoformat())
    db.commit()
    return _feed_payload(db, n)


@app.post("/api/feed/state")
def feed_state():
    b = request.get_json(silent=True) or {}
    db = get_db()
    st = b.get("state") if b.get("state") in ("new", "dismissed", "added") else "dismissed"
    ids = [str(i) for i in b.get("ids") or []] if not b.get("all") else [r[0] for r in db.execute("SELECT id FROM feed WHERE state='new'")]
    for i in ids:
        db.execute("UPDATE feed SET state=? WHERE id=?", (st, i))
    db.commit()
    return _feed_payload(db)


@app.put("/api/feed/muted")
def feed_muted():
    """Researchers whose new papers you don't want in What's new (their profile stays)."""
    ids = sorted({int(i) for i in (request.get_json(silent=True) or {}).get("ids") or [] if str(i).isdigit()})
    db = get_db()
    set_setting(db, "feed_muted", json.dumps(ids))
    db.commit()
    return _feed_payload(db)


@app.put("/api/feed/topics")
def feed_topics():
    b = request.get_json(silent=True) or {}
    topics = []
    for t in b.get("topics") or []:
        t = " ".join(str(t).split())[:80]
        if t and t.lower() not in {x.lower() for x in topics}:
            topics.append(t)
    db = get_db()
    set_setting(db, "feed_topics", json.dumps(topics[:15], ensure_ascii=False))
    db.commit()
    return _feed_payload(db)


# ---------------------------------------------------------------- reading
@app.post("/api/papers/<int:pid>/position")
def save_position(pid):
    b = request.get_json(silent=True) or {}
    page, pages = _int(b.get("page")), _int(b.get("pages"))
    if not page or not pages or page > pages:
        return error("Invalid page")
    db = get_db()
    db.execute("UPDATE papers SET read_page=?, read_pages=? WHERE id=?", (page, pages, pid))  # not an edit: no sync stamp
    db.commit()
    return jsonify(ok=True)


@app.post("/api/reading-time")
def reading_time():
    b = request.get_json(silent=True) or {}
    pid, sec = _int(b.get("paper_id")), _int(b.get("seconds"))
    if not pid or not sec or sec < 1:
        return jsonify(ok=False)
    db = get_db()
    day = datetime.now().date().isoformat()   # this computer only, never synced or shared
    db.execute("INSERT INTO reading_log (day, paper_id, seconds) VALUES (?, ?, ?) "
               "ON CONFLICT(day, paper_id) DO UPDATE SET seconds = seconds + excluded.seconds", (day, pid, min(sec, 300)))
    db.commit()
    return jsonify(ok=True)


@app.get("/api/stats")
def reading_stats():
    db = get_db()
    papers = [dict(r) for r in db.execute("SELECT id, title, status, added_at, read_at FROM papers")]
    log = [(r[0], r[1], r[2]) for r in db.execute("SELECT day, paper_id, seconds FROM reading_log")]
    names = {r["id"]: r["name"] for r in db.execute("SELECT id, name FROM collections")}
    labels: dict[int, list] = {}
    for r in db.execute("SELECT paper_id, collection_id FROM paper_collections"):
        if r[1] in names:
            labels.setdefault(r[0], []).append(names[r[1]])
    return jsonify(insights.reading_stats(papers, log, labels))


# ---------------------------------------------------------------- labels
_SUGG_CACHE: dict = {}


@app.get("/api/papers/<int:pid>/label-suggestions")
def label_suggestions(pid):
    db = get_db()
    sig = tuple(db.execute("SELECT COUNT(*), MAX(updated_at) FROM papers").fetchone()) + \
        tuple(db.execute("SELECT COUNT(*), SUM(collection_id) FROM paper_collections").fetchone())
    if _SUGG_CACHE.get("sig") != sig:
        rows = db.execute("SELECT id, title, abstract, keywords, refs, openalex_id FROM papers").fetchall()
        papers = []
        for r in rows:
            d = dict(r)
            d["keywords"], d["refs"] = insights.json_or(d["keywords"], []), insights.json_or(d["refs"], [])
            papers.append(d)
        members: dict[int, set] = {}
        for r in db.execute("SELECT paper_id, collection_id FROM paper_collections"):
            members.setdefault(r[1], set()).add(r[0])
        _SUGG_CACHE.clear()
        _SUGG_CACHE.update(sig=sig, papers=papers, members=members, res={})
    if pid not in _SUGG_CACHE["res"]:
        target = next((p for p in _SUGG_CACHE["papers"] if p["id"] == pid), None)
        if not target:
            return error("Paper not found", 404)
        _SUGG_CACHE["res"][pid] = insights.suggest_labels(target, _SUGG_CACHE["papers"], _SUGG_CACHE["members"])
    return jsonify(suggestions=_SUGG_CACHE["res"][pid])


def _scope_ids(db, args) -> set | None:
    gid, sid = _int(args.get("group")), (args.get("share") or "").strip()
    if gid:
        ids = group_descendants(db, gid) if str(args.get("sub", "1")) == "1" else {gid}
        return {r[0] for r in db.execute(
            f"SELECT paper_id FROM paper_collections WHERE collection_id IN ({','.join('?' * len(ids))})", list(ids))}
    if sid:
        return {r[0] for r in db.execute("SELECT paper_id FROM paper_shares WHERE share_id=?", (sid,))}
    return None


@app.get("/api/gaps")
def citation_gaps():
    """How many works are cited by several papers of a label but are not in the library (computed
    from the citation data already stored – nothing is looked up online)."""
    db = get_db()
    scope = _scope_ids(db, request.args)
    rows = db.execute("SELECT id, refs, openalex_id FROM papers").fetchall()
    owned = {r["openalex_id"] for r in rows if r["openalex_id"]}
    refs = [insights.json_or(r["refs"], []) for r in rows if (scope is None or r["id"] in scope) and r["openalex_id"]]
    refs = [x for x in refs if x]
    if len(refs) < 3:
        return jsonify(count=0, with_data=len(refs))
    need = 2 if len(refs) <= 12 else 3
    c = Counter(x for lst in refs for x in set(lst) if x not in owned)
    return jsonify(count=sum(1 for _, n in c.items() if n >= need), min_count=need, with_data=len(refs))


# ---------------------------------------------------------------- review tables
def _review_row(db, args):
    gid, sid = _int(args.get("group")), (args.get("share") or "").strip()
    if gid:
        return "collections", gid, db.execute("SELECT id, review FROM collections WHERE id=?", (gid,)).fetchone()
    if sid:
        return "shares", sid, db.execute("SELECT id, review FROM shares WHERE id=?", (sid,)).fetchone()
    return None, None, None


def _review_data(raw) -> dict:
    d = insights.json_or(raw, {})
    cols = d.get("cols") if isinstance(d.get("cols"), list) else None
    if cols is None:
        cols = [{"id": f"c{i}", "name": n} for i, n in enumerate(REVIEW_COLS, 1)]
    return {"cols": cols, "cells": d.get("cells") if isinstance(d.get("cells"), dict) else {},
            "widths": d.get("widths") if isinstance(d.get("widths"), dict) else {}}


@app.get("/api/review")
def get_review():
    db = get_db()
    table, key, row = _review_row(db, request.args)
    if not row:
        return error("Choose a label first.", 404)
    return jsonify(_review_data(row["review"]))


@app.put("/api/review")
def put_review():
    b = request.get_json(silent=True) or {}
    db = get_db()
    table, key, row = _review_row(db, b)
    if not row:
        return error("Choose a label first.", 404)
    cols = []
    for c in (b.get("cols") or [])[:24]:
        cid = re.sub(r"[^a-z0-9]", "", str((c or {}).get("id") or ""))[:12]
        if cid and cid not in {x["id"] for x in cols}:
            cols.append({"id": cid, "name": " ".join(str(c.get("name") or "").split())[:60] or "Column"})
    ids = {c["id"] for c in cols}
    cells = {}
    for uid, vals in (b.get("cells") or {}).items():
        if isinstance(vals, dict) and re.fullmatch(r"[0-9a-f]{8,40}", str(uid)):
            v = {k: str(t)[:5000] for k, t in vals.items() if k in ids and str(t).strip()}
            if v:
                cells[uid] = v
    widths = {k: max(80, min(800, _int(v) or 0)) for k, v in (b.get("widths") or {}).items() if k in ids | {"paper"} and _int(v)}
    data = json.dumps({"cols": cols, "cells": cells, "widths": widths}, ensure_ascii=False)
    if len(data) > 3_000_000:
        return error("This review table is too large to save.")
    if table == "collections":   # private labels travel with your personal sync
        db.execute("UPDATE collections SET review=?, updated_at=? WHERE id=?", (data, now(), key))
    else:                        # groups: kept on this computer, with your private entries
        d = json.loads(data)
        d["entries"] = _priv(row)["entries"]
        db.execute("UPDATE shares SET review=? WHERE id=?", (json.dumps(d, ensure_ascii=False), key))
    db.commit()
    return jsonify(ok=True)


# The group's shared table: same columns for everybody, and in each cell the entries of each
# member, signed – nobody overwrites anybody else (see sharing.py).
def _share_table(db, sid):
    row, st = _load_share(db, sid)
    if not st:
        return error("Group not found.", 404)
    ident = share_identity(db)
    me = {ident["user"], ident["local"]} - {""}
    names = sharing.profiles(st)
    cols = sharing.table_cols(st) or [{"id": f"c{i}", "name": n, "pos": i} for i, n in enumerate(sharing.DEFAULT_COLS, 1)]
    ids = {c["id"] for c in cols}
    cells = {}
    for r in db.execute("SELECT paper_id, item_key FROM paper_shares WHERE share_id=?", (sid,)).fetchall():
        e = st["items"].get(r["item_key"])
        if not e or not e.get("cells"):
            continue
        out = {}
        for cid in e["cells"]:
            if cid not in ids:
                continue
            ents = [{"id": n["id"], "by": n.get("by"), "name": n.get("name") or names.get(n.get("by")) or n.get("by") or "",
                     "body": n.get("body") or "", "created": n.get("created") or "", "at": n.get("at") or "",
                     "mine": n.get("by") in me} for n in sharing.cell_entries(e, cid)]
            if ents:
                out[cid] = ents
        if out:
            cells[str(r["paper_id"])] = out
    d = _priv_migrate(db, sid, row, cols)
    private = {}
    for r in db.execute("SELECT s.paper_id, p.uid FROM paper_shares s JOIN papers p ON p.id = s.paper_id WHERE s.share_id=?", (sid,)):
        mine = {cid: [{k: e.get(k) for k in ("id", "body", "created", "at")} for e in lst if isinstance(e, dict)]
                for cid, lst in (d["entries"].get(r["uid"]) or {}).items() if cid in ids and lst}
        if mine:
            private[str(r["paper_id"])] = mine
    return jsonify(cols=[{"id": c["id"], "name": c["name"]} for c in cols], cells=cells, private=private,
                   can_write=bool(_my_author(st, ident)), display_name=_display_name(db, ident), widths=d["widths"])


def _table_write(db, sid):
    """(state, author) for a change to the group's table, or an error response."""
    row, st = _load_share(db, sid)
    if not st:
        return None, None, error("Group not found.", 404)
    author = _my_author(st, share_identity(db))
    if not author:
        return None, None, error("You are a reader of this group, so you can't write in its table. Ask an editor to make you an editor.", 403)
    sharing.ensure_cols(st, author)
    return st, author, None


def _table_saved(db, sid, st):
    _save_share(db, sid, st)
    db.commit()
    publish_soon(sid)
    return _share_table(db, sid)


def _new_col_id(st) -> str:
    while True:
        cid = uuid.uuid4().hex[:8]
        if cid not in (st.get("cols") or {}):
            return cid


@app.get("/api/shares/<sid>/table")
def share_table(sid):
    return _share_table(get_db(), sid)


@app.post("/api/shares/<sid>/table/cols")
def share_table_cols(sid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    st, author, err = _table_write(db, sid)
    if err:
        return err
    act, cid, cols = b.get("action"), str(b.get("id") or ""), sharing.table_cols(st)
    name = " ".join(str(b.get("name") or "").split())[:60]
    if act == "add":
        if not name:
            return error("Give the column a name.")
        if len(cols) >= sharing.MAX_COLS:
            return error("This table already has the maximum number of columns.")
        sharing.set_col(st, author, _new_col_id(st), name=name, pos=(max([c["pos"] for c in cols] or [0]) + 1))
    else:
        i = next((k for k, c in enumerate(cols) if c["id"] == cid), None)
        if i is None:
            return error("That column doesn't exist any more (someone may have deleted it).", 404)
        if act == "rename":
            if not name:
                return error("Give the column a name.")
            sharing.set_col(st, author, cid, name=name)
        elif act == "move":
            if "to" in b:                             # dragged: its new place among the columns
                j = max(0, min(len(cols) - 1, _int(b.get("to")) or 0))
            else:
                j = i + (-1 if b.get("dir") == "left" else 1)
            if 0 <= j < len(cols):
                cols.insert(j, cols.pop(i))
                for k, c in enumerate(cols, 1):       # renumber, so that the order is the same for everybody
                    if c["pos"] != k:
                        sharing.set_col(st, author, c["id"], pos=k)
        elif act == "delete":
            sharing.set_col(st, author, cid, delete=True)
        else:
            return error("Unknown action.")
    return _table_saved(db, sid, st)


def _cell_target(db, sid, st, b):
    pid = _int(b.get("paper_id"))
    r = db.execute("SELECT item_key FROM paper_shares WHERE paper_id=? AND share_id=?", (pid, sid)).fetchone()
    if not r or r["item_key"] not in st["items"]:
        raise sharing.ShareError("This paper is not in the group.")
    return r["item_key"], str(b.get("col") or "")


@app.post("/api/shares/<sid>/table/cells")
def share_table_add(sid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    st, author, err = _table_write(db, sid)
    if err:
        return err
    body = str(b.get("body") or "").strip()
    if not body:
        return error("Write something first.")
    try:
        key, cid = _cell_target(db, sid, st, b)
        sharing.add_cell(st, author, key, cid, body, _display_name(db))
    except sharing.ShareError as exc:
        return error(str(exc))
    return _table_saved(db, sid, st)


@app.put("/api/shares/<sid>/table/cells/<eid>")
def share_table_edit(sid, eid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    st, author, err = _table_write(db, sid)
    if err:
        return err
    body = str(b.get("body") or "").strip()
    try:
        key, cid = _cell_target(db, sid, st, b)
        sharing.edit_cell(st, author, key, cid, eid, body=body or None, name=_display_name(db), delete=not body)
    except sharing.ShareError as exc:
        return error(str(exc), 403)
    return _table_saved(db, sid, st)


@app.delete("/api/shares/<sid>/table/cells/<eid>")
def share_table_delete(sid, eid):
    db = get_db()
    st, author, err = _table_write(db, sid)
    if err:
        return err
    try:
        key, cid = _cell_target(db, sid, st, {"paper_id": request.args.get("paper"), "col": request.args.get("col")})
        sharing.edit_cell(st, author, key, cid, eid, delete=True)
    except sharing.ShareError as exc:
        return error(str(exc), 403)
    return _table_saved(db, sid, st)


# Private entries of a group table: yours only, kept on this computer (shares.review), next to the
# public entries of the group. "Make public" turns one into a signed entry of the group.
def _priv(row) -> dict:
    d = insights.json_or(row["review"], {})
    ents = d.get("entries") if isinstance(d.get("entries"), dict) else {}
    return {"cols": d.get("cols") if isinstance(d.get("cols"), list) else [], "cells": d.get("cells") if isinstance(d.get("cells"), dict) else {},
            "widths": d.get("widths") if isinstance(d.get("widths"), dict) else {}, "entries": ents}


def _priv_save(db, sid, d):
    db.execute("UPDATE shares SET review=? WHERE id=?", (json.dumps(d, ensure_ascii=False), sid))


def _priv_migrate(db, sid, row, cols) -> dict:
    """Before 2.11 a group's table was one text per cell, on this computer: it becomes your private entries."""
    d = _priv(row)
    if not any(str(t).strip() for v in d["cells"].values() if isinstance(v, dict) for t in v.values()):
        return d
    names = {c["name"].lower(): c["id"] for c in cols}
    ids = {c["id"] for c in cols}
    for uid, vals in d["cells"].items():
        if not isinstance(vals, dict):
            continue
        for lcid, text in vals.items():
            text = str(text).strip()
            if not text:
                continue
            lname = next((c.get("name") or "" for c in d["cols"] if c.get("id") == lcid), "")
            cid = names.get(lname.lower()) or (lcid if lcid in ids and not lname else None)
            if not cid:   # a column the group doesn't have: into the first one, with its name
                cid, text = cols[0]["id"], f"**{lname or 'Column'}:** {text}"
            d["entries"].setdefault(uid, {}).setdefault(cid, []).append({"id": uuid.uuid4().hex[:16], "body": text[:5000],
                                                                         "created": now(), "at": now()})
    d["cells"] = {}
    _priv_save(db, sid, d)
    db.commit()
    return d


def _priv_target(db, sid, b):
    """(row, private data, paper uid, column id) or raises ShareError."""
    row, st = _load_share(db, sid)
    if not st:
        raise sharing.ShareError("Group not found.")
    r = db.execute("SELECT p.uid FROM paper_shares s JOIN papers p ON p.id = s.paper_id WHERE s.share_id=? AND s.paper_id=?",
                   (sid, _int(b.get("paper_id")))).fetchone()
    if not r:
        raise sharing.ShareError("This paper is not in the group.")
    cid = str(b.get("col") or "")
    cols = sharing.table_cols(st) or [{"id": f"c{i}"} for i in range(1, len(sharing.DEFAULT_COLS) + 1)]
    if cid not in {c["id"] for c in cols}:
        raise sharing.ShareError("That column doesn't exist any more.")
    return row, _priv(row), r["uid"], cid


@app.post("/api/shares/<sid>/table/private")
def share_table_priv_add(sid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    body = str(b.get("body") or "").strip()
    if not body:
        return error("Write something first.")
    try:
        row, d, uid, cid = _priv_target(db, sid, b)
    except sharing.ShareError as exc:
        return error(str(exc))
    lst = d["entries"].setdefault(uid, {}).setdefault(cid, [])
    if len(lst) >= 200:
        return error("Too many entries in this cell.")
    lst.append({"id": uuid.uuid4().hex[:16], "body": body[:5000], "created": now(), "at": now()})
    _priv_save(db, sid, d)
    db.commit()
    return _share_table(db, sid)


def _priv_find(d, uid, cid, eid):
    lst = (d["entries"].get(uid) or {}).get(cid) or []
    return lst, next((e for e in lst if e.get("id") == eid), None)


@app.put("/api/shares/<sid>/table/private/<eid>")
def share_table_priv_edit(sid, eid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    body = str(b.get("body") or "").strip()
    try:
        row, d, uid, cid = _priv_target(db, sid, b)
    except sharing.ShareError as exc:
        return error(str(exc))
    lst, e = _priv_find(d, uid, cid, eid)
    if not e:
        return error("Entry not found.", 404)
    if body:
        e.update(body=body[:5000], at=now())
    else:
        lst.remove(e)
    _priv_save(db, sid, d)
    db.commit()
    return _share_table(db, sid)


@app.delete("/api/shares/<sid>/table/private/<eid>")
def share_table_priv_delete(sid, eid):
    db = get_db()
    try:
        row, d, uid, cid = _priv_target(db, sid, {"paper_id": request.args.get("paper"), "col": request.args.get("col")})
    except sharing.ShareError as exc:
        return error(str(exc))
    lst, e = _priv_find(d, uid, cid, eid)
    if e:
        lst.remove(e)
        _priv_save(db, sid, d)
        db.commit()
    return _share_table(db, sid)


@app.post("/api/shares/<sid>/table/private/<eid>/publish")
def share_table_priv_publish(sid, eid):
    """A private entry becomes a public, signed entry of the group."""
    b = request.get_json(silent=True) or {}
    db = get_db()
    st, author, err = _table_write(db, sid)
    if err:
        return err
    try:
        row, d, uid, cid = _priv_target(db, sid, b)
        lst, e = _priv_find(d, uid, cid, eid)
        if not e:
            return error("Entry not found.", 404)
        key, _ = _cell_target(db, sid, st, b)
        body = str(b.get("body") or "").strip() or e["body"]
        new = sharing.add_cell(st, author, key, cid, body, _display_name(db))
        st["items"][key]["cells"][cid][new]["created"] = e.get("created") or st["items"][key]["cells"][cid][new]["created"]
    except sharing.ShareError as exc:
        return error(str(exc))
    lst.remove(e)
    _priv_save(db, sid, d)
    return _table_saved(db, sid, st)


@app.post("/api/shares/<sid>/table/cells/<eid>/private")
def share_table_make_private(sid, eid):
    """One of your public entries becomes private: removed from the group, kept only on this computer."""
    b = request.get_json(silent=True) or {}
    db = get_db()
    st, author, err = _table_write(db, sid)
    if err:
        return err
    try:
        key, cid = _cell_target(db, sid, st, b)
        n = (((st["items"][key].get("cells") or {}).get(cid)) or {}).get(eid)
        if not n or n.get("del"):
            return error("Entry not found.", 404)
        if sharing.canon(st, n.get("by")) != author:
            return error("Only the author can change this entry.", 403)
        row, d, uid, _ = _priv_target(db, sid, b)
        body = str(b.get("body") or "").strip() or n.get("body") or ""
        d["entries"].setdefault(uid, {}).setdefault(cid, []).append(
            {"id": uuid.uuid4().hex[:16], "body": body[:5000], "created": n.get("created") or now(), "at": now()})
        sharing.edit_cell(st, author, key, cid, eid, delete=True)
    except sharing.ShareError as exc:
        return error(str(exc))
    _priv_save(db, sid, d)
    return _table_saved(db, sid, st)


# --------------------------------------------------------------------------- #
# Updates (see updater.py)
# --------------------------------------------------------------------------- #
UPDATE_CACHE_HOURS = 12
BACKUP_DIR = HOME / "backups"
SERVER = {"srv": None, "restart": False}
STOP = threading.Event()  # tells the background tasks to end (before a restart)


@app.get("/api/version")
def api_version():
    return jsonify(version=APP_VERSION)


@app.get("/api/update/check")
def update_check():
    """Ask GitHub whether a newer version exists. Cached for 12 hours unless ?force=1."""
    db = get_db()
    s = get_settings(db)
    force = request.args.get("force") == "1"
    if not force and request.args.get("auto") == "1" and s.get("update_check") != "1":
        return jsonify(skipped=True, current=APP_VERSION)
    if not force:
        try:
            cached = json.loads(s.get("update_cache") or "{}")
        except ValueError:
            cached = {}
        if cached.get("current") == APP_VERSION and time.time() - cached.get("ts", 0) < UPDATE_CACHE_HOURS * 3600:
            return jsonify({**cached, "cached_result": True})
    try:
        info = updater.check(current=APP_VERSION)
    except updater.UpdateError as exc:
        return error(str(exc), 502)
    info["ts"] = time.time()
    set_setting(db, "update_cache", json.dumps(info))
    db.commit()
    return jsonify(info)


def _remember_update(db, res, notes=""):
    set_setting(db, "just_updated", json.dumps({"version": res.get("installed"), "previous": res.get("previous"),
                                                "notes": notes or "", "warning": res.get("warning", "")}))


def _after_install(res, notes=""):
    db = get_db()
    _remember_update(db, res, notes)
    set_setting(db, "update_cache", "")
    db.commit()
    res["restart"] = res.get("installed") != APP_VERSION or bool(res.get("git"))
    return jsonify(res)


UPDATE_JOB = {"running": False, "result": None, "error": None}


def _update_job(info):
    try:
        res = updater.install(info, BACKUP_DIR)
        db = connect()
        try:
            _remember_update(db, res, info.get("notes", ""))
            set_setting(db, "update_cache", "")
            db.commit()
        finally:
            db.close()
        res["restart"] = res.get("installed") != APP_VERSION or bool(res.get("git"))
        UPDATE_JOB["result"] = res
    except updater.UpdateError as exc:
        UPDATE_JOB["error"] = str(exc)
    except Exception as exc:  # noqa: BLE001 - shown in the Updates window
        UPDATE_JOB["error"] = f"The update failed: {exc}"
    finally:
        updater._progress("done")
        UPDATE_JOB["running"] = False


@app.post("/api/update/install")
def update_install():
    """Install the newest version. With ?background=1 it runs in the background and the Updates window
    follows it with /api/update/progress (progress bar); otherwise it answers when it's done."""
    if UPDATE_JOB["running"]:
        return jsonify(started=True, already=True)
    try:
        info = updater.check(current=APP_VERSION)
        if not info.get("available") and not info.get("git"):
            return error(f"You already have the latest version ({APP_VERSION}).")
        if request.args.get("background") == "1":
            updater.PROGRESS.clear()
            updater._progress("start")
            UPDATE_JOB.update(running=True, result=None, error=None, latest=info.get("latest"))
            threading.Thread(target=_update_job, args=(info,), daemon=True).start()
            return jsonify(started=True, latest=info.get("latest"))
        return _after_install(updater.install(info, BACKUP_DIR), info.get("notes", ""))
    except updater.UpdateError as exc:
        return error(str(exc), 502)


@app.get("/api/update/progress")
def update_progress():
    return jsonify(running=UPDATE_JOB["running"], result=UPDATE_JOB["result"], error=UPDATE_JOB["error"],
                   latest=UPDATE_JOB.get("latest"), **{k: v for k, v in updater.PROGRESS.items() if k != "t"})


@app.post("/api/update/upload")
def update_upload():
    """Install a version from a zip file the user downloaded themselves (e.g. from the Releases page)."""
    f = request.files.get("file")
    if not f:
        return error("Choose the PaperShelf .zip file first.")
    data = f.read(updater.MAX_ZIP + 1)
    if len(data) > updater.MAX_ZIP:
        return error("That file is too large to be a PaperShelf version.")
    try:
        return _after_install(updater.install_zip(data, BACKUP_DIR))
    except updater.UpdateError as exc:
        return error(str(exc), 422)


@app.post("/api/update/seen")
def update_seen():
    db = get_db()
    set_setting(db, "just_updated", "")
    db.commit()
    return jsonify(ok=True)


def startup_update(open_browser: bool):
    """Install a new version before the app starts, when "Install updates automatically" is on (default).
    Quick and silent when offline; never blocks the start for more than a few seconds."""
    if updater.is_git_checkout():
        return  # git copies are updated by the start file (git pull)
    db = connect()
    try:
        s = get_settings(db)
        if s.get("update_auto") != "1" or s.get("update_check") != "1":
            return
        try:
            cached = json.loads(s.get("update_cache") or "{}")
        except ValueError:
            cached = {}
        if (cached.get("current") == APP_VERSION and not cached.get("available")
                and time.time() - cached.get("ts", 0) < 6 * 3600):
            return
        info = updater.check(current=APP_VERSION, timeout=6)
        info["ts"] = time.time()
        set_setting(db, "update_cache", json.dumps(info))
        db.commit()
        if not info.get("available"):
            return
        print(f"  Installing PaperShelf {info['latest']} (you had {APP_VERSION})...")
        res = updater.install(info, BACKUP_DIR)
        _remember_update(db, res, info.get("notes", ""))
        set_setting(db, "update_cache", "")
        db.commit()
    except Exception as exc:  # noqa: BLE001 - an update problem must never stop the app from starting
        print(f"  (Update check skipped: {exc})")
        return
    finally:
        db.close()
    print("  Done - starting the new version.\n")
    updater.relaunch(browser=open_browser)


@app.post("/api/update/restart")
def update_restart():
    if SERVER["srv"] is None:
        return error("Restart PaperShelf yourself: close its window and open the start file again.", 409)
    SERVER["restart"] = True
    threading.Timer(0.6, SERVER["srv"].shutdown).start()
    return jsonify(ok=True)


@app.post("/api/shortcut")
def make_shortcut():
    """Create the PaperShelf icon (Mac: Applications + Desktop; Windows: Desktop + Start menu)."""
    b = request.get_json(silent=True) or {}
    port = request.host.rsplit(":", 1)[-1] if ":" in (request.host or "") else PORT
    try:
        res = launcher.create_shortcut(int(port), LOG_PATH, APP_VERSION, desktop=b.get("desktop", True) is not False)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        return error(f"The icon could not be created: {exc}", 500)
    return jsonify(res)


SW_JS = r"""// PaperShelf service worker: only shows a "PaperShelf isn't running" page when the installed app
// is opened while PaperShelf is stopped. Nothing is cached: the app always loads fresh from this computer.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
const OFFLINE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PaperShelf</title><style>
:root{--bg:#f3f9f5;--text:#1f2a25;--muted:#5d6963;--accent:#2f7557}
@media (prefers-color-scheme:dark){:root{--bg:#1a1f1d;--text:#e6ebe8;--muted:#a0aaa5;--accent:#a3d9bb}}
body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:var(--bg);color:var(--text);
font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;text-align:center}
.box{max-width:420px;padding:24px}h1{font-size:20px;margin:0 0 8px}p{color:var(--muted);margin:6px 0 18px}
a.btn{display:inline-block;background:var(--accent);color:#fff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:9px}
.small{font-size:12.5px}</style></head><body><div class="box"><div style="font-size:42px">📚</div>
<h1>PaperShelf isn't running</h1><p>Your library is fine – PaperShelf just needs to be started on this computer.</p>
<a class="btn" href="papershelf://start">▶ Start PaperShelf</a>
<p class="small" id="st">This page opens PaperShelf as soon as it is running.</p></div>
<script>setInterval(()=>fetch('/api/version',{cache:'no-store'}).then(r=>{if(r.ok)location.reload()}).catch(()=>{}),2000)</script>
</body></html>`;
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE, {headers: {'Content-Type': 'text/html; charset=utf-8'}})));
});
"""


@app.get("/sw.js")
def service_worker():
    return Response(SW_JS, mimetype="text/javascript", headers={"Cache-Control": "no-cache"})


@app.get("/api/app-status")
def app_status():
    port = request.host.rsplit(":", 1)[-1] if ":" in (request.host or "") else PORT
    return jsonify(installed=launcher.installed_app(), autostart=launcher.autostart_enabled(),
                   browser=launcher.app_browser() and Path(str(launcher.app_browser())).stem, port=int(port))


@app.post("/api/install-app")
def install_app():
    """Open PaperShelf in a normal browser tab, where the browser offers to install it as an app."""
    port = request.host.rsplit(":", 1)[-1] if ":" in (request.host or "") else PORT
    used = launcher.open_in_browser_tab(f"http://127.0.0.1:{int(port)}/#install-app")
    return jsonify(ok=True, browser=used)


@app.post("/api/autostart")
def autostart():
    b = request.get_json(silent=True) or {}
    port = request.host.rsplit(":", 1)[-1] if ":" in (request.host or "") else PORT
    try:
        on = launcher.set_autostart(bool(b.get("on")), int(port), LOG_PATH)
    except (OSError, subprocess.SubprocessError) as exc:
        return error(f"Could not change it: {exc}", 500)
    return jsonify(autostart=on)


@app.post("/api/quit")
def quit_app():
    """Stop PaperShelf (useful when it runs in the background, started from its icon)."""
    if SERVER["srv"] is None:
        return error("Close the PaperShelf Terminal / command window to stop it.", 409)
    threading.Timer(0.5, SERVER["srv"].shutdown).start()
    return jsonify(ok=True)


@app.get("/manifest.webmanifest")
def web_manifest():
    data = {"name": "PaperShelf", "short_name": "PaperShelf", "id": "/", "start_url": "/", "scope": "/", "display": "standalone",
            "launch_handler": {"client_mode": ["focus-existing", "auto"]},
            "background_color": "#f0f8f3", "theme_color": "#f0f8f3",
            "description": "Your private library of scientific papers",
            "icons": [{"src": f"/static/icons/icon-{n}.png?v={_icon_version()}", "sizes": f"{n}x{n}", "type": "image/png",
                       "purpose": "any"} for n in (192, 512)]}
    return Response(json.dumps(data), mimetype="application/manifest+json", headers={"Cache-Control": "no-cache"})


@app.post("/api/open-backups")
def open_backups():
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    open_path(str(BACKUP_DIR))
    return jsonify(ok=True)


# --------------------------------------------------------------------------- #
# Shared lists between users (see sharing.py)
# --------------------------------------------------------------------------- #
share_lock = threading.Lock()
SHARE_BACKGROUND = True  # tests turn this off


def _share_repo_value(v):
    """'name', 'name/repo' or a github.com link -> 'name/repo' ('' to clear, None if invalid)."""
    v = (v or "").strip().strip("/")
    if not v:
        return ""
    v = re.sub(r"^https?://github\.com/", "", v).removesuffix(".git")
    if "/" not in v:
        v = f"{v}/{sharing.DEFAULT_REPO_NAME}"
    return v if sharing.REPO_RE.match(v) else None


def share_identity(db) -> dict:
    """Who you are for sharing: your GitHub name and your shared-labels gist (set up in Settings)."""
    s = get_settings(db)
    if not s.get("install_id"):
        set_setting(db, "install_id", uuid.uuid4().hex[:10])
        db.commit()
        s["install_id"] = get_settings(db)["install_id"]
    token = s.get("share_token") or s.get("sync_token") or ""
    user, gist = s.get("share_user") or "", s.get("share_gist") or ""
    src = f"gist:{gist}" if gist else ""
    if user and gist and token and user not in _accounts_of(s.get("share_accounts")):   # remember the account already in use (this computer only)
        acc = _accounts_of(s.get("share_accounts")); acc[user] = {"token": token, "gist": gist}
        set_setting(db, "share_accounts", json.dumps(acc)); db.commit()
    return {"user": user, "src": src, "repo": src, "token": token, "local": "local-" + s["install_id"], "tag": s["install_id"][:8].lower(),
            "can_publish": bool(user and gist and token)}

def _load_share(db, sid):
    row = db.execute("SELECT * FROM shares WHERE id=?", (sid,)).fetchone()
    if not row:
        return None, None
    return row, json.loads(row["state"])


state_lock = threading.RLock()     # one change of a group's stored copy at a time (typing, updates and the others' latest words meet here)


def _hold_state():
    """This request is about to change a group: nobody else changes it until it is saved (or the request ends)."""
    if not g.get("state_held"):
        g.state_held = state_lock.acquire(timeout=20)


def _free_state():
    if g.pop("state_held", False):
        state_lock.release()


@app.teardown_appcontext
def _free_state_at_end(_exc):
    _free_state()


def _save_share(db, sid, st, **fields):
    sets, vals = ["state=?"], [json.dumps(st, ensure_ascii=False)]
    for k, v in fields.items():
        sets.append(f"{k}=?")
        vals.append(v)
    db.execute(f"UPDATE shares SET {', '.join(sets)} WHERE id=?", vals + [sid])


def _my_author(st, ident) -> str | None:
    """The name under which I edit this list, or None if I'm only following it."""
    mem = sharing.members(st)
    if ident["user"] and ident["user"] in mem:
        return ident["user"]
    if ident["local"] in mem:
        return ident["user"] if ident["can_publish"] else ident["local"]
    return None


def _share_meta(p: dict) -> dict:
    return {k: p.get(k) for k in sharing.META_KEYS + sharing.META_EXTRA}


def _local_index(db):
    by_doi, by_arxiv, by_title = {}, {}, {}
    for r in db.execute("SELECT id, doi, arxiv_id, title, year FROM papers"):
        if r["doi"]:
            by_doi.setdefault(r["doi"].strip().lower(), r["id"])
        if r["arxiv_id"]:
            by_arxiv.setdefault(re.sub(r"v\d+$", "", r["arxiv_id"].strip().lower()), r["id"])
        t = sharing.norm_title(r["title"])
        if t:
            by_title.setdefault((t, r["year"]), r["id"])
            by_title.setdefault((t, None), r["id"])
    return by_doi, by_arxiv, by_title


def _find_local(idx, meta):
    by_doi, by_arxiv, by_title = idx
    doi = (meta.get("doi") or "").strip().lower()
    if doi and doi in by_doi:
        return by_doi[doi]
    ax = re.sub(r"v\d+$", "", (meta.get("arxiv_id") or "").strip().lower())
    if ax and ax in by_arxiv:
        return by_arxiv[ax]
    t = sharing.norm_title(meta.get("title"))
    if t and len(t) > 15:
        return by_title.get((t, meta.get("year"))) or (by_title.get((t, None)) if not doi else None)
    return None


def materialize_share(db, sid, st, group_id=None) -> dict:
    """Make the library match the list: new papers are added (with the list's label), papers removed
    from the list only lose the label - they stay in the library."""
    stats = {"added": 0, "tagged": 0, "untagged": 0}
    if st.get("kind") == "doc":       # a document shared on its own: what the others cite stays in the document, not in your library
        live = sharing.items(st)
        for r in db.execute("SELECT item_key FROM paper_shares WHERE share_id=?", (sid,)).fetchall():
            if r["item_key"] not in live:
                db.execute("DELETE FROM paper_shares WHERE share_id=? AND item_key=?", (sid, r["item_key"]))
        db.commit()
        return stats
    idx = _local_index(db)
    current = {r["item_key"]: r["paper_id"] for r in db.execute("SELECT * FROM paper_shares WHERE share_id=?", (sid,))}
    dismissed = {r["item_key"]: r["lamport"] for r in db.execute("SELECT * FROM share_dismissed WHERE share_id=?", (sid,))}
    live = sharing.items(st)
    group_ok = group_exists(db, group_id)
    for key, e in live.items():
        if key in current:
            continue
        if key in dismissed and e["add"][0] <= dismissed[key]:
            continue  # you took it out (only for you); it comes back only if someone adds it again
        pid = _find_local(idx, e["meta"])
        if pid is None:
            meta = metadata.empty_meta()
            meta.update({k: v for k, v in e["meta"].items() if v not in (None, "")})
            if meta.get("doi") and not meta.get("url"):
                meta["url"] = f"https://doi.org/{meta['doi']}"
            pid, _ = insert_paper(db, meta, group_id if group_ok else None)
            stats["added"] += 1
            idx = _local_index(db) if stats["added"] % 50 == 0 else idx
            if meta.get("doi"):
                idx[0][meta["doi"].lower()] = pid
        else:
            stats["tagged"] += 1
            if group_ok:
                db.execute("INSERT OR IGNORE INTO paper_collections VALUES (?, ?)", (pid, group_id))
        db.execute("INSERT OR REPLACE INTO paper_shares VALUES (?, ?, ?)", (pid, sid, key))
        current[key] = pid
    for key, pid in list(current.items()):
        if key not in live:
            db.execute("DELETE FROM paper_shares WHERE share_id=? AND item_key=?", (sid, key))
            stats["untagged"] += 1
    db.commit()
    return stats


def share_forget_papers(db, ids, unshare=True) -> set:
    """Before papers are deleted from the library: remove them from the lists you edit (others keep
    their copy, without the label) or, if you follow the list or unshare is off, remember not to
    bring them back."""
    touched = set()
    if not ids:
        return touched
    ident = share_identity(db)
    q = f"SELECT * FROM paper_shares WHERE paper_id IN ({','.join('?' * len(ids))})"
    for r in db.execute(q, ids).fetchall():
        row, st = _load_share(db, r["share_id"])
        if not st or st.get("kind") == "doc":       # a citation stays in its document, with its reference
            continue
        e = st["items"].get(r["item_key"])
        author = _my_author(st, ident)
        if unshare and author and e is not None:
            sharing.remove_item(st, author, r["item_key"])
            _save_share(db, r["share_id"], st)
            touched.add(r["share_id"])
        elif e is not None and e.get("add"):
            db.execute("INSERT OR REPLACE INTO share_dismissed VALUES (?, ?, ?)", (r["share_id"], r["item_key"], e["add"][0]))
    return touched


def _origin(row):
    """(owner, source) of the place a list was joined from."""
    o = row["origin"] or ""
    if "|" in o:
        owner, src = o.split("|", 1)
        return owner, src
    return (o.split("/")[0], o) if o else ("", "")


def share_summary_one(db, row, st, ident) -> dict:
    sm = sharing.summary(st)
    author, key = _my_author(st, ident), _group_key(db, row["id"])
    local = db.execute("SELECT COUNT(*) FROM paper_shares WHERE share_id=?", (row["id"],)).fetchone()[0]
    if author and ident["can_publish"]:
        code = sharing.make_code(ident["user"], ident["src"], row["id"], key)
    else:
        owner, src = _origin(row)
        if not owner:
            owner, src = next(((n, rp) for n, rp in sm["members"].items() if rp), ("", ""))
        code = sharing.make_code(owner, src, row["id"], key) if owner and src else ""
    you = {ident["user"], ident["local"]} - {""}
    prof = sharing.profiles(st)
    return {**sm, "members": [{"name": n, "display": prof.get(n, ""), "joined": bool(rp), "you": n in you}
                              for n, rp in sorted(sm["members"].items())],
            "people": [{**p, "you": p["id"] in you} for p in sm["people"]],
            "role": "member" if author else "follower", "can_publish": ident["can_publish"], "local_papers": local,
            "group_id": row["group_id"], "color": row["color"] if "color" in row.keys() else "", "origin": row["origin"], "last_pull": row["last_pull"],
            "last_push": row["last_push"], "last_error": row["last_error"], "code": code, "sealed": bool(key), "seal_wait": [] if key else list(_SEAL_WAIT.get(row["id"], (0, []))[1]),
            "published": bool(row["published_hash"]),
            "pdf_folder": bool((db.execute("SELECT folder FROM share_pdf WHERE share_id=?", (row["id"],)).fetchone() or {"folder": ""})["folder"])}

def shares_summary(db) -> list:
    ident = share_identity(db)
    out = []
    for row in db.execute("SELECT * FROM shares ORDER BY added_at"):
        try:
            out.append(share_summary_one(db, row, json.loads(row["state"]), ident))
        except (ValueError, KeyError):
            continue
    return sorted(out, key=lambda x: x["name"].lower())


def _index_entries(db, gh, ident, drop=()):
    """index.json of your gist: the shared labels you are a member of (kept across your computers)."""
    try:
        old = gh.read_src(ident["user"], ident["src"], "index", fresh=True) or {}
    except sharing.ShareError:
        old = {}
    lists = {x.get("id"): x for x in (old.get("lists") or []) if isinstance(x, dict) and x.get("id") not in drop}
    for row in db.execute("SELECT id, state FROM shares").fetchall():
        st = json.loads(row["state"])
        if row["id"] in drop:
            continue
        if ident["user"] in sharing.members(st) and _group_key(db, row["id"]):
            lists[row["id"]] = {"id": row["id"], "sealed": True}          # nothing else about it
        elif ident["user"] in sharing.members(st):
            sm = sharing.summary(st)
            lists[row["id"]] = {"id": row["id"], "name": sm["name"], "description": sm["description"],
                                "papers": sm["papers"], "members": sorted(sm["members"]), "updated_at": sm["updated_at"]}
        elif row["id"] in lists:
            lists.pop(row["id"])  # you left it
    return {"papershelf_shared": sharing.FORMAT, "owner": ident["user"],
            "lists": sorted(lists.values(), key=lambda x: (x.get("name") or "").lower())}


def _publish(db, gh, ident, sid, st, drop=(), publics=()):
    pub = sharing.for_publish(st)     # deleted documents are no longer synchronised
    key = _group_key(db, sid)
    if st.get("sealed") and not key:
        raise Locked("this group is encrypted and this computer doesn't have its key, so nothing was sent. Ask to be invited again.")
    if key:
        try:
            pub = vault.seal_list(key, pub, ident["user"], publics)
        except vault.VaultError as exc:
            raise sharing.ShareError(str(exc)) from exc
    files = {} if sid in drop else {sharing.file_for(ident["src"], "list", sid): pub}
    if sid in drop:
        files[sharing.file_for(ident["src"], "list", sid)] = pub  # the copy that says you left
    files["index.json"] = _index_entries(db, gh, ident, drop)
    gh.publish(ident["src"], files)

# ---- encryption of what is on GitHub (see vault.py)
_VAULT_LOCK = threading.RLock()
_VAULT_NEWS = [True]       # is there a key that my vault on GitHub may not have yet?


LOCKED = ("It is encrypted now, and this computer doesn't have the key yet. The key arrives by itself when the others open PaperShelf; "
          "if it doesn't, ask to be invited again.")


class Locked(sharing.ShareError):
    """An encrypted copy that this computer has no key for."""


def _vault(db) -> dict:
    """Keys of this computer: the recovery code (and earlier ones), its key pair, the keys of the groups {group: key}, whom else to give a
    group's key to {group: [public keys]}. other: the vault on GitHub opens with another code. home: where the code is kept, "github" (a private
    repository) or "code" (the person has it; also who turned encryption on with 4.47)."""
    d = insights.json_or(get_settings(db).get("vault"), {})
    d = d if isinstance(d, dict) else {}
    return {"code": d.get("code") or "", "saved": bool(d.get("saved")), "device": d.get("device") or "", "old": d.get("old") or [],
            "groups": d.get("groups") or {}, "extra": d.get("extra") or {}, "other": bool(d.get("other")),
            "home": d.get("home") or ("code" if d.get("saved") else "")}


def _vault_save(db, d):
    set_setting(db, "vault", json.dumps(d))
    db.commit()


def _group_key(db, sid) -> str:
    return _vault(db)["groups"].get(sid) or ""


def _set_group_key(db, sid, key):
    with _VAULT_LOCK:
        d = _vault(db)
        d["groups"][sid] = key
        _vault_save(db, d)
    _VAULT_NEWS[0] = True
    LIVE.forget()


def _seal_new(db, st, author):
    """A group or document that is being created: encrypted from the start, once the recovery code is safe."""
    if vault.available() and _vault(db)["saved"]:
        _set_group_key(db, st["id"], vault.new_key())
        sharing.mark_sealed(st, author, True)


def _privates(db) -> list:
    return [k for k in [_vault(db)["device"], *(a.get("key") for a in _inbox_data(db)["acc"].values())] if k]


def _open_copy(db, sid, owner, data, key="", born=False):
    """What is in somebody's encrypted copy. A key that arrives with it (`key`: at the end of a code; or given to this computer by a
    member who turned encryption on) is kept if it does open the copy."""
    if not vault.available():
        raise Locked(vault.MISSING)
    ctx = vault.list_ctx(sid, owner)
    with _VAULT_LOCK:
        have = _group_key(db, sid)
        for k in (have, key, vault.take(_privates(db), data.get("to"), "group|" + sid)):
            if not k:
                continue
            try:
                out = vault.unseal(k, data["box"], ctx)
            except vault.VaultError:
                continue
            if not isinstance(out, dict) or out.get("id") != sid:
                continue
            # two members turned it on at the same moment, each with a key: everybody keeps the same one of the two
            if not have or (k != have and k < have and not born):
                _set_group_key(db, sid, k)
                _DIRTY[sid] = True
            return out
    raise Locked("encrypted, and this computer doesn't have the key. If you already use PaperShelf on another computer, open it there or type your "
                 "recovery code in Settings → Groups; otherwise ask to be invited again.")


KEYS_REPO, KEYS_FILE = "papershelf-keys", "papershelf-keys.json"
_HOME_OK = set()           # accounts whose private repository has the recovery code, checked since PaperShelf started
_HOME_NO = {}              # token -> when GitHub last said that it can't create or read that repository


def _home_read(gh, user):
    """The recovery codes in your private repository "papershelf-keys", the current one first ([] if there are none), and the file's sha."""
    url = f"{sharing.API}/repos/{user}/{KEYS_REPO}"
    r = gh._req("GET", url, headers=gh._headers())
    if r.status_code == 404:
        return [], None
    if r.status_code != 200:
        raise sharing.ShareError(f"GitHub answered {r.status_code} for {KEYS_REPO}.")
    if r.json().get("private") is not True:
        raise sharing.ShareError(f"The repository {KEYS_REPO} on your GitHub is public: anybody could read your key. Make it private on GitHub (Settings → Danger zone).")
    r = gh._req("GET", f"{url}/contents/{KEYS_FILE}", headers=gh._headers())
    if r.status_code == 404:
        return [], ""
    if r.status_code != 200:
        raise sharing.ShareError(f"GitHub answered {r.status_code} for {KEYS_REPO}.")
    try:
        x = json.loads(base64.b64decode(r.json().get("content") or ""))
        codes = [vault.read_code(c) for c in [x.get("code"), *(x.get("old") or [])]]
    except (ValueError, TypeError, AttributeError):
        codes = []
    return [c for c in codes if c], r.json().get("sha") or ""


def _home_write(gh, user, codes, sha) -> bool:
    """Keep the codes there. False if this sign-in may not create the repository."""
    if sha is None:
        r = gh._req("POST", f"{sharing.API}/user/repos", headers=gh._headers(), json={
            "name": KEYS_REPO, "private": True, "auto_init": False, "description": "Opens my encrypted PaperShelf files (private, managed by PaperShelf: do not delete)"})
        if r.status_code in (401, 403, 404, 422):
            return False
        if r.status_code != 201 or r.json().get("private") is not True:
            raise sharing.ShareError(f"GitHub answered {r.status_code} while creating {KEYS_REPO}.")
    text = json.dumps({"about": "The key of your encrypted PaperShelf documents, groups and CVs. Keep this repository private, and don't delete it.",
                       "code": codes[0], "old": codes[1:]}, indent=1) + "\n"
    r = gh._req("PUT", f"{sharing.API}/repos/{user}/{KEYS_REPO}/contents/{KEYS_FILE}", headers=gh._headers(), json={
        "message": "PaperShelf key", "content": base64.b64encode(text.encode()).decode(), **({"sha": sha} if sha else {})})
    if r.status_code in (403, 404):
        return False
    if r.status_code not in (200, 201):          # another computer wrote it at the same moment: read again next time
        raise sharing.ShareError(f"GitHub answered {r.status_code} while saving your key.")
    return True


def vault_sync(db, ident, gh, replace=False):
    """Register this computer in your gist, and keep the vault there: the keys of your groups, for your other computers. The code that opens
    it is in a private repository of yours, unless you chose to keep it yourself (home "code") or this sign-in can't use repositories."""
    if not (ident["can_publish"] and vault.available()):
        return
    files = gh._gist_files(ident["src"][5:], True)
    if files is None:
        return
    me = ident["user"]
    with _VAULT_LOCK:
        d, put = _vault(db), {}
        if not d["device"]:
            d["device"] = vault.new_device()
        pub = vault.public_of(d["device"])
        name = f"device-{vault.key_id(pub)}.json"
        if name not in files:
            put[name] = {"key": pub, "at": now()}
        pubs, ctx = sorted({*vault.devices(files), pub}), "vault|" + me.lower()
        there = bool(files.get("vault.json")) and not replace
        v = insights.json_or(files.get("vault.json"), None) if there else None
        v = v if vault.is_sealed(v) else {}
        found, d["other"] = None, False

        def look(codes):
            for c in codes:
                try:
                    x = vault.unseal(vault.key_of(c, "vault"), v.get("box"), ctx) if c else None
                except vault.VaultError:
                    continue
                if isinstance(x, dict):
                    if c != d["code"]:
                        d["old"] = [*d["old"], *([d["code"]] if d["code"] else [])][-10:]
                        d["code"], d["saved"], d["home"] = c, False, ""
                    if x.get("saved") is True:
                        d["saved"], d["home"] = True, "github" if "github" in (x.get("home"), d["home"]) else "code"
                    for sid, k in (x.get("groups") or {}).items():
                        if sharing.ID_RE.match(sid) and isinstance(k, str) and vault.KEY_RE.match(k):
                            d["groups"][sid] = min(k, d["groups"].get(sid) or k)
                    return x
            return None
        if there:
            found = look([d["code"], *d["old"], vault.read_code(vault.take([d["device"]], v.get("to"), ctx))])
        lost = there and found is None
        if lost or (d["home"] != "code" and me not in _HOME_OK and time.time() - _HOME_NO.get(gh.token, -1e9) > 3600):
            kept, sha = _home_read(gh, me)
            if lost and kept:
                found = look(kept)
            d["other"] = there and found is None
            if not d["other"] and d["home"] != "code":
                if not d["code"]:
                    d["code"] = kept[0] if kept else vault.new_code()
                codes = [d["code"], *[c for c in kept if c != d["code"]]][:10]
                if codes == kept or _home_write(gh, me, codes, sha):
                    d.update(saved=True, home="github")
                    _HOME_OK.add(me)
                else:
                    _HOME_NO[gh.token] = time.time()          # the person keeps the code: PaperShelf asks
                    if d["home"] == "github":
                        d.update(home="", saved=False)
                d["old"] = [*d["old"], *[c for c in kept if c not in (d["code"], *d["old"])]][-10:]
        if not d["other"]:
            if not d["code"] and d["groups"]:
                d["code"] = vault.new_code()
            want = {"groups": d["groups"], "saved": d["saved"], "home": d["home"]}
            if d["code"] and (found != want or {vault.key_id(p) for p in pubs} - set(v.get("to") or {})):
                put["vault.json"] = {"papershelf_sealed": 1, "box": vault.seal(vault.key_of(d["code"], "vault"), want, ctx), "to": vault.give(pubs, d["code"], ctx)}
        _vault_save(db, d)
    LIVE.forget()
    if put:
        gh.publish(ident["src"], put)
    _VAULT_NEWS[0] = False


def _vault_try(db, ident, gh):
    try:
        vault_sync(db, ident, gh)
    except sharing.RateLimited:
        raise
    except (sharing.ShareError, vault.VaultError) as exc:
        logging.getLogger("papershelf").info("vault: %s", exc)


def _readiness(db, gh, ident, st) -> dict:
    """Who could open the group if it were encrypted: ready / old (they must update first), and the keys of who has only been invited or only reads."""
    out = {"ready": [], "old": [], "waiting": [], "readers": [], "extra": []}
    mem, names = sharing.members(st), sharing.profiles(st)
    for who, src in sorted(mem.items()):
        if who in (ident["user"], ident["local"]):
            continue
        if src and sharing.is_gist(src):
            files = gh._gist_files(src[5:], True) or {}
            out["ready" if vault.devices(files) and (gh._owners.get(src[5:]) or "").lower() == who.lower() else "old"].append(names.get(who) or who)
        else:
            out["waiting"].append(names.get(who) or who)
    for who in [w for w, src in mem.items() if not src and sharing.NAME_RE.match(w) and w != ident["user"]] + [w for w in sharing.live_of(st) if w not in mem]:
        gid = inbox.find(gh, who)
        out["extra"] += inbox.keys(gh, gid, who) if gid else []
        if who not in mem:
            out["readers" if gid and inbox.up_to_date(gid) else "old"].append(who)
    return out


def _seal_existing(db, sid, ident, extra):
    with state_lock:
        _row, st = _load_share(db, sid)
        author = _my_author(st, ident) if st else None
        if not author or st.get("sealed") or _group_key(db, sid):
            return
        with _VAULT_LOCK:
            d = _vault(db)
            d["extra"][sid] = sorted(set(extra))[:100]
            _vault_save(db, d)
        _set_group_key(db, sid, vault.new_key())
        sharing.mark_sealed(st, author, False)
        _save_share(db, sid, st)
        db.commit()
    _SEAL_WAIT.pop(sid, None)


_SEAL_WAIT = {}        # group that is not encrypted yet -> (when it was looked at, who must update PaperShelf first)


def seal_all(db, ident, gh):
    """What was there before encryption: encrypted by itself, as soon as everybody in it can open it. Its creator's PaperShelf does it (any
    editor's, if the creator is no longer in it)."""
    if not (ident["can_publish"] and vault.available() and _vault(db)["saved"]):
        return
    for sid in [r["id"] for r in db.execute("SELECT id FROM shares").fetchall()]:
        _row, st = _load_share(db, sid)
        if not st or st.get("sealed") or _group_key(db, sid) or _my_author(st, ident) != ident["user"]:
            continue
        by = sharing.canon(st, (st.get("creator") or {}).get("by"))
        if by not in (ident["user"], ident["local"]) and by in sharing.members(st):
            continue
        if time.time() - _SEAL_WAIT.get(sid, (0,))[0] < 300:
            continue
        try:
            r = _readiness(db, gh, ident, st)
        except sharing.RateLimited:
            raise
        except sharing.ShareError:
            continue
        if r["old"]:
            _SEAL_WAIT[sid] = (time.time(), r["old"])
            continue
        _seal_existing(db, sid, ident, r["extra"])
        publish_soon(sid)


@app.route("/api/shares/<sid>/seal", methods=["GET", "POST"])
def share_seal(sid):
    """Turn encryption on in an existing group or document (GET: is everybody ready?)."""
    db = get_db()
    _row, st, err = _share_or_404(db, sid)
    if err:
        return err
    ident = share_identity(db)
    if _group_key(db, sid):
        return jsonify(ok=True, already=True)
    if not _my_author(st, ident):
        return error("Only editors can turn encryption on.")
    if not vault.available():
        return error(vault.MISSING)
    r = {"ready": [], "old": [], "waiting": [], "readers": [], "extra": []}
    if ident["can_publish"]:
        try:
            r = _readiness(db, sharing.GitHub(ident["token"]), ident, st)
        except sharing.ShareError as exc:
            return error(str(exc), 502)
    who = {k: r[k] for k in ("ready", "old", "waiting", "readers")}
    if request.method == "GET":
        return jsonify(**who)
    if not _vault(db)["saved"]:
        return error("Turn on encryption first (Settings → Groups).")
    if r["old"] and not (request.get_json(silent=True) or {}).get("force"):
        return jsonify(error="Some people must update PaperShelf first: " + ", ".join(r["old"]) + ".", **who), 409
    _hold_state()
    _seal_existing(db, sid, ident, r["extra"])
    _free_state()
    publish_soon(sid)
    return jsonify(ok=True, **who)


def _vault_state(db) -> dict:
    d, s, ident = _vault(db), get_settings(db), share_identity(db)
    keys, plain, on = d["groups"], [], 0
    for row in db.execute("SELECT id, state FROM shares").fetchall():
        st = json.loads(row["state"])
        on += row["id"] in keys
        if row["id"] not in keys and _my_author(st, ident):
            n = len([m for m in sharing.members(st) if m not in (ident["user"], ident["local"])])
            plain.append({"id": row["id"], "name": st["name"]["v"], "kind": st.get("kind") or "", "others": n, "wait": list(_SEAL_WAIT.get(row["id"], (0, []))[1])})
    return {"available": vault.available(), "saved": d["saved"], "home": d["home"], "manual": not ident["can_publish"] or ident["token"] in _HOME_NO, "other": d["other"], "connected": ident["can_publish"],
            "sync": bool(s.get("sync_repo")), "locked": _int(s.get("vault_locked")) or 0, "sealed": on, "plain": sorted(plain, key=lambda x: x["name"].lower())}


@app.get("/api/vault")
def vault_get():
    return jsonify(_vault_state(get_db()))


@app.post("/api/vault/<any(start,saved,enter,replace,github):what>")
def vault_set(what):
    """start: show the recovery code (made now if there is none). saved: it is in a safe place, encryption begins. enter: the code of
    another computer. replace: that code is lost, begin again with a new one. github: keep the code in a private repository too, so that signing in is enough."""
    db = get_db()
    if not vault.available():
        return error(vault.MISSING)
    ident, b = share_identity(db), request.get_json(silent=True) or {}
    gh = sharing.GitHub(ident["token"])
    with share_lock, _VAULT_LOCK:
        try:
            if what in ("start", "enter"):
                vault_sync(db, ident, gh)            # is there a vault already, made on another computer?
            d = _vault(db)
            if what == "start":
                if d["other"]:
                    return jsonify(other=True)
                if not d["code"]:
                    d["code"] = vault.new_code()
                    _vault_save(db, d)
                return jsonify(code=d["code"], saved=d["saved"], home=d["home"])
            if what == "enter":
                code = vault.read_code(b.get("code"))
                if not code:
                    return error("There is a mistake in this code. It has 32 letters and numbers.")
                before = json.loads(json.dumps(d))
                if d["code"] and d["code"] != code:
                    d["old"] = [*d["old"], d["code"]][-10:]
                d.update(code=code, saved=True, home="code")
                _vault_save(db, d)
                vault_sync(db, ident, gh)
                if _vault(db)["other"]:
                    _vault_save(db, before)
                    return error("This is not the recovery code of this GitHub account.")
            if what == "replace":
                if d["code"]:
                    d["old"] = [*d["old"], d["code"]][-10:]
                d.update(code=vault.new_code(), saved=False, other=False, home="")
                _HOME_OK.discard(ident["user"])
                _vault_save(db, d)
                vault_sync(db, ident, gh, replace=True)
                d = _vault(db)
                return jsonify(code=d["code"], saved=d["saved"], home=d["home"])
            if what == "github":
                if d["home"] != "github":
                    _HOME_OK.discard(ident["user"])
                    _HOME_NO.pop(ident["token"], None)
                    _vault_save(db, {**d, "home": "github"})
                    try:
                        vault_sync(db, ident, gh)
                    except (sharing.ShareError, vault.VaultError):
                        _vault_save(db, d)
                        raise
                    if _vault(db)["home"] != "github" or ident["user"] not in _HOME_OK:
                        _vault_save(db, d)
                        return error("This sign-in can't create private repositories on GitHub. Click the person icon at the top and choose Sign in with GitHub, then try again.")
            if what == "saved":
                if not d["code"] or d["other"]:
                    return error("There is no recovery code yet.")
                d.update(saved=True, home=d["home"] or "code")
                _vault_save(db, d)
                vault_sync(db, ident, gh)
        except sharing.ShareError as exc:
            return error(str(exc), 502)
        except vault.VaultError as exc:
            return error(str(exc))
    if what == "enter" and SHARE_BACKGROUND:
        def later():
            c = connect()
            try:
                sync_all_shares(c)
            except Exception as exc:  # noqa: BLE001 - background task
                logging.getLogger("papershelf").warning("groups after the recovery code: %s", exc)
            finally:
                c.close()
        threading.Thread(target=later, daemon=True).start()
    return jsonify(ok=True, **_vault_state(db))


@app.post("/api/vault/clean-history")
def vault_clean_history():
    """The old, readable copies of the CVs in the history of the library repository: taken out, on request."""
    db = get_db()
    if not _vault(db)["saved"]:
        return error("Turn on encryption first (Settings → Groups).")
    if not sync_lock.acquire(blocking=False):
        return error("A sync is running. Try again in a minute.", 409)
    try:
        return jsonify(ok=True, **syncmod.forget_history(HOME, get_settings(db)))
    except syncmod.SyncError as exc:
        return error(str(exc), 502)
    finally:
        sync_lock.release()


def _live_gists(db) -> dict:
    """{GitHub account: its small gist that says who is online} (see live.py)."""
    try:
        d = json.loads(get_settings(db).get("share_live") or "{}")
        return {str(k): str(v) for k, v in d.items() if sharing.GIST_RE.match(str(v))}
    except (ValueError, AttributeError):
        return {}


def _apply_join_comments(st, sid, ident, joins):
    """Members who joined left a signed comment on your gist with the address of their own gist."""
    author = _my_author(st, ident)
    mem = sharing.members(st)
    for j in joins:
        if "live" in j:                  # a reader who shows that they are online
            if j["list"] == sid and author:
                sharing.set_live(st, author, j["member"], j["live"])
                j["used"] = True
            continue
        if j["list"] == sid and j["member"] in mem and mem[j["member"]] != j["src"] and author:
            sharing.set_member(st, author, j["member"], j["src"])
            j["used"] = True


def _fold_local(db, sid, st):
    """Edits made on this computer while a sync was waiting for GitHub are in the stored copy: merge them back in, never lose them."""
    row, cur = _load_share(db, sid)
    return sharing.merge(st, cur) if cur else st


def _ts(iso) -> float:
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except (ValueError, TypeError):
        return 0.0


RELAY = 600        # seconds: news of the others alone is not published again at once (everybody reads it from who wrote it)
_DIRTY = {}        # group -> is there something of mine that my published copy doesn't have? (unknown at start: yes)


def _not_docs(st) -> str:
    return json.dumps({k: v for k, v in st.items() if k not in ("docs", "updated_at", "publisher", "clock")}, sort_keys=True)


def _mine_missing(remote, st, me, ident) -> bool:
    """Did another computer of mine overwrite the published copy without something I wrote on this one?"""
    key = _opkey(me, ident)
    for did, d in (st.get("docs") or {}).items():
        r = (remote.get("docs") or {}).get(did) or {}
        if sharing.is_gone(d) or sharing.is_gone(r):
            continue
        if len((d.get("ops") or {}).get(key) or []) > len((r.get("ops") or {}).get(key) or []):
            return True
        for cid, c in (d.get("cm") or {}).items():
            if c.get("by") == me and sharing.newer(c.get("s"), ((r.get("cm") or {}).get(cid) or {}).get("s")):
                return True
    return False


def sync_share(db, sid, ident=None, gh=None, joins=()) -> dict:
    """Read every member's copy of the list, merge, update the library and publish your copy."""
    ident = ident or share_identity(db)
    gh = gh or sharing.GitHub(ident["token"])
    row, st = _load_share(db, sid)
    if not st:
        raise sharing.ShareError("Group not found.")
    me = _my_author(st, ident)
    before = json.loads(json.dumps(st))
    dirty = _DIRTY.get(sid, True)
    _DIRTY[sid] = False                  # what is written from here on sets it again
    own_remote, born = None, bool((st.get("sealed") or {}).get("born"))
    locked, force, given, own_box, publics = False, False, set(), "", list(_vault(db)["extra"].get(sid) or [])
    errors, authority = [], [(me, json.loads(json.dumps(st)))] if me else []  # your own copy decides about your notes
    sources = {(n, rp) for n, rp in sharing.members(st).items() if rp}
    o_owner, o_src = _origin(row)
    if o_src:
        sources.add((o_owner, o_src))
    gh.prefetch([src[5:] for _o, src in sources if sharing.is_gist(src)])
    for owner, src in sorted(sources):
        try:
            data = gh.read_src(owner, src, "list", sid, fresh=src == ident["src"])
            if data is None:
                if src != ident["src"]:
                    errors.append(f"{owner} hasn't published this label yet")
                continue
            files = gh._gists.get(src[5:]) or {}
            if owner in sharing.members(st) and src != ident["src"]:
                publics += vault.devices(files)
            if vault.is_sealed(data):
                if src == ident["src"]:
                    given, own_box = set(data.get("to") or {}), data["box"]
                data = _open_copy(db, sid, owner, data, born=born)
            elif _group_key(db, sid):       # written by a version that can't encrypt
                force = force or src == ident["src"]
                if born:
                    raise sharing.ShareError("this copy is not encrypted, so it was ignored.")
            data = sharing.validate(data)
            if src == ident["src"]:
                own_remote = data      # what your gist holds right now (all your computers write to it)
            st = sharing.merge(st, data)
            if src != ident["src"] and owner:
                authority.append((owner, data))
        except Locked as exc:
            if _group_key(db, sid):         # this computer has a key, the copy was made with another
                force = force or src == ident["src"]
                if src == ident["src"]:
                    continue
            else:
                locked = True
            errors.append(f"{owner}: {exc}")
        except sharing.ShareError as exc:
            errors.append(f"{owner}: {exc}")
    if me and own_remote is not None and authority and authority[0][0] == me:
        # your other computers write to your gist too: what they wrote is yours as well (otherwise it would be dropped as "not in my copy")
        authority[0] = (me, sharing.merge(authority[0][1], own_remote))
    for owner, data in authority:  # each member's own copy decides about that member's notes
        sharing.trust_author_copy(st, owner, data, logs=owner != me)   # (not about your own document logs: your other computers write there too)
    st = _fold_local(db, sid, st)
    who = lambda: json.dumps([st.get(k) for k in ("members", "profiles", "live", "aliases")], sort_keys=True)
    who_before = who()
    _apply_join_comments(st, sid, ident, joins)
    if row["last_pull"]:   # not on the first update of a group you just joined: everything would be "new"
        record_activity(db, sid, before, st, {ident["user"], ident["local"]} - {""})
    mem = sharing.members(st)
    announce = False
    if ident["can_publish"]:
        if ident["local"] in mem and ident["user"] not in mem:
            sharing.set_member(st, ident["user"], ident["user"], ident["src"])  # you started publishing
        elif ident["user"] in mem and mem[ident["user"]] != ident["src"]:
            sharing.set_member(st, ident["user"], ident["user"], ident["src"])  # you just joined as a member
            announce = True
        if ident["user"] in sharing.members(st) and ident["local"] in sharing.members(st):
            sharing.adopt_local(st, ident["user"], ident["local"])   # this computer's placeholder is you
    me = _my_author(st, ident)
    dn = get_settings(db).get("display_name") or ""
    if me and dn:
        sharing.set_profile(st, me, dn)  # the others see the name you chose (only changes when you change it)
    live_gist = _live_gists(db).get(ident["user"])
    if me and me == ident["user"] and live_gist and get_settings(db).get("share_presence") == "1":
        sharing.set_live(st, me, me, live_gist)      # where the others see that I am online
    stats = materialize_share(db, sid, st, row["group_id"])
    fields = {"last_error": LOCKED if locked else "; ".join(errors)[:500]}
    db.commit()
    # what arrived is stored and shown before my copy is sent (sending can take seconds)
    with state_lock:
        st = _fold_local(db, sid, st)
        _save_share(db, sid, st, last_pull=now(), last_error=fields["last_error"])
        db.commit()
    if who() != who_before:
        dirty = True
    other = _not_docs(st) != _not_docs(before)
    if other:
        LIVE.forget()
    if other or json.dumps(st.get("docs"), sort_keys=True) != json.dumps(before.get("docs"), sort_keys=True):
        LIVE.bump(sid, other)
    published = False
    if born or not _group_key(db, sid):
        publics = []                       # (the key of a group born encrypted is in the invitation)
    if {vault.key_id(p) for p in publics} - given and vault.available():
        force = True                       # somebody can open it now who could not before
    if own_box:
        try:
            vault.unseal(_group_key(db, sid), own_box, vault.list_ctx(sid, ident["user"]))
        except vault.VaultError:
            force = True                   # the group's key has changed since I sent it
    if locked:                             # never send in the clear what the others have encrypted
        _DIRTY[sid] = True
    if ident["can_publish"] and ident["user"] in sharing.members(st) and not locked:
        st["publisher"] = ident["user"]
        h = uuid.uuid5(uuid.NAMESPACE_OID, json.dumps({k: v for k, v in st.items() if k not in ("updated_at", "publisher")},
                                                       sort_keys=True)).hex
        def _hh(x): return uuid.uuid5(uuid.NAMESPACE_OID, json.dumps({k: v for k, v in x.items() if k not in ("updated_at", "publisher")}, sort_keys=True)).hex
        # your computers all write to the same gist: if another one overwrote it and left out something this computer has, publish again
        lost = False
        try:
            if own_remote is not None and (time.time() - _ts(row["last_push"])) > 20:
                lost = _hh(sharing.merge(own_remote, st)) != _hh(own_remote)
        except (sharing.ShareError, KeyError, TypeError):
            lost = False
        news = dirty or (own_remote is not None and _mine_missing(own_remote, st, ident["user"], ident))
        if (h != row["published_hash"] or lost or force) and (news or force or time.time() - _ts(row["last_push"]) > RELAY):
            try:
                _publish(db, gh, ident, sid, st, publics=sorted(set(publics)))
                fields.update(published_hash=h, last_push=now())
                published = True
                key = _opkey(ident["user"], ident)
                LIVE.published(sid, {(did, key): len(d["ops"][key]) for did, d in (st.get("docs") or {}).items() if key in (d.get("ops") or {})}, news)
            except sharing.ShareError as exc:
                _DIRTY[sid] = _DIRTY.get(sid) or dirty
                fields["last_error"] = (fields["last_error"] + "; " if fields["last_error"] else "") + f"publishing: {exc}"
        if announce:  # tell the others where your copy is
            for name, src in sharing.members(st).items():
                if name != ident["user"] and sharing.is_gist(src):
                    try:
                        gh.comment(src, sharing.join_comment(ident["user"], ident["src"], sid))
                    except sharing.ShareError as exc:
                        errors.append(str(exc))
            if o_src and sharing.is_gist(o_src) and o_owner != ident["user"] and o_src not in sharing.members(st).values():
                try:
                    gh.comment(o_src, sharing.join_comment(ident["user"], ident["src"], sid))
                except sharing.ShareError:
                    pass
    db.execute(f"UPDATE shares SET {', '.join(k + '=?' for k in fields)} WHERE id=?", [*fields.values(), sid])
    db.commit()
    return {**stats, "published": published, "errors": errors}

# --------------------------------------------------------------------------- the map: links from your notes
def _texts_of(db, ids) -> dict:
    """What you (and your groups) wrote about these papers: {paper_id: [(source, text)]}."""
    ids = [int(i) for i in ids][:3000]
    docs = {i: [] for i in ids}
    if not ids:
        return docs
    q = ",".join("?" * len(ids))
    for r in db.execute(f"SELECT id, note_list FROM papers WHERE id IN ({q})", ids):
        for n in notesmod.load(r["note_list"]):
            docs[r["id"]].append(("note", n.get("body") or ""))
    for r in db.execute(f"SELECT paper_id, text, note FROM annotations WHERE paper_id IN ({q})", ids):
        if r["note"]:
            docs[r["paper_id"]].append(("hl_note", r["note"]))
        if r["text"]:
            docs[r["paper_id"]].append(("hl_text", r["text"]))
    links = defaultdict(list)
    for r in db.execute(f"SELECT paper_id, share_id, item_key FROM paper_shares WHERE paper_id IN ({q})", ids):
        links[r["share_id"]].append((r["paper_id"], r["item_key"]))
    for sid, lst in links.items():
        row, st = _load_share(db, sid)
        if not st:
            continue
        for pid, key in lst:
            e = (st.get("items") or {}).get(key) or {}
            for n in sharing.notes_of(e):
                docs[pid].append(("note", n.get("body") or ""))
            for cell in (e.get("cells") or {}).values():
                for n in cell.values():
                    if not n.get("del"):
                        docs[pid].append(("entry", n.get("body") or ""))
        d = _priv(row)   # your private entries in the group's table
        uids = {r2["uid"]: r2["id"] for r2 in db.execute(f"SELECT id, uid FROM papers WHERE id IN ({q})", ids)}
        for uid, cells in (d.get("entries") or {}).items():
            if uid in uids:
                for lst2 in cells.values():
                    for n in lst2:
                        docs[uids[uid]].append(("entry", n.get("body") or ""))
    return {k: v for k, v in docs.items() if any(t.strip() for _, t in v)}


@app.post("/api/map/notes")
def map_notes():
    """Conceptual links between papers from their notes, highlights and table entries (computed locally)."""
    ids = [i for i in ((request.get_json(silent=True) or {}).get("ids") or []) if _int(i)]
    db = get_db()
    docs = _texts_of(db, ids)
    res = concepts.analyse(docs)
    res["requested"] = len(ids)
    return jsonify(res)


# --------------------------------------------------------------------------- the group's lab
# Ideas, experiments, questions, results and decisions with comments and 👍; plans and tasks.
# It lives in the group's file like everything else (see sharing.py); readers only read.
LAB_KIND_LABEL = {"idea": "Idea", "experiment": "Experiment", "question": "Question", "result": "Result",
                  "decision": "Decision", "protocol": "Protocol / method", "note": "Note"}


def _lab_payload(db, sid, st=None):
    row, st0 = _load_share(db, sid)
    st = st or st0
    if not st:
        return error("Group not found.", 404)
    ident = share_identity(db)
    me = {ident["user"], ident["local"]} - {""}
    author = _my_author(st, ident)
    names = sharing.profiles(st)
    people = [{"id": p["id"], "name": p["name"] or p["id"]} for p in sharing.people(st)]
    if author and author not in {p["id"] for p in people}:
        people.insert(0, {"id": author, "name": _display_name(db, ident) or author})
    pname = {p["id"]: p["name"] for p in people}
    who = lambda a, n="": (pname.get(a) or n or names.get(a) or a or "")
    keys = {r["item_key"]: r["paper_id"] for r in db.execute("SELECT item_key, paper_id FROM paper_shares WHERE share_id=?", (sid,))}
    items = st.get("items") or {}
    paper = lambda k: {"key": k, "paper_id": keys.get(k), "title": ((items.get(k) or {}).get("meta") or {}).get("title") or "A paper no longer in the group"}
    v = sharing.lab_view(st)
    titles = {p["id"]: p["title"] or LAB_KIND_LABEL.get(p["kind"], "Post") for p in v["posts"]}
    posts = []
    people_of = lambda ids: [{"id": a, "name": who(a), "me": a in me} for a in ids or []]
    for p in v["posts"]:
        posts.append({**{k: p.get(k) for k in ("id", "kind", "title", "body", "tags", "created", "at", "by", "pinned")},
                      "name": who(p["by"], p.get("name")), "mine": p["by"] in me,
                      "to": people_of(p.get("to")), "for_me": bool(me & set(p.get("to") or [])),
                      "votes": [{"id": a, "name": who(a)} for a in p["votes"]], "voted": bool(me & set(p["votes"])),
                      "papers": [paper(k) for k in p.get("papers") or []],
                      "comments": [{**{k: c.get(k) for k in ("id", "body", "created", "at", "by")}, "name": who(c["by"], c.get("name")),
                                    "mine": c["by"] in me, "to": people_of(c.get("to")), "for_me": bool(me & set(c.get("to") or []))}
                                   for c in p["comments"]],
                      "tasks": sum(1 for t in v["tasks"] if t.get("post") == p["id"])})
    remarks_of = lambda o: [{**{k: r.get(k) for k in ("id", "body", "created", "at", "by")}, "name": who(r["by"], r.get("name")),
                             "mine": r["by"] in me, "to": people_of(r.get("to")), "for_me": bool(me & set(r.get("to") or []))}
                            for r in o.get("remarks") or []]
    tasks = [{**t, "remarks": remarks_of(t), "status": t.get("status") or "todo", "prio": t.get("prio") or "normal",
              "assignees": sharing.task_people(t), "people": people_of(sharing.task_people(t)),
              "assignee_name": ", ".join(who(a) for a in sharing.task_people(t)),
              "mine": bool(me & set(sharing.task_people(t))), "paper": paper(t["paper"]) if t.get("paper") else None,
              "post_title": titles.get(t.get("post") or "", ""), "by_name": who(t.get("by"))} for t in v["tasks"]]
    plans = [{**pl, "remarks": remarks_of(pl), "owners": pl.get("owners") or [], "people": people_of(pl.get("owners")),
              "mine": bool(me & set(pl.get("owners") or [])), "by_name": who(pl.get("by")), "arch": bool(pl.get("arch"))}
             for pl in v["plans"]]
    gone = {pl["id"] for pl in plans if pl["arch"]}      # an archived plan takes its tasks with it
    for t in tasks:
        t["arch"] = bool(t.get("arch"))
        t["archived"] = t["arch"] or (t.get("plan") or "") in gone
    events = [{**e, "kind": e.get("kind") or "other", "people": people_of(e.get("people")), "ids": e.get("people") or [],
               "mine": (not e.get("people")) or bool(me & set(e.get("people") or [])), "by_name": who(e.get("by")),
               "post_title": titles.get(e.get("post") or "", "")} for e in v["events"] if not e.get("del")]
    return jsonify(group={"id": sid, "name": (st.get("name") or {}).get("v") or "Group"}, can_write=bool(author), me=author or ident["user"],
                   display_name=_display_name(db, ident), people=people, posts=posts, plans=plans, tasks=tasks, events=events,
                   kinds=LAB_KIND_LABEL)


def _lab_write(db, sid):
    _hold_state()
    row, st = _load_share(db, sid)
    if not st:
        return None, None, error("Group not found.", 404)
    author = _my_author(st, share_identity(db))
    if not author:
        return None, None, error("You are a reader of this group, so you can't write in its lab. Ask an editor to make you an editor.", 403)
    return st, author, None


def _lab_saved(db, sid, st):
    _save_share(db, sid, st)
    db.commit()
    _free_state()
    publish_soon(sid)
    return _lab_payload(db, sid, st)


def _lab_keys(db, sid, paper_ids) -> list:
    out = []
    for pid in paper_ids or []:
        r = db.execute("SELECT item_key FROM paper_shares WHERE share_id=? AND paper_id=?", (sid, _int(pid))).fetchone()
        if r:
            out.append(r["item_key"])
    return out


def _lab_call(sid, fn):
    """Run a change to the lab: fn(db, st, author, body) -> None or an error response."""
    db = get_db()
    st, author, err = _lab_write(db, sid)
    if err:
        return err
    try:
        res = fn(db, st, author, request.get_json(silent=True) or {})
    except sharing.ShareError as exc:
        return error(str(exc), 400)
    if isinstance(res, (Response, tuple)):   # an error
        return res
    return _lab_saved(db, sid, st)


@app.get("/api/shares/<sid>/lab")
def lab_get(sid):
    return _lab_payload(get_db(), sid)


@app.post("/api/shares/<sid>/lab/posts")
def lab_post_add(sid):
    def fn(db, st, author, b):
        if not (str(b.get("title") or "").strip() or str(b.get("body") or "").strip()):
            return error("Write a title or a text first.")
        sharing.add_post(st, author, _display_name(db), b.get("kind"), b.get("title"), b.get("body"),
                         b.get("tags") or [], _lab_keys(db, sid, b.get("paper_ids")), b.get("to") or [])
    return _lab_call(sid, fn)


@app.put("/api/shares/<sid>/lab/posts/<oid>")
def lab_post_edit(sid, oid):
    def fn(db, st, author, b):
        f = {k: b[k] for k in ("kind", "title", "body", "tags", "to") if k in b}
        if "paper_ids" in b:
            f["papers"] = _lab_keys(db, sid, b["paper_ids"])
        sharing.edit_post(st, author, oid, name=_display_name(db), **f)
    return _lab_call(sid, fn)


@app.delete("/api/shares/<sid>/lab/posts/<oid>")
def lab_post_delete(sid, oid):
    return _lab_call(sid, lambda db, st, author, b: sharing.edit_post(st, author, oid, delete=True))


@app.post("/api/shares/<sid>/lab/posts/<oid>/comments")
def lab_comment_add(sid, oid):
    def fn(db, st, author, b):
        if not str(b.get("body") or "").strip():
            return error("Write something first.")
        sharing.add_comment(st, author, _display_name(db), oid, b["body"], b.get("to") or [])
    return _lab_call(sid, fn)


@app.put("/api/shares/<sid>/lab/comments/<cid>")
def lab_comment_edit(sid, cid):
    def fn(db, st, author, b):
        body = str(b.get("body") or "").strip()
        sharing.edit_comment(st, author, cid, body=body or None, delete=not body, to=b.get("to") if "to" in b else None)
    return _lab_call(sid, fn)


@app.delete("/api/shares/<sid>/lab/comments/<cid>")
def lab_comment_delete(sid, cid):
    return _lab_call(sid, lambda db, st, author, b: sharing.edit_comment(st, author, cid, delete=True))


# notes on a task or a plan (a small discussion under it)
@app.post("/api/shares/<sid>/lab/remarks")
def lab_remark_add(sid):
    def fn(db, st, author, b):
        if not str(b.get("body") or "").strip():
            return error("Write something first.")
        sharing.add_remark(st, author, _display_name(db), b.get("on"), str(b.get("ref") or ""), str(b["body"]).strip(), b.get("to") or [])
    return _lab_call(sid, fn)


@app.put("/api/shares/<sid>/lab/remarks/<rid>")
def lab_remark_edit(sid, rid):
    def fn(db, st, author, b):
        body = str(b.get("body") or "").strip()
        sharing.edit_remark(st, author, rid, body=body or None, delete=not body)
    return _lab_call(sid, fn)


@app.delete("/api/shares/<sid>/lab/remarks/<rid>")
def lab_remark_delete(sid, rid):
    return _lab_call(sid, lambda db, st, author, b: sharing.edit_remark(st, author, rid, delete=True))


@app.post("/api/shares/<sid>/lab/posts/<oid>/vote")
def lab_vote(sid, oid):
    return _lab_call(sid, lambda db, st, author, b: sharing.set_vote(st, author, oid, bool(b.get("v"))))


@app.post("/api/shares/<sid>/lab/posts/<oid>/pin")
def lab_pin(sid, oid):
    return _lab_call(sid, lambda db, st, author, b: sharing.set_pin(st, author, oid, bool(b.get("v"))))


LAB_COLLS = ("plans", "tasks", "checks", "events")


def _lab_fields(db, sid, coll, b) -> dict:
    spec = {"plans": sharing.PLAN_FIELDS, "checks": sharing.CHECK_FIELDS, "events": sharing.EVENT_FIELDS}.get(coll, sharing.TASK_FIELDS)
    f = {k: b[k] for k in spec if k in b and k != "paper"}
    if coll == "tasks" and "assignees" in f:      # several people; the old single field follows the first one
        f["assignees"] = sharing.clean_people(f["assignees"])
        f["assignee"] = f["assignees"][0] if f["assignees"] else ""
    if coll == "tasks" and "paper_id" in b:
        keys = _lab_keys(db, sid, [b["paper_id"]]) if b.get("paper_id") else []
        f["paper"] = keys[0] if keys else ""
    return f


@app.post("/api/shares/<sid>/lab/order")
def lab_order(sid):
    """Plans, tasks or items of a checklist numbered again in this order (dragged between two that had the same place)."""
    def fn(db, st, author, b):
        coll, ids = b.get("coll"), [str(i) for i in b.get("ids") or []]
        if coll not in ("plans", "tasks", "checks"):
            return error("Not found", 404)
        have = (st.get("lab") or {}).get(coll) or {}
        for n, oid in enumerate((i for i in ids if i in have), 1):
            f = _lab_fields(db, sid, coll, b.get("set") or {}) if oid == b.get("id") else {}
            if f or sharing.obj_fields(have[oid]).get("pos") != n:
                sharing.set_fields(st, author, coll, oid, **{**f, "pos": n})
    return _lab_call(sid, fn)


@app.post("/api/shares/<sid>/lab/<coll>")
def lab_obj_add(sid, coll):
    if coll not in LAB_COLLS:
        return error("Not found", 404)
    def fn(db, st, author, b):
        f = _lab_fields(db, sid, coll, b)
        if not str(f.get({"plans": "name", "checks": "text"}.get(coll, "title")) or "").strip():
            return error({"plans": "Give it a name first.", "checks": "Write the item first.", "events": "Give the event a title first."}.get(coll, "Write what has to be done."))
        if coll == "events" and not f.get("date"):
            return error("Choose the date of the event.")
        if coll == "events" and f.get("start") and f.get("end") and f["end"] < f["start"]:
            return error("The event ends before it starts.")
        if coll == "checks" and f.get("task") not in (st.get("lab") or {}).get("tasks", {}):
            return error("That task doesn't exist any more.")
        if coll == "tasks":
            f.setdefault("status", "todo")
        if coll == "events" and b.get("make_post") and not f.get("post"):     # an experiment or meeting gets its discussion thread
            body = (f"📅 {f['date']}" + (f" {f['start']}" if f.get("start") else "") + (f" – {f['end']}" if f.get("end") else "")
                    + (f" · {f['place']}" if f.get("place") else "") + ("\n\n" + f["desc"] if f.get("desc") else ""))
            f["post"] = sharing.add_post(st, author, _display_name(db), "experiment" if f.get("kind") == "experiment" else "note",
                                         f.get("title"), body, (), (), f.get("people") or [])
        oid = sharing.set_fields(st, author, coll, None, **f)
        if coll == "tasks":            # the checklist typed with a new task
            for i, c in enumerate([c for c in (b.get("checklist") or []) if isinstance(c, dict) and str(c.get("text") or "").strip()][:40], 1):
                sharing.set_fields(st, author, "checks", None, task=oid, text=c["text"], done=bool(c.get("done")), pos=i)
        if coll == "plans":            # a plan started from a template: its first tasks, each with a checklist
            for i, t in enumerate([t for t in (b.get("tasks") or []) if isinstance(t, dict) and str(t.get("title") or "").strip()][:30], 1):
                tid = sharing.set_fields(st, author, "tasks", None, title=t["title"], status="todo", plan=oid, pos=i)
                for j, c in enumerate([str(c) for c in (t.get("checklist") or []) if str(c).strip()][:20], 1):
                    sharing.set_fields(st, author, "checks", None, task=tid, text=c, pos=j)
    return _lab_call(sid, fn)


@app.put("/api/shares/<sid>/lab/<coll>/<oid>")
def lab_obj_edit(sid, coll, oid):
    if coll not in LAB_COLLS:
        return error("Not found", 404)
    return _lab_call(sid, lambda db, st, author, b: sharing.set_fields(st, author, coll, oid, **_lab_fields(db, sid, coll, b)))


@app.delete("/api/shares/<sid>/lab/<coll>/<oid>")
def lab_obj_delete(sid, coll, oid):
    if coll not in LAB_COLLS:
        return error("Not found", 404)
    return _lab_call(sid, lambda db, st, author, b: sharing.set_fields(st, author, coll, oid, **{"del": True}))


# --------------------------------------------------------------------------- the lab calendar
_CAL_PING = [0.0]     # last time a PaperShelf page asked for reminders (a page open = it shows them itself)


def _cal_items(db, only=None) -> list:
    """Events, task deadlines and plan deadlines of all your groups (or one), as calendar items."""
    ident = share_identity(db)
    me = {ident["user"], ident["local"]} - {""}
    out = []
    for r in db.execute("SELECT id FROM shares ORDER BY rowid").fetchall():
        if only and r["id"] != only:
            continue
        row, st = _load_share(db, r["id"])
        if not st:
            continue
        gname = (st.get("name") or {}).get("v") or "Group"
        names = {p["id"]: p["name"] or p["id"] for p in sharing.people(st)}
        who = lambda ids: [{"id": a, "name": names.get(a) or a, "me": a in me} for a in ids or []]
        v = sharing.lab_view(st)
        gone = {pl["id"] for pl in v["plans"] if pl.get("arch")}
        can = bool(_my_author(st, ident))
        base = {"group": r["id"], "group_name": gname, "can_write": can}
        for e in v["events"]:
            if e.get("del") or not e.get("date"):
                continue
            ppl = e.get("people") or []
            out.append({**base, "key": f"event|{r['id']}|{e['id']}", "type": "event", "id": e["id"], "title": e.get("title") or "Event",
                        "kind": e.get("kind") or "other", "date": e["date"], "start": e.get("start") or "", "end": e.get("end") or "",
                        "place": e.get("place") or "", "desc": e.get("desc") or "", "people": who(ppl),
                        "remind": e.get("remind", -1) if e.get("remind") is not None else -1, "post": e.get("post") or "",
                        "mine": (not ppl) or bool(me & set(ppl))})
        for t in v["tasks"]:
            if t.get("due") and not t.get("arch") and (t.get("plan") or "") not in gone:
                ppl = sharing.task_people(t)
                out.append({**base, "key": f"task|{r['id']}|{t['id']}", "type": "task", "id": t["id"], "title": t.get("title") or "",
                            "kind": "deadline", "date": t["due"], "start": "", "end": "", "place": "", "desc": "", "people": who(ppl),
                            "status": t.get("status") or "todo", "mine": bool(me & set(ppl)), "remind": -1})
            if not t.get("arch") and (t.get("plan") or "") not in gone:       # the items of its checklist can have a deadline of their own
                ppl = sharing.task_people(t)
                for c in t.get("checklist") or []:
                    if c.get("due"):
                        out.append({**base, "key": f"step|{r['id']}|{c['id']}", "type": "step", "id": t["id"], "ck": c["id"],
                                    "title": f"{t.get('title') or ''} › {c['text']}"[:160], "kind": "deadline", "date": c["due"], "start": "", "end": "",
                                    "place": "", "desc": f"Step of the task “{t.get('title') or ''}”", "people": who(ppl),
                                    "status": "done" if c["done"] or t.get("status") == "done" else (t.get("status") or "todo"),
                                    "mine": bool(me & set(ppl)), "remind": -1})
        for did, d in (st.get("docs") or {}).items():          # comments and sections of documents that were given to someone
            if sharing.is_gone(d) or (d.get("arch") or {}).get("v"):
                continue
            dtitle = (d.get("title") or {}).get("v") or "Document"
            for c in sharing._cm_view(d)["comments"]:
                a = c.get("assign")
                if not a or c.get("parent") or (not a["due"] and not a["to"]):
                    continue
                if not a["due"]:
                    continue
                txt = (c.get("body") or c.get("quote") or "Comment").strip().replace("\n", " ")
                out.append({**base, "key": f"note|{r['id']}|{did}~{c['id']}", "type": "note", "id": f"{did}~{c['id']}", "doc": did, "cid": c["id"],
                            "title": txt[:90], "kind": "deadline", "date": a["due"], "start": "", "end": "", "place": "",
                            "desc": f"In the document “{dtitle}”" + (f": “{(c.get('quote') or '')[:120]}”" if c.get("quote") and c.get("body") else ""),
                            "doc_title": dtitle, "people": who(a["to"]), "status": "todo" if c["state"] == "open" else "done",
                            "mine": bool(me & set(a["to"])), "remind": -1})
        for pl in v["plans"]:
            if pl.get("due") and not pl.get("arch"):
                own = pl.get("owners") or []
                out.append({**base, "key": f"plan|{r['id']}|{pl['id']}", "type": "plan", "id": pl["id"], "title": pl.get("name") or "",
                            "kind": "deadline", "date": pl["due"], "start": "", "end": "", "place": "", "desc": pl.get("goal") or "",
                            "people": who(own), "status": "done" if pl.get("done") else "todo", "mine": bool(me & set(own)), "remind": -1})
    out.sort(key=lambda i: (i["date"], i.get("start") or "99", i["title"].lower()))
    return out


@app.get("/api/calendar")
def calendar_get():
    db = get_db()
    g = request.args.get("group") or None
    return jsonify(items=_cal_items(db, g), today=date.today().isoformat(), notify=get_settings(db).get("cal_notify") != "0")


def _cal_filter(items, mine, kind=None):
    return [i for i in items if (not mine or i["mine"]) and (not kind or i["type"] == kind)]


@app.get("/api/calendar.ics")
def calendar_ics():
    db = get_db()
    g = request.args.get("group")
    items = _cal_filter(_cal_items(db, None if g in (None, "", "all") else g), request.args.get("mine") == "1")
    name = "PaperShelf lab" + ("" if g in (None, "", "all") else " – " + next((i["group_name"] for i in items), ""))
    return Response(labcal.ics(items, name), mimetype="text/calendar",
                    headers={"Content-Disposition": 'attachment; filename="papershelf-lab.ics"'})


@app.get("/api/calendar/item.ics")
def calendar_item_ics():
    db = get_db()
    key = f"{request.args.get('type')}|{request.args.get('group')}|{request.args.get('id')}"
    items = [i for i in _cal_items(db, request.args.get("group")) if i["key"] == key]
    if not items:
        return error("Not found", 404)
    return Response(labcal.ics(items, items[0]["group_name"]), mimetype="text/calendar",
                    headers={"Content-Disposition": 'attachment; filename="papershelf-event.ics"'})


def _cal_collect_due(db) -> list:
    """Reminders that are due now and were not shown yet (each is returned once, then remembered for 3 days)."""
    if get_settings(db).get("cal_notify") == "0":
        return []
    try:
        done = json.loads(get_settings(db).get("cal_done") or "{}")
    except ValueError:
        done = {}
    nowl = datetime.now()
    due = labcal.due_now(_cal_items(db), nowl, done)
    changed = bool(due)
    for d in due:
        done[d["nkey"]] = nowl.isoformat()
    cut = (nowl - timedelta(days=3)).isoformat()
    pruned = {k: v for k, v in done.items() if v >= cut}
    if due or len(pruned) != len(done):
        set_setting(db, "cal_done", json.dumps(pruned))
        db.commit()
    return due


@app.post("/api/calendar/due")
def calendar_due():
    """Called every minute by an open PaperShelf page: the reminders to show now."""
    _CAL_PING[0] = time.time()
    due = _cal_collect_due(get_db())
    return jsonify(due=[{**{k: d[k] for k in ("key", "type", "title", "kind", "date", "start", "end", "place", "group", "group_name", "id")},
                         "text": labcal.describe(d)[1], "head": labcal.describe(d)[0]} for d in due])


@app.post("/api/calendar/settings")
def calendar_settings():
    db = get_db()
    b = request.get_json(silent=True) or {}
    if "notify" in b:
        set_setting(db, "cal_notify", "1" if b["notify"] else "0")
        db.commit()
    return jsonify(notify=get_settings(db).get("cal_notify") != "0")


def calendar_loop():
    """No PaperShelf window open (the app runs in the background): remind through the operating system."""
    STOP.wait(20)
    while not STOP.is_set():
        try:
            if time.time() - _CAL_PING[0] > 150:
                db = connect()
                try:
                    if share_identity(db)["can_publish"] or db.execute("SELECT COUNT(*) FROM shares").fetchone()[0]:
                        for d in _cal_collect_due(db):
                            labcal.os_notify(*labcal.describe(d))
                finally:
                    db.close()
        except Exception as exc:  # noqa: BLE001 - never stop the app for a reminder
            logging.getLogger("papershelf").warning("calendar reminders failed: %s", exc)
        STOP.wait(60)


@app.get("/api/lab/overview")
def lab_overview():
    """All your groups at a glance: what is new, your open tasks, the latest decisions."""
    db = get_db()
    ident = share_identity(db)
    me = {ident["user"], ident["local"]} - {""}
    out, my_tasks, all_for_me, my_plans, my_docs = [], [], [], [], []
    for r in db.execute("SELECT id FROM shares ORDER BY rowid").fetchall():
        row, st = _load_share(db, r["id"])
        if not st:
            continue
        v = sharing.lab_view(st)
        name = (st.get("name") or {}).get("v") or "Group"
        gone = {pl["id"] for pl in v["plans"] if pl.get("arch")}
        v["plans"] = [pl for pl in v["plans"] if not pl.get("arch")]
        in_plans = [t for t in v["tasks"] if not (t.get("arch") and t.get("status") != "done")]   # a plan's progress counts its archived finished tasks
        v["tasks"] = [t for t in v["tasks"] if not t.get("arch") and (t.get("plan") or "") not in gone]
        open_t = [t for t in v["tasks"] if (t.get("status") or "todo") != "done"]
        for_me = []
        for p in v["posts"]:
            if me & set(p.get("to") or []):
                for_me.append({"kind": "post", "id": p["id"], "post": p["id"], "title": p["title"] or (p.get("body") or "")[:80],
                               "name": p.get("name") or p["by"], "created": p["created"], "excerpt": " ".join((p.get("body") or "").split())[:140]})
            for c in p["comments"]:
                if me & set(c.get("to") or []):
                    for_me.append({"kind": "comment", "id": c["id"], "post": p["id"], "title": p["title"] or "a post",
                                   "name": c.get("name") or c["by"], "created": c["created"], "excerpt": " ".join((c.get("body") or "").split())[:140]})
        for x in for_me:
            x.update(group=r["id"], group_name=(st.get("name") or {}).get("v") or "Group")
        all_for_me.extend(for_me)
        for pl in v["plans"]:
            if me & set(pl.get("owners") or []):
                ts = [t for t in in_plans if t.get("plan") == pl["id"]]
                my_plans.append({"group": r["id"], "group_name": name, "id": pl["id"], "name": pl.get("name") or "", "due": pl.get("due") or "",
                                 "n": len(ts), "done": sum(1 for t in ts if t.get("status") == "done")})
        for t in open_t:
            if me & set(sharing.task_people(t)):
                my_tasks.append({"group": r["id"], "group_name": name, "id": t["id"], "title": t.get("title") or "",
                                 "due": t.get("due") or "", "status": t.get("status") or "todo", "prio": t.get("prio") or "normal",
                                 "checks": [sum(1 for c in t.get("checklist") or [] if c["done"]), len(t.get("checklist") or [])],
                                 "notes": len(t.get("remarks") or [])})
        for did, d in (st.get("docs") or {}).items():       # comments and sections of documents that are for me
            if sharing.is_gone(d) or (d.get("arch") or {}).get("v"):
                continue
            for c in sharing._cm_view(d)["comments"]:
                a = c.get("assign")
                if a and not c.get("parent") and c["state"] == "open" and me & set(a["to"]):
                    my_docs.append({"group": r["id"], "group_name": name, "doc": did, "doc_title": (d.get("title") or {}).get("v") or "Document", "cid": c["id"],
                                    "text": (c.get("body") or c.get("quote") or "Comment").strip()[:90], "due": a["due"]})
        week = (datetime.now(timezone.utc) - timedelta(days=7)).isoformat()
        out.append({"id": r["id"], "name": name, "can_write": bool(_my_author(st, ident)),
                    "papers": len(sharing.items(st)), "members": len(sharing.people(st)),
                    "posts": len(v["posts"]), "posts_week": sum(1 for p in v["posts"] if (p.get("created") or "") >= week),
                    "comments_week": sum(1 for p in v["posts"] for c in p["comments"] if (c.get("created") or "") >= week),
                    "open_tasks": len(open_t), "done_tasks": len(v["tasks"]) - len(open_t),
                    "overdue": sum(1 for t in open_t if t.get("due") and t["due"] < date.today().isoformat()),
                    "decisions": [{"id": p["id"], "title": p["title"], "created": p["created"]} for p in v["posts"] if p["kind"] == "decision"][:3],
                    "latest": [{"id": p["id"], "kind": p["kind"], "title": p["title"] or (p.get("body") or "")[:80], "name": p.get("name") or p["by"],
                                "created": p["created"], "comments": len(p["comments"])} for p in v["posts"][:3]]})
    my_tasks.sort(key=lambda t: (t["due"] or "9999", {"high": 0, "normal": 1, "low": 2}.get(t["prio"], 1)))
    all_for_me.sort(key=lambda x: x["created"] or "", reverse=True)
    t0, t1 = date.today().isoformat(), (date.today() + timedelta(days=7)).isoformat()
    upcoming = [i for i in _cal_items(db) if i["mine"] and t0 <= i["date"] <= t1 and not (i["type"] != "event" and i.get("status") == "done")][:8]
    return jsonify(groups=out, my_tasks=my_tasks, my_plans=my_plans, for_me=all_for_me[:12], today=t0, upcoming=upcoming,
                   doc_tasks=sorted(my_docs, key=lambda x: (x["due"] or "9999", x["doc_title"]))[:20])


# --------------------------------------------------------------------------- shared documents
import docexport
import review
import doclinks
import refsuggest  # noqa: E402

_DOC_SYNC = {}   # share id -> time of the last update triggered by an open document


def _opkey(author, ident) -> str:
    """The operation log this computer writes in: one per computer, so two computers of the same person never share one."""
    return f"{author}~{ident['tag']}" if author and author == ident["user"] else author


def _doc_names(db, st, ident):
    names = {p["id"]: p["name"] or p["id"] for p in sharing.people(st)}
    author = _my_author(st, ident)
    if author and author not in names:
        names[author] = _display_name(db, ident) or author
    return names, author


_ASPECT: dict = {}


def _aspect(k: str, i: dict) -> float:
    """How wide a picture is for its height (docs.js: the figures with panels). A picture never changes, so it is read only once, and only its beginning."""
    if k not in _ASPECT:
        raw = base64.b64decode(i["b64"][:120000])
        w, h = docexport.img_size(raw)
        _ASPECT[k] = round(w / max(h, 1), 3)
    return _ASPECT[k]


def _doc_items(st) -> dict:
    return {k: e for k, e in (st.get("items") or {}).items() if sharing.present(e)}


def _doc_row(d, did, names, me, solo=False):
    s = sharing.doc_stats(d)
    cm = sharing._cm_view(d)["comments"]
    gone = sharing.is_gone(d)
    return {"id": did, "gone": gone, "title": d["title"]["v"], "by": d["by"], "by_name": names.get(d["by"], d["by"]), "created": d.get("created"),
            "updated": s["updated"], "words": s["words"], "chars": s["chars"], "arch": bool(d["arch"]["v"]),
            "authors": [names.get(a, a) for a in s["authors"]],
            "open": sum(1 for c in cm if c["state"] == "open" and not c.get("parent")),
            "mine": d["by"] in me, "can_delete": (d["by"] in me or solo) and not gone}


def _docs_list(db, sid, st=None, **extra):
    row, st0 = _load_share(db, sid)
    st = st or st0
    if not st:
        return error("Group not found.", 404)
    ident = share_identity(db)
    names, author = _doc_names(db, st, ident)
    me = {ident["user"], ident["local"]} - {""}
    solo = len(sharing.people(st)) <= 1
    docs = []
    for did, d in (st.get("docs") or {}).items():
        if sharing.is_gone(d) and (d["by"] in me or not (d.get("ops") or d.get("cm"))):
            continue       # deleted by me, or deleted and already removed from this computer
        docs.append(_doc_row(d, did, names, me, solo))
    docs.sort(key=lambda x: x["updated"] or "", reverse=True)
    return jsonify(docs=docs, can_write=bool(author), **extra)


@app.get("/api/docs/recent")
def docs_recent():
    """The documents of all your groups in one list (for Home and Write), newest edit first."""
    db = get_db()
    ident = share_identity(db)
    me = {ident["user"], ident["local"]} - {""}
    docs, groups = [], []
    for r in db.execute("SELECT id FROM shares ORDER BY rowid").fetchall():
        row, st = _load_share(db, r["id"])
        if not st:
            continue
        gname = (st.get("name") or {}).get("v") or "Group"
        names, author = _doc_names(db, st, ident)
        ppl = sharing.people(st)
        groups.append({"id": r["id"], "name": gname, "can_write": bool(author), "members": len(ppl), "kind": st.get("kind") or "",
                       "people": [p["name"] or p["id"] for p in ppl if p["id"] not in me]})
        solo = len(sharing.people(st)) <= 1
        for did, d in (st.get("docs") or {}).items():
            if sharing.is_gone(d) and (d["by"] in me or not (d.get("ops") or d.get("cm"))):
                continue
            docs.append({**_doc_row(d, did, names, me, solo), "sid": r["id"], "group": gname, "kind": st.get("kind") or "", "with": groups[-1]["people"], "can_write": bool(author) and not sharing.is_gone(d),
                         "can_delete": bool(author) and (d["by"] in me or solo) and not sharing.is_gone(d)})
    docs.sort(key=lambda x: x["updated"] or "", reverse=True)
    return jsonify(docs=docs, groups=groups)


def _doc_payload(db, sid, did, have=None, st=None, **extra):
    row, st0 = _load_share(db, sid)
    st = st or st0
    if not st:
        return error("Group not found.", 404)
    d = (st.get("docs") or {}).get(did)
    if not d:
        return error("That document doesn't exist any more.", 404)
    ident = share_identity(db)
    names, author = _doc_names(db, st, ident)
    have = have if isinstance(have, dict) else {}
    ops = {}
    for a, log in (d.get("ops") or {}).items():
        n = have.get(a)
        n = n if isinstance(n, int) and 0 <= n <= len(log) else 0
        ops[a] = {"from": n, "ops": log[n:], "n": len(log)}
    cmv = sharing._cm_view(d)
    who = lambda a, n="": names.get(a) or n or a
    items = _doc_items(st)
    lab = docexport.labels(items)
    rs = ((d.get("rs") or {}).get("v") or "")
    rs = rs if rs in citations.STYLES else ""
    papers = sorted(({"key": k, "label": lab[k], "title": (e.get("meta") or {}).get("title") or "", "cite": docexport.short_cite(e.get("meta") or {}),
                      "ref": docexport.reference(e.get("meta") or {}, rs),
                      "issues": citations.check_meta(e.get("meta") or {}, rs) if rs else [],
                      "meta": {f: (e.get("meta") or {}).get(f) for f in citations.FILLABLE}} for k, e in items.items()), key=lambda p: p["label"].lower())
    gone = sharing.is_gone(d)
    # invited, and nothing of theirs has arrived yet (not even a word or a comment in this document)
    waiting = {a for a, src in sharing.members(st).items() if not src} - {sharing.au_base(a) for a in d.get("ops") or {}} - {c.get("by") for c in (d.get("cm") or {}).values()}
    mine = _opkey(author, ident)
    online = LIVE.online(sid)
    now_in = {p["k"]: {"k": p["k"], "at": p["t"], "a": p["a"], "on": True, "n": p["name"], "reader": p["reader"]} for p in online if p["did"] == did}
    pres = {k: {"k": k, "at": p.get("at"), "a": p.get("a")} for k, p in (d.get("pres") or {}).items()
            if k != mine and sharing.au_base(k) != (author or ident["user"]) and not LIVE.known(sharing.au_base(k))}
    return jsonify(id=did, kind=st.get("kind") or "", title=d["title"]["v"], arch=bool(d["arch"]["v"]), gone=gone, by=d["by"], by_name=who(d["by"]),
                   can_write=bool(author) and not gone, can_delete=bool(author) and (d["by"] in ({ident["user"], ident["local"]} - {""}) or len(sharing.people(st)) <= 1) and not gone,
                   me=author or ident["user"], ok=_opkey(author, ident) or ident["user"],
                   people=[{"id": a, "name": n, "joined": a not in waiting} for a, n in names.items()], ops=ops,
                   pres=list({**pres, **now_in}.values()), v=LIVE.v.get(sid, 0),
                   left=[p["id"] for p in online if p["did"] != did],       # online, but no longer in this document
                   comments=[{**{k: c.get(k) for k in ("id", "body", "created", "at", "by", "anchor", "quote", "rep", "parent", "state", "ins")},
                              "assign": ({"to": c["assign"]["to"], "due": c["assign"]["due"], "by": c["assign"]["by"], "by_name": who(c["assign"]["by"]),
                                          "people": [{"id": a, "name": who(a), "me": a in ({ident["user"], ident["local"]} - {""})} for a in c["assign"]["to"]]}
                                         if c.get("assign") else None),
                              "name": who(c["by"], c.get("name")), "mine": c["by"] in ({ident["user"], ident["local"]} - {""})} for c in cmv["comments"]],
                   snaps=[{"id": s["id"], "label": s.get("label"), "upto": s.get("upto"), "created": s.get("created"), "name": who(s["by"], s.get("name"))} for s in cmv["snaps"]],
                   images=[{"id": k, "name": i.get("name") or "", "n": i["n"], "r": _aspect(k, i), "dg": sharing.is_diagram(i), "mine": i["by"] in ({ident["user"], ident["local"]} - {""})}
                           for k, i in sorted(sharing.live_images(d).items(), key=lambda kv: kv[1].get("at") or "")],
                   sub=(d.get("sub") or {}).get("v") or {"authors": [], "affils": []}, credit=submission.CREDIT, lay=(d.get("lay") or {}).get("v") or {},
                   papers=papers, refstyle={"id": rs, "numbered": bool(rs and citations.STYLES[rs]["numbered"]), "br": list(citations.INLINE_BRACKETS.get(rs, ("[", "]")))},
                   **extra)


def _doc_write(db, sid, did=None):
    st, author, err = _lab_write(db, sid)
    if err:
        return None, None, err
    if did and did not in (st.get("docs") or {}):
        return None, None, error("That document doesn't exist any more.", 404)
    if did and sharing.is_gone(st["docs"][did]):
        return None, None, error("This document was deleted by its creator. Your copy stays on this computer until you remove it.", 403)
    return st, author, None


def _doc_saved(db, sid, st, text=None):
    """text: only words typed in a document, {(document, log): (from, to)}. They reach who is online through the small file (live.py),
    so the complete copy can wait for a pause."""
    _save_share(db, sid, st)
    db.commit()
    _free_state()
    _DIRTY[sid] = True
    if text is None:
        _update_soon(sid, max(0.4, sharing.BUDGET.gap() - 1))
        return
    for (did, key), (a, b) in text.items():
        LIVE.wrote(sid, did, key, a, b)
    if _live_all(sid):
        _update_soon(sid, 5, 25)
    else:
        _update_soon(sid, 1.2, max(2.0, sharing.BUDGET.gap()))


def _live_all(sid) -> bool:
    """Do all the members get the latest words through the small file? (Not with an older PaperShelf, or if I don't show that I am online.)"""
    x = next((x for x in LIVE.groups() if x["sid"] == sid), None)
    return bool(x and not x["old"] and LIVE.h.identity())


def _doc_have(raw):
    try:
        v = json.loads(raw or "{}")
        return v if isinstance(v, dict) else {}
    except ValueError:
        return {}


@app.get("/api/shares/<sid>/docs")
def docs_list(sid):
    global _RESYNCED
    if not _RESYNCED:      # once per run: papers corrected in the library before 3.12 now reach the group's copy
        _RESYNCED = True
        try:
            db = get_db()
            _resync_shared_meta(db, [r[0] for r in db.execute("SELECT DISTINCT paper_id FROM paper_shares")])
        except Exception:  # never in the way of the page
            app.logger.exception("resync of shared papers failed")
    return _docs_list(get_db(), sid)


@app.post("/api/shares/<sid>/docs")
def docs_new(sid):
    db = get_db()
    st, author, err = _doc_write(db, sid)
    if err:
        return err
    b = request.get_json(silent=True) or {}
    try:
        did = sharing.new_doc(st, author, b.get("title"))
        if b.get("style") or b.get("atype") or b.get("grant"):
            sharing.set_doc(st, author, did, style=b.get("style") or None, sub={"atype": b.get("atype") or "", "journal": b.get("journal") or "", "authors": [], "affils": [],
                                                                               "grant": {"scheme": b.get("grant")} if b.get("grant") else None})
        text = sharing.clean_text(b.get("text"))
        if text.strip():       # in pieces of at most one insert each (an imported grant draft can be long), each after the previous
            key, ops, c, step = _opkey(author, share_identity(db)), [], 1, sharing.DOC_LIMITS["insert"]
            for k in range(0, min(len(text), sharing.DOC_LIMITS["chars"]), step):
                piece = text[k:k + step]
                ops.append({"k": "i", "c": c, "a": [c - 1, key] if c > 1 else None, "t": piece, "at": now()})
                c += len(piece)
            sharing.doc_append(st, key, did, 0, ops)
    except sharing.ShareError as exc:
        return error(str(exc))
    _doc_saved(db, sid, st)
    return _docs_list(db, sid, st, id=did)


def _cited_items(st, d) -> dict:
    """{item key: details} of the papers a document cites, in its text or in a suggestion. Two papers of one author and year are told
    apart by a letter (Smith2020, Smith2020a) given in the order of their keys: the ones before a cited paper come too, so it keeps its letter."""
    items = _doc_items(st)
    lab = docexport.labels(items)
    text = "\n".join([sharing.doc_text(d)] + [str(c.get("rep") or "") for c in sharing._cm_view(d)["comments"]])
    cited = {k for k in items if re.search("@" + re.escape(lab[k]) + r"(?![A-Za-z0-9])", text)}
    base = lambda k: docexport.labels({k: items[k]})[k]
    return {k: items[k].get("meta") or {} for k in items if any(k <= c and base(k) == base(c) for c in cited)}


@app.post("/api/shares/<sid>/docs/<did>/own")
def doc_own_share(sid, did):
    """Share one document with some people, without a group: the document gets a sharing of its own (kind "doc": only the papers
    it cites, not shown with the groups). A private document (in a group of one) moves there with its comments, versions and pictures;
    a document of a group is copied (its text, tabs and pictures), so that the group keeps its own."""
    import copy as _copy
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    if st.get("kind") == "doc":
        return jsonify(sid=sid, did=did, moved=False)
    ident = share_identity(db)
    me = ident["user"] if ident["can_publish"] else ident["local"]
    dn = get_settings(db).get("display_name") or ""
    d = st["docs"][did]
    title = d["title"]["v"]
    ns = sharing.new_state(title, me, ident["repo"] if ident["can_publish"] else "", display_name=dn or ident["user"], kind="doc")
    if dn:
        sharing.set_profile(ns, me, dn)
    if st.get("aliases"):
        ns["aliases"] = _copy.deepcopy(st["aliases"])
    _seal_new(db, ns, me)
    solo = len(sharing.people(st)) <= 1
    for meta in _cited_items(st, d).values():      # its citations go with it, or the references would be lost
        sharing.add_item(ns, me, meta)
    try:
        if solo:                                   # only mine: it moves, with everything
            ns["docs"] = {did: _copy.deepcopy(d)}
            ndid = did
            sharing.delete_doc(st, author, did)
        else:                                      # the group's: a copy of the text, the group keeps the original
            ndid = sharing.new_doc(ns, me, title)
            sharing.set_doc(ns, me, ndid, style=(d.get("rs") or {}).get("v") or None, sub=(d.get("sub") or {}).get("v") or None, lay=(d.get("lay") or {}).get("v") or None)
            text = sharing.doc_text(d)
            key, ops, c, step = _opkey(me, ident), [], 1, sharing.DOC_LIMITS["insert"]
            for k in range(0, min(len(text), sharing.DOC_LIMITS["chars"]), step):
                piece = text[k:k + step]
                ops.append({"k": "i", "c": c, "a": [c - 1, key] if c > 1 else None, "t": piece, "at": now()})
                c += len(piece)
            if ops:
                sharing.doc_append(ns, key, ndid, 0, ops)
            ns["docs"][ndid]["img"] = _copy.deepcopy(sharing.live_images(d))
    except sharing.ShareError as exc:
        return error(str(exc))
    db.execute("INSERT INTO shares (id, state, origin, added_at) VALUES (?, ?, '', ?)", (ns["id"], "{}", now()))
    _save_share(db, ns["id"], ns)
    for key in sharing.items(ns):       # so that a correction in your library reaches this document too
        db.execute("INSERT OR IGNORE INTO paper_shares SELECT paper_id, ?, item_key FROM paper_shares WHERE share_id=? AND item_key=?", (ns["id"], sid, key))
    if solo:
        _save_share(db, sid, st)
    db.commit()
    publish_soon(ns["id"])
    if solo:
        publish_soon(sid)
    return jsonify(sid=ns["id"], did=ndid, moved=solo)


@app.put("/api/shares/<sid>/docs/<did>")
def docs_edit(sid, did):
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    b = request.get_json(silent=True) or {}
    try:
        sharing.set_doc(st, author, did, title=b.get("title"), arch=b.get("arch"), style=b.get("style"), sub=b.get("sub"), lay=b.get("lay"))
    except sharing.ShareError as exc:
        return error(str(exc))
    _doc_saved(db, sid, st)
    return _docs_list(db, sid, st)


@app.get("/api/submission/plan")
def submission_plan():
    """What a manuscript of this journal family and article type usually contains. Only the journal name and the type are used."""
    style = request.args.get("style") or ""
    style = style if style in citations.STYLES else ""
    journal = " ".join((request.args.get("journal") or "").split())[:120]
    fam = submission.family(style, journal)
    at = request.args.get("type") or ""
    P = submission.profile(fam, at)
    return jsonify(name=P["name"], types=submission.types_for(fam), rules=P["rules"], free=submission.free_first(fam), links=submission.links_for(fam, at, journal),
                   limits=submission.limits_for(fam, at), family=fam,
                   sections=[{"title": s["title"], "req": s["req"], "words": s["words"], "note": s["note"]} for s in P["sections"]])


@app.get("/api/journal-types/find")
def journal_types_find():
    """Journals with this name (OpenAlex) and the pages of each journal's own site that may list its article types. Only the typed name leaves the computer."""
    import journaltypes
    name = " ".join((request.args.get("journal") or "").split())[:120]
    home = (request.args.get("url") or "").strip()
    try:
        if home:
            return jsonify(pages=journaltypes.candidate_pages(home))
        return jsonify(journals=journaltypes.find_sources(name))
    except journaltypes.JournalError as exc:
        return error(str(exc), 502)


@app.post("/api/journal-types/read")
def journal_types_read():
    """Reads one public page and proposes the article types and limits it states. Nothing is saved: the person checks the proposal first."""
    import journaltypes
    url = str((request.get_json(silent=True) or {}).get("url") or "").strip()
    try:
        html, final = journaltypes.fetch(url)
    except journaltypes.JournalError as exc:
        return error(str(exc), 502)
    text, _links = journaltypes.page_text(html, final)
    return jsonify(url=final, types=journaltypes.parse_types(text))


@app.post("/api/submission")
def submission_run():
    """Section check and text helpers for a manuscript. Works on the text the page sends; nothing is stored or sent elsewhere."""
    b = request.get_json(silent=True) or {}
    text, style = str(b.get("text") or "")[:2_000_000], str(b.get("style") or "")
    style = style if style in citations.STYLES else ""
    sub = submission.clean_sub(b.get("sub"))
    fam = submission.family(style, sub["journal"], sub)
    act = b.get("action") or "check"
    out = text
    if act == "sections":
        out = submission.add_missing(text, fam, bool(b.get("required_only")), sub["atype"], str(b.get("only") or ""))
    elif act == "authors":
        out = submission.insert_authors(text, sub, style)
    elif act == "contrib":
        out = submission.insert_contributions(text, sub, fam)
    P = submission.profile(fam, sub["atype"])
    return jsonify(text=out, changed=out != text, types=submission.types_for(fam), sections=submission.check_sections(out, fam, sub["atype"]), name=P["name"], rules=P["rules"],
                   free=submission.free_first(fam), links=submission.links_for(fam, sub["atype"], sub["journal"]), limits=submission.limits_for(fam, sub["atype"]), family=fam, nolimit=submission.no_limit(sub["journal"]),
                   counts=submission.counts(out, fam, sub["atype"]),
                   styles=[{"id": k, "name": v.get("name") or k} for k, v in citations.STYLES.items()])


@app.get("/api/grants/schemes")
def grant_schemes():
    """The funding schemes PaperShelf knows the layout of (MSCA, ERC, Horizon Europe, NSF, NIH…)."""
    import grants
    return jsonify(schemes=grants.schemes(), regions=[{"id": a, "name": b} for a, b in grants.REGIONS], checked=grants.CHECKED)


@app.get("/api/grants/plan")
def grant_plan():
    """What a proposal for this scheme contains: parts, page limits, sections, criteria, format. Nothing leaves the computer."""
    import grants
    return jsonify(grants.info(request.args.get("scheme") or ""))


@app.post("/api/grants")
def grant_run():
    """Section, page and criteria check of a grant proposal; adds the missing sections. Works on the text the page sends; nothing is stored or sent."""
    import grants
    b = request.get_json(silent=True) or {}
    text = str(b.get("text") or "")[:2_000_000]
    g = grants.clean((b.get("sub") or {}).get("grant") if isinstance(b.get("sub"), dict) else None) or grants.clean({"scheme": b.get("scheme")}) or {"scheme": "generic", "pages": {}}
    out = text
    if (b.get("action") or "check") == "sections":
        out = grants.add_missing(text, g["scheme"], bool(b.get("required_only")), str(b.get("only") or ""))
        if b.get("tabs"):          # a new proposal with one tab for each part
            out = grants.part_tabs(out, g["scheme"])
    elif b.get("action") == "tabs":     # an existing proposal: one tab for each part
        out = grants.part_tabs(text, g["scheme"])
    r = grants.check(out, g["scheme"], g.get("pages"))
    return jsonify(text=out, changed=out != text, **r)


@app.post("/api/grants/import")
def grant_import():
    """An existing draft (Word, PDF, OpenDocument, text) as Markdown with the scheme's headings. Read on this computer only."""
    import grants
    f = request.files.get("file")
    if not f:
        return error("Choose a file first.")
    raw = f.read(30_000_001)
    if len(raw) > 30_000_000:
        return error("The file is too big (more than 30 MB).")
    name = (f.filename or "").lower()
    try:
        if name.endswith(".pdf") or raw[:5] == b"%PDF-":
            kind, lines = cvmod._lines_pdf(raw)
            if kind == "europass":
                return error("This PDF has no readable text.")
        elif name.endswith((".docx", ".dotx")):
            _fmt, lines = cvmod._lines_docx(raw)
        elif name.endswith(".odt"):
            _fmt, lines = cvmod._lines_odt(raw)
        elif name.endswith((".txt", ".md", ".markdown", ".text")):
            txt = raw.decode("utf-8", "replace")
            if re.search(r"^#{1,4}\s", txt, re.M):     # already Markdown: keep it as it is
                return jsonify(text=txt if txt.lstrip().startswith("# ") else "# Grant proposal\n\n" + txt)
            _fmt, lines = cvmod._lines_text(raw)
        elif name.endswith(".doc"):
            return error("Old Word files (.doc) can't be read: open it in Word and save it as .docx, or as PDF.")
        else:
            return error("PaperShelf can read Word (.docx), PDF, OpenDocument (.odt) and text files.")
    except cvmod.ImportError_ as exc:
        return error(str(exc))
    except Exception:
        app.logger.exception("grant import failed")
        return error("This file could not be read.")
    if not lines:
        return error("No text was found in this file (a scanned PDF has no text to read).")
    text = grants.from_lines(lines, request.form.get("scheme") or "generic")
    r = grants.check(text, request.form.get("scheme") or "generic")
    return jsonify(text=text, found=len([x for x in r["sections"] if x["state"] != "missing"]), total=len(r["sections"]))


@app.delete("/api/shares/<sid>/docs/<did>")
def doc_delete(sid, did):
    """The creator deletes a document for the group; anyone can then remove the leftover copy from their own computer."""
    db = get_db()
    row, st = _load_share(db, sid)
    if not st or did not in (st.get("docs") or {}):
        return error("That document doesn't exist any more.", 404)
    ident = share_identity(db)
    try:
        if sharing.is_gone(st["docs"][did]):
            sharing.purge_doc(st, did)
        else:
            author = _my_author(st, ident)
            if not author:
                return error("You are a reader of this group, so you can't delete its documents.", 403)
            sharing.delete_doc(st, author, did, {ident["user"], ident["local"]} - {""})
    except sharing.ShareError as exc:
        return error(str(exc), 403)
    _doc_saved(db, sid, st)
    return _docs_list(db, sid, st)


@app.get("/api/shares/<sid>/docs/<did>")
def doc_get(sid, did):
    """The document, and only what the caller doesn't have yet: ?have={"alice":12,"bob":3} (operations already known per author)."""
    return _doc_payload(get_db(), sid, did, _doc_have(request.args.get("have")))


@app.post("/api/shares/<sid>/docs/<did>/sync")
def doc_sync(sid, did):
    """While a document is open: what is new in it. The complete copies of the others are fetched in the background from time to time:
    what they write arrives before that (see live.py), and a window is told when there is something to ask for."""
    db = get_db()
    signed = share_identity(db)["can_publish"]
    if time.time() - _DOC_SYNC.get(sid, 0) > (90 if not signed else 30 if _live_all(sid) else 3):      # (without an account GitHub answers only a few times an hour)
        _update_soon(sid, 0.1, reader=True)
    row = db.execute("SELECT last_error FROM shares WHERE id=?", (sid,)).fetchone()
    return _doc_payload(db, sid, did, (request.get_json(silent=True) or {}).get("have"), sync_error=(row["last_error"] if row else "") or None)


_PRES_AT = {}


@app.post("/api/shares/<sid>/docs/<did>/presence")
def doc_presence(sid, did):
    """Where my cursor is, so the others see it and can keep away from the same paragraph (shared only inside the group)."""
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    if _live_all(sid) or time.time() - _PRES_AT.get(sid, 0) < 15:      # (the group's file only for members with an older PaperShelf)
        return jsonify(ok=True)
    _PRES_AT[sid] = time.time()
    sharing.doc_presence(st, _opkey(author, share_identity(db)), did, (request.get_json(silent=True) or {}).get("a"))
    _doc_saved(db, sid, st)
    return jsonify(ok=True)


@app.post("/api/shares/<sid>/docs/<did>/ops")
def doc_ops(sid, did):
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    b = request.get_json(silent=True) or {}
    try:
        ok = _opkey(author, share_identity(db))
        had = len((st["docs"][did].get("ops") or {}).get(ok) or [])
        n = sharing.doc_append(st, ok, did, b.get("from"), b.get("ops"))
    except sharing.ShareError as exc:
        return error(str(exc), 409, n=len((st["docs"][did].get("ops") or {}).get(_opkey(author, share_identity(db)), [])))
    _doc_saved(db, sid, st, {(did, ok): (had, n)})
    return jsonify(ok=True, n=n)


def _doc_cm_call(sid, did, fn):
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    try:
        res = fn(db, st, author, request.get_json(silent=True) or {})
    except sharing.ShareError as exc:
        return error(str(exc))
    if isinstance(res, (Response, tuple)):
        return res
    _doc_saved(db, sid, st)
    return _doc_payload(db, sid, did, {a: 10 ** 9 for a in (st["docs"][did].get("ops") or {})}, st=st)


@app.post("/api/shares/<sid>/docs/<did>/comments")
def doc_comment_add(sid, did):
    def add(db, st, au, b):
        task = bool(b.get("to") or b.get("due"))
        cid = sharing.add_doc_comment(st, au, _display_name(db), did, b.get("body"), b.get("anchor"), b.get("quote"), b.get("rep"),
                                      b.get("parent"), bool(b.get("ins")), b.get("id"), task=task)
        if task:
            sharing.assign_doc_comment(st, au, _display_name(db), did, cid, b.get("to"), b.get("due"))
    return _doc_cm_call(sid, did, add)


@app.post("/api/shares/<sid>/docs/<did>/comments/<cid>/assign")
def doc_comment_assign(sid, did, cid):
    """Give a comment or a marked section to people of the group, with a deadline (empty = take the assignment away)."""
    return _doc_cm_call(sid, did, lambda db, st, au, b: sharing.assign_doc_comment(st, au, _display_name(db), did, cid, b.get("to"), b.get("due")))


@app.put("/api/shares/<sid>/docs/<did>/comments/<cid>")
def doc_comment_edit(sid, did, cid):
    return _doc_cm_call(sid, did, lambda db, st, au, b: sharing.edit_doc_comment(st, au, did, cid, body=b.get("body"), **{k: b[k] for k in ("rep", "anchor", "quote", "ins") if k in b}))


@app.delete("/api/shares/<sid>/docs/<did>/comments/<cid>")
def doc_comment_del(sid, did, cid):
    return _doc_cm_call(sid, did, lambda db, st, au, b: sharing.edit_doc_comment(st, au, did, cid, delete=True))


@app.post("/api/shares/<sid>/docs/<did>/comments/<cid>/resolve")
def doc_comment_resolve(sid, did, cid):
    return _doc_cm_call(sid, did, lambda db, st, au, b: sharing.resolve_doc_comment(st, au, _display_name(db), did, cid, b.get("state")))


@app.post("/api/shares/<sid>/docs/<did>/refs")
def doc_refs(sid, did):
    """Papers that fit the text right before the cursor: the group's papers first, then others of your own library (to add to the group).
    Words are matched on this computer; nothing leaves it."""
    db = get_db()
    row, st = _load_share(db, sid)
    if not st or did not in (st.get("docs") or {}):
        return error("That document doesn't exist any more.", 404)
    b = request.get_json(silent=True) or {}
    before, after, picked = str(b.get("before") or "")[-6000:], str(b.get("after") or "")[:1000], str(b.get("selected") or "")[:3000]
    query = str(b.get("query") or "")[:60]
    items = _doc_items(st)
    lab = docexport.labels(items)
    local = [dict(r) for r in db.execute("SELECT id, title, doi, abstract, keywords, authors, year FROM papers")]
    by_doi = {(r["doi"] or "").lower(): r for r in local if r["doi"]}
    by_title = {re.sub(r"\W+", " ", (r["title"] or "").lower()).strip(): r for r in local}
    grp_ids, cands = set(), []
    for k, e in items.items():
        m = e.get("meta") or {}
        r = by_doi.get((m.get("doi") or "").lower()) or by_title.get(re.sub(r"\W+", " ", (m.get("title") or "").lower()).strip())
        if r:
            grp_ids.add(r["id"])
        kw = ""
        try:
            kw = " ".join(json.loads(r["keywords"] or "[]")) if r else ""
        except ValueError:
            pass
        cands.append({"id": k, "label": lab[k], "title": m.get("title") or "", "abs": (r["abstract"] or "")[:1500] if r else "", "kw": kw,
                      "cite": docexport.short_cite(m)})
    for r in db.execute("SELECT paper_id FROM paper_shares WHERE share_id=?", (sid,)):
        grp_ids.add(r[0])
    mine = {c["id"]: c for c in cands}
    libc = []
    for r in local:
        if r["id"] in grp_ids:
            continue
        try:
            au = json.loads(r["authors"] or "[]")
            kw = " ".join(json.loads(r["keywords"] or "[]"))
        except ValueError:
            au, kw = [], ""
        libc.append({"id": r["id"], "label": "", "title": r["title"] or "", "abs": (r["abstract"] or "")[:1500], "kw": kw,
                     "cite": docexport.short_cite({"authors": au, "year": r["year"]})})
    lib_by = {c["id"]: c for c in libc}
    # ranked together, so that a word is as rare as it is in all your papers and the two lists can be compared
    ranked, about, scope = refsuggest.fit(before, after, picked, [{**c, "id": ("g", c["id"])} for c in cands] + [{**c, "id": ("l", c["id"])} for c in libc], query)
    group = [{**{k: mine[x["id"][1]][k] for k in ("label", "cite", "title")}, "score": x["score"], "why": x["why"]} for x in ranked if x["id"][0] == "g"][:6]
    library = [{"id": x["id"][1], "cite": lib_by[x["id"][1]]["cite"], "title": lib_by[x["id"][1]]["title"], "score": x["score"], "why": x["why"]}
               for x in ranked if x["id"][0] == "l"][:4]
    return jsonify(group=group, library=library, about=about, scope=scope)


@app.get("/api/ref-styles")
def ref_styles():
    """The reference styles, and – for a few typed letters of a journal's name – the style that journal asks for."""
    q = (request.args.get("journal") or "").strip()[:120]
    return jsonify(styles=citations.style_list(), journals=citations.journal_suggestions(q) if q else [],
                   guess=citations.style_for_journal(q) if q else "")


@app.post("/api/shares/<sid>/docs/<did>/refs/online")
def doc_refs_online(sid, did):
    """Suggestions for what a reference lacks, from Crossref (by DOI, or by an exact title match). Only on request; sends the DOI or the title, nothing else."""
    db = get_db()
    row, st = _load_share(db, sid)
    if not st or did not in (st.get("docs") or {}):
        return error("That document doesn't exist any more.", 404)
    items = _doc_items(st)
    rs = (st["docs"][did].get("rs") or {}).get("v") or ""
    out, tried, net = {}, 0, 0
    for key in [k for k in ((request.get_json(silent=True) or {}).get("keys") or []) if k in items][:15]:
        meta = items[key].get("meta") or {}
        miss = [i["f"] for i in citations.check_meta(meta, rs) if i["f"] in citations.FILLABLE]
        if not miss:
            continue
        tried += 1
        try:
            if meta.get("doi"):
                cand = metadata.from_doi(meta["doi"], get_settings(db).get("email", ""))
            else:
                q = (meta.get("title") or "") + " " + " ".join(str((a or {}).get("family") if isinstance(a, dict) else a) for a in (meta.get("authors") or [])[:2])
                cand = metadata.search_crossref(q, get_settings(db).get("email", ""), strict=True)
                if metadata._norm(cand.get("title") or "") != metadata._norm(meta.get("title") or ""):
                    continue        # not the same paper: better no suggestion than a wrong one
        except metadata.NetworkError:
            net += 1
            continue
        except metadata.MetadataError:
            continue
        sug = {f: str(cand.get(f)) for f in miss if cand.get(f) not in (None, "", 0)}
        if "doi" in sug or sug:
            out[key] = sug
    note = "Could not reach Crossref: check your internet connection." if tried and net == tried else ""
    return jsonify(suggestions=out, checked=tried, error=note)


@app.post("/api/shares/<sid>/docs/<did>/refs/paper")
def doc_refs_paper(sid, did):
    """The paper of your library behind a reference, to edit it there: from then on its corrections reach this document. A reference that
    someone else cited may not be in your library ({"id": None}); with "add" it is put there."""
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    b = request.get_json(silent=True) or {}
    key = str(b.get("key") or "")
    e = _doc_items(st).get(key)
    if not e:
        return error("That reference is not in this document any more.", 404)
    r = db.execute("SELECT paper_id FROM paper_shares WHERE share_id=? AND item_key=?", (sid, key)).fetchone()
    pid = r["paper_id"] if r else _find_local(_local_index(db), e.get("meta") or {})
    if pid is None and b.get("add"):
        meta = metadata.empty_meta()
        meta.update({k: v for k, v in (e.get("meta") or {}).items() if v not in (None, "")})
        if meta.get("doi") and not meta.get("url"):
            meta["url"] = f"https://doi.org/{meta['doi']}"
        pid, _ = insert_paper(db, meta)
    if pid is not None and not r:
        db.execute("INSERT OR IGNORE INTO paper_shares VALUES (?, ?, ?)", (pid, sid, key))
    db.commit()
    return jsonify(id=pid)


@app.post("/api/shares/<sid>/docs/<did>/refs/fill")
def doc_refs_fill(sid, did):
    """Fill in what a reference lacks. The paper of your library is corrected (and the group's copy follows); a paper that only
    the group has is corrected in the group's copy."""
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    b = request.get_json(silent=True) or {}
    key = b.get("key")
    e = (st.get("items") or {}).get(key)
    if not e or not sharing.present(e):
        return error("That reference is not in the group any more.", 404)
    f = {k: str(v).strip() for k, v in (b.get("fields") or {}).items() if k in citations.FILLABLE and str(v or "").strip()}
    if not f:
        return error("Nothing to save.")
    if "year" in f and not re.fullmatch(r"(1[5-9]|20)\d\d", f["year"]):
        return error("The year should have four digits, like 2019.")
    r = db.execute("SELECT paper_id FROM paper_shares WHERE share_id=? AND item_key=?", (sid, key)).fetchone()
    if r:
        apply_changes(db, r["paper_id"], f)
        db.commit()
        _resync_shared_meta(db, [r["paper_id"]])
    else:
        meta = dict(e.get("meta") or {})
        meta.update({k: (int(v) if k == "year" else v) for k, v in f.items()})
        new = sharing.item_key(sharing.clean_meta(meta))
        before = docexport.labels(_doc_items(st))
        if new != key:
            sharing.remove_item(st, author, key)
        sharing.add_item(st, author, meta)
        _follow_labels(st, author, share_identity(db), before, {key: new})
        _doc_saved(db, sid, st)
    return _doc_payload(db, sid, did, {a: 10 ** 9 for a in ((_load_share(db, sid)[1] or {}).get("docs", {}).get(did, {}).get("ops") or {})})


@app.post("/api/shares/<sid>/docs/<did>/find")
def doc_find(sid, did):
    """The Cite search box: papers of the group and of your own library whose title, authors, year, DOI or keywords contain every typed word."""
    db = get_db()
    row, st = _load_share(db, sid)
    if not st or did not in (st.get("docs") or {}):
        return error("That document doesn't exist any more.", 404)
    def norm(t):
        t = unicodedata.normalize("NFKD", str(t or "")).encode("ascii", "ignore").decode().lower()
        return re.sub(r"[^a-z0-9]+", " ", t).strip()
    words = norm(str((request.get_json(silent=True) or {}).get("query") or "")[:80]).split()
    if not words:
        return jsonify(group=[], library=[])

    def score(authors, title, year, doi, kw=""):
        """0 = does not match. Every typed word must be found; a word at the start of an author name counts most, then
        elsewhere in the authors, then in the title, then in year, DOI and keywords."""
        au = [norm(x.get("name") or f"{x.get('family') or ''} {x.get('given') or ''}") if isinstance(x, dict) else norm(x) for x in authors or []]
        au_t = [t for x in au for t in x.split()]
        ti, ex = norm(title), " ".join([norm(year), norm(doi), norm(kw)])
        ti_t = ti.split()
        total = 0
        for w in words:
            if w in au_t:
                total += 100            # the exact surname or first name
            elif any(t.startswith(w) for t in au_t):
                total += 80
            elif any(w in x for x in au):
                total += 55
            elif w in ti_t:
                total += 30
            elif any(t.startswith(w) for t in ti_t):
                total += 22
            elif w in ti:
                total += 12
            elif w in ex:
                total += 10
            else:
                return 0
        if au and words[0] in (au[0].split() or [""]) :
            total += 15                  # the first author
        return total
    items = _doc_items(st)
    lab = docexport.labels(items)
    local = [dict(r) for r in db.execute("SELECT id, title, doi, keywords, authors, year FROM papers")]
    group, grp_ids, grp_titles, grp_dois = [], set(), set(), set()
    for k, e in items.items():
        m = e.get("meta") or {}
        cite = docexport.short_cite(m)
        grp_titles.add(re.sub(r"\W+", " ", (m.get("title") or "").lower()).strip())
        if m.get("doi"):
            grp_dois.add(m["doi"].lower())
        sc = score(m.get("authors"), m.get("title"), m.get("year"), m.get("doi"), lab[k] + " " + cite)
        if sc:
            group.append((sc, str(m.get("year") or ""), {"label": lab[k], "cite": cite, "title": m.get("title") or ""}))
    for r in db.execute("SELECT paper_id FROM paper_shares WHERE share_id=?", (sid,)):
        grp_ids.add(r[0])
    library = []
    for r in local:
        if r["id"] in grp_ids or (r["doi"] or "").lower() in grp_dois or re.sub(r"\W+", " ", (r["title"] or "").lower()).strip() in grp_titles:
            continue
        try:
            au = json.loads(r["authors"] or "[]")
            kw = " ".join(json.loads(r["keywords"] or "[]"))
        except ValueError:
            au, kw = [], ""
        sc = score(au, r["title"], r["year"], r["doi"], kw)
        if sc:
            library.append((sc, str(r["year"] or ""), {"id": r["id"], "cite": docexport.short_cite({"authors": au, "year": r["year"]}), "title": r["title"] or ""}))
    best = lambda L, n: [x[2] for x in sorted(L, key=lambda x: (-x[0], -int(x[1]) if x[1].isdigit() else 0))][:n]
    return jsonify(group=best(group, 30), library=best(library, 60))


@app.post("/api/shares/<sid>/docs/<did>/images")
def doc_image_add(sid, did):
    """A picture (already shrunk by the browser) for the document; the body is the image itself."""
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    raw = request.get_data(cache=False) if (request.content_length or 0) <= 400_000 else b""
    if not raw:
        return error("The picture is empty or too big.", 413)
    try:
        iid = sharing.add_doc_image(st, author, did, raw, request.args.get("name", ""))
    except sharing.ShareError as e:
        return error(str(e), 400)
    _doc_saved(db, sid, st)
    return _doc_payload(db, sid, did, {a: 10 ** 9 for a in (st["docs"][did].get("ops") or {})}, st=st, image=iid)


@app.delete("/api/shares/<sid>/docs/<did>/images/<iid>")
def doc_image_del(sid, did, iid):
    db = get_db()
    st, author, err = _doc_write(db, sid, did)
    if err:
        return err
    try:
        sharing.del_doc_image(st, author, did, iid)
    except sharing.ShareError as e:
        return error(str(e), 403)
    _doc_saved(db, sid, st)
    _forget_original(db, iid)
    return _doc_payload(db, sid, did, {a: 10 ** 9 for a in (st["docs"][did].get("ops") or {})}, st=st)


def _original(iid) -> Path:
    """The file a picture was made from, as the person added it. It stays on this computer: the group gets only the smaller copy inside the document."""
    return ORIGINALS / iid


def _forget_original(db, iid):
    """The picture was deleted: its original too, unless another document still has it."""
    f = _original(iid)
    if not re.fullmatch(r"[0-9a-f]{16}", iid) or not f.exists():
        return
    for row in db.execute("SELECT state FROM shares WHERE instr(state, ?)", (iid,)):
        if any(iid in sharing.live_images(d) for d in (json.loads(row["state"]).get("docs") or {}).values()):
            return
    f.unlink(missing_ok=True)


@app.post("/api/shares/<sid>/docs/<did>/images/<iid>/original")
def doc_original_add(sid, did, iid):
    _row, st = _load_share(get_db(), sid)
    if not st or not (st.get("docs") or {}).get(did) or not sharing.doc_image(st, did, iid):
        return error("Picture not found.", 404)
    raw = request.get_data(cache=False) if (request.content_length or 0) <= 80_000_000 else b""
    if not raw or not sharing.img_mime(raw):
        return error("The picture is empty or too big.", 413)
    ORIGINALS.mkdir(parents=True, exist_ok=True)
    tmp = ORIGINALS / f"{iid}.{secrets.token_hex(4)}.tmp"
    tmp.write_bytes(raw)
    tmp.replace(_original(iid))
    return jsonify(ok=True)


@app.get("/api/shares/<sid>/docs/<did>/images/<iid>/original")
def doc_original_get(sid, did, iid):
    """The original when this computer has it, or the copy inside the document. X-Original says which."""
    _row, st = _load_share(get_db(), sid)
    got = sharing.doc_image(st, did, iid) if st and (st.get("docs") or {}).get(did) else None
    if not got:
        return error("Picture not found.", 404)
    f = _original(iid)
    raw = f.read_bytes() if f.is_file() else b""
    mime = sharing.img_mime(raw) if raw else None
    return Response(raw if mime else got[1], mimetype=mime or got[0], headers={"Cache-Control": "no-store", "X-Original": "1" if mime else "0", "X-Content-Type-Options": "nosniff",
                                                                               "Content-Security-Policy": "default-src 'none'; sandbox"})


@app.get("/api/shares/<sid>/docs/<did>/images/<iid>")
def doc_image_get(sid, did, iid):
    db = get_db()
    row, st = _load_share(db, sid)
    got = sharing.doc_image(st, did, iid) if st and (st.get("docs") or {}).get(did) else None
    if not got:
        return error("Picture not found.", 404)
    return Response(got[1], mimetype=got[0], headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff",
                                                      "Content-Security-Policy": "default-src 'none'; sandbox"})


@app.post("/api/shares/<sid>/docs/<did>/snaps")
def doc_snap(sid, did):
    return _doc_cm_call(sid, did, lambda db, st, au, b: sharing.add_snap(st, au, _display_name(db), did, b.get("label")))


@app.post("/api/shares/<sid>/docs/<did>/pdf")
def doc_pdf(sid, did):
    """The PDF of a document, from the page that Preview shows (docs.js: pdfHtml), made by the browser of this computer. Its links and the page numbers of its contents work."""
    row, st = _load_share(get_db(), sid)
    if not ((st or {}).get("docs") or {}).get(did):
        return error("That document doesn't exist any more.", 404)
    files = [f for f in (request.get_json(silent=True) or {}).get("files") or [] if isinstance(f, dict)][:200]
    if not files or not all(str(f.get("html") or "").startswith("<!doctype html>") for f in files):
        return error("There is nothing to print.", 400)
    try:
        raws = doclinks.pdfs([(f["html"], [(_int(r[0]) or 0, r[1] if r[1] in ("i", "I") else "1", _int(r[2]) or 0, str(r[3])) for r in f.get("runs") or [[0, "1", 0, ""]] if isinstance(r, list) and len(r) == 4]) for f in files])
    except cvmod.PdfError as exc:
        return error(str(exc), 409, fallback=True)
    if len(raws) == 1:
        return Response(raws[0], mimetype="application/pdf")
    import zipfile
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for n, (f, raw) in enumerate(zip(files, raws), 1):
            name = re.sub(r"[^\w.-]+", "_", str(f.get("name") or "")).strip("_")[:120] or "document"
            z.writestr(f"{name}.pdf" if len({str(x.get('name')) for x in files}) == len(files) else f"{n}_{name}.pdf", raw)
    return Response(buf.getvalue(), mimetype="application/zip")


def _doc_package(d, st, title, fname, items, upto):
    """A zip for reference managers and Pandoc: the text with [@keys], the references as BibTeX, RIS and CSL-JSON (the same keys everywhere)."""
    import io, zipfile
    text = docexport.tabs_text(sharing.doc_text(d, upto if upto else None), heads=request.args.get("tabhead") == "1")
    lab = docexport.labels(items)
    keys = [k for k in dict.fromkeys(m for g in re.findall(r"@([A-Za-z0-9]+)", text) for m in [g]) if k in {v for v in lab.values()}]
    inv = {v: k for k, v in lab.items()}
    papers = []
    for lbl in keys:
        meta = items[inv[lbl]].get("meta") or {}
        papers.append({**citations.paper_of_meta(meta), "id": lbl, "uid": lbl})
    bib = []
    for p in papers:
        e = citations.bibtex_entry(p, set())
        bib.append(re.sub(r"^(@\w+\{)[^,]+,", lambda m: m.group(1) + p["id"] + ",", e.strip(), count=1))
    readme = ("This folder was exported from PaperShelf.\n\n"
              "document.md   the text; citations are [@Key] (Pandoc style: pandoc document.md --citeproc --bibliography=references.bib -o document.docx)\n"
              "references.bib / references.ris / references.json   the cited references (import them into Zotero, Mendeley or EndNote);\n"
              "                the keys in the .bib and .json are the same as in the text.\n")
    refs_here = lambda t: docexport.REFS_RE.sub("", docexport.REFS_RE.sub("::: {#refs}\n:::", t, count=1))          # Pandoc writes the bibliography there
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("document.md", f"# {title}\n\n{refs_here(docexport.WIDTH_RE.sub(lambda m: m.group(1) + '{width=' + m.group(2) + '%}', docexport.layout_md(doclinks.markdown(text, title=False)))).strip()}\n")
        z.writestr("references.bib", "\n\n".join(bib) + "\n")
        z.writestr("references.ris", citations.ris(papers))
        z.writestr("references.json", citations.csl_json(papers))
        z.writestr("README.txt", readme)
    return Response(buf.getvalue(), mimetype="application/zip", headers={"Content-Disposition": f'attachment; filename="{fname}-references.zip"'})


def _doc_review(d, names, items, style, mode=None):
    """What the window asked for (docs.js: revQuery): None = the text as it is, without comments."""
    a = request.args
    mode = mode or (a.get("rev") if a.get("rev") in ("clean", "track", "color") else "as")
    if a.get("format") in ("txt", "md") and mode == "color":          # there are no colors there
        mode = "track"
    if mode == "as" and a.get("cm") != "1":
        return None
    r = review.prepare(d, names, items, style, mode, _int(a.get("since")), a.get("cm") == "1" and not (mode == "clean" and a.get("both") == "1"))
    return {**r, "mode": mode, "date": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}


@app.get("/api/shares/<sid>/docs/<did>/review")
def doc_review(sid, did):
    """The text to print for a review (docs.js: pdfHtml), and the text of the clean copy of a tab."""
    db = get_db()
    _row, st = _load_share(db, sid)
    d = ((st or {}).get("docs") or {}).get(did)
    if not d:
        return error("That document doesn't exist any more.", 404)
    rs = (d.get("rs") or {}).get("v") or ""
    r = _doc_review(d, _doc_names(db, st, share_identity(db))[0], _doc_items(st), rs if rs in citations.STYLES else "") or {"text": sharing.doc_text(d), "comments": [], "mode": "as"}
    return jsonify(text=r["text"], mode=r["mode"], comments=[{**c, "words": review.words(c)} for c in r["comments"]])


@app.route("/api/shares/<sid>/docs/<did>/export", methods=["GET", "POST"])          # POST: with the formulas as MathML, for Word
def doc_export(sid, did):
    """The document as Markdown, plain text or Word, with the citations written out and a list of references."""
    db = get_db()
    row, st = _load_share(db, sid)
    d = ((st or {}).get("docs") or {}).get(did)
    if not d:
        return error("That document doesn't exist any more.", 404)
    fmt = request.args.get("format", "md")
    upto = _int(request.args.get("upto"))
    names, _ = _doc_names(db, st, share_identity(db))
    title = d["title"]["v"]
    items_ = _doc_items(st)
    plain_head = fmt == "docx" and request.args.get("grantfmt") == "1"     # a grant proposal in the funder's format: no byline, it takes room
    tab = request.args.get("tab")
    lay = (d.get("lay") or {}).get("v") or {}
    full = sharing.doc_text(d, upto if upto else None)
    names_ = [n for n, _b in docexport.split_tabs(full)]
    images = {k: (i["mime"], base64.b64decode(i["b64"])) for k, i in sharing.live_images(d).items()}
    rs = (lambda v: v if v in citations.STYLES else "")((d.get("rs") or {}).get("v") or "")
    revs = [None] if upto else [_doc_review(d, names, items_, rs)]          # saved for review: with the comments, with the changes marked; `both`: also the clean text
    if revs[0]:
        full = revs[0]["text"]
        if revs[0]["mode"] in ("track", "color") and request.args.get("both") == "1" and fmt == "docx":
            revs.append(_doc_review(d, names, items_, rs, "clean"))
    # which tabs go in which file (Word): the choice of the window, or everything in one
    plan = [f for f in docexport.export_plan(request.args.get("files")) if any(k < len(names_) for k in f["tabs"])] if fmt == "docx" else []
    plan = plan or [{"tabs": _int(tab) if tab not in (None, "") else None, "restart": range(1, len(names_)) if fmt == "docx" and lay.get("ptab") else (), "start": 1}]

    def made(f, full=full):
        word = {} if fmt == "docx" else None
        text = docexport.tabs_text(full, only=f["tabs"], heads=request.args.get("tabhead") == "1", breaks=fmt == "docx" and request.args.get("tabbreak") != "0", restart=f["restart"])
        return word, docexport.markdown(title, text, items_,
                                        "" if plain_head else ", ".join(names.get(a, a) for a in sharing.doc_stats(d)["authors"]), "" if plain_head else date.today().isoformat(),
                                        images=images, inline_images=fmt == "md",
                                        style=rs, word=word)
    md = made(plan[0])[1] if fmt not in ("docx", "package") else ""
    fname = re.sub(r"[^\w.-]+", "_", title).strip("_")[:60] or "document"
    if fmt == "package":
        return _doc_package(d, st, title, fname, items_, upto)
    if fmt == "docx":
        opts = {"cites": request.args.get("cites") if request.args.get("cites") in ("link", "zotero", "text") else "link", "pages": request.args.get("pages") == "1",
                "lines": request.args.get("lines") == "1", "double": request.args.get("double") == "1",
                "lay": lay, "math": ((request.get_json(silent=True) or {}).get("math") or {}) if request.method == "POST" else {}}
        ixp = (request.args.get("ixp") or "").split(";")          # the page numbers of the lists, file by file
        g = (((d.get("sub") or {}).get("v") or {}).get("grant") or {})
        if request.args.get("grantfmt") == "1" and g.get("scheme"):
            import grants
            opts["fmt"] = grants.get(g["scheme"])["format"]
        files = []
        names2 = []
        for rev, (n, f) in ((r, x) for r in revs for x in enumerate(plan)):
            word, md = made(f, rev["text"] if rev else full)
            if rev:
                opts["review"] = {**rev, "comments": [c for c in rev["comments"] if f["tabs"] is None or c["tab"] in f["tabs"]]}
                names2.append("_clean" if rev["mode"] == "clean" else {"track": "_tracked", "color": "_changes-in-color"}.get(rev["mode"], ""))
            opts["ixpages"] = {k: v for k, _c, v in (x.rpartition(":") for x in (ixp[n] if n < len(ixp) else "").split(",")) if k and re.fullmatch(r"[1-9]\d{0,5}|[ivxlcdm]{1,20}|[IVXLCDM]{1,20}", v)}
            # numbers that go on from file to file: Word doesn't know the total
            files.append(docexport.docx_bytes(md, title, images, word, {**opts, "start": f["start"], "pn": f.get("pn") or "1", "lay": {**lay, "ptot": bool(lay.get("ptot")) and request.args.get("nototal") != "1"}}))
        names2 = names2 or [""] * len(files)
        if len(files) == 1:
            return Response(files[0], mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                            headers={"Content-Disposition": f'attachment; filename="{fname}{names2[0]}.docx"'})
        import zipfile
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
            for k2, (f, raw) in enumerate(zip(plan * len(revs), files)):
                part = re.sub(r"[^\w.-]+", "_", "_".join(names_[k] or "Main" for k in f["tabs"] or [] if k < len(names_))).strip("_")[:60]
                z.writestr(f"{fname}{f'_{k2 % len(plan) + 1}_{part}' if len(plan) > 1 else ''}{names2[k2]}.docx", raw)
        return Response(buf.getvalue(), mimetype="application/zip", headers={"Content-Disposition": f'attachment; filename="{fname}.zip"'})
    if revs[0] and fmt in ("txt", "md"):
        md = review.written(docexport.plain(md) if fmt == "txt" else md, revs[0]["comments"], fmt)
        fname += {"clean": "_clean", "track": "_tracked", "color": "_tracked"}.get(revs[0]["mode"], "")
    if fmt == "txt":
        return Response(md if revs[0] else docexport.plain(md), mimetype="text/plain; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{fname}.txt"'})
    if fmt == "json":
        return jsonify(markdown=md, title=title)
    return Response(md, mimetype="text/markdown; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{fname}.md"'})


@app.get("/api/shares/<sid>/lab/export")
def lab_export(sid):
    """The lab as a Markdown report (for a meeting, a lab notebook or the minutes)."""
    db = get_db()
    resp = _lab_payload(db, sid)
    if resp.status_code != 200:
        return resp
    d = resp.get_json()
    L = [f"# {d['group']['name']} – lab", "", f"_Exported from PaperShelf on {date.today().isoformat()}_", ""]
    dec = [p for p in d["posts"] if p["kind"] == "decision"]
    if dec:
        L += ["## Decisions", ""] + [f"- **{p['title'] or 'Decision'}** ({p['name']}, {p['created'][:10]}){(': ' + ' '.join(p['body'].split())[:300]) if p['body'] else ''}" for p in dec] + [""]
    old_plans = [pl for pl in d["plans"] if pl["arch"]]
    old_tasks = [t for t in d["tasks"] if t["archived"]]
    d["plans"] = [pl for pl in d["plans"] if not pl["arch"]]
    d["tasks"] = [t for t in d["tasks"] if not t["archived"]]
    if d["plans"] or d["tasks"]:
        L += ["## Plans and tasks", ""]
        for pl in d["plans"] + [{"id": "", "name": "Other tasks"}]:
            ts = [t for t in d["tasks"] if (t.get("plan") or "") == pl["id"]]
            if not ts and not pl["id"]:
                continue
            L += [f"### {pl['name']}" + (f" – due {pl['due']}" if pl.get("due") else "") +
                  (" – responsible: " + ", ".join(x["name"] for x in pl.get("people") or []) if pl.get("people") else ""), ""]
            if pl.get("goal"):
                L += [pl["goal"], ""]
            for r in pl.get("remarks") or []:
                L += [f"> **{r['name']}** ({r['created'][:10]}): " + r["body"].replace("\n", "\n> "), ""]
            for t in ts:
                box = "x" if t["status"] == "done" else " "
                extra = ", ".join(x for x in ((t["assignee_name"] and "👤 " + t["assignee_name"]), (t.get("due") and "📅 " + t["due"]),
                                              ("doing" if t["status"] == "doing" else ""), (t["prio"] == "high" and "❗ high")) if x)
                L.append(f"- [{box}] {t['title']}" + (f" ({extra})" if extra else ""))
                for c in t.get("checklist") or []:
                    L.append(f"    - [{'x' if c['done'] else ' '}] {c['text']}")
                for r in t.get("remarks") or []:
                    L.append(f"    - 💬 **{r['name']}** ({r['created'][:10]}): " + " ".join(r["body"].split()))
            L.append("")
    posts = [p for p in d["posts"] if p["kind"] != "decision"]
    if old_plans or old_tasks:
        L += ["## Archive", ""]
        for pl in old_plans:
            ts = [t for t in old_tasks if (t.get("plan") or "") == pl["id"]]
            L.append(f"- **{pl['name']}** (plan, {sum(1 for t in ts if t['status'] == 'done')} of {len(ts)} tasks done)")
            L += [f"    - [{'x' if t['status'] == 'done' else ' '}] {t['title']}" for t in ts]
        ids = {pl["id"] for pl in old_plans}
        L += [f"- [{'x' if t['status'] == 'done' else ' '}] {t['title']}" for t in old_tasks if (t.get("plan") or "") not in ids] + [""]
    if posts:
        L += ["## Ideas and discussion", ""]
        for p in posts:
            L += [f"### {d['kinds'].get(p['kind'], 'Post')}: {p['title'] or '(untitled)'}", "",
                  f"_{p['name']}, {p['created'][:10]}" + (" → " + ", ".join(x["name"] for x in p["to"]) if p["to"] else "") + (f" · 👍 {len(p['votes'])}" if p["votes"] else "") + (" · #" + " #".join(p["tags"]) if p["tags"] else "") + "_", ""]
            if p["body"]:
                L += [p["body"], ""]
            for pp in p["papers"]:
                L.append(f"- 📄 {pp['title']}")
            if p["papers"]:
                L.append("")
            for c in p["comments"]:
                L += [f"> **{c['name']}** ({c['created'][:10]}): " + c["body"].replace("\n", "\n> "), ""]
    name = re.sub(r"[^\w\- ]+", "", d["group"]["name"]).strip().replace(" ", "_") or "group"
    return Response("\n".join(L), mimetype="text/markdown",
                    headers={"Content-Disposition": f'attachment; filename="{name}_lab.md"'})


# --------------------------------------------------------------------------- group activity (the 🔔)
# What the other members did since the last update: a note, an entry in the group table, a paper added.
# Kept only on this computer.
def record_activity(db, sid, before, after, me: set) -> int:
    names = sharing.profiles(after)
    cols = {c["id"]: c["name"] for c in sharing.table_cols(after)}
    rows = []
    for key, e in ({} if after.get("kind") == "doc" else after.get("items") or {}).items():      # the citations of a document are not news
        b = (before.get("items") or {}).get(key) or {}
        title = ((e.get("meta") or {}).get("title") or "Untitled")[:300]
        if sharing.present(e) and not sharing.present(b) and (e.get("add") or ["", ""])[1] not in me:
            who = e["add"][1]
            rows.append((f"{sid}:paper:{key}:{e['add'][0]}", "paper", who, names.get(who) or who, key, title, "", ""))
        for nid, n in (e.get("notes") or {}).items():
            if nid not in (b.get("notes") or {}) and not n.get("del") and n.get("by") not in me:
                rows.append((f"{sid}:note:{nid}", "note", n["by"], n.get("name") or names.get(n["by"]) or n["by"], key, title, "", n.get("body") or ""))
        for cid, cell in (e.get("cells") or {}).items():
            old = ((b.get("cells") or {}).get(cid)) or {}
            for eid, n in cell.items():
                if eid not in old and not n.get("del") and n.get("by") not in me and cid in cols:
                    rows.append((f"{sid}:entry:{eid}", "entry", n["by"], n.get("name") or names.get(n["by"]) or n["by"], key, title, cols[cid], n.get("body") or ""))
    lab_b, lab_a = before.get("lab") or {}, after.get("lab") or {}
    ptitle = lambda pid: (((lab_a.get("posts") or {}).get(pid) or {}).get("title") or "a post")[:300]
    for oid, n in (lab_a.get("posts") or {}).items():
        if oid not in (lab_b.get("posts") or {}) and not n.get("del") and n.get("by") not in me and not (set(n.get("to") or []) & me):
            rows.append((f"{sid}:post:{oid}", "post", n["by"], n.get("name") or names.get(n["by"]) or n["by"], oid,
                         n.get("title") or "", n.get("kind") or "idea", n.get("body") or ""))
    for oid, n in (lab_a.get("comments") or {}).items():
        if oid not in (lab_b.get("comments") or {}) and not n.get("del") and n.get("by") not in me and not (set(n.get("to") or []) & me):
            rows.append((f"{sid}:comment:{oid}", "comment", n["by"], n.get("name") or names.get(n["by"]) or n["by"], n.get("post") or "",
                         ptitle(n.get("post")), "", n.get("body") or ""))
    for oid, o in (lab_a.get("tasks") or {}).items():
        fa_, fb_ = o.get("f") or {}, (((lab_b.get("tasks") or {}).get(oid) or {}).get("f") or {})
        now_ = set(sharing.task_people(sharing.obj_fields(o)))
        was = set(sharing.task_people(sharing.obj_fields({"f": fb_})))
        stp = (fa_.get("assignees") or fa_.get("assignee") or {}).get("s")
        if (now_ & me) and not (was & me) and stp and stp[1] not in me and not (fa_.get("del") or {}).get("v"):
            by = stp[1]
            rows.append((f"{sid}:task:{oid}:{stp[0]}", "task", by, names.get(by) or by, oid,
                         (fa_.get("title") or {}).get("v") or "a task", "", (fa_.get("notes") or {}).get("v") or ""))
    for oid, n in (lab_a.get("remarks") or {}).items():   # a note on a task or a plan
        if oid in (lab_b.get("remarks") or {}) or n.get("del") or n.get("by") in me:
            continue
        coll = "tasks" if n.get("on") == "task" else "plans"
        f = sharing.obj_fields((lab_a.get(coll) or {}).get(n.get("ref")) or {})
        if not f or f.get("del"):
            continue
        mine = bool(me & (set(sharing.task_people(f)) if coll == "tasks" else set(f.get("owners") or []))) or bool(me & set(n.get("to") or []))
        rows.append((f"{sid}:remark:{oid}", "tnote_me" if mine else "tnote", n["by"], n.get("name") or names.get(n["by"]) or n["by"], n.get("ref") or "",
                     (f.get("title") if coll == "tasks" else f.get("name")) or ("a task" if coll == "tasks" else "a plan"), n.get("on"), n.get("body") or ""))
    for oid, o in (lab_a.get("plans") or {}).items():     # you were made responsible for a plan
        fa_, fb_ = o.get("f") or {}, (((lab_b.get("plans") or {}).get(oid) or {}).get("f") or {})
        now_, was = set((fa_.get("owners") or {}).get("v") or []), set((fb_.get("owners") or {}).get("v") or [])
        stp = (fa_.get("owners") or {}).get("s")
        if (now_ & me) and not (was & me) and stp and stp[1] not in me and not (fa_.get("del") or {}).get("v"):
            rows.append((f"{sid}:plan:{oid}:{stp[0]}", "plan", stp[1], names.get(stp[1]) or stp[1], oid,
                         (fa_.get("name") or {}).get("v") or "a plan", "", (fa_.get("goal") or {}).get("v") or ""))
    for coll in ("posts", "comments"):     # addressed to you: a post or a comment "for" you
        for oid, n in (lab_a.get(coll) or {}).items():
            old = (lab_b.get(coll) or {}).get(oid) or {}
            if n.get("del") or n.get("by") in me or not (set(n.get("to") or []) & me) or (set(old.get("to") or []) & me):
                continue
            post = oid if coll == "posts" else n.get("post") or ""
            rows.append((f"{sid}:mention:{oid}:{(n.get('s') or [0])[0]}", "mention", n["by"], n.get("name") or names.get(n["by"]) or n["by"], post,
                         ptitle(post), coll, n.get("body") or ""))
    n = 0
    for ref, kind, who, name, key, title, col, body in rows:
        excerpt = " ".join(re.sub(r"[*_`#>\[\]]+", "", body).split())[:160]
        n += db.execute("INSERT OR IGNORE INTO activity (ref, share_id, kind, who, name, item_key, title, col, excerpt, at) VALUES (?,?,?,?,?,?,?,?,?,?)",
                        (ref, sid, kind, who, str(name)[:60], key, title, col[:60], excerpt, now())).rowcount
    if n:
        db.execute("DELETE FROM activity WHERE id NOT IN (SELECT id FROM activity ORDER BY id DESC LIMIT 300)")
    return n


@app.get("/api/activity")
def activity_list():
    db = get_db()
    names = {}
    for r in db.execute("SELECT id, state FROM shares"):
        names[r["id"]] = ((insights.json_or(r["state"], {}).get("name") or {}).get("v") or "a group")
    pids = {(r["share_id"], r["item_key"]): r["paper_id"] for r in db.execute("SELECT share_id, item_key, paper_id FROM paper_shares")}
    items = [{**dict(r), "share_name": names.get(r["share_id"], ""), "paper_id": pids.get((r["share_id"], r["item_key"])),
              "seen": bool(r["seen"])}
             for r in db.execute("SELECT * FROM activity ORDER BY id DESC LIMIT 100") if r["share_id"] in names]
    return jsonify(items=items, unseen=sum(1 for x in items if not x["seen"]))


@app.post("/api/activity/seen")
def activity_seen():
    db = get_db()
    db.execute("UPDATE activity SET seen=1 WHERE seen=0")
    db.commit()
    return jsonify(ok=True)


@app.delete("/api/activity")
def activity_clear():
    db = get_db()
    db.execute("DELETE FROM activity")
    db.commit()
    return jsonify(ok=True)


def restore_my_shares(db, ident, gh, info=None) -> int:
    """On another of your computers: rejoin the shared labels kept in your own gist.
    info (optional dict) receives what was found online, to explain an empty result."""
    if not ident["can_publish"]:
        return 0
    idx = gh.read_src(ident["user"], ident["src"], "index", fresh=True) or {}
    n = 0
    have = {r["id"] for r in db.execute("SELECT id FROM shares")}
    info = info if info is not None else {}
    info.update(online=len(idx.get("lists") or []), skipped=[])
    for x in idx.get("lists") or []:
        lid = str((x or {}).get("id") or "")
        name = str((x or {}).get("name") or lid)[:60]
        if not sharing.ID_RE.match(lid) or lid in have:
            continue
        data = gh.read_src(ident["user"], ident["src"], "list", lid, fresh=True)
        if not data:
            info["skipped"].append(f"{name}: its data is missing in your gist")
            continue
        if vault.is_sealed(data):
            try:
                data = _open_copy(db, lid, ident["user"], data)
            except Locked:
                info["skipped"].append("an encrypted group or document: type your recovery code in Settings → Groups, or open PaperShelf on your other computer")
                continue
        st = sharing.validate(data)
        if ident["user"] not in sharing.members(st):
            info["skipped"].append(f"{name}: you are not listed as a member in it")
            continue
        db.execute("INSERT INTO shares (id, state, origin, added_at) VALUES (?, ?, ?, ?)",
                   (lid, json.dumps(st), f"{ident['user']}|{ident['src']}", now()))
        n += 1
    db.commit()
    return n

_JOINS_AT = {}     # when the comments of those who join were last read


def sync_all_shares(db, only=None, quick=False) -> dict:
    """quick: one of the frequent updates in the background."""
    if not share_lock.acquire(timeout=120):
        raise sharing.ShareError("Groups are already being updated.")
    try:
        ident = share_identity(db)
        gh = sharing.GitHub(ident["token"])
        restored, rinfo = 0, {}
        if ident["can_publish"] and (not quick or _VAULT_NEWS[0]):
            _vault_try(db, ident, gh)
        if only is None and ident["can_publish"]:
            try:
                restored = restore_my_shares(db, ident, gh, rinfo)
            except sharing.ShareError:
                restored = 0
        joins = []
        if ident["can_publish"] and not (quick and time.time() - _JOINS_AT.get(ident["src"], 0) < 30):
            _JOINS_AT[ident["src"]] = time.time()
            for c in gh.comments(ident["src"]):
                j = sharing.parse_join_comment(c["body"]) or sharing.parse_live_comment(c["body"])
                if j and j["member"] == c["user"]:  # GitHub signs comments: nobody can join in someone else's name
                    joins.append({**j, "cid": c["id"]})
        res = {}
        ids = [only] if only else [r["id"] for r in db.execute("SELECT id FROM shares")]
        for sid in ids:
            try:
                res[sid] = sync_share(db, sid, ident, gh, joins)
            except sharing.ShareError as exc:
                db.execute("UPDATE shares SET last_error=? WHERE id=?", (str(exc)[:500], sid))
                db.commit()
                res[sid] = {"error": str(exc)}
        if only is None:
            seal_all(db, ident, gh)
        for j in joins:
            if j.get("used") or j["list"] not in {r[0] for r in db.execute("SELECT id FROM shares")}:
                try:
                    gh.delete_comment(ident["src"], j["cid"])
                except sharing.ShareError:
                    pass
        return {"lists": res, "restored": restored, "online": rinfo.get("online"), "skipped": rinfo.get("skipped") or [], "user": ident["user"]}
    finally:
        share_lock.release()

_WORK = {}          # group -> {"soon": when to update it, "pause": when at the latest a pause in the writing is over, "from": ...}
_WORK_LOCK = threading.Lock()


def _update_soon(sid, wait, at_most=None, reader=False):
    """Update the group in the background, once however many times it is asked: `wait` seconds from now or, with `at_most`, after a
    pause of `wait` seconds (but not later than `at_most` seconds from the first request)."""
    if not SHARE_BACKGROUND:
        return
    t = time.monotonic()
    with _WORK_LOCK:
        w = _WORK.get(sid)
        new = w is None
        if new:
            w = _WORK[sid] = {"soon": None, "pause": None, "from": t}
        if at_most is None:
            w["soon"] = min(w["soon"] or t + wait, t + wait)
        else:
            if w["pause"] is None:
                w["from"] = t
            w["pause"] = min(t + wait, w["from"] + at_most)
        if not new:
            return

    def run():
        while not STOP.is_set():
            with _WORK_LOCK:
                w = _WORK[sid]
                left = min(x for x in (w["soon"], w["pause"]) if x is not None) - time.monotonic()
                if left <= 0:
                    _WORK.pop(sid)
                    break
            time.sleep(min(left, 0.2))
        db = connect()
        try:
            ident = share_identity(db)
            if (ident["can_publish"] or reader) and not sharing.pause_left(ident["token"]):
                _DOC_SYNC[sid] = time.time()
                sync_all_shares(db, only=sid, quick=True)
        except Exception as exc:  # noqa: BLE001 - background task
            logging.getLogger("papershelf").warning("updating the group failed: %s", exc)
        finally:
            db.close()
    threading.Thread(target=run, daemon=True).start()


def publish_soon(sid):
    """After a change you made: merge and publish in the background."""
    _DIRTY[sid] = True
    LIVE.forget()
    _update_soon(sid, max(0.4, sharing.BUDGET.gap() - 1))


# ---- who is online, and what is being written right now (see live.py)
class _LiveHooks:
    _id, _id_t = None, -1e9

    def identity(self):
        if time.monotonic() - self._id_t > 3:
            db = connect()
            try:
                i = share_identity(db)
                ok = i["can_publish"] and get_settings(db).get("share_presence") == "1" and SHARE_BACKGROUND
                self._id = {**i, "name": _display_name(db, i)} if ok else None
                self._id_t = time.monotonic()
            finally:
                db.close()
        return self._id

    def groups(self):
        """What live.py needs to know of each group: who is in it, where they say that they are online."""
        db, out = connect(), []
        try:
            ident, keys = share_identity(db), _vault(db)["groups"]
            for row in db.execute("SELECT * FROM shares").fetchall():
                try:
                    st = json.loads(row["state"])
                except ValueError:
                    continue
                me, mem, at = _my_author(st, ident), sharing.members(st), sharing.live_of(st)
                joined = {m for m, src in mem.items() if src and m != ident["user"]}
                o_owner, o_src = _origin(row)
                out.append({"sid": row["id"], "me": ident["user"], "editor": bool(me), "live": at, "members": set(mem),
                            "key": keys.get(row["id"]) or "", "born": bool((st.get("sealed") or {}).get("born")),
                            "names": {p["id"]: p["name"] or p["id"] for p in sharing.people(st)}, "others": bool(joined or set(at) - {ident["user"]} or not me),
                            "old": joined - set(at), "origin": o_src or mem.get(o_owner) or ""})
        finally:
            db.close()
        return out

    def get_gist(self, user):
        db = connect()
        try:
            return _live_gists(db).get(user, "")
        finally:
            db.close()

    def save_gist(self, user, gid):
        db = connect()
        try:
            set_setting(db, "share_live", json.dumps({**_live_gists(db), user: gid}))
            db.commit()
        finally:
            db.close()

    def tell(self, group, user, gid):
        """The group doesn't know yet where I say that I am online."""
        if group["editor"]:
            if time.time() - _TOLD.get(group["sid"], 0) > 60:
                _TOLD[group["sid"]] = time.time()
                publish_soon(group["sid"])
            return
        db = connect()
        try:                                 # a reader tells the creator, once
            told = insights.json_or(get_settings(db).get("share_live_told"), {})
            if not sharing.is_gist(group["origin"]) or told.get(group["sid"]) == gid:
                return
            told[group["sid"]] = gid
            set_setting(db, "share_live_told", json.dumps(told))
            db.commit()
            try:
                sharing.GitHub(share_identity(db)["token"]).comment(group["origin"], sharing.live_comment(user, gid, group["sid"]))
            except sharing.RateLimited:
                told.pop(group["sid"])
                set_setting(db, "share_live_told", json.dumps(told))
                db.commit()
            except sharing.ShareError:
                pass                         # not possible for this group: the reader is just not shown
        finally:
            db.close()

    def tail(self, sid, want):
        db = connect()
        try:
            _row, st = _load_share(db, sid)
        finally:
            db.close()
        out = {}
        for (did, key), frm in want.items():
            log = (((st or {}).get("docs") or {}).get(did) or {}).get("ops", {}).get(key) or []
            if len(log) > frm:
                out[(did, key)] = (frm, log[frm:])
        return out

    def apply(self, sid, did, key, frm, ops):
        """Add what somebody just wrote to the stored copy. False if something before it is missing."""
        db = connect()
        try:
            with state_lock:
                _row, st = _load_share(db, sid)
                d = ((st or {}).get("docs") or {}).get(did)
                if not st or (d and sharing.is_gone(d)):
                    return True
                if not d:
                    return False
                n = len((d.get("ops") or {}).get(key) or [])
                if n >= frm + len(ops):
                    return True
                if frm > n:
                    return False
                try:
                    if sharing.doc_append(st, key, did, frm, ops) == n:
                        return True
                except sharing.ShareError:
                    return False
                _save_share(db, sid, st)
                db.commit()
            LIVE.bump(sid)
            return True
        finally:
            db.close()

    def kick(self, sid):
        _update_soon(sid, 0.1 if time.time() - _DOC_SYNC.get(sid, 0) > 4 else 3)


_TOLD = {}
LIVE = livemod.Live(_LiveHooks(), STOP)


@app.post("/api/live")
def live_ping():
    """A PaperShelf window says what it shows and gets who is online in each group, and which groups have something new."""
    b = request.get_json(silent=True) or {}
    sid, did = str(b.get("sid") or "")[:20], str(b.get("did") or "")[:40]
    direct = [str(k)[:60] for k in b["direct"][:20]] if isinstance(b.get("direct"), list) else []
    LIVE.ping(str(b.get("win") or "")[:20], b.get("vis") is True, sid, did, b.get("a") if sharing._id_ok(b.get("a")) else None, str(b.get("at") or "")[:30],
              livemod.clean_rtc(b.get("rtc")), direct)
    if b.get("one") and sid:       # a document: also who can be reached directly
        ident = LIVE.h.identity()
        more = {"me": f"{ident['user']}~{ident['tag']}" if ident else "", "peers": LIVE.peers(sid, did) if ident else [], "late": LIVE.late(sid, did)}
    else:
        more = {}
    ids = [sid] if b.get("one") and sid else [x["sid"] for x in LIVE.groups()]
    return jsonify(v={i: LIVE.v.get(i, 0) for i in ids}, g={i: LIVE.g.get(i, 0) for i in ids},
                   online={i: [{k: p[k] for k in ("id", "name", "reader", "did")} for p in LIVE.online(i)] for i in ids}, **more)


@app.post("/api/shares/<sid>/docs/<did>/peer")
def doc_peer(sid, did):
    """What somebody else wrote reached this window directly (static/direct.js): keep it here too, before GitHub brings it."""
    b = request.get_json(silent=True) or {}
    key, frm, ops = str(b.get("key") or ""), b.get("from"), b.get("ops")
    g, ident = next((x for x in LIVE.groups() if x["sid"] == sid), None), LIVE.h.identity()
    if not g or not ident or not livemod.KEY_RE.match(key) or key == f"{ident['user']}~{ident['tag']}" or sharing.au_base(key) not in g["members"]:
        return error("This person can't write in this document.", 403)
    if not isinstance(frm, int) or frm < 0 or not isinstance(ops, list):
        return error("Not valid.")
    v0 = LIVE.v.get(sid, 0)
    LIVE.h.apply(sid, did, key, frm, ops[:2000])
    db = get_db()
    _row, st = _load_share(db, sid)
    n = len(((((st or {}).get("docs") or {}).get(did) or {}).get("ops") or {}).get(key) or [])
    return jsonify(ok=True, n=n, v0=v0, v=LIVE.v.get(sid, 0))


def live_loop():
    """While PaperShelf is on the screen every group is looked at every minute and a half: for members whose PaperShelf can't tell
    what is new (older than 4.2) and for people who have just joined. The others say themselves when there is something."""
    LIVE.start()
    seen = {}
    while not STOP.wait(5):
        try:
            if not LIVE.visible():
                continue
            for x in LIVE.groups():
                if x["others"] and time.time() - max(seen.get(x["sid"], 0), _DOC_SYNC.get(x["sid"], 0)) > (30 if _DIRTY.get(x["sid"]) else 90):
                    seen[x["sid"]] = time.time()
                    _update_soon(x["sid"], 0.1)
        except Exception as exc:  # noqa: BLE001 - background task
            logging.getLogger("papershelf").warning("groups: %s", exc)


def share_loop():
    """Keep shared lists up to date: shortly after start and every 15 minutes."""
    if STOP.wait(8):
        return
    while not STOP.is_set():
        db = connect()
        try:
            s = get_settings(db)
            has = db.execute("SELECT COUNT(*) FROM shares").fetchone()[0]
            if s.get("share_auto") == "1" and (has or (s.get("share_user") and s.get("share_gist") and (s.get("share_token") or s.get("sync_token")))):   # also on a new computer with no groups yet: they are restored from your gist
                sync_all_shares(db)
        except Exception as exc:  # noqa: BLE001
            logging.getLogger("papershelf").warning("shared lists update failed: %s", exc)
        finally:
            db.close()
        STOP.wait(15 * 60)


# --------------------------------------------------------------------------- #
# Notes: private (your library) and public (papers of a shared label)
# --------------------------------------------------------------------------- #
def _hidden_notes(db, sid=None) -> set:
    rows = db.execute("SELECT share_id, note_id FROM note_hidden" + (" WHERE share_id=?" if sid else ""), (sid,) if sid else ())
    return {(r[0], r[1]) for r in rows}


def public_note_counts(db) -> dict:
    """{paper_id: number of public notes you see} over all your shared labels."""
    hidden, states, out = _hidden_notes(db), {}, {}
    for pid, sid, key in db.execute("SELECT paper_id, share_id, item_key FROM paper_shares").fetchall():
        if sid not in states:
            row = db.execute("SELECT state FROM shares WHERE id=?", (sid,)).fetchone()
            try:
                states[sid] = json.loads(row[0]) if row else {}
            except ValueError:
                states[sid] = {}
        e = (states[sid].get("items") or {}).get(key)
        if e and e.get("notes"):
            n = sum(1 for x in sharing.notes_of(e) if (sid, x["id"]) not in hidden)
            if n:
                out[pid] = out.get(pid, 0) + n
    return out


def _display_name(db, ident=None) -> str:
    ident = ident or share_identity(db)
    return get_settings(db).get("display_name") or ident["user"] or ""


def _paper_public(db, pid, ident) -> list:
    out = []
    for r in db.execute("SELECT share_id, item_key FROM paper_shares WHERE paper_id=?", (pid,)).fetchall():
        row, st = _load_share(db, r["share_id"])
        if not st:
            continue
        e = st["items"].get(r["item_key"])
        if not e or (st.get("kind") == "doc" and not sharing.notes_of(e)):       # cited in a document: not a group to write notes in
            continue
        author = _my_author(st, ident)
        hidden = _hidden_notes(db, r["share_id"])
        me = {ident["user"], ident["local"]} - {""}
        out.append({"share_id": r["share_id"], "share_name": (st.get("name") or {}).get("v") or "", "can_write": bool(author),
                    "notes": [{**{k: n.get(k) for k in ("id", "by", "name", "body", "created", "at")},
                               "mine": n.get("by") in me, "hidden": (r["share_id"], n["id"]) in hidden}
                              for n in sharing.notes_of(e)]})
    return sorted(out, key=lambda x: x["share_name"].lower())


def _private_notes(db, pid) -> list:
    row = db.execute("SELECT note_list FROM papers WHERE id=?", (pid,)).fetchone()
    return notesmod.load(row[0]) if row else []


def _set_private(db, pid, lst):
    db.execute("UPDATE papers SET note_list=?, notes=?, updated_at=? WHERE id=?",
               (json.dumps(lst, ensure_ascii=False), notesmod.plain(lst), now(), pid))


def _notes_payload(db, pid):
    ident = share_identity(db)
    pub = _paper_public(db, pid, ident)
    return jsonify(private=_private_notes(db, pid), public=pub, display_name=_display_name(db, ident),
                   name_set=bool(get_settings(db).get("display_name")),
                   counts={"private": len(_private_notes(db, pid)),
                           "public": sum(1 for g in pub for n in g["notes"] if not n["hidden"])})


def _public_target(db, pid, sid):
    """(state, item key, author) of a paper in a shared label, or an error response."""
    row, st = _load_share(db, sid)
    if not st:
        return None, None, None, error("Group not found.", 404)
    r = db.execute("SELECT item_key FROM paper_shares WHERE paper_id=? AND share_id=?", (pid, sid)).fetchone()
    if not r or r["item_key"] not in st["items"]:
        return None, None, None, error("This paper is not in that group.")
    return st, r["item_key"], _my_author(st, share_identity(db)), None


@app.get("/api/papers/<int:pid>/notes")
def paper_notes(pid):
    db = get_db()
    if not load_paper(db, pid):
        return error("Paper not found", 404)
    return _notes_payload(db, pid)


@app.post("/api/papers/<int:pid>/notes")
def paper_note_add(pid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    if not load_paper(db, pid):
        return error("Paper not found", 404)
    body = str(b.get("body") or "").strip("\n")
    if not body.strip():
        return error("The note is empty.")
    sid = b.get("share_id") or ""
    if not sid:
        lst = _private_notes(db, pid)
        if len(lst) >= notesmod.MAX_NOTES:
            return error("Too many notes on this paper.")
        notesmod.add(lst, body)
        _set_private(db, pid, lst)
        db.commit()
        return _notes_payload(db, pid)
    st, key, author, err = _public_target(db, pid, sid)
    if err:
        return err
    if not author:
        return error("You are a reader of this group, so you can't write public notes in it. Ask an editor to add your GitHub username.")
    sharing.add_note(st, author, key, body, _display_name(db))
    _save_share(db, sid, st)
    db.commit()
    publish_soon(sid)
    return _notes_payload(db, pid)


def _move_note(db, pid, nid, src, dst, body):
    """Change who can read a note of yours: private ⇄ public in a group (or from a group to another).
    It keeps its date; a public note made private is removed from the group for everybody."""
    created = ""
    if not src:
        lst = _private_notes(db, pid)
        n = next((x for x in lst if x["id"] == nid), None)
        if not n:
            return error("Note not found.", 404)
        created = n.get("created") or ""
    else:
        st0, key0, author0, err = _public_target(db, pid, src)
        if err:
            return err
        n = (st0["items"][key0].get("notes") or {}).get(nid)
        if not n or n.get("del"):
            return error("Note not found.", 404)
        if not author0 or sharing.canon(st0, n.get("by")) != author0:
            return error("Only the author can change who reads this note.", 403)
        created = n.get("created") or ""
    if dst:   # into a group
        st1, key1, author1, err = _public_target(db, pid, dst)
        if err:
            return err
        if not author1:
            return error("You are a reader of that group, so you can't write public notes in it.", 403)
        new = sharing.add_note(st1, author1, key1, body, _display_name(db))
        if created:
            st1["items"][key1]["notes"][new]["created"] = created
        _save_share(db, dst, st1)
    else:     # into your private notes
        lst = _private_notes(db, pid)
        if len(lst) >= notesmod.MAX_NOTES:
            return error("Too many notes on this paper.")
        new = notesmod.add(lst, body)
        if created:
            new["created"] = created
        _set_private(db, pid, lst)
    if not src:
        lst = _private_notes(db, pid)
        notesmod.remove(lst, nid)
        _set_private(db, pid, lst)
    else:
        st0, key0, author0, _ = _public_target(db, pid, src)   # again: dst may have been the same state file
        sharing.edit_note(st0, author0, key0, nid, delete=True)
        _save_share(db, src, st0)
    db.commit()
    for x in {src, dst} - {""}:
        publish_soon(x)
    return None


@app.put("/api/papers/<int:pid>/notes/<nid>")
def paper_note_edit(pid, nid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    body = str(b.get("body") or "").strip("\n")
    if not body.strip():
        return error("The note is empty.")
    sid = b.get("share_id") or ""
    if "to" in b and str(b.get("to") or "") != sid:      # also change who can read it
        err = _move_note(db, pid, nid, sid, str(b.get("to") or ""), body)
        return err or _notes_payload(db, pid)
    if not sid:
        lst = _private_notes(db, pid)
        if not notesmod.edit(lst, nid, body):
            return error("Note not found.", 404)
        _set_private(db, pid, lst)
        db.commit()
        return _notes_payload(db, pid)
    st, key, author, err = _public_target(db, pid, sid)
    if err:
        return err
    try:
        sharing.edit_note(st, author or "", key, nid, body=body, name=_display_name(db))
    except sharing.ShareError as exc:
        return error(str(exc), 403)
    _save_share(db, sid, st)
    db.commit()
    publish_soon(sid)
    return _notes_payload(db, pid)


@app.delete("/api/papers/<int:pid>/notes/<nid>")
def paper_note_delete(pid, nid):
    """Private note: deleted. Your public note: deleted for everybody. Someone else's: hidden for you."""
    db = get_db()
    sid = request.args.get("share") or ""
    if not sid:
        lst = _private_notes(db, pid)
        if not notesmod.remove(lst, nid):
            return error("Note not found.", 404)
        _set_private(db, pid, lst)
        db.commit()
        return _notes_payload(db, pid)
    st, key, author, err = _public_target(db, pid, sid)
    if err:
        return err
    n = (st["items"][key].get("notes") or {}).get(nid)
    if not n:
        return error("Note not found.", 404)
    if author and n.get("by") == author:
        sharing.edit_note(st, author, key, nid, delete=True)
        _save_share(db, sid, st)
        db.execute("DELETE FROM note_hidden WHERE share_id=? AND note_id=?", (sid, nid))
        db.commit()
        publish_soon(sid)
    else:
        db.execute("INSERT OR IGNORE INTO note_hidden VALUES (?, ?)", (sid, nid))
        db.commit()
    return _notes_payload(db, pid)


@app.post("/api/papers/<int:pid>/notes/<nid>/hide")
def paper_note_hide(pid, nid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    sid = b.get("share_id") or ""
    if b.get("hidden", True):
        db.execute("INSERT OR IGNORE INTO note_hidden VALUES (?, ?)", (sid, nid))
    else:
        db.execute("DELETE FROM note_hidden WHERE share_id=? AND note_id=?", (sid, nid))
    db.commit()
    return _notes_payload(db, pid)


@app.post("/api/notes/export")
def notes_export():
    """The notes of the chosen papers, each under its reference: Markdown, plain text or a web page."""
    b = request.get_json(silent=True) or {}
    fmt = b.get("format") if b.get("format") in ("md", "txt", "html") else "md"
    db = get_db()
    style = b.get("style") or get_settings(db)["default_style"]
    want_private, want_public = b.get("private", True), b.get("public", True)
    only_with = bool(b.get("only_with_notes"))
    ident = share_identity(db)
    me = _display_name(db, ident) or "Me"
    entries = []
    for p in load_papers(db, b.get("ids") or []):
        lst = []
        if want_private:
            lst += [{"body": n["body"], "who": me, "date": (n.get("at") or n.get("created") or "")[:10],
                     "where": "private", "public": False, "_t": n.get("created") or ""} for n in notesmod.load(p.get("note_list"))]
        if want_public:
            for g_ in _paper_public(db, p["id"], ident):
                lst += [{"body": n["body"], "who": n.get("name") or n.get("by") or "", "date": (n.get("at") or "")[:10],
                         "where": f"public · {g_['share_name']}", "public": True, "_t": n.get("created") or ""}
                        for n in g_["notes"] if not n["hidden"]]
        lst.sort(key=lambda n: n["_t"])
        if only_with and not lst:
            continue
        entries.append({"ref": citations.cite_text(p, style), "notes": lst})
    title = (b.get("title") or "Notes").strip()[:120] or "Notes"
    content = notesmod.export(entries, fmt, title)
    name = re.sub(r"[^\w\- ]+", "", b.get("name") or "notes").strip().replace(" ", "_") or "notes"
    mime = {"md": "text/markdown", "txt": "text/plain", "html": "text/html"}[fmt]
    return Response(content, mimetype=mime + "; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}.{fmt}"'})


def _share_or_404(db, sid):
    row, st = _load_share(db, sid)
    if not st:
        return None, None, (jsonify(error="Group not found."), 404)
    return row, st, None


@app.get("/api/shares")
def list_shares():
    db = get_db()
    ident = share_identity(db)
    return jsonify(shares=shares_summary(db), identity={"user": ident["user"], "gist": ident["src"],
                                                         "can_publish": ident["can_publish"]})


@app.post("/api/shares")
def create_share():
    """A new shared list, optionally filled with papers (e.g. those of a group or a selection)."""
    b = request.get_json(silent=True) or {}
    db = get_db()
    ident = share_identity(db)
    name = (b.get("name") or "").strip()
    if not name:
        return error("Give the group a name.")
    author = ident["user"] if ident["can_publish"] else ident["local"]
    st = sharing.new_state(name, author, ident["repo"] if ident["can_publish"] else "",
                           display_name=get_settings(db).get("display_name") or ident["user"])
    if b.get("description"):
        sharing.set_description(st, author, b["description"])
    if get_settings(db).get("display_name"):
        sharing.set_profile(st, author, get_settings(db)["display_name"])
    _seal_new(db, st, author)
    ids = [int(i) for i in b.get("paper_ids") or []]
    if b.get("from_group"):
        gids = group_descendants(db, int(b["from_group"]))
        ids += [r[0] for r in db.execute(
            f"SELECT DISTINCT paper_id FROM paper_collections WHERE collection_id IN ({','.join('?' * len(gids))})", list(gids))]
    papers = load_papers(db, list(dict.fromkeys(ids)))
    db.execute("INSERT INTO shares (id, state, origin, added_at) VALUES (?, ?, '', ?)", (st["id"], "{}", now()))
    for p in papers:
        key = sharing.add_item(st, author, _share_meta(p))
        db.execute("INSERT OR REPLACE INTO paper_shares VALUES (?, ?, ?)", (p["id"], st["id"], key))
    _save_share(db, st["id"], st)
    db.commit()
    publish_soon(st["id"])
    row, _ = _load_share(db, st["id"])
    return jsonify(share=share_summary_one(db, row, st, ident), papers=load_papers(db, [p["id"] for p in papers]))


@app.put("/api/shares/<sid>")
def update_share(sid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    row, st, err = _share_or_404(db, sid)
    if err:
        return err
    ident = share_identity(db)
    author = _my_author(st, ident)
    if ("name" in b or "description" in b) and not author:
        return error("Only editors can rename this group – you are a reader.")
    if "name" in b and (b["name"] or "").strip() and b["name"].strip() != st["name"]["v"]:
        sharing.set_name(st, author, b["name"])
    if "description" in b and (b["description"] or "") != st["description"]["v"]:
        sharing.set_description(st, author, b["description"])
    if "group_id" in b:
        gid = _int(b.get("group_id"))
        db.execute("UPDATE shares SET group_id=? WHERE id=?", (gid if group_exists(db, gid) else None, sid))
    if "color" in b and (b.get("color") or "") in LABEL_COLORS:
        db.execute("UPDATE shares SET color=? WHERE id=?", (b.get("color") or "", sid))  # only on this computer
    _save_share(db, sid, st)
    db.commit()
    if author:
        publish_soon(sid)
    row, st = _load_share(db, sid)
    return jsonify(share=share_summary_one(db, row, st, ident))


@app.delete("/api/shares/<sid>")
def leave_share(sid):
    """Stop sharing / following: the papers stay in your library, only the label goes."""
    db = get_db()
    row, st, err = _share_or_404(db, sid)
    if err:
        return err
    ident = share_identity(db)
    author = _my_author(st, ident)
    if author and ident["can_publish"]:
        sharing.set_member(st, author, author, remove=True)
        try:
            _publish(db, sharing.GitHub(ident["token"]), ident, sid, st, drop={sid})
        except sharing.ShareError as exc:
            app.logger.warning("could not publish leaving: %s", exc)
    _take_back(db, ident, sid)
    db.execute("DELETE FROM shares WHERE id=?", (sid,))
    db.execute("DELETE FROM activity WHERE share_id=?", (sid,))
    db.execute("DELETE FROM share_dismissed WHERE share_id=?", (sid,))
    db.execute("DELETE FROM note_hidden WHERE share_id=?", (sid,))
    db.execute("DELETE FROM share_pdf WHERE share_id=?", (sid,))        # the folder setting; the files stay where they are
    db.execute("DELETE FROM share_pdf_files WHERE share_id=?", (sid,))
    db.commit()
    return jsonify(ok=True)

@app.post("/api/shares/<sid>/papers")
def share_papers(sid):
    """Add papers to a list, or take them out (for everyone if you edit it, only for you if you follow it)."""
    b = request.get_json(silent=True) or {}
    db = get_db()
    row, st, err = _share_or_404(db, sid)
    if err:
        return err
    ident = share_identity(db)
    author = _my_author(st, ident)
    ids = [int(i) for i in b.get("paper_ids") or []]
    remove = b.get("action") == "remove"
    keys = {}
    if not remove and not author:
        return error("You are a reader of this group, so you can't add papers. Ask an editor to add "
                     "your GitHub name, then join again with the code.")
    for p in load_papers(db, ids):
        if remove:
            r = db.execute("SELECT item_key FROM paper_shares WHERE paper_id=? AND share_id=?", (p["id"], sid)).fetchone()
            if not r:
                continue
            if author:
                sharing.remove_item(st, author, r["item_key"])
            else:
                e = st["items"].get(r["item_key"]) or {}
                db.execute("INSERT OR REPLACE INTO share_dismissed VALUES (?, ?, ?)",
                           (sid, r["item_key"], (e.get("add") or [0])[0]))
            db.execute("DELETE FROM paper_shares WHERE paper_id=? AND share_id=?", (p["id"], sid))
        else:
            key = keys[p["id"]] = sharing.add_item(st, author, _share_meta(p))
            db.execute("DELETE FROM share_dismissed WHERE share_id=? AND item_key=?", (sid, key))
            db.execute("INSERT OR REPLACE INTO paper_shares VALUES (?, ?, ?)", (p["id"], sid, key))
    _save_share(db, sid, st)
    db.commit()
    if author:
        publish_soon(sid)
    row, st = _load_share(db, sid)
    return jsonify(papers=load_papers(db, ids), share=share_summary_one(db, row, st, ident), keys=keys)


@app.post("/api/shares/<sid>/members")
def share_members(sid):
    b = request.get_json(silent=True) or {}
    db = get_db()
    row, st, err = _share_or_404(db, sid)
    if err:
        return err
    ident = share_identity(db)
    author = _my_author(st, ident)
    if not author:
        return error("Only editors can invite people or remove editors.")
    if not ident["can_publish"]:
        return error("To invite people, first connect GitHub in Settings → Groups.")
    name = re.sub(r"^https?://github\.com/", "", (b.get("name") or "").strip()).strip("/@ ")
    if not sharing.NAME_RE.match(name):
        return error("Type the GitHub username of the person (e.g. MarioRossi).")
    if b.get("remove"):
        sharing.set_member(st, author, name, remove=True)
    else:
        sharing.set_member(st, author, name)  # their address arrives when they join
    _save_share(db, sid, st)
    db.commit()
    _free_state()
    publish_soon(sid)
    if b.get("remove"):
        _take_back(db, ident, sid, name)      # an invitation that is still waiting for them
    row, st = _load_share(db, sid)
    return jsonify(share=share_summary_one(db, row, st, ident))

@app.post("/api/shares/sync")
def shares_sync():
    db = get_db()
    b = request.get_json(silent=True) or {}
    if b.get("repair"):      # publish everything again, whatever was published before
        db.execute("UPDATE shares SET published_hash='', last_push=''")
        db.commit()
    try:
        res = sync_all_shares(db, only=b.get("id") or None)
    except sharing.ShareError as exc:
        return error(str(exc), 502)
    ids = [r[0] for r in db.execute("SELECT DISTINCT paper_id FROM paper_shares")]
    return jsonify(result=res, shares=shares_summary(db), papers_changed=bool(
        sum((v.get("added", 0) + v.get("untagged", 0) + v.get("tagged", 0)) for v in res["lists"].values()) or res["restored"]),
        tagged=len(ids))


def _add_share_state(db, st, origin="") -> tuple[str, dict]:
    """Store a list received from someone (or merge it into the copy you already have)."""
    row, old = _load_share(db, st["id"])
    if old:
        st = sharing.merge(old, st)
        _save_share(db, st["id"], st)
    else:
        db.execute("INSERT INTO shares (id, state, origin, added_at) VALUES (?, ?, ?, ?)",
                   (st["id"], json.dumps(st), origin, now()))
    row, _ = _load_share(db, st["id"])
    stats = materialize_share(db, st["id"], st, row["group_id"])
    db.commit()
    return st["id"], stats


@app.post("/api/shares/join")
def join_share():
    """Join with the code the other person gave you (owner/gist/label), or their gist link to choose a label."""
    return _join(get_db(), request.get_json(silent=True) or {})


def _join(db, b):
    ident = share_identity(db)
    gh = sharing.GitHub(ident["token"])
    try:
        owner, src, lid = sharing.parse_code(b.get("code") or "")
        lid = b.get("id") or lid
        if not lid:
            idx = gh.read_src(owner, src, "index", fresh=True)
            if not idx:
                return error(f"No groups found there. Ask {owner} for the code in their invitation.", 404)
            have = {r[0] for r in db.execute("SELECT id FROM shares")}
            if not [x for x in idx.get("lists") or [] if isinstance(x, dict) and not x.get("sealed")] and idx.get("lists"):
                return error(f"What {owner} shares is encrypted: ask for the complete code, the long one.", 404)
            lists = [dict(x, joined=x.get("id") in have) for x in idx.get("lists") or [] if isinstance(x, dict) and not x.get("sealed")]
            return jsonify(choose=lists, owner=owner)
        data = gh.read_src(owner, src, "list", lid, fresh=True)
        if not data:
            return error("That group was not found. Check the code, or wait a minute if it was just created.", 404)
        key = sharing.code_key(b.get("code") or "")
        if vault.is_sealed(data):
            try:
                data = _open_copy(db, lid, owner, data, key=key)
            except Locked:
                raise sharing.ShareError(vault.MISSING if not vault.available() else f"This is encrypted, and the code has no key or a wrong one. Copy the whole code again, "
                                         f"or ask {owner} for a new invitation.")
        elif key and not _group_key(db, lid):
            raise sharing.ShareError(f"{owner}'s copy on GitHub is not encrypted, although the code says so: {owner} must update PaperShelf on all their computers. Try again later.")
        st = sharing.validate(data)
        sid, stats = _add_share_state(db, st, origin=f"{owner}|{src}")
    except sharing.ShareError as exc:
        return error(str(exc), 422)
    if b.get("group_id") and group_exists(db, _int(b["group_id"])):
        db.execute("UPDATE shares SET group_id=? WHERE id=?", (_int(b["group_id"]), sid))
        db.commit()
    row, st = _load_share(db, sid)
    if ident["can_publish"] and ident["user"] in sharing.members(st):
        try:  # you are a member: publish your copy and tell the others where it is
            sync_all_shares(db, only=sid)
        except sharing.ShareError:
            pass
        row, st = _load_share(db, sid)
    return jsonify(share=share_summary_one(db, row, st, ident), stats=stats)


# ---- invitations by GitHub username alone (see inbox.py)
_INBOX_LOCK = threading.RLock()      # one look at the mailbox, or one change of what is remembered about it, at a time
_INBOX_OPEN = {}                     # GitHub account -> its mailbox, checked since PaperShelf started
_INBOX_WAKE = threading.Event()
_INBOX_UI = [-1e9]                   # when a window last asked


def _inbox_data(db) -> dict:
    """{"acc": {account: {"key", "gist"}}, "done": [comments already answered], "sent": {group: {person: [mailbox, comment]}}} (this computer only)"""
    d = insights.json_or(get_settings(db).get("inbox"), {})
    d = d if isinstance(d, dict) else {}
    return {"acc": d.get("acc") or {}, "done": d.get("done") or [], "sent": d.get("sent") or {}}


def _inbox_save(db, d):
    d["done"] = d["done"][-300:]
    set_setting(db, "inbox", json.dumps(d))
    db.commit()


def _inbox_pending(db, user) -> list:
    d = insights.json_or(get_settings(db).get("inbox_pending"), {})
    return d.get(user) or [] if isinstance(d, dict) else []


def _inbox_set_pending(db, user, rows):
    d = insights.json_or(get_settings(db).get("inbox_pending"), {})
    set_setting(db, "inbox_pending", json.dumps({**(d if isinstance(d, dict) else {}), user: rows}))
    db.commit()


def _inbox_later():
    _INBOX_OPEN.clear()
    _INBOX_WAKE.set()


def check_inbox(db):
    """Open your mailbox if it isn't yet, and look at what arrived."""
    ident = share_identity(db)
    if not (ident["can_publish"] and inbox.available()):
        return
    me, gh = ident["user"], sharing.GitHub(ident["token"])
    with _INBOX_LOCK:
        d = _inbox_data(db)
        acc = d["acc"].get(me) or {}
        if get_settings(db).get("share_inbox") != "1":
            if acc.get("gist"):          # turned off: nothing of it stays on GitHub
                inbox.close(gh, me, acc["gist"])
                d["acc"].pop(me)
                _inbox_save(db, d)
                _inbox_set_pending(db, me, [])
            return
        if not acc.get("key"):
            acc = d["acc"][me] = {"key": inbox.new_key(), "gist": ""}
            _inbox_save(db, d)
        if _INBOX_OPEN.get(me) != acc["gist"] or not acc["gist"]:
            acc["gist"] = inbox.ensure(gh, me, acc["key"], acc["gist"])
            _inbox_save(db, d)
            _INBOX_OPEN[me] = acc["gist"]
        try:
            got = inbox.read(gh, acc["gist"], acc["key"], me)
        except sharing.RateLimited:
            raise
        except sharing.ShareError:
            _INBOX_OPEN.pop(me, None)    # deleted on GitHub? looked for again next time
            raise
        mine = set()
        for row in db.execute("SELECT id, state FROM shares").fetchall():
            if _my_author(json.loads(row["state"]), ident) or any(x["sid"] == row["id"] and x["role"] == "reader" for x in got):
                mine.add(row["id"])
        rows = []
        for x in got:
            if x["id"] in d["done"] or x["sid"] in mine:      # answered (here or on another computer), or joined with the code
                try:
                    inbox.remove(gh, acc["gist"], x["id"])
                except sharing.ShareError:
                    pass
            else:
                rows.append(x)
        if rows != _inbox_pending(db, me):
            _inbox_set_pending(db, me, rows)


def _take_back(db, ident, sid, name=None):
    """Delete the invitations you left that nobody has answered yet (of one person, or all those of a group).
    True: at least one was still waiting. False: none was (already answered). None: GitHub could not be asked."""
    taken = False
    with _INBOX_LOCK:
        d = _inbox_data(db)
        left = d["sent"].get(sid) or {}
        for who in [w for w in left if name is None or w.lower() == name.lower()]:
            gid, cid = left[who]
            try:
                taken = inbox.remove(sharing.GitHub(ident["token"]), gid, cid) or taken
            except sharing.ShareError as exc:
                app.logger.warning("could not take back an invitation: %s", exc)
                if name is not None:
                    return None
                continue
            left.pop(who)
        if not left:
            d["sent"].pop(sid, None)
        _inbox_save(db, d)
    return taken


@app.post("/api/shares/<sid>/invite")
def share_invite(sid):
    """Invite somebody by GitHub username: they become an editor (if you want) and find the invitation in their PaperShelf.
    sent=False (with why) when they can't receive it: the code is still there for them."""
    b = request.get_json(silent=True) or {}
    db = get_db()
    row, st, err = _share_or_404(db, sid)
    if err:
        return err
    ident = share_identity(db)
    author = _my_author(st, ident)
    if not author:
        return error("Only editors can invite people.")
    if not ident["can_publish"]:
        return error("To invite people, first connect GitHub in Settings → Groups.")
    name = re.sub(r"^https?://github\.com/", "", (b.get("name") or "").strip()).strip("/@ ")
    role = "reader" if b.get("role") == "reader" else "editor"
    if not sharing.NAME_RE.match(name):
        return error("Type the GitHub username of the person (e.g. MarioRossi).")
    if name.lower() == ident["user"].lower():
        return error("That is your own username.")
    gh, why, gid, publics = sharing.GitHub(ident["token"]), "", "", []
    try:
        real = inbox.account(gh, name)
        if not real:
            return error(f"Nobody on GitHub has the username “{name}”. Check how it is written.", 404)
        name = real                              # as GitHub writes it: that is how their PaperShelf recognises itself
        if inbox.available():
            gid = inbox.find(gh, name)
            publics = inbox.keys(gh, gid, name) if gid else []
            why = "" if publics else "no_mailbox"
        else:
            why = "no_library"
    except sharing.ShareError as exc:
        return error(str(exc), 502)
    if role == "editor":
        _hold_state()
        _row, st = _load_share(db, sid)
        if name not in sharing.members(st):
            sharing.set_member(st, author, name)
            _save_share(db, sid, st)
            db.commit()
            _DIRTY[sid] = True
            LIVE.forget()
    _free_state()
    if publics:
        try:
            sync_all_shares(db, only=sid)        # what they will open must be online first, with their name in it
            row, st = _load_share(db, sid)
            if not row["published_hash"] or "publishing: " in row["last_error"]:
                raise sharing.ShareError(row["last_error"] or "The group is not online yet.")
            body = inbox.seal(publics, sender=ident["user"], to=name, code=sharing.make_code(ident["user"], ident["src"], sid, _group_key(db, sid)),
                              title=st["name"]["v"], kind=st.get("kind") or "", role=role, name=_display_name(db, ident))
            _take_back(db, ident, sid, name)     # invited again: only the new one stays
            cid = inbox.send(gh, gid, body)
            with _INBOX_LOCK:
                d = _inbox_data(db)
                d["sent"].setdefault(sid, {})[name] = [gid, cid]
                _inbox_save(db, d)
        except sharing.ShareError as exc:
            why = str(exc)
    if role == "editor" and why:
        publish_soon(sid)
    row, st = _load_share(db, sid)
    return jsonify(sent=not why, why=why, name=name, update=bool(publics and _group_key(db, sid) and not inbox.up_to_date(gid)), share=share_summary_one(db, row, st, ident))


@app.delete("/api/shares/<sid>/invite")
def share_uninvite(sid):
    db = get_db()
    taken = _take_back(db, share_identity(db), sid, str((request.get_json(silent=True) or {}).get("name") or ""))
    if taken is None:
        return error("GitHub could not be reached: the invitation is still there. Try again.", 502)
    return jsonify(ok=True, taken=taken)


@app.get("/api/invitations")
def invitations():
    """The invitations that wait for an answer (?now=1: look on GitHub first)."""
    db = get_db()
    _INBOX_UI[0] = time.monotonic()
    problem = ""
    if request.args.get("now"):
        try:
            check_inbox(db)
        except sharing.ShareError as exc:
            problem = str(exc)
    ident = share_identity(db)
    rows = _inbox_pending(db, ident["user"]) if ident["can_publish"] and get_settings(db).get("share_inbox") == "1" else []
    return jsonify(invitations=[{k: v for k, v in x.items() if k != "code"} for x in rows], error=problem)


@app.post("/api/invitations/<int:cid>/<any(accept,ignore):what>")
def answer_invitation(cid, what):
    db = get_db()
    ident = share_identity(db)
    x = next((x for x in _inbox_pending(db, ident["user"]) if x["id"] == cid), None)
    if not x or not ident["can_publish"]:
        return error("This invitation is no longer there.", 404)
    res = None
    if what == "accept":
        res = _join(db, {"code": x["code"]})
        if isinstance(res, tuple):               # not joined: the invitation stays
            return res
    with _INBOX_LOCK:
        d = _inbox_data(db)
        d["done"].append(cid)
        _inbox_save(db, d)
        _inbox_set_pending(db, ident["user"], [y for y in _inbox_pending(db, ident["user"]) if y["id"] != cid])
        gid = (d["acc"].get(ident["user"]) or {}).get("gist")
    try:
        if gid:
            inbox.remove(sharing.GitHub(ident["token"]), gid, cid)
    except sharing.ShareError:
        pass                                     # taken away at the next look
    return res or jsonify(ok=True)


def inbox_loop():
    """Look at the mailbox shortly after start, every 2 minutes while PaperShelf is on the screen, otherwise every 15."""
    last, wait = -1e9, 6
    while not STOP.is_set():
        _INBOX_WAKE.wait(wait)
        wait = 5
        if STOP.is_set():
            return
        asked = _INBOX_WAKE.is_set()
        _INBOX_WAKE.clear()
        if not asked and time.monotonic() - last < (120 if time.monotonic() - _INBOX_UI[0] < 100 else 900):
            continue
        last = time.monotonic()
        db = connect()
        try:
            if asked or get_settings(db).get("share_auto") == "1":
                check_inbox(db)
        except sharing.ShareError as exc:
            logging.getLogger("papershelf").info("invitations: %s", exc)
        except Exception as exc:  # noqa: BLE001 - background task
            logging.getLogger("papershelf").warning("invitations: %s", exc)
        finally:
            db.close()

# --------------------------------------------------------------------------- #
# API: PDFs passed to a group through a folder (nothing goes online, see pdfshare.py)
# --------------------------------------------------------------------------- #
def _pdf_save(row, data):
    p = row_to_paper(row, {})
    return pdffinder.save_pdf(data, p, get_settings()["pdf_dir"])


def _pdfshare_call(sid, fn):
    db = get_db()
    if not db.execute("SELECT 1 FROM shares WHERE id=?", (sid,)).fetchone():
        return error("Group not found", 404)
    try:
        return jsonify(**fn(db, get_settings(db)["pdf_dir"]))
    except pdfshare.PdfShareError as exc:
        return error(str(exc), 400)


@app.get("/api/shares/<sid>/pdfs")
def share_pdfs_status(sid):
    return _pdfshare_call(sid, lambda db, own: pdfshare.status(db, sid, own))


@app.put("/api/shares/<sid>/pdfs")
def share_pdfs_config(sid):
    b = request.get_json(silent=True) or {}

    def go(db, own):
        pdfshare.set_config(db, sid, str(b.get("folder") or ""), bool(b.get("auto")), own)
        return pdfshare.status(db, sid, own)
    return _pdfshare_call(sid, go)


@app.post("/api/shares/<sid>/pdfs/share")
def share_pdfs_share(sid):
    b = request.get_json(silent=True) or {}
    ids = None if b.get("all") else [i for i in (b.get("paper_ids") or []) if isinstance(i, int)]
    return _pdfshare_call(sid, lambda db, own: {**pdfshare.share(db, sid, ids, own), **{"status": pdfshare.status(db, sid, own)}})


@app.post("/api/shares/<sid>/pdfs/unshare")
def share_pdfs_unshare(sid):
    b = request.get_json(silent=True) or {}
    ids = [i for i in (b.get("paper_ids") or []) if isinstance(i, int)]
    return _pdfshare_call(sid, lambda db, own: {**pdfshare.unshare(db, sid, ids, own), **{"status": pdfshare.status(db, sid, own)}})


@app.post("/api/shares/<sid>/pdfs/fetch")
def share_pdfs_fetch(sid):
    return _pdfshare_call(sid, lambda db, own: {**pdfshare.fetch(db, sid, _pdf_save, own), **{"status": pdfshare.status(db, sid, own)}})


@app.post("/api/shares/<sid>/pdfs/sync")
def share_pdfs_sync(sid):
    """What the Update button does for a group with a PDF folder: receive the new PDFs and, if you asked for it, send yours."""
    def go(db, own):
        cfg = pdfshare.get_config(db, sid)
        if not cfg["folder"]:
            return {"received": 0, "shared": 0, "unreadable": 0}
        out = pdfshare.fetch(db, sid, _pdf_save, own)
        out["shared"] = pdfshare.share(db, sid, None, own)["shared"] if cfg["auto"] else 0
        return out
    return _pdfshare_call(sid, go)


@app.get("/api/shares/<sid>/export")
def export_share(sid):
    """The list as a .papershelf file to send by e-mail or chat (titles and DOIs only)."""
    db = get_db()
    row, st, err = _share_or_404(db, sid)
    if err:
        return err
    name = re.sub(r"[^A-Za-z0-9 _-]+", "", st["name"]["v"]).strip().replace(" ", "_") or "shared_list"
    return Response(json.dumps(st, indent=1, ensure_ascii=False), mimetype="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{name}.papershelf"'})


@app.post("/api/shares/import")
def import_share():
    f = request.files.get("file")
    if not f:
        return error("Choose the .papershelf file.")
    try:
        st = sharing.validate(json.loads(f.read(20 * 1024 * 1024)))
    except (ValueError, UnicodeDecodeError):
        return error("This is not a PaperShelf list file.")
    except sharing.ShareError as exc:
        return error(str(exc))
    db = get_db()
    sid, stats = _add_share_state(db, st)
    row, st = _load_share(db, sid)
    return jsonify(share=share_summary_one(db, row, st, share_identity(db)), stats=stats)


@app.get("/api/avatar/<user>")
def avatar(user):
    """The GitHub picture of an account you signed in with: fetched once from GitHub, then kept on this computer."""
    db = get_db()
    s = get_settings(db)
    if not re.fullmatch(r"[A-Za-z0-9-]{1,39}", user) or user not in (_accounts_of(s.get("share_accounts")) | {s.get("share_user"): 1}):
        return "", 404
    f = HOME / f"avatar-{user.lower()}.img"
    if not f.exists():
        try:
            r = requests.get(f"https://github.com/{user}.png?size=96", timeout=10, headers={"User-Agent": "PaperShelf-avatar"})
            if r.status_code != 200 or not r.headers.get("Content-Type", "").startswith("image/") or len(r.content) > 300_000:
                return "", 404
            f.write_bytes(r.content)
            f.with_suffix(".type").write_text(r.headers["Content-Type"].split(";")[0])
        except (requests.exceptions.RequestException, OSError):
            return "", 404
    try:
        ctype = f.with_suffix(".type").read_text().strip() or "image/png"
    except OSError:
        ctype = "image/png"
    return Response(f.read_bytes(), mimetype=ctype, headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"})


@app.get("/api/github/login")
def github_login_info():
    repo = updater.config().get("repo") or ""
    port = request.host.rsplit(":", 1)[-1] if ":" in (request.host or "") else PORT
    return jsonify(available=bool(ghlogin.client_id(get_settings(get_db()))), home=f"https://github.com/{repo}" if repo else "https://github.com",
                   callback=f"http://127.0.0.1:{int(port)}")


@app.post("/api/github/login/start")
def github_login_start():
    """Sign in with GitHub, step 1: get the short code the person approves on github.com."""
    db = get_db()
    b = request.get_json(silent=True) or {}
    if (b.get("client_id") or "").strip():
        set_setting(db, "github_client_id", b["client_id"].strip())
        db.commit()
    cid = ghlogin.client_id(get_settings(db))
    if not cid:
        return error("Paste the Client ID of your GitHub OAuth app first.")
    try:
        return jsonify(ghlogin.start(cid))
    except ghlogin.LoginError as exc:
        return error(str(exc), 502)


@app.post("/api/github/login/poll")
def github_login_poll():
    """Step 2: has the person approved? If so, connect groups and library sync in one go."""
    db = get_db()
    code = str((request.get_json(silent=True) or {}).get("code") or "")
    try:
        r = ghlogin.poll(code)
        if r["status"] != "ok":
            return jsonify({k: v for k, v in r.items() if k != "token"})
        token = r["token"]
        gh = sharing.GitHub(token)
        user = gh.whoami()
        gist = gh.find_or_create_gist()
        repo = ghlogin.ensure_library_repo(token, user)
    except (ghlogin.LoginError, sharing.ShareError) as exc:
        return error(str(exc), 502)
    s = get_settings(db)
    set_setting(db, "share_token", token)
    set_setting(db, "share_user", user)
    set_setting(db, "share_gist", gist)
    if not s.get("sync_repo"):      # first time on this computer: the library syncs through your private repository
        set_setting(db, "sync_repo", repo)
        set_setting(db, "sync_token", token)
        set_setting(db, "sync_auto", "1")
    elif s.get("sync_repo") == repo:
        set_setting(db, "sync_token", token)
    acc = _accounts_of(s.get("share_accounts"))
    acc[user] = {"token": token, "gist": gist, "repo": repo}
    set_setting(db, "share_accounts", json.dumps(acc))
    db.commit()
    return jsonify(status="ok", user=user, repo=repo, settings=get_settings(db, secrets=False))


@app.post("/api/shares/setup")
def share_setup():
    """Turn sharing on: find (or create) your secret shared-labels gist with your GitHub token."""
    b = request.get_json(silent=True) or {}
    db = get_db()
    if b.get("forget"):   # delete a saved account (its token) from this computer; if it is the one in use, sign out
        user = str(b["forget"])
        acc = _accounts_of(get_settings(db).get("share_accounts"))
        gone = acc.pop(user, None) or {}
        set_setting(db, "share_accounts", json.dumps(acc))
        if gone.get("token") and get_settings(db).get("sync_token") == gone["token"]:
            set_setting(db, "sync_token", "")
        if get_settings(db).get("share_user") == user:
            for k in ("share_user", "share_gist", "share_token"):
                set_setting(db, k, "")
        db.commit()
        return jsonify(ok=True, settings=get_settings(db, secrets=False))
    if b.get("off"):     # sign out: this computer stops using the account; it stays in the list for a one-click sign-in
        for k in ("share_user", "share_gist"):
            set_setting(db, k, "")
        db.commit()
        return jsonify(ok=True, settings=get_settings(db, secrets=False))
    if b.get("switch"):  # use another saved account
        acc = _accounts_of(get_settings(db).get("share_accounts")).get(str(b["switch"]))
        if not acc:
            return error("That account is not saved on this computer. Connect it with its token.")
        try:
            gh = sharing.GitHub(acc["token"])
            user = gh.whoami()
            gist = acc.get("gist") or gh.find_or_create_gist()
        except sharing.ShareError as exc:
            return error(f"{exc} (If the token expired, remove this account and connect again.)", 502)
        set_setting(db, "share_token", acc["token"])
        set_setting(db, "share_user", user)
        set_setting(db, "share_gist", gist)
        db.commit()
        return jsonify(ok=True, user=user, gist=gist, settings=get_settings(db, secrets=False))
    s = get_settings(db)
    token = (b.get("token") or "").strip() or s.get("share_token") or s.get("sync_token")
    if not token:
        return error("Paste your GitHub token first.")
    gh = sharing.GitHub(token)
    try:
        user = gh.whoami()
        gist = gh.find_or_create_gist()
    except sharing.ShareError as exc:
        return error(str(exc), 502)
    if (b.get("token") or "").strip():
        set_setting(db, "share_token", token.strip())
    set_setting(db, "share_user", user)
    set_setting(db, "share_gist", gist)
    acc = _accounts_of(s.get("share_accounts"))
    acc[user] = {"token": token.strip(), "gist": gist}
    set_setting(db, "share_accounts", json.dumps(acc))
    db.commit()
    return jsonify(ok=True, user=user, gist=gist, settings=get_settings(db, secrets=False))


def _port_in_use(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex(("127.0.0.1", port)) == 0


def _own_window_setting() -> bool:
    """Open PaperShelf in its own window (Chrome/Edge app window) unless turned off in Settings."""
    try:
        db = connect()
        try:
            return get_settings(db).get("own_window", "1") == "1"
        finally:
            db.close()
    except Exception:  # noqa: BLE001
        return True


def _opening_too_often() -> bool:
    """Safety net: if PaperShelf is asked to open its window many times in a few seconds, something
    is starting it in a loop – open a plain browser tab instead of the app."""
    f = HOME / ".opening"
    t = time.time()
    try:
        old = [float(x) for x in f.read_text().split()[-5:]] if f.exists() else []
    except (OSError, ValueError):
        old = []
    recent = [x for x in old if t - x < 15] + [t]
    try:
        f.write_text(" ".join(f"{x:.2f}" for x in recent))
    except OSError:
        pass
    return len(recent) >= 4


def main():
    ap = argparse.ArgumentParser(description="PaperShelf - local reference manager")
    ap.add_argument("--port", type=int, default=PORT)
    ap.add_argument("--no-browser", action="store_true", help="don't open the browser automatically")
    args = ap.parse_args()
    url = f"http://127.0.0.1:{args.port}"

    if os.environ.pop("PAPERSHELF_WAIT_PORT", ""):  # started by an update: the old version is still closing
        for _ in range(150):
            if not _port_in_use(args.port):
                break
            time.sleep(0.2)
        print(f"[{now()}] PaperShelf {APP_VERSION}: started after an update")
    if _port_in_use(args.port):
        print(f"PaperShelf already seems to be running - opening {url}")
        launcher.open_ui(url, _own_window_setting() and not _opening_too_often())
        return

    init_db()
    startup_update(open_browser=not args.no_browser)
    print("\n  PaperShelf is running")
    print(f"  -> open {url} in your browser")
    print(f"  -> library and PDFs are stored in {HOME}")
    print("  -> close this window (or press Ctrl+C) to stop it\n")
    if not args.no_browser:
        own = _own_window_setting()
        threading.Timer(1.2, lambda: launcher.open_ui(url, own)).start()
    def _refresh_icons():
        try:
            launcher.refresh_launchers(args.port, LOG_PATH, APP_VERSION)
        except Exception as exc:  # noqa: BLE001 - never stop the app for an icon
            logging.getLogger("papershelf").warning("refreshing the launcher icon failed: %s", exc)
    threading.Thread(target=_refresh_icons, daemon=True).start()
    threading.Thread(target=auto_sync_loop, daemon=True).start()
    threading.Thread(target=calendar_loop, daemon=True).start()
    threading.Thread(target=share_loop, daemon=True).start()
    threading.Thread(target=live_loop, daemon=True).start()
    threading.Thread(target=inbox_loop, daemon=True).start()
    threading.Thread(target=sjr_watch_loop, daemon=True).start()
    threading.Thread(target=fulltext_loop, daemon=True).start()
    threading.Thread(target=abstracts_loop, daemon=True).start()
    WATCHER.start()
    import flask.cli
    logging.getLogger("werkzeug").setLevel(logging.ERROR)  # keep the Terminal window quiet
    flask.cli.show_server_banner = lambda *a, **k: None
    from werkzeug.serving import make_server
    srv = make_server("127.0.0.1", args.port, app, threaded=True)
    SERVER["srv"] = srv
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        return
    finally:
        srv.server_close()
        LIVE.goodbye()
    STOP.set()
    WATCHER.stop()
    if not SERVER["restart"]:
        print("\n  PaperShelf has stopped. You can close this window.\n")
    if SERVER["restart"]:
        print("\n  Restarting PaperShelf with the new version...\n")
        if os.name == "nt" and updater.spawn_detached():
            # Windows: the new version runs as its own background process; this one ends here
            print("  PaperShelf restarted in the background with the new version – you can close this window.\n")
            sys.stdout.flush()
            os._exit(0)
        updater.relaunch()


if __name__ == "__main__":
    main()
