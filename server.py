"""
Idea Board server.

Serves the app and stores all board data in data/board.json.

Run:   python3 server.py
Open:  http://localhost:8000
"""

import json
import os
import sys
import tempfile
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"  # only reachable from this computer
PORT = int(os.environ.get("PORT", 8065))

APP_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(APP_DIR, "data")
DATA_FILE = os.path.join(DATA_DIR, "board.json")
MAX_BODY = 10 * 1024 * 1024  # 10 MB

write_lock = threading.Lock()


def read_board():
    """Return the board as a dict, or None if there is no saved board yet."""
    if not os.path.exists(DATA_FILE):
        return None
    with open(DATA_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def write_board(board):
    """Write the board safely: write a temp file, then swap it in."""
    os.makedirs(DATA_DIR, exist_ok=True)
    with write_lock:
        fd, tmp = tempfile.mkstemp(dir=DATA_DIR, suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(board, f, indent=2, ensure_ascii=False)
                f.write("\n")
            os.replace(tmp, DATA_FILE)
        except Exception:
            if os.path.exists(tmp):
                os.remove(tmp)
            raise


def is_valid_board(board):
    return (
        isinstance(board, dict)
        and isinstance(board.get("sheets"), list)
        and len(board["sheets"]) > 0
        and isinstance(board.get("ideas"), list)
    )


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=APP_DIR, **kwargs)

    # --- API ---

    def do_GET(self):
        if self.path == "/api/board":
            try:
                board = read_board()
            except (OSError, json.JSONDecodeError) as e:
                return self.send_json(500, {"error": f"Could not read data/board.json: {e}"})
            return self.send_json(200, board)  # null when there's no file yet
        # Keep the data folder and server code out of the static file server
        if self.path.startswith(("/data", "/server.py", "/.claude")):
            return self.send_error(404)
        return super().do_GET()

    def do_PUT(self):
        if self.path != "/api/board":
            return self.send_error(404)
        length = int(self.headers.get("Content-Length", 0))
        if length <= 0 or length > MAX_BODY:
            return self.send_json(400, {"error": "Missing or too large body"})
        try:
            board = json.loads(self.rfile.read(length))
        except json.JSONDecodeError:
            return self.send_json(400, {"error": "Body is not valid JSON"})
        if not is_valid_board(board):
            return self.send_json(400, {"error": "Board must have sheets and ideas"})
        try:
            write_board(board)
        except OSError as e:
            return self.send_json(500, {"error": f"Could not write data/board.json: {e}"})
        return self.send_json(200, {"ok": True})

    # --- helpers ---

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        # Always load the newest app files after an edit
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        # Only log API calls and errors, not every file request
        if "/api/" in self.path or (args and str(args[1])[0] in "45"):
            super().log_message(fmt, *args)


def main():
    try:
        server = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError:
        print(f"Port {PORT} is already in use. Is the Idea Board already running?")
        print(f"Open http://localhost:{PORT} or stop the other one first.")
        sys.exit(1)

    url = f"http://localhost:{PORT}"
    print(f"Idea Board running at {url}")
    print(f"Data file: {DATA_FILE}")
    print("Press Ctrl+C to stop.")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
