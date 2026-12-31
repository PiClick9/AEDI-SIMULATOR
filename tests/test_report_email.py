"""Exercise the local email API with the external delivery service mocked."""
import http.client
import json
import threading
import unittest
from email.parser import BytesParser
from email.policy import default
from unittest.mock import patch

import server


class ReportEmailTest(unittest.TestCase):
    def setUp(self):
        api = patch("server.http.client.HTTPSConnection")
        self.https = api.start()
        self.addCleanup(api.stop)
        self.service = self.https.return_value
        self.response = self.service.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = b'{"message_id":"mock-message-id"}'
        self.data = {
            "name": "김민지", "company": "Example 미디어", "email": "report@example.com",
            "domain": "example.com", "inventory": {"articles": 2},
            "values": {"cpm": 3.47, "views": 5000000, "eligible": 60, "fill": 70},
        }

    @unittest.skipUnless(server.make_report, "ReportLab is needed for local PDF generation")
    def test_local_submission(self):
        with server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as httpd:
            worker = threading.Thread(target=httpd.serve_forever, daemon=True)
            worker.start()
            client = http.client.HTTPConnection(*httpd.server_address, timeout=5)
            try:
                for origin, status in [("https://example.org", 403), (f"http://127.0.0.1:{httpd.server_port}", 200)]:
                    client.request("POST", "/api/emails", json.dumps(self.data),
                                   {"Origin": origin, "Content-Type": "application/json"})
                    reply = client.getresponse()
                    body = json.loads(reply.read())
                    self.assertEqual(reply.status, status)
                self.assertEqual(body, {"message_id": "mock-message-id"})
            finally:
                client.close()
                httpd.shutdown()
                worker.join()

        self.https.assert_called_once_with("scan-api.aedi.ai", timeout=18)
        self.service.request.assert_called_once()
        method, path, payload, headers = self.service.request.call_args.args
        self.assertEqual((method, path), ("POST", "/api/emails"))
        message = BytesParser(policy=default).parsebytes(
            f"Content-Type: {headers['Content-Type']}\r\n\r\n".encode() + bytes(payload))
        fields = {part.get_param("name", header="content-disposition"): part for part in message.iter_parts()}
        self.assertEqual(set(fields), {"full_name", "business_email", "company", "pdf"})
        for key, name in [("full_name", "name"), ("business_email", "email"), ("company", "company")]:
            self.assertEqual(fields[key].get_payload(decode=True).decode(), self.data[name])
        self.assertEqual(fields["pdf"].get_content_type(), "application/pdf")
        self.assertTrue(fields["pdf"].get_filename().endswith(".pdf"))
        self.assertTrue(fields["pdf"].get_payload(decode=True).startswith(b"%PDF-"))

    def test_invalid_attachment_never_sent(self):
        self.assertEqual(server.email_report(self.data, b"not a PDF")[0], 400)
        self.assertEqual(server.email_report(self.data, b"%PDF-" + bytes(7 * 1024 * 1024))[0], 413)
        self.https.assert_not_called()

    def test_success_requires_message_id(self):
        for body in [b"{}", b'{"message_id":" "}', b"invalid"]:
            self.response.read.return_value = body
            self.assertEqual(server.email_report(self.data, b"%PDF-test")[0], 504)
        for status in [400, 413, 422, 429, 502]:
            self.response.status = status
            self.assertEqual(server.email_report(self.data, b"%PDF-test")[0], status)


if __name__ == "__main__":
    unittest.main()
