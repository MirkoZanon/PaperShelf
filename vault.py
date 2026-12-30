"""vault.py - encryption of what PaperShelf keeps on GitHub.

Keys
----
* Every encrypted group (or document shared on its own) has one random key. It travels inside the invitation (already encrypted for
  the person, see inbox.py) or at the end of the code, and is never written on GitHub in the clear.
* The RECOVERY CODE (144 random bits) is kept in a private repository of the person, "papershelf-keys" (apart from the library, so that who
  gets to see only the library can't open it), or, if they prefer or their token can't do that, only by them. It opens the "vault": a small encrypted file in the person's own
  groups gist with the keys of all their groups. The keys of the CVs and profiles in the library repository come from the same code.
* Every computer has a key pair. The private half never leaves it; the public half is a file "device-<id>.json" in the same gist. Thus the
  computers of one person hand the recovery code to each other, and a member who turns encryption on in an existing group can
  give its key to the others.

What it protects from: whoever has only an old link or a gist address, and, when the person keeps the code, GitHub reading the files. What it doesn't: who controls the GitHub
account of a member could add a computer to it; and a person who was in a group keeps the key they had.

Cipher: XChaCha20-Poly1305 (libsodium, through PyNaCl). The purpose of each file and its owner are authenticated with it, so a file
can't be passed off as another. The text is compressed and its length rounded before it is encrypted.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import zlib

try:
    from nacl.bindings import crypto_aead_xchacha20poly1305_ietf_decrypt as _dec, crypto_aead_xchacha20poly1305_ietf_encrypt as _enc
    from nacl.exceptions import CryptoError
    from nacl.public import PrivateKey, PublicKey, SealedBox
except Exception:  # noqa: BLE001 - not installed, or it doesn't load on this computer
    PrivateKey, CryptoError = None, ValueError

MAX_PLAIN = 200 * 1024 * 1024
BLOCK = 512
KEY_RE = re.compile(r"^[A-Za-z0-9_-]{43}$")
DEVICE_RE = re.compile(r"^device-([a-f0-9]{12})\.json$")
MISSING = ("A library that PaperShelf needs for encryption (PyNaCl) is missing on this computer: close PaperShelf and open it again with "
           "its start file.")


class VaultError(Exception):
    """It can't be opened: another key, or a damaged file."""


def available() -> bool:
    return PrivateKey is not None


# --------------------------------------------------------------------------- one file
def new_key() -> str:
    return base64.urlsafe_b64encode(os.urandom(32)).decode().rstrip("=")


def _raw(key: str) -> bytes:
    if not isinstance(key, str) or not KEY_RE.match(key):
        raise VaultError("Not a key.")
    return base64.urlsafe_b64decode(key + "=")


def seal(key: str, data, ctx: str) -> str:
    if not available():
        raise VaultError(MISSING)
    z = zlib.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode(), 6)
    z = len(z).to_bytes(4, "big") + z
    z += b"\0" * (-len(z) % BLOCK)
    nonce = os.urandom(24)
    return base64.b64encode(nonce + _enc(z, ctx.encode(), nonce, _raw(key))).decode()


def unseal(key: str, box: str, ctx: str):
    if not available():
        raise VaultError(MISSING)
    try:
        raw = base64.b64decode(box)
        z = _dec(raw[24:], ctx.encode(), raw[:24], _raw(key))
        d = zlib.decompressobj()
        out = d.decompress(z[4:4 + int.from_bytes(z[:4], "big")], MAX_PLAIN)
        if d.unconsumed_tail:
            raise VaultError("Too large.")
        return json.loads(out)
    except (CryptoError, ValueError, TypeError, zlib.error, RecursionError) as exc:
        raise VaultError("It can't be opened with this key.") from exc


# --------------------------------------------------------------------------- the recovery code
def new_code() -> str:
    r = os.urandom(18)
    return _show(r + hashlib.sha256(r).digest()[:2])


def _show(raw: bytes) -> str:
    s = base64.b32encode(raw).decode()
    return "-".join(s[i:i + 4] for i in range(0, 32, 4))


def read_code(text: str) -> str:
    """The code as PaperShelf writes it, '' if there is a mistake in it."""
    s = re.sub(r"[^A-Z0-9]", "", str(text or "").upper()).replace("0", "O").replace("1", "I").replace("8", "B")
    try:
        raw = base64.b32decode(s) if len(s) == 32 else b""
    except ValueError:
        return ""
    return _show(raw) if raw and hashlib.sha256(raw[:18]).digest()[:2] == raw[18:] else ""


def key_of(code: str, use: str) -> str:
    """The key for one use ("vault", "library") that comes from a recovery code."""
    raw = base64.b32decode(code.replace("-", ""))
    return base64.urlsafe_b64encode(hashlib.blake2b(use.encode(), key=raw, digest_size=32, person=b"papershelf-key").digest()).decode().rstrip("=")


# --------------------------------------------------------------------------- the computers
def new_device() -> str:
    return base64.b64encode(bytes(PrivateKey.generate())).decode()


def public_of(private: str) -> str:
    return base64.b64encode(bytes(PrivateKey(base64.b64decode(private)).public_key)).decode()


def key_id(public: str) -> str:
    return hashlib.sha256(base64.b64decode(public)).hexdigest()[:12]


def public_ok(v) -> bool:
    try:
        return isinstance(v, str) and len(base64.b64decode(v, validate=True)) == 32
    except ValueError:
        return False


def devices(files) -> list:
    """The public keys of the computers of the owner of a gist."""
    out = []
    for name, raw in (files or {}).items():
        m = DEVICE_RE.match(name)
        if not m:
            continue
        try:
            k = json.loads(raw or "")["key"]
        except (ValueError, TypeError, KeyError):
            continue
        if public_ok(k) and key_id(k) == m.group(1):
            out.append(k)
    return sorted(out)[:40]


def give(publics, text: str, ctx: str) -> dict:
    """{computer: `text` encrypted for it}"""
    raw = json.dumps({"for": ctx, "v": text}).encode()
    return {key_id(p): base64.b64encode(SealedBox(PublicKey(base64.b64decode(p))).encrypt(raw)).decode() for p in publics}


def take(privates, boxes, ctx: str) -> str:
    """What was given to one of these private keys, '' if nothing."""
    for k in privates if available() and isinstance(boxes, dict) else ():
        try:
            box = boxes.get(key_id(public_of(k)))
            d = json.loads(SealedBox(PrivateKey(base64.b64decode(k))).decrypt(base64.b64decode(box))) if box else {}
            if d.get("for") == ctx and isinstance(d.get("v"), str):
                return d["v"]
        except (CryptoError, ValueError, TypeError, AttributeError):
            continue
    return ""


# --------------------------------------------------------------------------- the files on GitHub
def is_sealed(d) -> bool:
    return isinstance(d, dict) and d.get("papershelf_sealed") == 1 and isinstance(d.get("box"), str)


def list_ctx(sid: str, owner: str) -> str:
    return f"list|{sid}|{owner.lower()}"


def live_ctx(sid: str, owner: str, tag: str) -> str:
    return f"live|{sid}|{owner.lower()}|{tag}"


def seal_list(key: str, st: dict, owner: str, publics=()) -> dict:
    sid = st["id"]
    return {"papershelf_sealed": 1, "id": sid, "box": seal(key, st, list_ctx(sid, owner)),
            **({"to": give(publics, key, "group|" + sid)} if publics else {})}


def seal_file(code: str, rec, name: str) -> str:
    """A CV or a profile, for the library repository."""
    return json.dumps({"papershelf_sealed": 1, "box": seal(key_of(code, "library"), rec, "library|" + name)}, indent=1) + "\n"


def open_file(codes, d, name: str):
    """What is in it, or None if none of the codes opens it."""
    for c in codes:
        try:
            return unseal(key_of(c, "library"), d["box"], "library|" + name)
        except VaultError:
            continue
    return None
