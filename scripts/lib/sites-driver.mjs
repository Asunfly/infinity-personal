/**
 * Page-side driver shared by the web and extension site tests.
 *
 * It runs inside the new-tab page and works through the real components
 * and the real stores; nothing here reimplements app behaviour. Requires
 * PAGE_HELPERS (window.__t) from cdp.mjs.
 */
export const DRIVER = `
window.__d = {
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  deps: () => window.__IPS._.deps(),
  state: () => window.__IPS.state(),
  everything() {
    const top = this.deps().siteStore.sites.flat();
    return top.concat(top.flatMap((x) => x.children || []));
  },
  byUrl(url) { return this.everything().find((x) => x.target === url); },
  gridUrls() { return this.deps().siteStore.sites.flat().map((x) => x.target || "[" + x.name + "]"); },
  folderLinks(id) {
    const f = this.deps().siteStore.sites.flat().find((x) => x.id === id);
    return f ? f.children.map((c) => c.target) : null;
  },
  switchEl() {
    const setting = __t.one("side-setting");
    const box = __t.all(".rule-box", setting.shadowRoot).find((b) => __t.text(b.querySelector(".rule")) === window.__IPS.t("secretGarden"));
    return box ? box.querySelector("i-switch") : null;
  },
  async toggle() {
    this.switchEl().shadowRoot.querySelector("label.switch").click();
    await this.wait(700);
    return this.state();
  },
  /* The gear is .btn-settings in the web build and .btn-setting in the extension. */
  gear() { return __t.one(".btn-settings") || __t.one(".btn-setting"); },
  async openDrawer() {
    if (!__t.visible(__t.one("side-icons"))) { this.gear().click(); await this.wait(1200); }
  },
  async openAdd() {
    await this.openDrawer();
    const custom = __t.one("icons-custom");
    if (!custom.show) { __t.one("side-icons").showAddIcon(); await this.wait(600); }
    return custom;
  },
  addOptions(custom) {
    return Array.from(__t.one(".ip-folder-select", custom.shadowRoot).options).map((o) => [o.value, o.textContent]);
  },
  async add(target, name, key) {
    const custom = await this.openAdd();
    custom.changeValue({ target, name });
    await custom.updateComplete; await this.wait(200);
    if (key !== undefined) {
      const select = __t.one(".ip-folder-select", custom.shadowRoot);
      select.value = key;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    await custom.toNextStep(); await this.wait(300);
    await custom.submit(); await this.wait(800);
    return { closed: !custom.show, reset: __t.one(".ip-folder-select", custom.shadowRoot).value };
  },
  /* Open the edit panel the way a person does: right-click an icon to enter
   * edit mode, open the folder if the link is inside one, click the link. */
  section(el) { return el.shadowRoot.querySelector("section.icon-content"); },
  fire(el, type) { el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true })); },
  iconEl(id) { return __t.all("icon-content").find((el) => el.icon && el.icon.id === id && __t.visible(el)); },
  async openEditor(url) {
    const item = this.byUrl(url);
    const where = window.__IPS._.locate(this.deps().siteStore.sites, item.id);
    document.querySelector("newtab-main").toPage(where.indexs[0]);
    await this.wait(700);
    const plainIcon = __t.all("icon-content").find((el) => el.icon && !el.icon.children && __t.visible(el));
    this.fire(this.section(plainIcon), "contextmenu");
    await this.wait(300);
    if (where.folder) {
      this.fire(this.section(this.iconEl(where.folder.id)), "click");
      await this.wait(900);
    }
    this.fire(this.section(this.iconEl(item.id)), "click");
    await this.wait(1200);
    const editor = __t.all("i-editicon").find((el) => __t.visible(el));
    await editor.updateComplete; await this.wait(200);
    return editor;
  },
  async edit(url, key, changes) {
    const editor = await this.openEditor(url);
    const select = __t.one(".ip-folder-select", editor.shadowRoot);
    const initial = select.value;
    if (changes) { editor.changeValue(changes); await editor.updateComplete; }
    if (key !== undefined) { select.value = key; select.dispatchEvent(new Event("change", { bubbles: true })); }
    await editor._submit(); await this.wait(900);
    return { initial };
  },
  makeFolder(id, name, count) {
    const d = this.deps();
    d.mobx.i(() => {
      const page = d.siteStore.sites[0];
      const kids = page.splice(4, count).map((x) => JSON.parse(JSON.stringify(x)));
      page.splice(4, 0, { name, uuid: "folder-" + id, id, children: kids, updatetime: Date.now() });
    });
    return this.folderLinks(id);
  },
  link(n) {
    return { uuid: "site-" + n, id: "siteId-" + n, type: "web", name: n, target: "https://" + n + ".example/",
      bgType: "color", bgColor: "rgba(0,116,255,1)", bgText: n.slice(0, 2), bgFont: 30, updatetime: Date.now() };
  },
  garden(names) {
    return { name: window.__IPS.t("secretGarden"), uuid: window.__IPS.GARDEN_UUID, id: window.__IPS.GARDEN_ID,
      children: names.map((n) => this.link(n)), updatetime: Date.now() };
  },
  withoutGarden() {
    return JSON.parse(JSON.stringify(this.deps().mobx.j(this.deps().siteStore.sites)))
      .map((p) => p.filter((x) => x.uuid !== window.__IPS.GARDEN_UUID));
  },
  async merge(remote, overwrite) {
    await this.deps().siteStore.mergeRemote(remote, overwrite);
    await this.wait(400);
    return this.state();
  },
};
true`;
