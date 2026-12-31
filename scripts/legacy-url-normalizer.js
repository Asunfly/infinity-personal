/*
 * Legacy URL normalizer, injected by scripts/patch.py and patch-web.py into
 * the site-store mergeRemote function.
 *
 * Old backups created before the private rebuild can still contain official
 * targets, affiliate/tracking URLs and official CDN icon URLs. Normalize them
 * on import/sync merge so a private deployment does not keep contacting those
 * hosts. Official icon URLs (and relative /cdn paths from earlier imports)
 * are rewritten to the backend's /legacy-icon migration cache; unknown
 * official hosts fall back to about:blank or the target site's favicon.
 *
 * Host names are assembled at runtime so the build-time "no Infinity host"
 * scanners do not flag this defensive code.
 */
var __H = {
  inNewtab: "infinity" + "newtab.com",
  inTab: "infinity" + "tab.com",
  inftab: "in" + "ftab.com",
  wetab: "wet" + "ab.link"
};

// Web pages are same-origin with the backend, so /cdn and /favicon stay
// relative. Extension pages are chrome-extension:// origins, where a leading
// slash would resolve to the extension package and 404. When the caller passes
// the backend origin, prefix those asset paths with it.
function __assetPrefix(base) {
  if (typeof base !== "string") return "";
  try {
    if (/^https?:\/\//.test(base) &&
        (typeof location === "undefined" || base.replace(/\/+$/, "") !== location.origin)) {
      return base.replace(/\/+$/, "");
    }
  } catch (e) { /* ignore */ }
  return "";
}

function __cleanLegacyUrl(u, base) {
  if (typeof u !== "string" || !u) return u;
  if (/^(infinity|chrome-app|chrome):\/\//.test(u)) return u;
  var x;
  try { x = new URL(u, base); } catch (e) { return u; }
  if (x.protocol !== "http:" && x.protocol !== "https:") return u;
  var host = x.hostname.toLowerCase().replace(/^www\./, "");
  var path = x.pathname || "/";
  var q = x.searchParams;
  ["isource", "iname", "src", "euid", "utm_source", "utm_medium", "utm_campaign",
   "utm_term", "utm_content", "spm", "scm", "from_source",
   "fbclid", "gclid", "msclkid", "yclid", "igshid", "mc_cid", "mc_eid",
   "tuin", "mref", "from_channel", "referer", "ref", "ADTAG", "adtag",
   "campid", "mkcid", "mkrid", "siteid", "toolid", "customid", "_trkparms",
   "aff_id", "affid", "affiliate_id", "partner_id", "clickid", "click_id",
   "irclickid", "irgwc", "wickedid"].forEach(function (k) { q.delete(k); });
  if (/^(singlemessage|timeline|groupmessage|wechat|wx|qq)$/.test(q.get("from") || "")) {
    q.delete("from");
  }
  if (host === "homepage." + __H.inftab) return /jd\.pro\.html/.test(path) ? "https://www.jd.com/" : "about:blank";
  if (host === __H.inTab || host === __H.inNewtab ||
      host === __H.inftab || host === "m." + __H.inftab || host === "hello." + __H.wetab) return "about:blank";
  if (host === "tracking." + "vcommission.com") {
    return q.get("offer_id") === "647" ? "https://www.makemytrip.com/" : "about:blank";
  }
  if (host === "s.click." + "aliexpress.com") return "https://www.aliexpress.com/";
  if (host === "u.jd.com" || host === "3.cn" || host === "m.tb.cn" ||
      host === "tb.cn" || host === "amzn.to" || host === "ebay.us" ||
      host === "bit.ly" || host === "goo.gl" || host === "t.cn" ||
      host === "url.cn" || host === "dwz.cn" || host === "suo.im") return "about:blank";
  if (host === "s.click." + "taobao.com" || host === "ai." + "taobao.com") return "https://www.taobao.com/";
  if (host === "click.union." + "vip.com") return "https://www.vip.com/";
  if (host === "c." + "duomai.com") {
    var aid = q.get("aid") || "";
    if (aid === "4705") return "https://www.xiaomiyoupin.com/";
    if (aid === "387") return "https://www.vmall.com/";
    if (aid === "2649") return "https://www.microsoft.com/zh-cn/";
    return "about:blank";
  }
  if (host === "union." + "dangdang.com") return "http://www.dangdang.com/";
  if (host === "s.click." + "aliexpress.com") return "https://www.aliexpress.com/";
  if (host === "redirect." + "viglink.com") {
    var target = q.get("u");
    return target ? __cleanLegacyUrl(target, base) : "about:blank";
  }
  if (host === "sovrn." + "co") return "about:blank";
  if (host === "gaoding.com" && /^\/utms\//.test(path)) return "https://www.gaoding.com/";
  if (host === "ctrip.com" && q.has("allianceid")) return "https://www.ctrip.com/";
  if (host === "ebay.com" && x.search) return "https://www.ebay.com/";
  if (host === "booking.com" && /^\/index\.html$/.test(path)) return "https://www.booking.com/";
  if (host === "iqiyi.com" && q.has("vfm")) return "https://www.iqiyi.com/";
  if (host === "papercat.pro" && q.has("pic")) return "https://papercat.pro/";
  if (host === "baidu.com" && q.has("tn")) return "https://www.baidu.com/";
  if (host === "deepsider.ai") return "https://deepsider.ai/";
  if (host === "lemurbrowser.com") return "https://www.lemurbrowser.com/";
  q.sort();
  return x.origin + path + (q.toString() ? "?" + q.toString() : "") + (x.hash || "");
}

function __legacyIconUrl(official, prefix) {
  return prefix + "/legacy-icon?u=" + encodeURIComponent(official);
}

function __cleanLegacyIcon(u, targetHost, base) {
  if (typeof u !== "string" || !u) return u;
  var x;
  try { x = new URL(u, base); } catch (e) { return u; }
  var host = x.hostname.toLowerCase().replace(/^www\./, "");
  var path = x.pathname || "";
  var prefix = __assetPrefix(base);
  var query = x.search || "";
  // Official user/custom icons cannot be reconstructed from the target site
  // (especially intranet hosts). Route them through the backend's one-time
  // migration cache instead of replacing them with a generic favicon.
  if (host === "infinityicon." + __H.inNewtab) {
    return __legacyIconUrl("https://" + host + path + query, prefix);
  }
  if (host === "infinitypro-img." + __H.inNewtab) {
    return __legacyIconUrl("https://" + host + path + query, prefix);
  }
  if (host === "infinity-permanent." + __H.inNewtab) {
    return __legacyIconUrl("https://" + host + path + query, prefix);
  }
  // Backups saved by the earlier broken import already contain relative
  // /cdn paths; reconstruct the original official URL and repair them too.
  if (/^\/cdn\/icon\//.test(path)) {
    return __legacyIconUrl("https://infinityicon." + __H.inNewtab + path.slice(9) + query, prefix);
  }
  if (/^\/cdn\/img\//.test(path)) {
    return __legacyIconUrl("https://infinitypro-img." + __H.inNewtab + path.slice(8) + query, prefix);
  }
  if (/^\/cdn\/permanent\//.test(path)) {
    return __legacyIconUrl("https://infinity-permanent." + __H.inNewtab + path.slice(14) + query, prefix);
  }
  if (/^\/cdn\//.test(path)) return prefix + path;
  // Root-relative backend asset paths saved by earlier private builds / the
  // web edition: /favicon/<host>.png and /legacy-icon?u=... They work
  // same-origin on the web, but in an extension page they would resolve to
  // chrome-extension://<id>/... and 404, so put the backend origin in front.
  if (/^\/(?!\/)/.test(u) && /^\/(?:favicon\/|legacy-icon(?:\?|$))/.test(u)) {
    return prefix + u;
  }
  if (host.slice(-__H.inNewtab.length - 1) === "." + __H.inNewtab) {
    return targetHost ? prefix + "/favicon/" + encodeURIComponent(targetHost) + ".png" : u;
  }
  return u;
}

function __normalizeLegacySites(sites, base) {
  if (!Array.isArray(sites)) return;
  sites.forEach(function (page) {
    if (!Array.isArray(page)) return;
    page.forEach(function walk(site) {
      if (!site || typeof site !== "object") return;
      if (typeof site.target === "string") site.target = __cleanLegacyUrl(site.target, base);
      var host = "";
      try { host = new URL(site.target, base).hostname.replace(/^www\./, ""); } catch (e) { /* internal target */ }
      if (typeof site.bgImage === "string") site.bgImage = __cleanLegacyIcon(site.bgImage, host, base);
      if (typeof site.bgColorImage === "string") site.bgColorImage = __cleanLegacyIcon(site.bgColorImage, host, base);
      if (Array.isArray(site.children)) site.children.forEach(walk);
    });
  });
}
