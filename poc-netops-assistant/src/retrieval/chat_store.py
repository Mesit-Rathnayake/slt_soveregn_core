import json
import re
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path


class CustomerChatStore:
    """
    Thread-safe SQLite persistent chat history store for verified Existing Customers.
    Every read/write/delete is scoped strictly by normalized `account_id` (connection number)
    to prevent cross-account (IDOR) data access.
    """

    def __init__(self, db_path: Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()

    @staticmethod
    def normalize_account(raw: str) -> str:
        digits = re.sub(r"\D", "", str(raw or ""))
        if digits.startswith("94") and len(digits) == 11:
            digits = "0" + digits[2:]
        return digits

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def _init_schema(self):
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS chat_sessions (
                    session_id TEXT PRIMARY KEY,
                    account_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    service_segment TEXT NOT NULL DEFAULT 'Fibre',
                    session_memory_json TEXT NOT NULL DEFAULT '{}',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_chat_sessions_account
                    ON chat_sessions (account_id, updated_at DESC);

                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    user_input TEXT NOT NULL,
                    agent_response_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES chat_sessions(session_id) ON DELETE CASCADE
                );
                CREATE INDEX IF NOT EXISTS idx_chat_messages_session
                    ON chat_messages (session_id, id ASC);
                """
            )

    @staticmethod
    def _make_title(first_prompt: str) -> str:
        cleaned = re.sub(r"\s+", " ", (first_prompt or "").strip())
        if not cleaned:
            return "New Support Chat"
        return cleaned if len(cleaned) <= 52 else cleaned[:49].rstrip() + "..."

    def append_turn(
        self,
        account_id: str,
        user_input: str,
        agent_response: dict,
        *,
        session_id: str | None = None,
        service_segment: str = "Fibre",
        session_memory: dict | None = None,
    ) -> dict:
        acc = self.normalize_account(account_id)
        if not acc:
            raise ValueError("Valid account identifier is required to persist chat history.")

        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        mem_json = json.dumps(session_memory or {}, ensure_ascii=False)
        resp_json = json.dumps(agent_response, ensure_ascii=False)

        with self._lock, self._connect() as conn:
            sid = (session_id or "").strip()
            existing = None
            if sid:
                existing = conn.execute(
                    "SELECT session_id, account_id, title FROM chat_sessions WHERE session_id = ?",
                    (sid,),
                ).fetchone()
                # Never allow appending into another subscriber's session
                if existing and existing["account_id"] != acc:
                    sid = ""
                    existing = None

            if not existing:
                sid = sid or f"chat-{uuid.uuid4().hex[:10]}"
                title = self._make_title(user_input)
                conn.execute(
                    """
                    INSERT INTO chat_sessions
                        (session_id, account_id, title, service_segment, session_memory_json, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (sid, acc, title, service_segment or "Fibre", mem_json, now, now),
                )
            else:
                title = existing["title"]
                conn.execute(
                    """
                    UPDATE chat_sessions
                    SET updated_at = ?, session_memory_json = ?
                    WHERE session_id = ? AND account_id = ?
                    """,
                    (now, mem_json, sid, acc),
                )

            conn.execute(
                """
                INSERT INTO chat_messages (session_id, user_input, agent_response_json, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (sid, user_input, resp_json, now),
            )

        return {"session_id": sid, "title": title, "updated_at": now}

    def list_sessions(self, account_id: str, limit: int = 25) -> list[dict]:
        acc = self.normalize_account(account_id)
        if not acc:
            return []
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT
                    s.session_id,
                    s.title,
                    s.service_segment,
                    s.created_at,
                    s.updated_at,
                    COUNT(m.id) AS message_count
                FROM chat_sessions s
                LEFT JOIN chat_messages m ON m.session_id = s.session_id
                WHERE s.account_id = ?
                GROUP BY s.session_id
                ORDER BY s.updated_at DESC
                LIMIT ?
                """,
                (acc, max(1, min(int(limit), 50))),
            ).fetchall()
            return [dict(r) for r in rows]

    def get_session(self, account_id: str, session_id: str) -> dict | None:
        acc = self.normalize_account(account_id)
        if not acc or not session_id:
            return None
        with self._lock, self._connect() as conn:
            sess = conn.execute(
                """
                SELECT session_id, account_id, title, service_segment, session_memory_json, created_at, updated_at
                FROM chat_sessions
                WHERE session_id = ? AND account_id = ?
                """,
                (session_id.strip(), acc),
            ).fetchone()
            if not sess:
                return None

            msgs = conn.execute(
                """
                SELECT user_input, agent_response_json, created_at
                FROM chat_messages
                WHERE session_id = ?
                ORDER BY id ASC
                """,
                (sess["session_id"],),
            ).fetchall()

            messages = []
            for m in msgs:
                try:
                    parsed_resp = json.loads(m["agent_response_json"])
                except Exception:
                    parsed_resp = {"answer_markdown": "", "key_points": []}
                messages.append(
                    {
                        "user_input": m["user_input"],
                        "agent_response": parsed_resp,
                        "created_at": m["created_at"],
                    }
                )

            try:
                mem = json.loads(sess["session_memory_json"] or "{}")
            except Exception:
                mem = {}

            return {
                "session_id": sess["session_id"],
                "title": sess["title"],
                "service_segment": sess["service_segment"],
                "created_at": sess["created_at"],
                "updated_at": sess["updated_at"],
                "session_memory": mem,
                "messages": messages,
            }

    def delete_session(self, account_id: str, session_id: str) -> bool:
        acc = self.normalize_account(account_id)
        if not acc or not session_id:
            return False
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM chat_sessions WHERE session_id = ? AND account_id = ?",
                (session_id.strip(), acc),
            )
            return cur.rowcount > 0
