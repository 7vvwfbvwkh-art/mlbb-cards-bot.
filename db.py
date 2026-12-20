"""Хранилище на SQLite. Каждая карточка — отдельный экземпляр в inventory,
поэтому дубликаты можно передавать и обменивать по одной."""
import sqlite3
import threading
import time

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    user_id    INTEGER PRIMARY KEY,
    name       TEXT,
    bp         INTEGER NOT NULL DEFAULT 0,
    last_drop  REAL    NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inventory (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL,
    skin_id     INTEGER NOT NULL,
    obtained_at REAL    NOT NULL
);
CREATE INDEX IF NOT EXISTS inv_owner ON inventory(owner_id, skin_id);
CREATE TABLE IF NOT EXISTS chat_users (
    chat_id INTEGER, user_id INTEGER, PRIMARY KEY (chat_id, user_id)
);
CREATE TABLE IF NOT EXISTS chats (
    chat_id       INTEGER PRIMARY KEY,
    drops_enabled INTEGER NOT NULL DEFAULT 0,
    next_drop     REAL    NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS chat_drops (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id    INTEGER NOT NULL,
    skin_id    INTEGER NOT NULL,
    claimed_by INTEGER
);
CREATE TABLE IF NOT EXISTS trades (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    from_id    INTEGER NOT NULL,
    to_id      INTEGER NOT NULL,
    offer_skin INTEGER NOT NULL,
    want_skin  INTEGER NOT NULL,
    status     TEXT    NOT NULL DEFAULT 'pending',
    created_at REAL    NOT NULL
);
"""


class DB:
    def __init__(self, path: str):
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.executescript(SCHEMA)
        self.lock = threading.Lock()

    def _q(self, sql, args=()):
        with self.lock:
            return self.conn.execute(sql, args).fetchall()

    # --- пользователи ---
    def touch_user(self, user_id: int, name: str, chat_id: int | None = None):
        with self.lock:
            self.conn.execute(
                "INSERT INTO users(user_id, name) VALUES(?, ?) "
                "ON CONFLICT(user_id) DO UPDATE SET name=excluded.name",
                (user_id, name))
            if chat_id is not None and chat_id != user_id:
                self.conn.execute(
                    "INSERT OR IGNORE INTO chat_users VALUES(?, ?)", (chat_id, user_id))

    def user(self, user_id: int):
        rows = self._q("SELECT * FROM users WHERE user_id=?", (user_id,))
        return rows[0] if rows else None

    def try_claim_daily(self, user_id: int, cooldown: int) -> float:
        """0 — можно брать (время уже обновлено), иначе сколько секунд ждать."""
        now = time.time()
        with self.lock:
            row = self.conn.execute(
                "SELECT last_drop FROM users WHERE user_id=?", (user_id,)).fetchone()
            left = row["last_drop"] + cooldown - now
            if left > 0:
                return left
            self.conn.execute("UPDATE users SET last_drop=? WHERE user_id=?", (now, user_id))
            return 0

    def add_bp(self, user_id: int, amount: int):
        self._q("UPDATE users SET bp = bp + ? WHERE user_id=?", (amount, user_id))

    def spend_bp(self, user_id: int, amount: int) -> bool:
        with self.lock:
            cur = self.conn.execute(
                "UPDATE users SET bp = bp - ? WHERE user_id=? AND bp >= ?",
                (amount, user_id, amount))
            return cur.rowcount == 1

    # --- карточки ---
    def add_card(self, user_id: int, skin_id: int):
        self._q("INSERT INTO inventory(owner_id, skin_id, obtained_at) VALUES(?,?,?)",
                (user_id, skin_id, time.time()))

    def count(self, user_id: int, skin_id: int) -> int:
        return self._q("SELECT COUNT(*) c FROM inventory WHERE owner_id=? AND skin_id=?",
                       (user_id, skin_id))[0]["c"]

    def collection(self, user_id: int) -> list[tuple[int, int]]:
        rows = self._q("SELECT skin_id, COUNT(*) c FROM inventory WHERE owner_id=? "
                       "GROUP BY skin_id", (user_id,))
        return [(r["skin_id"], r["c"]) for r in rows]

    def take_card(self, user_id: int, skin_id: int) -> bool:
        """Удалить один экземпляр (для продажи)."""
        with self.lock:
            cur = self.conn.execute(
                "DELETE FROM inventory WHERE id = (SELECT id FROM inventory "
                "WHERE owner_id=? AND skin_id=? LIMIT 1)", (user_id, skin_id))
            return cur.rowcount == 1

    def transfer(self, from_id: int, to_id: int, skin_id: int) -> bool:
        with self.lock:
            cur = self.conn.execute(
                "UPDATE inventory SET owner_id=?, obtained_at=? WHERE id = ("
                "SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1)",
                (to_id, time.time(), from_id, skin_id))
            return cur.rowcount == 1

    # --- обмены ---
    def create_trade(self, from_id, to_id, offer_skin, want_skin) -> int:
        with self.lock:
            cur = self.conn.execute(
                "INSERT INTO trades(from_id, to_id, offer_skin, want_skin, created_at) "
                "VALUES(?,?,?,?,?)", (from_id, to_id, offer_skin, want_skin, time.time()))
            return cur.lastrowid

    def trade(self, trade_id: int):
        rows = self._q("SELECT * FROM trades WHERE id=?", (trade_id,))
        return rows[0] if rows else None

    def set_trade_status(self, trade_id: int, status: str) -> bool:
        with self.lock:
            cur = self.conn.execute(
                "UPDATE trades SET status=? WHERE id=? AND status='pending'",
                (status, trade_id))
            return cur.rowcount == 1

    def execute_trade(self, trade_id: int) -> str:
        """Атомарный обмен. Возвращает 'ok' или причину отказа."""
        with self.lock:
            c = self.conn
            t = c.execute("SELECT * FROM trades WHERE id=?", (trade_id,)).fetchone()
            if not t or t["status"] != "pending":
                return "Этот обмен уже закрыт."
            c.execute("BEGIN IMMEDIATE")
            try:
                a = c.execute("SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1",
                              (t["from_id"], t["offer_skin"])).fetchone()
                b = c.execute("SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1",
                              (t["to_id"], t["want_skin"])).fetchone()
                if not a or not b:
                    c.execute("UPDATE trades SET status='failed' WHERE id=?", (trade_id,))
                    c.execute("COMMIT")
                    return "У кого-то из участников уже нет нужной карточки."
                now = time.time()
                c.execute("UPDATE inventory SET owner_id=?, obtained_at=? WHERE id=?",
                          (t["to_id"], now, a["id"]))
                c.execute("UPDATE inventory SET owner_id=?, obtained_at=? WHERE id=?",
                          (t["from_id"], now, b["id"]))
                c.execute("UPDATE trades SET status='done' WHERE id=?", (trade_id,))
                c.execute("COMMIT")
                return "ok"
            except Exception:
                c.execute("ROLLBACK")
                raise

    # --- чаты и дропы ---
    def set_chat_drops(self, chat_id: int, enabled: bool, next_drop: float):
        self._q("INSERT INTO chats(chat_id, drops_enabled, next_drop) VALUES(?,?,?) "
                "ON CONFLICT(chat_id) DO UPDATE SET drops_enabled=excluded.drops_enabled, "
                "next_drop=excluded.next_drop", (chat_id, int(enabled), next_drop))

    def due_chats(self, now: float) -> list[int]:
        rows = self._q("SELECT chat_id FROM chats WHERE drops_enabled=1 AND next_drop<=?", (now,))
        return [r["chat_id"] for r in rows]

    def set_next_drop(self, chat_id: int, ts: float):
        self._q("UPDATE chats SET next_drop=? WHERE chat_id=?", (ts, chat_id))

    def create_chat_drop(self, chat_id: int, skin_id: int) -> int:
        with self.lock:
            return self.conn.execute(
                "INSERT INTO chat_drops(chat_id, skin_id) VALUES(?,?)",
                (chat_id, skin_id)).lastrowid

    def claim_chat_drop(self, drop_id: int, user_id: int) -> int | None:
        """Первый нажавший забирает. Возвращает skin_id или None."""
        with self.lock:
            cur = self.conn.execute(
                "UPDATE chat_drops SET claimed_by=? WHERE id=? AND claimed_by IS NULL",
                (user_id, drop_id))
            if cur.rowcount != 1:
                return None
            row = self.conn.execute("SELECT skin_id FROM chat_drops WHERE id=?",
                                    (drop_id,)).fetchone()
            self.conn.execute(
                "INSERT INTO inventory(owner_id, skin_id, obtained_at) VALUES(?,?,?)",
                (user_id, row["skin_id"], time.time()))
            return row["skin_id"]

    # --- рейтинг ---
    def owners(self, chat_id: int | None = None):
        """Список (user_id, name, [skin_id,...]) — для подсчёта ценности."""
        if chat_id is None:
            rows = self._q("SELECT u.user_id, u.name, i.skin_id FROM users u "
                           "JOIN inventory i ON i.owner_id=u.user_id")
        else:
            rows = self._q("SELECT u.user_id, u.name, i.skin_id FROM chat_users cu "
                           "JOIN users u ON u.user_id=cu.user_id "
                           "JOIN inventory i ON i.owner_id=u.user_id WHERE cu.chat_id=?",
                           (chat_id,))
        out: dict[int, tuple[str, list[int]]] = {}
        for r in rows:
            out.setdefault(r["user_id"], (r["name"], []))[1].append(r["skin_id"])
        return out
