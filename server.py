"""Local or trusted-LAN preview for the AEDI-A Revenue Scanner."""
import argparse
import http.client
import ipaddress
import json
import mimetypes
import re
import socket
import sys
import time
import uuid
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import BoundedSemaphore
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlsplit

try:
    from report import mail_enabled, make_report, send_report
except ImportError:
    make_report = None

ROOT = Path(__file__).resolve().parent
MAX_HTML = 3 * 1024 * 1024
SLOTS = BoundedSemaphore(6)
FILES = {"/": ROOT / "index.html"}
for item in [ROOT / "index.html", ROOT / "styles.css", ROOT / "app.js", *(ROOT / "assets").glob("*")]:
    if item.is_file() and not item.is_symlink():
        FILES["/" + item.relative_to(ROOT).as_posix()] = item


class ImageInventory(HTMLParser):
    """Count visible image candidates from one static page without executing its code."""

    def __init__(self, url):
        super().__init__()
        self.url = url
        self.images = set()
        self.eligible = 0

    def handle_starttag(self, tag, attrs):
        if tag != "img":
            return
        attr = {key: val or "" for key, val in attrs}
        src = next((attr[k].strip() for k in ("data-src", "data-lazy-src", "src", "data-srcset", "srcset")
                    if attr.get(k, "").strip() and not attr[k].startswith("data:")), "")
        if not src or "hidden" in attr or attr.get("aria-hidden") == "true":
            return
        try:
            url = urlsplit(urljoin(self.url, src.split()[0].rstrip(",")))
        except ValueError:
            return
        if url.scheme not in ("https", "http") or not url.hostname:
            return
        key = url.geturl()
        if key in self.images:
            return
        def dimension(name):
            value = attr.get(name, "")
            return int(value) if re.fullmatch(r"[0-9]{1,6}", value) else None

        w, h = dimension("width"), dimension("height")
        if any(n is not None and n <= 2 for n in (w, h)):
            return
        self.images.add(key)
        decorative = re.search(r"\b(icon|logo|badge|avatar|sprite|pixel|spacer)\b|\.svg$",
                               (url.path + " " + attr.get("class", "")).strip(), re.I)
        if not decorative and (w is None or w >= 300) and (h is None or h >= 160):
            self.eligible += 1


def page_inventory(url):
    deadline = time.monotonic() + 6
    for _ in range(5):
        if not isinstance(url, str) or not url or len(url) > 2048 or "\\" in url:
            raise ValueError("Enter a valid public URL.")
        parsed = urlsplit(url)
        host = (parsed.hostname or "").encode("idna").decode("ascii")
        secure = parsed.scheme == "https"
        port = 443 if secure else 80
        if (parsed.scheme not in ("http", "https") or parsed.port not in (None, port)
                or parsed.username is not None or not re.fullmatch(r"[a-zA-Z0-9.-]+", host)
                or "." not in host):
            raise ValueError("Only public websites on standard HTTP or HTTPS ports are supported.")
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        # Validate every redirect and pin the connection to the checked address.
        ips = [ipaddress.ip_address(a[4][0]) for a in addresses]
        if not ips or any(not ip.is_global or ip.is_multicast or ip.is_reserved for ip in ips):
            raise ValueError("Only public websites can be scanned.")
        address = str(min(ips, key=lambda ip: ip.version))
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError()
        connection = (http.client.HTTPSConnection if secure else http.client.HTTPConnection)(host, port, timeout=remaining)
        connection._create_connection = lambda target, *args: socket.create_connection((address, port), *args)
        path = quote(parsed.path or "/", safe="/:@!$&'()*+,;=-._~%")
        if parsed.query:
            path += "?" + quote(parsed.query, safe="/?:@!$&'()*+,;=-._~%")
        try:
            connection.request("GET", path, headers={"User-Agent": "AEDI-Revenue-Scanner/1.0",
                                                   "Accept": "text/html, application/xhtml+xml",
                                                   "Accept-Encoding": "identity"})
            response = connection.getresponse()
            if response.status in (301, 302, 303, 307, 308) and response.getheader("Location"):
                url = urljoin(url, response.getheader("Location"))
                continue
            if response.status != 200 or response.headers.get_content_type() not in ("text/html", "application/xhtml+xml"):
                raise ValueError("This page did not return public HTML. Try a different article or the example.")
            body = response.read(MAX_HTML + 1)
            if len(body) > MAX_HTML or response.getheader("Content-Encoding", "identity") != "identity":
                raise ValueError("This page is too large or uses an unsupported encoding.")
            parser = ImageInventory(url)
            parser.feed(body.decode(response.headers.get_content_charset() or "utf-8", errors="replace"))
            parser.close()
            return {"count": len(parser.images), "eligible": parser.eligible}
        finally:
            connection.close()
    raise ValueError("Too many redirects. Try a direct article URL.")


def publisher_articles(host):
    """The local preview calls the same fixed publisher service as GitHub Pages."""
    if len(host) > 253 or not re.fullmatch(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}", host):
        return 400, {"error": "Invalid publisher domain."}
    connection = http.client.HTTPSConnection("scan-api.aedi.ai", timeout=6)
    try:
        connection.request("GET", "/api/publishers?" + urlencode({"pub": host}), headers={"Accept": "application/json"})
        response = connection.getresponse()
        if response.status in (400, 401, 403, 404, 422, 429):
            return response.status, {"error": "Publisher lookup failed."}
        if response.status != 200:
            return 502, {"error": "Publisher service unavailable."}
        body = response.read(2_000_001)
        if len(body) > 2_000_000:
            return 502, {"error": "Publisher response too large."}
        results = json.loads(body)
        if not isinstance(results, list):
            return 502, {"error": "Invalid publisher response."}
        return 200, results
    except (OSError, http.client.HTTPException, ValueError):
        return 502, {"error": "Could not load publisher articles."}
    finally:
        connection.close()


def email_report(data, pdf):
    """Send only a locally generated report, never an arbitrary file or URL."""
    if len(pdf) > 7 * 1024 * 1024:
        return 413, {}
    if not pdf.startswith(b"%PDF-"):
        return 400, {}
    boundary = uuid.uuid4().hex
    body = bytearray()
    for field, key in (("full_name", "name"), ("business_email", "email"), ("company", "company")):
        body.extend((f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"\r\n\r\n'
                     f'{data[key]}\r\n').encode("utf-8"))
    body.extend((f'--{boundary}\r\nContent-Disposition: form-data; name="pdf"; '
                 'filename="AEDI-A-revenue-report.pdf"\r\nContent-Type: application/pdf\r\n\r\n').encode("ascii"))
    body.extend(pdf)
    body.extend(f"\r\n--{boundary}--\r\n".encode("ascii"))
    connection = http.client.HTTPSConnection("scan-api.aedi.ai", timeout=18)
    try:
        connection.request("POST", "/api/emails", body, {
            "Content-Type": f"multipart/form-data; boundary={boundary}", "Accept": "application/json"
        })
        response = connection.getresponse()
        if response.status != 200:
            return (response.status if 400 <= response.status <= 599 else 502), {}
        result = json.loads(response.read(8192))
        message_id = result.get("message_id") if isinstance(result, dict) else None
        if not isinstance(message_id, str) or not message_id.strip():
            return 504, {}
        return 200, {"message_id": message_id}
    except (OSError, http.client.HTTPException, ValueError):
        return 504, {}
    finally:
        connection.close()


class Handler(BaseHTTPRequestHandler):
    def headers_for(self, status, size, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "private, max-age=3600" if self.path.startswith("/assets/") else "no-store")

    def reply(self, body, status=200):
        data = json.dumps(body).encode()
        self.headers_for(status, len(data), "application/json")
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                # The tablet may have cancelled the scan while the API was responding.
                self.close_connection = True

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = self.path.partition("?")[0]
        if path == "/api/config":
            return self.reply({"scan": True, "pdf": bool(make_report),
                               "mail": bool(make_report),
                               "emailApi": bool(make_report and not mail_enabled())})
        if path == "/api/publishers":
            if not SLOTS.acquire(blocking=False):
                return self.reply({"error": "Please try again in a moment."}, 429)
            try:
                query = parse_qs(self.path.partition("?")[2])
                status, result = publisher_articles(query.get("pub", [""])[0])
                return self.reply(result, status)
            finally:
                SLOTS.release()
        if path not in FILES:
            return self.send_error(404)
        file = FILES[path]
        size = file.stat().st_size
        mime = "font/woff2" if file.suffix == ".woff2" else (mimetypes.guess_type(file.name)[0] or "application/octet-stream")
        start, end = 0, size - 1
        # Safari on iPad requests small byte ranges before it starts inline playback.
        byte_range = re.fullmatch(r"bytes=(\d{1,12})-(\d{0,12})", self.headers.get("Range", ""))
        if byte_range:
            start = int(byte_range[1])
            end = min(int(byte_range[2] or end), end)
            if start > end:
                self.headers_for(416, 0, mime)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
        self.headers_for(206 if byte_range else 200, end - start + 1, mime)
        self.send_header("Accept-Ranges", "bytes")
        if byte_range:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if self.command == "HEAD":
            return
        with file.open("rb") as stream:
            stream.seek(start)
            remaining = end - start + 1
            try:
                while remaining > 0:
                    chunk = stream.read(min(65536, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass

    def do_POST(self):
        origin = self.headers.get("Origin")
        if origin and origin not in ("http://" + self.headers["Host"], "https://" + self.headers["Host"]):
            return self.reply({"error": "Invalid origin."}, 403)
        if self.headers.get_content_type() != "application/json":
            return self.reply({"error": "Expected a JSON request."}, 415)
        if not SLOTS.acquire(blocking=False):
            return self.reply({"error": "Please try again in a moment."}, 429)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8192:
                return self.reply({"error": "Invalid request size."}, 400)
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise TypeError()
            if self.path == "/api/scan":
                return self.reply(page_inventory(data["url"]))
            if self.path == "/api/emails" and make_report:
                if not origin:
                    return self.reply({"error": "Missing origin."}, 403)
                status, result = email_report(data, make_report(data))
                return self.reply(result, status)
            if self.path == "/api/report" and make_report:
                pdf = make_report(data)
                if mail_enabled():
                    send_report(data["email"], pdf)
                    return self.reply({"sent": True})
                self.headers_for(200, len(pdf), "application/pdf")
                self.send_header("Content-Disposition", 'attachment; filename="AEDI-A-revenue-report.pdf"')
                self.end_headers()
                self.wfile.write(pdf)
                return
            return self.reply({"error": "Unsupported operation."}, 404)
        except (KeyError, TypeError, UnicodeError, OverflowError, json.JSONDecodeError):
            self.reply({"error": "Check the submitted fields and try again."}, 400)
        except ValueError as exc:
            self.reply({"error": str(exc) or "Invalid input."}, 400)
        except (OSError, http.client.HTTPException, LookupError):
            self.reply({"error": "Could not read this public page. Try a different URL or the example."
                        if self.path == "/api/scan" else "Could not deliver the report. Check your mail settings."}, 502)
        finally:
            SLOTS.release()


def tablet_address():
    # Select the default interface without sending a packet or opening other adapters.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.connect(("192.0.2.1", 80))
        addr = ipaddress.ip_address(probe.getsockname()[0])
    private = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]
    if not any(addr in ipaddress.ip_network(net) for net in private):
        sys.exit("Connect this computer and the tablet to a private Wi-Fi network first.")
    return str(addr)


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--lan", action="store_true", help="Allow tablet testing on a trusted private network.")
    args.add_argument("--port", type=int, default=8080)
    opts = args.parse_args()
    bind = tablet_address() if opts.lan else "127.0.0.1"
    with ThreadingHTTPServer((bind, opts.port), Handler) as server:
        label = "Tablet" if opts.lan else "Revenue Scanner"
        print(f"{label}  http://{bind}:{server.server_port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
