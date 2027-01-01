"""Focused Playwright browser smoke tests for BookMark (BM-024).

Uses Python Playwright with an in-process static HTTP server and blocks all
external network requests so the suite stays offline, deterministic, and keeps
the static GitHub Pages repo free of package.json and node_modules.

Run:
    python tests/smoke/test_app_smoke.py
"""

from __future__ import annotations

import functools
import http.server
import json
import pathlib
import socketserver
import threading
import unittest
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        pass


def start_static_server(directory: pathlib.Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    httpd.allow_reuse_address = True
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, f"http://127.0.0.1:{port}"


class BookMarkSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.httpd, cls.base_url = start_static_server(ROOT)
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(headless=True)
        cls.curated_counts = {
            name: len(json.loads((ROOT / "data" / f"{name}.json").read_text(encoding="utf-8")))
            for name in ("bookmarks", "notes", "slides", "prompts")
        }

    @classmethod
    def tearDownClass(cls) -> None:
        cls.browser.close()
        cls.pw.stop()
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def setUp(self) -> None:
        self.context = self.browser.new_context()
        self.page = self.context.new_page()
        self.console_errors: list[str] = []
        self.page_errors: list[str] = []

        # Block all external network traffic (fonts, cdnjs, favicons, model downloads)
        origin = urlparse(self.base_url).netloc

        def handle_route(route) -> None:
            parsed = urlparse(route.request.url)
            if parsed.scheme in ("data", "blob") or parsed.netloc == origin:
                route.continue_()
            else:
                route.abort()

        self.page.route("**/*", handle_route)
        self.page.on("pageerror", lambda err: self.page_errors.append(str(err)))
        self.page.on(
            "console",
            lambda msg: self.console_errors.append(msg.text)
            if msg.type == "error" and "ERR_FAILED" not in msg.text
            else None,
        )

    def tearDown(self) -> None:
        self.context.close()

    def test_startup_and_initial_render(self) -> None:
        self.page.goto(self.base_url, wait_until="domcontentloaded")
        self.page.wait_for_selector("#stats-grid .stat-card")

        values = [
            int(text.strip())
            for text in self.page.locator("#stats-grid .stat-value").all_text_contents()
        ]
        self.assertEqual(
            values,
            [
                self.curated_counts["bookmarks"],
                self.curated_counts["notes"],
                self.curated_counts["slides"],
                self.curated_counts["prompts"],
            ],
        )
        self.assertEqual(self.page_errors, [])
        self.assertEqual(self.console_errors, [])

    def test_create_edit_delete_bookmark_with_reload(self) -> None:
        self.page.goto(f"{self.base_url}/#links", wait_until="domcontentloaded")
        self.page.wait_for_selector("#btn-add-bookmark")

        # Create
        self.page.click("#btn-add-bookmark")
        self.page.fill("#bm-url", "https://smoke-test.example/docs")
        self.page.fill("#bm-title", "Smoke Bookmark")
        self.page.fill("#bm-notes", "Initial smoke note")
        self.page.click("#bm-modal-save")
        self.page.wait_for_selector(".bookmark-card:has-text('Smoke Bookmark')")

        # Verify persists after reload
        self.page.reload(wait_until="domcontentloaded")
        self.page.wait_for_selector(".bookmark-card:has-text('Smoke Bookmark')")

        # Edit
        card = self.page.locator(".bookmark-card:has-text('Smoke Bookmark')").first
        card.locator('[data-action="edit"]').click()
        self.page.fill("#bm-title", "Smoke Bookmark Updated")
        self.page.click("#bm-modal-save")
        self.page.wait_for_selector(".bookmark-card:has-text('Smoke Bookmark Updated')")

        # Verify edit persists after reload
        self.page.reload(wait_until="domcontentloaded")
        self.page.wait_for_selector(".bookmark-card:has-text('Smoke Bookmark Updated')")

        # Delete
        updated_card = self.page.locator(".bookmark-card:has-text('Smoke Bookmark Updated')").first
        updated_card.locator('[data-action="delete"]').click()
        self.page.wait_for_selector("#app-confirm-ok")
        self.page.click("#app-confirm-ok")
        self.page.locator(".bookmark-card:has-text('Smoke Bookmark Updated')").wait_for(state="detached")
        self.assertEqual(self.page_errors, [])

    def test_create_and_edit_note_persists_after_reload(self) -> None:
        self.page.goto(f"{self.base_url}/#notes", wait_until="domcontentloaded")
        self.page.wait_for_selector("#btn-new-note")

        self.page.click("#btn-new-note")
        self.page.wait_for_selector("#note-title")
        self.page.fill("#note-title", "Smoke Test Note")
        self.page.locator("#note-body").click()
        self.page.keyboard.type("Body text 123")
        # Wait for debounced auto-save
        self.page.wait_for_selector("#save-status.saved")

        self.page.reload(wait_until="domcontentloaded")
        self.page.wait_for_selector(".note-card:has-text('Smoke Test Note')")
        card = self.page.locator(".note-card:has-text('Smoke Test Note')").first
        self.assertIn("Body text 123", card.inner_text())
        self.assertEqual(self.page_errors, [])

    def test_failed_localstorage_write_preserves_visible_draft(self) -> None:
        # 1. Inline bookmark note editor keeps textarea and unsaved draft on failure
        self.page.goto(f"{self.base_url}/#links", wait_until="domcontentloaded")
        self.page.wait_for_selector(".bookmark-card")

        first_card = self.page.locator(".bookmark-card").first
        first_card.locator('[data-action="edit-note"]').click()
        textarea = first_card.locator(".bookmark-note-input")
        textarea.fill("Unsaved inline draft")

        # Force localStorage.setItem to throw QuotaExceededError
        self.page.evaluate(
            """() => {
                window.__origSetItem = Storage.prototype.setItem;
                Storage.prototype.setItem = () => {
                    const err = new Error('QuotaExceededError');
                    err.name = 'QuotaExceededError';
                    throw err;
                };
            }"""
        )

        first_card.locator('[data-action="save-note"]').click()
        self.assertTrue(textarea.is_visible())
        self.assertEqual(textarea.input_value(), "Unsaved inline draft")
        self.page.wait_for_selector(".toast-error")

        # Restore setItem before checking notes
        self.page.evaluate("() => { Storage.prototype.setItem = window.__origSetItem; }")

        # 2. Note editor preserves draft and shows error status on failed auto-save
        self.page.goto(f"{self.base_url}/#notes", wait_until="domcontentloaded")
        self.page.wait_for_selector("#btn-new-note")
        self.page.click("#btn-new-note")
        self.page.wait_for_selector("#note-title")

        self.page.evaluate(
            """() => {
                Storage.prototype.setItem = () => {
                    const err = new Error('QuotaExceededError');
                    err.name = 'QuotaExceededError';
                    throw err;
                };
            }"""
        )
        self.page.fill("#note-title", "Draft Survives Quota Error")
        self.page.wait_for_selector("#save-status.error")
        self.assertEqual(self.page.locator("#note-title").input_value(), "Draft Survives Quota Error")
        self.assertIn("draft kept", self.page.locator("#save-status").inner_text().lower())
        self.assertEqual(self.page_errors, [])

    def test_command_palette_keyboard_interaction(self) -> None:
        self.page.goto(self.base_url, wait_until="domcontentloaded")
        self.page.wait_for_selector("#stats-grid")

        # Open with Ctrl+K
        self.page.keyboard.press("Control+k")
        self.page.wait_for_selector("#command-palette-backdrop.open")
        palette_input = self.page.locator("#palette-input")
        self.assertEqual(palette_input.get_attribute("aria-expanded"), "true")

        # Type query and navigate results with ArrowDown / End / Home
        palette_input.fill("github")
        self.page.wait_for_selector("#palette-results .palette-item")
        self.page.keyboard.press("ArrowDown")
        first = self.page.locator("#palette-results .palette-item").first
        self.assertEqual(first.get_attribute("aria-selected"), "true")
        self.assertEqual(palette_input.get_attribute("aria-activedescendant"), first.get_attribute("id"))

        count = self.page.locator("#palette-results .palette-item").count()
        if count > 1:
            self.page.keyboard.press("End")
            last = self.page.locator("#palette-results .palette-item").nth(count - 1)
            self.assertEqual(last.get_attribute("aria-selected"), "true")
            self.page.keyboard.press("Home")
            self.assertEqual(first.get_attribute("aria-selected"), "true")

        # Close with Escape
        self.page.keyboard.press("Escape")
        self.assertNotIn("open", self.page.locator("#command-palette-backdrop").get_attribute("class") or "")
        self.assertEqual(palette_input.get_attribute("aria-expanded"), "false")
        self.assertEqual(self.page_errors, [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
