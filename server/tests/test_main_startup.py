from http.server import BaseHTTPRequestHandler, HTTPServer
import threading
from server.main import is_server_running


def test_is_server_running_detects_live_health_endpoint():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"status":"ok"}')

        def log_message(self, *_args):
            pass

    srv = HTTPServer(("127.0.0.1", 0), Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        assert is_server_running(port) is True
    finally:
        srv.shutdown()
        srv.server_close()

    assert is_server_running(port) is False
