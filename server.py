"""
Idea Board local server.

Serves the app from the public/ folder so you can test changes on this Mac.
Your board itself is saved in Supabase, not here.

It also hands the old data/board.json to the app (read-only), so the first
sign-in on this Mac can copy those ideas into Supabase.

Run:   python3 server.py
Open:  http://localhost:8065
"""

import json
import os
import sys
import threading
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HOST = "127.0.0.1"  # only reachable from this computer
PORT = int(os.environ.get("PORT", 8065))

APP_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DIR = os.path.join(APP_DIR, "public")
DATA_FILE = os.path.join(APP_DIR, "data", "board.json")


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".webmanifest": "application/manifest+json",
        ".js": "text/javascript",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=PUBLIC_DIR, **kwargs)

    def do_GET(self):
        if self.path == "/api/board":
            return self.send_old_board()
        return super().do_GET()

    def send_old_board(self):
        """The old data/board.json, or null if there isn't one."""
        board = None
        if os.path.exists(DATA_FILE):
            try:
                with open(DATA_FILE, "r", encoding="utf-8") as f:
                    board = json.load(f)
            except (OSError, json.JSONDecodeError) as e:
                print(f"Could not read {DATA_FILE}: {e}")
        body = json.dumps(board).encode("utf-8")
        self.send_response(200)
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
    print("Press Ctrl+C to stop.")
    if "--no-browser" not in sys.argv:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
