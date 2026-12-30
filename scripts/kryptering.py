"""Krypterer og låser opp dataene med en passordfrase.

Metoden er valgt fordi alle nettlesere har den innebygd (WebCrypto):
  1. PBKDF2 (SHA-256) gjør frasen om til en nøkkel. De mange rundene gjør gjetting tregt.
  2. AES-256-GCM krypterer, og avslører om filen er endret eller frasen er feil.
Før kryptering blir dataene gjort om til JSON og pakket med gzip.
tests/las_opp.mjs viser hvordan nettleseren låser opp filen.
"""

from __future__ import annotations

import base64
import gzip
import json
import os
import unicodedata

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

FORMAT = "garmin-dashboard-1"
ROUNDS = 1_000_000  # OWASP anbefaler minst 600 000
MIN_LENGTH = 25
MIN_UNIQUE = 8


class WrongPassphrase(Exception):
    """Frasen passer ikke til filen, eller filen er skadet."""


def normalize(passphrase: str) -> str:
    """Samme frase skal gi samme nøkkel på alle enheter. Nettleseren må gjøre det samme."""
    return unicodedata.normalize("NFC", passphrase).strip()


def is_strong_enough(passphrase: str) -> bool:
    """Stopper bare de korteste frasene. Om frasen er tilfeldig, kan ikke koden vite."""
    text = normalize(passphrase)
    return len(text) >= MIN_LENGTH and len(set(text)) >= MIN_UNIQUE


def _key(passphrase: str, salt: bytes, rounds: int) -> bytes:
    kdf = PBKDF2HMAC(algorithm=SHA256(), length=32, salt=salt, iterations=rounds)
    return kdf.derive(normalize(passphrase).encode("utf-8"))


def encrypt(data: object, passphrase: str) -> dict:
    salt, iv = os.urandom(16), os.urandom(12)
    plain = gzip.compress(json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode())
    secret = AESGCM(_key(passphrase, salt, ROUNDS)).encrypt(iv, plain, None)
    return {
        "format": FORMAT,
        "iterations": ROUNDS,
        "salt": base64.b64encode(salt).decode(),
        "iv": base64.b64encode(iv).decode(),
        "data": base64.b64encode(secret).decode(),
    }


def decrypt(box: dict, passphrase: str) -> object:
    if box.get("format") != FORMAT:
        raise ValueError("ukjent filformat")
    salt, iv, secret = (base64.b64decode(box[name]) for name in ("salt", "iv", "data"))
    try:
        plain = AESGCM(_key(passphrase, salt, box["iterations"])).decrypt(iv, secret, None)
    except InvalidTag:
        raise WrongPassphrase from None
    return json.loads(gzip.decompress(plain))
