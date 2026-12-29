"""The phone side of contracts/api.md, with rules chosen by the test."""

from __future__ import annotations

import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CODE = "K7M2QX9P"
TOKEN = "t" * 43
LOGIN_CODE = "c" * 43


def rule(action: str, *names: str, match: str = "exact", riding: bool | None = True, delay: int = 3, **extra) -> dict:
    caller = {"match": match, "names": list(names)} if match == "exact" else {"match": match}
    when = {"caller": caller} | ({} if riding is None else {"riding": riding})
    return {
        "id": str(uuid.uuid4()),
        "version": 1,
        "enabled": True,
        "description": "Test rule",
        "when": when,
        "action": action,
        "delaySeconds": delay,
    } | extra


class FakeAgent:
    """Reachable from the emulator as 10.0.2.2."""

    def __init__(self) -> None:
        self.rules: list[dict] = []
        self.revision = 0
        self.token_valid = True
        self.requests: list[tuple[str, str, str]] = []
        """(method, path, body) of everything the phone ever sent: the evidence for the privacy test."""
        agent = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                agent.requests.append(("GET", self.path, ""))
                if self.path != "/api/rules":
                    self.reply(404, {"error": "not_found"})
                elif not agent.token_valid or self.headers["Authorization"] != f"Bearer {TOKEN}":
                    self.reply(401, {"error": "unauthorized"})
                else:
                    self.reply(200, {"revision": agent.revision, "rules": agent.rules})

            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers["Content-Length"])).decode()
                agent.requests.append(("POST", self.path, body))
                if self.path == "/api/pair" and json.loads(body) == {"code": CODE}:
                    agent.token_valid = True
                    self.reply(200, {"token": TOKEN})
                elif self.path == "/api/login-code" and self.headers["Authorization"] == f"Bearer {TOKEN}":
                    self.reply(200, {"code": LOGIN_CODE})
                else:
                    self.reply(401, {"error": "invalid_code"})

            def reply(self, status: int, body: dict) -> None:
                data = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *args) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://10.0.2.2:{self._server.server_port}"
        threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def publish(self, *rules: dict) -> None:
        self.rules = list(rules)
        self.revision += 1

    def close(self) -> None:
        self._server.shutdown()
