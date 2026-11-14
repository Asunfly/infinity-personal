#!/usr/bin/env node
/**
 * Add a notification for the extension's notification list.
 *
 * Usage:
 *   node scripts/add-notification.mjs --title "标题" --content "<p>正文 HTML</p>" [--url https://...] [--expand]
 *
 * --expand makes the card auto-open when the extension loads (default: off,
 * the bell icon just shows). Notifications are shown in the newtab
 * notification cards (14.js NotificationStore renders {id, title, richtext,
 * expand}); list with: node -e "console.log(JSON.stringify(require('./src/db').listNotifications(), null, 2))".
 * Delete with: node -e "require('./src/db').db.prepare('DELETE FROM notifications WHERE id=?').run(<id>)".
 */
"use strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { addNotification } = require("../src/db");

const argv = process.argv.slice(2);
const get = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : "";
};
const title = get("--title");
const content = get("--content");
if (!title || !content) {
  console.error("usage: node scripts/add-notification.mjs --title <title> --content <html> [--url <url>] [--expand]");
  process.exit(1);
}
const id = addNotification({
  title,
  content,
  url: get("--url"),
  expand: argv.includes("--expand"),
});
console.log(`notification added, id=${id}`);
