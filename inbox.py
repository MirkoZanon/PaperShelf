"""inbox.py - invitations by GitHub username alone (no code to send).

A group or a document is reached with its code (see sharing.py), and whoever has the code can read it. To hand it over
without e-mail, every PaperShelf connected to GitHub has a "mailbox": a small PUBLIC gist, found from the username, with
one public key per computer. The person who invites encrypts the code for those keys and leaves it there as a comment;
only the PaperShelf of that person has the private keys (they never leave their computers).

What everybody can see on GitHub: that the person uses PaperShelf, and who left them an invitation and when. Not what it
is about: the title, the role and the code are inside the encrypted part, which always has a round length.

Who sent it: GitHub signs comments with the author's account. The name is also inside the encrypted part, together with the
receiver's, so a comment copied by somebody else, or into another mailbox, is ignored. Nothing enters a library before the
person accepts. The encryption is libsodium's sealed box (PyNaCl); without that library the code still works as before.
"""
from __future__ import annotations

import base64
import hashlib
import json
import re
from datetime import datetime, timezone

import sharing
from sharing import API, ShareError

try:
    from nacl.exceptions import CryptoError
    from nacl.public import PrivateKey, PublicKey, SealedBox
except Exception:  # noqa: BLE001 - not installed, or it doesn't load on this computer
    PrivateKey, CryptoError = None, ValueError

DESCRIPTION = "PaperShelf mailbox (managed by the PaperShelf app – encrypted invitations)"
ABOUT = "papershelf-mailbox.md"
ABOUT_TEXT = """# PaperShelf mailbox

This gist is managed by [PaperShelf](https://github.com/MirkoZanon/PaperShelf). Other people's PaperShelf leaves invitations
to groups and documents here, as encrypted comments that only its owner can read. The files hold public keys, nothing secret.

To close it: PaperShelf → Settings → Groups → “Let people invite me with my GitHub username”.
"""
PREFIX = "PaperShelf invitation:"
KEY_FILE = re.compile(r"^key-([a-f0-9]{12})\.json$")
VERSION = 2            # 2: this computer can open encrypted groups (PaperShelf 4.47)
MAX_KEYS = 12          # computers of one person
MAX_PENDING = 50
PER_SENDER = 10
BLOCK = 512


def available() -> bool:
    return PrivateKey is not None


# --------------------------------------------------------------------------- keys and messages
def new_key() -> str:
    return base64.b64encode(bytes(PrivateKey.generate())).decode()


def _private(key: str):
    return PrivateKey(base64.b64decode(key))


def public_of(key: str) -> str:
    return base64.b64encode(bytes(_private(key).public_key)).decode()


def key_id(public: str) -> str:
    return hashlib.sha256(base64.b64decode(public)).hexdigest()[:12]


def _public_ok(v) -> bool:
    try:
        return isinstance(v, str) and len(base64.b64decode(v, validate=True)) == 32
    except ValueError:
        return False


def _text(v, n) -> str:
    return " ".join(str(v or "").split())[:n]


def seal(publics, *, sender: str, to: str, code: str, title: str, kind: str, role: str, name: str = "") -> str:
    """The comment to leave in the mailbox of `to`."""
    raw = json.dumps({"from": sender, "to": to, "code": code, "title": _text(title, 200), "kind": "doc" if kind == "doc" else "group",
                      "role": "reader" if role == "reader" else "editor", "name": _text(name, 60)}, ensure_ascii=False).encode()
    raw += b" " * (-len(raw) % BLOCK)          # the length says nothing about the title
    out = {key_id(p): base64.b64encode(SealedBox(PublicKey(base64.b64decode(p))).encrypt(raw)).decode() for p in publics}
    return f"You have an invitation in PaperShelf: open the app to see it.\n\n{PREFIX} " + json.dumps({"v": 1, "to": out})


def unseal(key: str, body: str, author: str, me: str):
    """The invitation in a comment written by `author`, or None if it isn't one, isn't for this computer, or isn't genuine."""
    _, found, data = (body or "").partition(PREFIX)
    if not found or len(data) > 65536:
        return None
    try:
        box = json.loads(data.strip())["to"][key_id(public_of(key))]
        d = json.loads(SealedBox(_private(key)).decrypt(base64.b64decode(box)))
        owner, src, lid = sharing.parse_code(d["code"])
        ok = (lid and sharing.is_gist(src) and owner.lower() == author.lower()           # it leads to the author's own copy
              and d["from"].lower() == author.lower() and d["to"].lower() == me.lower())
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError, CryptoError, ShareError):
        return None
    if not ok:
        return None
    return {"from": author, "name": _text(d.get("name"), 60), "title": _text(d.get("title"), 200) or "Untitled", "sid": lid, "code": d["code"],
            "kind": "doc" if d.get("kind") == "doc" else "group", "role": "reader" if d.get("role") == "reader" else "editor"}


# --------------------------------------------------------------------------- GitHub
def _get(gh, url, **params):
    return gh._req("GET", url, headers=gh._headers(), params=params or None)


def _check(r, ok=(200,)):
    if r.status_code == 401:
        raise ShareError(sharing.TOKEN_REFUSED)
    if r.status_code not in ok:
        raise ShareError(f"GitHub answered {r.status_code}.")
    return r


def account(gh, name: str) -> str:
    """The username as GitHub writes it, '' if nobody has it."""
    r = _get(gh, f"{API}/users/{name}")
    return "" if r.status_code == 404 else str(_check(r).json().get("login") or "")


def find(gh, user: str) -> str:
    """The mailbox of a user ('' if they have none): their oldest public gist with the mailbox file."""
    found = []
    for page in range(1, 11):
        r = _get(gh, f"{API}/users/{user}/gists", per_page=100, page=page)
        if r.status_code == 404:
            break
        batch = _check(r).json()
        found += [(str(g.get("created_at") or ""), str(g.get("id") or "")) for g in batch
                  if ABOUT in (g.get("files") or {}) and ((g.get("owner") or {}).get("login") or "").lower() == user.lower()]
        if len(batch) < 100:
            break
    return min(found)[1] if found else ""


def keys(gh, gid: str, user: str) -> list:
    """The public keys in a mailbox, the newest first."""
    r = _get(gh, f"{API}/gists/{gid}")
    if r.status_code == 404:
        return []
    d = _check(r).json()
    if ((d.get("owner") or {}).get("login") or "").lower() != user.lower():
        return []
    out, new = [], set()
    for name, f in (d.get("files") or {}).items():
        try:
            m, x = KEY_FILE.match(name), json.loads((f or {}).get("content") or "")
        except ValueError:
            continue
        if m and isinstance(x, dict) and _public_ok(x.get("key")) and key_id(x["key"]) == m.group(1):
            out.append((str(x.get("at") or ""), x["key"]))
            if isinstance(x.get("v"), int) and x["v"] >= 2:
                new.add(x["key"])
    _NEW[gid] = new
    return [k for _at, k in sorted(out, reverse=True)[:MAX_KEYS]]


_NEW = {}      # mailbox -> the keys in it of computers that can open encrypted groups, when it was last read


def up_to_date(gid: str) -> set:
    return _NEW.get(gid) or set()


def ensure(gh, user: str, key: str, gid: str = "") -> str:
    """Your mailbox, with the key of this computer in it: found, or created. Returns its id."""
    public = public_of(key)
    gid = find(gh, user) or gid
    if gid:
        have = keys(gh, gid, user)
        if public in have and public in up_to_date(gid):
            return gid
    mine = {f"key-{key_id(public)}.json": {"content": json.dumps({"papershelf_mailbox": 1, "key": public, "v": VERSION,
                                                                 "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}) + "\n"}}
    if gid:
        r = gh._req("PATCH", f"{API}/gists/{gid}", headers=gh._headers(), json={"files": mine})
        if r.status_code != 404:
            _check(r)
            return gid
    r = gh._req("POST", f"{API}/gists", headers=gh._headers(), json={
        "description": DESCRIPTION, "public": True, "files": {ABOUT: {"content": ABOUT_TEXT}, **mine}})
    if r.status_code in (403, 404, 422):
        raise ShareError(sharing.NEEDS_GISTS)
    return _check(r, (200, 201)).json()["id"]


def close(gh, user: str, gid: str = ""):
    gid = find(gh, user) or gid
    if gid:
        _check(gh._req("DELETE", f"{API}/gists/{gid}", headers=gh._headers()), (204, 404))


def send(gh, gid: str, body: str) -> int:
    r = gh._req("POST", f"{API}/gists/{gid}/comments", headers=gh._headers(), json={"body": body})
    if r.status_code in (403, 404):
        raise ShareError("GitHub did not let PaperShelf leave the invitation there.")
    return int(_check(r, (200, 201)).json()["id"])


def remove(gh, gid: str, cid: int) -> bool:
    """Take a comment out of a mailbox: its owner can, and who wrote it too. False if it was no longer there."""
    return _check(gh._req("DELETE", f"{API}/gists/{gid}/comments/{int(cid)}", headers=gh._headers()), (204, 404)).status_code == 204


_SEEN = {}      # (mailbox, token) -> (etag, comments): looking again costs nothing when nothing changed


def comments(gh, gid: str) -> list:
    """What was left in your mailbox, the newest first. Raises when the mailbox is gone."""
    old, h = _SEEN.get((gid, gh.token)), gh._headers()
    first = gh._req("GET", f"{API}/gists/{gid}/comments", params={"per_page": 100}, headers={**h, "If-None-Match": old[0]} if old else h)
    if first.status_code == 304 and old:
        return old[1]
    batch = _check(first).json()
    rows, page = list(batch), 1
    while len(batch) == 100 and page < 5:
        page += 1
        batch = _check(_get(gh, f"{API}/gists/{gid}/comments", per_page=100, page=page)).json()
        rows += batch
    out = [{"id": int(c["id"]), "user": (c.get("user") or {}).get("login") or "", "body": c.get("body") or "", "at": c.get("created_at") or ""}
           for c in rows if isinstance(c, dict) and c.get("id")]
    out.sort(key=lambda c: c["id"], reverse=True)
    if first.headers.get("ETag") and len(rows) < 100:      # (with more pages the first one doesn't say everything)
        _SEEN[(gid, gh.token)] = (first.headers["ETag"], out)
    return out


def read(gh, gid: str, key: str, me: str) -> list:
    """The invitations in your mailbox for this computer: one per person and group, the newest."""
    out, seen, by = [], set(), {}
    for c in comments(gh, gid):
        inv = unseal(key, c["body"], c["user"], me)
        if not inv or c["user"].lower() == me.lower():
            continue
        k = (c["user"].lower(), inv["sid"])
        by[k[0]] = by.get(k[0], 0) + (k not in seen)
        if k in seen or by[k[0]] > PER_SENDER:
            continue
        seen.add(k)
        out.append({"id": c["id"], "at": c["at"], **inv})
        if len(out) >= MAX_PENDING:
            break
    return out
