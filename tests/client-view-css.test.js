import test from "node:test";
import assert from "node:assert/strict";
import { viewStylesheetHref } from "../client/src/views/view-css.js";

test("viewStylesheetHref keeps sibling CSS for source modules", () => {
  assert.equal(
    viewStylesheetHref("http://127.0.0.1:38447/src/views/chat.js", "chat.css"),
    "http://127.0.0.1:38447/src/views/chat.css",
  );
});

test("viewStylesheetHref points hashed dist chunks at served source CSS", () => {
  assert.equal(
    viewStylesheetHref("http://127.0.0.1:38447/dist/chunks/chat-BCH7J6BS.js", "chat.css"),
    "/src/views/chat.css",
  );
});
