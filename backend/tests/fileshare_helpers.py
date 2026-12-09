"""Well-formed file-share request values, shared by the test modules."""

import base64
import hashlib
import os

from app.fileshare import _ciphertext_size

SALT = 'S' * 22


def token(seed: str = 'key') -> str:
	"""A well-formed lookup token, as the browser derives one."""
	return base64.urlsafe_b64encode(hashlib.sha256(seed.encode()).digest()).rstrip(b'=').decode()


def encrypted_name(tag: str = 'n') -> str:
	return tag * 363


def ciphertext(plaintext_bytes: int = 5) -> bytes:
	"""Random bytes the size of an encrypted `plaintext_bytes` file; the server never decrypts."""
	return os.urandom(_ciphertext_size(plaintext_bytes))
