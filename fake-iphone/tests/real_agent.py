"""The real agent server with its scripted model, driven the way the chat page drives it."""

from __future__ import annotations

import json
import os
import pathlib
import socket
import subprocess
import time
import urllib.error
import urllib.request

AGENT = pathlib.Path(__file__).parents[2] / "agent"
START_TIMEOUT = 15


class RealAgent:
    """Reachable from the emulator as 10.0.2.2. Needs `npm ci && npm run build` in agent/."""

    def __init__(self, data_dir: pathlib.Path) -> None:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        self.url = f"http://10.0.2.2:{port}"
        self._local = f"http://127.0.0.1:{port}"
        self._cookie = ""
        environment = {
            "PATH": os.environ["PATH"],
            "PORT": str(port),
            "PUBLIC_URL": self.url,
            "DATA_DIR": str(data_dir),
            "FAKE_MODEL": "1",
        }
        self._process = subprocess.Popen(
            ["node", "dist/server.js"], cwd=AGENT, env=environment, stdout=subprocess.DEVNULL
        )
        try:
            self._wait_until_started()
            link = subprocess.run(
                ["node", "dist/owner-link.js"], cwd=AGENT, env=environment, check=True, capture_output=True, text=True
            )
            self._log_in(link.stdout.strip().partition("#")[2])
        except BaseException:
            self.close()
            raise

    def say(self, text: str) -> dict:
        """Sends a message and returns the state after the agent's turn."""
        lines = self._request("POST", "/api/messages", {"text": text}).splitlines()
        last = json.loads(lines[-1])
        assert last["type"] == "state", last
        return last["state"]

    def approve(self, proposal: dict, confirm_decline: bool = False) -> dict:
        body = {"proposalId": proposal["id"], "confirmDecline": confirm_decline}
        return json.loads(self._request("POST", "/api/proposal/approve", body))

    def pairing_code(self) -> str:
        return json.loads(self._request("POST", "/api/pairing-code", {}))["code"]

    def close(self) -> None:
        self._process.terminate()
        self._process.wait(10)

    def _wait_until_started(self) -> None:
        deadline = time.monotonic() + START_TIMEOUT
        while True:
            try:
                self._request("GET", "/healthz")
                return
            except urllib.error.URLError:
                assert self._process.poll() is None, "the agent did not start; is it built?"
                assert time.monotonic() < deadline, "the agent does not answer"
                time.sleep(0.1)

    def _log_in(self, token: str) -> None:
        response = self._open("POST", "/api/login", {"token": token})
        self._cookie = response.headers["Set-Cookie"].partition(";")[0]

    def _request(self, method: str, path: str, body: dict | None = None) -> str:
        with self._open(method, path, body) as response:
            return response.read().decode()

    def _open(self, method: str, path: str, body: dict | None = None):
        headers = {"Content-Type": "application/json", "Origin": self.url, "Cookie": self._cookie}
        data = None if body is None else json.dumps(body).encode()
        return urllib.request.urlopen(urllib.request.Request(self._local + path, data, headers, method=method), timeout=60)
