from __future__ import annotations
import hashlib, hmac, secrets, sqlite3, os
from datetime import datetime, timedelta, timezone
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent.parent / 'crawltrace_users.sqlite3'
ITERATIONS = 310_000
SESSION_DAYS = 7

def _connect():
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con

def init_db():
    with _connect() as con:
        con.execute('''CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE COLLATE NOCASE,
            email TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        )''')
        con.execute('''CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL
        )''')

def _hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, ITERATIONS)
    return f'{salt.hex()}:{digest.hex()}'

def _verify_password(password: str, stored: str) -> bool:
    try:
        salt_hex, digest_hex = stored.split(':', 1)
        return hmac.compare_digest(_hash_password(password, bytes.fromhex(salt_hex)).split(':', 1)[1], digest_hex)
    except (ValueError, TypeError):
        return False

def create_user(username: str, email: str, password: str):
    username, email = username.strip(), email.strip().lower()
    if len(username) < 3 or len(username) > 32:
        raise ValueError('Username must be between 3 and 32 characters.')
    if len(password) < 10:
        raise ValueError('Password must contain at least 10 characters.')
    if len(password) > 128:
        raise ValueError('Password is too long.')
    if '@' not in email or len(email) > 254:
        raise ValueError('Enter a valid email address.')
    try:
        with _connect() as con:
            cur = con.execute('INSERT INTO users(username,email,password_hash,created_at) VALUES(?,?,?,?)',
                (username, email, _hash_password(password), datetime.now(timezone.utc).isoformat()))
            return {'id': cur.lastrowid, 'username': username, 'email': email}
    except sqlite3.IntegrityError:
        raise ValueError('That username or email is already registered.')

def authenticate(identifier: str, password: str):
    with _connect() as con:
        row = con.execute('SELECT * FROM users WHERE username=? OR email=?', (identifier.strip(), identifier.strip().lower())).fetchone()
    if not row or not _verify_password(password, row['password_hash']):
        return None
    return {'id': row['id'], 'username': row['username'], 'email': row['email']}

def create_session(user_id: int):
    token = secrets.token_urlsafe(36)
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    expires = datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)
    with _connect() as con:
        con.execute('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)', (token_hash, user_id, expires.isoformat()))
    return token, expires

def get_user(token: str | None):
    if not token:
        return None
    token_hash = hashlib.sha256(token.encode()).hexdigest()
    with _connect() as con:
        row = con.execute('''SELECT u.id,u.username,u.email,s.expires_at FROM sessions s
            JOIN users u ON u.id=s.user_id WHERE s.token_hash=?''', (token_hash,)).fetchone()
        if not row:
            return None
        if datetime.fromisoformat(row['expires_at']) <= datetime.now(timezone.utc):
            con.execute('DELETE FROM sessions WHERE token_hash=?', (token_hash,))
            return None
        return {'id': row['id'], 'username': row['username'], 'email': row['email']}

def delete_session(token: str | None):
    if token:
        with _connect() as con:
            con.execute('DELETE FROM sessions WHERE token_hash=?', (hashlib.sha256(token.encode()).hexdigest(),))
