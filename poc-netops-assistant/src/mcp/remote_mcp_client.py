import json
import os
import queue
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any
from urllib.parse import urljoin

from agent.llm_gateway import load_dotenv_file


class SLTMCPRemoteClient:
    """
    Thread-safe Model Context Protocol (MCP 2024-11-05) SSE client for the live
    SLTMobitel MCP Hub (`https://mcphub.sltdigitallab.lk`).

    Maintains a persistent SSE session so customer authentication tokens stored
    server-side by `verify_otp_and_authenticate` remain active across subsequent
    account, billing, usage, and fault-logging tool calls.
    """

    PROTOCOL_VERSION = "2024-11-05"
    CLIENT_INFO = {
        "name": "sltmobitel-sovereign-ai-platform",
        "version": "1.1.0",
    }

    def __init__(self, env_path: Path | None = None):
        resolved_env = env_path or (Path(__file__).resolve().parents[2] / ".env")
        load_dotenv_file(resolved_env)
        self.base_url = os.getenv("SLT_MCP_HUB_URL", "").strip().rstrip("/")
        self.header_name = os.getenv("SLT_MCP_HUB_HEADER_NAME", "X-API-Key").strip() or "X-API-Key"
        self.api_key = os.getenv("SLT_MCP_HUB_API_KEY", "").strip()

        self._lock = threading.RLock()
        self._connect_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._ready_event = threading.Event()

        self._sse_thread: threading.Thread | None = None
        self._sse_response: Any = None
        self._message_url: str | None = None
        self._connected: bool = False
        self._server_info: dict[str, Any] = {}
        self._tools_cache: list[dict[str, Any]] = []
        self._last_error: str | None = None

        self._rpc_id = 0
        self._pending: dict[int, queue.Queue] = {}

    @property
    def is_configured(self) -> bool:
        placeholders = ("replace_", "insert_", "paste_your", "<your-")
        if not self.base_url or not self.api_key:
            return False
        low_url = self.base_url.lower()
        low_key = self.api_key.lower()
        if any(p in low_url or p in low_key for p in placeholders):
            return False
        return self.base_url.startswith(("http://", "https://")) and len(self.api_key) > 6

    def _auth_headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {
            self.header_name: self.api_key,
            "User-Agent": "SLTMobitel-Sovereign-AI/1.1",
        }
        if extra:
            headers.update(extra)
        return headers

    def _next_id(self) -> int:
        with self._lock:
            self._rpc_id += 1
            return self._rpc_id

    def _fail_all_pending(self, reason: str) -> None:
        with self._lock:
            pending_items = list(self._pending.items())
            self._pending.clear()
        for _, q in pending_items:
            try:
                q.put_nowait({"error": {"code": -32000, "message": reason}})
            except Exception:
                pass

    def close(self) -> None:
        self._stop_event.set()
        self._connected = False
        self._message_url = None
        resp = self._sse_response
        self._sse_response = None
        if resp is not None:
            try:
                resp.close()
            except Exception:
                pass
        self._fail_all_pending("MCP Hub SSE connection closed.")

    def _sse_reader_loop(self, sse_url: str) -> None:
        req = urllib.request.Request(
            sse_url,
            headers=self._auth_headers({"Accept": "text/event-stream", "Cache-Control": "no-cache"}),
            method="GET",
        )
        try:
            resp = urllib.request.urlopen(req, timeout=300)
            self._sse_response = resp
            event_type: str | None = None
            data_lines: list[str] = []

            while not self._stop_event.is_set():
                raw = resp.readline()
                if not raw:
                    break
                line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                if line.startswith("event:"):
                    event_type = line[6:].strip()
                elif line.startswith("data:"):
                    data_lines.append(line[5:].strip())
                elif line == "":
                    if event_type or data_lines:
                        self._handle_sse_event(event_type or "message", "\n".join(data_lines))
                        event_type = None
                        data_lines = []
        except Exception as exc:
            self._last_error = f"SSE stream error: {exc}"
        finally:
            self._connected = False
            self._message_url = None
            self._ready_event.set()
            self._fail_all_pending(self._last_error or "MCP Hub SSE stream disconnected.")

    def _handle_sse_event(self, event_type: str, data: str) -> None:
        if event_type == "endpoint":
            self._message_url = urljoin(self.base_url + "/", data.lstrip("/")) if data.startswith("/") else data
            self._ready_event.set()
            return

        if not data:
            return
        try:
            payload = json.loads(data)
        except Exception:
            return

        rpc_id = payload.get("id")
        if rpc_id is not None:
            with self._lock:
                q = self._pending.pop(rpc_id, None)
            if q is not None:
                q.put(payload)

    def _post_jsonrpc(self, payload: dict[str, Any], timeout: float = 15.0) -> None:
        if not self._message_url:
            raise RuntimeError("MCP Hub message endpoint is not initialized.")
        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            self._message_url,
            data=body,
            headers=self._auth_headers({"Content-Type": "application/json", "Accept": "application/json"}),
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp.read()

    def _send_request(self, method: str, params: dict[str, Any] | None = None, timeout: float = 20.0) -> dict[str, Any]:
        rpc_id = self._next_id()
        waiter: queue.Queue = queue.Queue(maxsize=1)
        with self._lock:
            self._pending[rpc_id] = waiter

        try:
            self._post_jsonrpc(
                {
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "method": method,
                    "params": params or {},
                },
                timeout=min(timeout, 15.0),
            )
            response = waiter.get(timeout=timeout)
        except Exception:
            with self._lock:
                self._pending.pop(rpc_id, None)
            raise

        if "error" in response:
            err = response["error"]
            msg = err.get("message", str(err)) if isinstance(err, dict) else str(err)
            raise RuntimeError(f"MCP RPC error ({method}): {msg}")
        return response.get("result", {})

    def ensure_connected(self, timeout: float = 12.0) -> bool:
        if not self.is_configured:
            self._last_error = "SLT_MCP_HUB_URL or SLT_MCP_HUB_API_KEY is not configured."
            return False

        if self._connected and self._message_url and self._sse_thread and self._sse_thread.is_alive():
            return True

        with self._connect_lock:
            if self._connected and self._message_url and self._sse_thread and self._sse_thread.is_alive():
                return True

            self.close()
            self._stop_event.clear()
            self._ready_event.clear()
            self._last_error = None

            sse_url = self.base_url if self.base_url.endswith("/sse") else f"{self.base_url}/sse"
            self._sse_thread = threading.Thread(
                target=self._sse_reader_loop,
                args=(sse_url,),
                name="slt-mcp-hub-sse",
                daemon=True,
            )
            self._sse_thread.start()

            if not self._ready_event.wait(timeout=timeout) or not self._message_url:
                self._last_error = self._last_error or "Timed out waiting for MCP Hub SSE endpoint."
                self.close()
                return False

            try:
                init_res = self._send_request(
                    "initialize",
                    {
                        "protocolVersion": self.PROTOCOL_VERSION,
                        "capabilities": {},
                        "clientInfo": self.CLIENT_INFO,
                    },
                    timeout=timeout,
                )
                self._server_info = init_res.get("serverInfo", {})
                self._post_jsonrpc({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}}, timeout=8.0)
                self._connected = True
                return True
            except Exception as exc:
                self._last_error = f"MCP initialize failed: {exc}"
                self.close()
                return False

    def list_tools(self, refresh: bool = False, timeout: float = 12.0) -> list[dict[str, Any]]:
        if self._tools_cache and not refresh:
            return list(self._tools_cache)
        if not self.ensure_connected(timeout=timeout):
            return []
        try:
            res = self._send_request("tools/list", {}, timeout=timeout)
            self._tools_cache = res.get("tools", [])
            return list(self._tools_cache)
        except Exception as exc:
            self._last_error = str(exc)
            return []

    @staticmethod
    def _extract_tool_payload(result: dict[str, Any]) -> tuple[Any, str, bool]:
        is_error = bool(result.get("isError", False))
        raw_text = ""

        # FastMCP / MCP 2025 structuredContent
        sc = result.get("structuredContent")
        if isinstance(sc, dict) and "result" in sc:
            raw_text = str(sc["result"])
        else:
            content = result.get("content", [])
            if isinstance(content, list):
                text_parts = [
                    str(item.get("text", ""))
                    for item in content
                    if isinstance(item, dict) and item.get("type") == "text"
                ]
                raw_text = "\n".join(p for p in text_parts if p).strip()

        parsed: Any = raw_text
        if raw_text:
            try:
                parsed = json.loads(raw_text)
            except Exception:
                parsed = raw_text
        elif sc is not None:
            parsed = sc

        return parsed, raw_text, is_error

    def call_tool(
        self,
        tool_name: str,
        arguments: dict[str, Any] | None = None,
        timeout: float = 20.0,
    ) -> dict[str, Any]:
        """Calls a remote MCP tool on `mcphub.sltdigitallab.lk` with automatic 1x reconnect."""
        for attempt in range(2):
            if not self.ensure_connected(timeout=min(timeout, 12.0)):
                return {
                    "ok": False,
                    "tool": tool_name,
                    "data": None,
                    "raw_text": "",
                    "error": self._last_error or "Could not connect to SLTMobitel MCP Hub.",
                }
            try:
                res = self._send_request(
                    "tools/call",
                    {"name": tool_name, "arguments": arguments or {}},
                    timeout=timeout,
                )
                parsed, raw_text, is_error = self._extract_tool_payload(res)
                return {
                    "ok": not is_error,
                    "tool": tool_name,
                    "data": parsed,
                    "raw_text": raw_text,
                    "error": raw_text if is_error else None,
                }
            except Exception as exc:
                self._last_error = str(exc)
                if attempt == 0:
                    self.close()
                    time.sleep(0.25)
                    continue
                return {
                    "ok": False,
                    "tool": tool_name,
                    "data": None,
                    "raw_text": "",
                    "error": str(exc),
                }

        return {
            "ok": False,
            "tool": tool_name,
            "data": None,
            "raw_text": "",
            "error": self._last_error or "Unknown MCP Hub error.",
        }

    def get_status(self) -> dict[str, Any]:
        """Returns non-sensitive connection & configuration metadata."""
        return {
            "configured": self.is_configured,
            "connected": bool(self._connected and self._sse_thread and self._sse_thread.is_alive()),
            "endpoint": self.base_url if self.is_configured else None,
            "header_name": self.header_name if self.is_configured else None,
            "server_info": self._server_info or None,
            "tools_count": len(self._tools_cache),
            "last_error": self._last_error,
        }
