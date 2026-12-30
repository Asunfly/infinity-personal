(window.webpackJsonp = window.webpackJsonp || []).push([[6, 9, 35], {
  106: function (e, t, i) {
    "use strict";

    i.r(t), i.d(t, "iMessage", function () {
      return IMessage;
    }), i.d(t, "message", function () {
      return message;
    });
    var bubbleModule = i(395),
      lit = i(1),
      n = i(382),
      r = i(433),
      a = i.n(r),
      c = i(434),
      l = i.n(c),
      __decorate = function (e, t, i, o) {
        var s,
          n = arguments.length,
          r = n < 3 ? t : null === o ? o = Object.getOwnPropertyDescriptor(t, i) : o;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) r = Reflect.decorate(e, t, i, o);else for (var a = e.length - 1; a >= 0; a--) (s = e[a]) && (r = (n < 3 ? s(r) : n > 3 ? s(t, i, r) : s(t, i)) || r);
        return n > 3 && r && Object.defineProperty(t, i, r), r;
      };
    let IMessage = class extends lit.a {
      constructor() {
        super(...arguments), this.content = "", this.type = "error";
      }
      render() {
        const e = {
          "infinity-message": !0,
          "position-top": "top" === this.type
        };
        return lit.e`
      <div class=${Object(n.a)(e)}>
        ${this.renderImg()}
        <span>${this.content}</span>
      </div>
    `;
      }
      renderImg() {
        return "error" === this.type ? lit.e`<img .src=${a.a} />` : "warn" === this.type ? lit.e`<img .src=${l.a} />` : void 0;
      }
    };
    IMessage.styles = lit.b`
    :host {
      box-sizing: border-box;
      display: flex;
      position: fixed;
      min-width: 330px;
      padding: 0 20px;
      height: 60px;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      background: rgba(255, 255, 255, 1);
      box-shadow: 0px 6px 48px 0px rgba(0, 0, 0, 0.24);
      border-radius: 6px;
      z-index: 99999999999;
    }
    :host([type='top']) {
      width: 100%;
      margin: 0;
      left: 0;
      top: var(--top-bar-height);
      height: auto;
      padding: 5px;
      border-radius: 0;
      background: rgba(95, 92, 92, 0.6);
      color: #fff;
      transform: none;
      transition: all 300ms;
      opacity: 0;
      pointer-events: none;
    }
    :host(.anim[type='top']) {
      opacity: 1;
    }

    .infinity-message {
      display: flex;
      justify-content: center;
      align-items: center;
      width: 100%;
    }
    img {
      width: 20px;
      height: 20px;
      margin-right: 8px;
    }
  `, __decorate([Object(lit.g)({
      type: String
    })], IMessage.prototype, "content", void 0), __decorate([Object(lit.g)({
      type: String
    })], IMessage.prototype, "type", void 0), IMessage = __decorate([Object(lit.c)("i-message")], IMessage);
    const message = {
      newInstance: function (e, t = 2, i, o) {
        let s;
        if (document.querySelector("i-message")) return void clearInterval(s);
        const n = document.createElement("i-message");
        return n.setAttribute("content", e), n.setAttribute("type", i), document.body.appendChild(n), 0 !== t && (s = setTimeout(() => {
          document.body.removeChild(n), o && o();
        }, 1e3 * t)), n;
      },
      error: function (e, t, i) {
        bubbleModule.default.error(e, t), i && setTimeout(i, t);
      },
      success: function (e, t, i) {
        bubbleModule.default.success(e, t), i && setTimeout(i, t);
      },
      top: function (e, t, i) {
        const o = this.newInstance(e, t, "top", i);
        setTimeout(() => null == o ? void 0 : o.classList.add("anim"));
      },
      warn: function (e, t, i) {
        this.newInstance(e, t, "warn", i);
      }
    };
  },
  161: function (e, t, i) {
    "use strict";

    i.r(t), i.d(t, "slave", function () {
      return slave;
    });
    i(7);
    var o = i(5),
      s = i.n(o),
      schedulerModule = i(315),
      runtimeContext = i(50);
    const slave = new class {
      constructor() {
        if (this.channel = null, this.initResolve = [], this.initReject = [], this.messageScheduler = new schedulerModule.a(), this.initChannel = () => {
          "serviceworker" === runtimeContext.b ? this.initServiceworker() : "background" === runtimeContext.b && this.initBackground();
        }, this.awaitChannel = () => new s.a(async (e, t) => {
          "serviceworker" === runtimeContext.b ? this.channel ? (await this.channel.active, await this.channel.controlling, e(null)) : (this.initResolve.push(e), this.initReject.push(t)) : "background" === runtimeContext.b && e(null);
        }), this.initServiceworker = async () => {
          try {
            const {
                createWorkBox: e
              } = await i.e(10).then(i.bind(null, 603)),
              t = await e();
            if (!t) return;
            t.addEventListener("message", (e) => {
              const {
                type: t,
                payload: i = {}
              } = e.data;
              "master:bordcast-message" === t && this.messageScheduler.execTask(i.type, i.payload);
            }), await t.active, await t.controlling, this.channel = t, this.initResolve.forEach((e) => {
              e();
            }), this.channel.postTask = this.channel.messageSW;
          } catch (e) {
            console.log("slave初始化错误：", e), this.initReject.forEach((e) => {
              e();
            });
          }
        }, this.initBackground = () => {
          this.channel = {
            postTask: (e) => new s.a((t, i) => {
              chrome.runtime.sendMessage(e, (e) => {
                chrome.runtime.lastError && i(chrome.runtime.lastError), t(e);
              });
            })
          }, chrome.runtime.onMessage.addListener(({
            type: e,
            payload: t,
            ignoreId: i
          }) => {
            "master:bordcast-message" === e ? chrome.tabs.getCurrent((e) => {
              e && i !== e.id && this.messageScheduler.execTask(t.type, t.payload);
            }) : "slave:bordcast-message" === e && this.messageScheduler.execTask(t.data.type, t.data.payload);
          });
        }, runtimeContext.a) throw new Error("it's not page");
        this.initChannel();
      }
      postTask(e, t, i) {
        return new s.a(async (o, s) => {
          let n = !1;
          await this.awaitChannel();
          const a = Object.assign(Object.assign(Object.assign({}, runtimeContext.d), {
            taskId: Object(runtimeContext.c)()
          }), i);
          a.timeout && setTimeout(() => {
            n || o({
              error: "timeout"
            });
          }, a.timeout);
          try {
            const i = await this.channel.postTask({
              type: e,
              payload: Object.assign({
                data: t
              }, a)
            });
            n = !0, o(i);
          } catch (e) {
            o({
              error: e
            });
          }
        });
      }
      listenMessage(e, t) {
        this.messageScheduler.listenTask(e, t);
      }
      sendMessage(e, t = "") {
        this.postTask("slave:bordcast-message", {
          type: e,
          payload: t
        });
      }
    }();
  },
  309: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return SyncStoreBase;
    }), i.d(t, "b", function () {
      return storageSync;
    });
    i(7);
    var mobx = i(2),
      slaveModule = i(161),
      __decorate = function (e, t, i, o) {
        var s,
          n = arguments.length,
          r = n < 3 ? t : null === o ? o = Object.getOwnPropertyDescriptor(t, i) : o;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) r = Reflect.decorate(e, t, i, o);else for (var a = e.length - 1; a >= 0; a--) (s = e[a]) && (r = (n < 3 ? s(r) : n > 3 ? s(t, i, r) : s(t, i)) || r);
        return n > 3 && r && Object.defineProperty(t, i, r), r;
      };
    const syncStoreRegistry = {},
      registeredBackupFileKeys = new Set();
    class SyncStoreBase {
      constructor() {
        this.firstSync = !1, this.syncTabTime = 0, this._lockRollback = !1, this.isRollbackFromStorage = !1, this.backupFileKey = "", this.backupValueKeys = [], this.rollbackFromStorage = () => null, this.stopToStorageReaction = () => {}, this.stopAutoBackupReaction = () => {}, this.convertBackupEquals = (e) => e;
      }
      async initSyncStore(e, t, i = {}, n = 20) {
        const a = e.key;
        if (syncStoreRegistry[a]) throw new Error("storage key 重复");
        syncStoreRegistry[a] = this, 0 !== t.length && (this.rollbackFromStorage = async () => {
          let s = !1;
          const r = Object.create(null);
          Object.keys(i).forEach((e) => {
            t.includes(e) && (r[e] = i[e]);
          });
          try {
            const {
              data: i,
              error: o
            } = await e.read();
            if (o) throw o;
            const n = i ? Object.keys(i) : [];
            i && n.forEach((e) => {
              t.includes(e) && (r[e] = i[e]);
            }), this.firstSync || i && !t.some((e) => !n.includes(e)) || (s = !0);
          } catch (e) {
            console.error("storageSync", e);
          }
          this.isRollbackFromStorage = !0, this.stopToStorageReaction(), this.stopAutoBackupReaction(), Object(mobx.i)(() => {
            window.__IPS && window.__IPS.guardStoreRollback && window.__IPS.guardStoreRollback(this, r, a);
            for (const e in r) this[e] = r[e];
            this.firstSync || (this.firstSync = !0);
          }), this.restartAutoBackupReaction(), this.stopToStorageReaction = Object(mobx.h)(() => {
            const e = {};
            return t.forEach((t) => {
              e[t] = Object(mobx.j)(this[t]);
            }), e;
          }, (t) => {
            this.isRollbackFromStorage = !1, window.__IPS && window.__IPS.guardStoreWrite && window.__IPS.guardStoreWrite(this, t, a), e.create(t).then(() => {
              Object(mobx.i)(() => {
                this.syncTabTime = Date.now();
              });
            });
          }, {
            equals: mobx.d.structural,
            delay: n,
            fireImmediately: s
          });
        }, await this.rollbackFromStorage(), Object(mobx.h)(() => this.syncTabTime, (e) => {
          e && slaveModule.slave.sendMessage("tabs-sync", a);
        }, {
          delay: 60
        }));
      }
      restartAutoBackupReaction(e = !1) {
        this.stopAutoBackupReaction(), this.stopAutoBackupReaction = Object(mobx.h)(() => {
          const e = {};
          return this.backupValueKeys.forEach((t) => {
            e[t] = Object(mobx.j)(this[t]);
          }), e;
        }, (e) => {
          if ("object" == typeof window && window.__IPS && window.__IPS.pushBackup && window.__IPS.pushBackup(this.backupFileKey, e)) return;
          (async (e, t) => {
            try {
              const {
                syncStore: o
              } = await Promise.all([i.e(8), i.e(7)]).then(i.bind(null, 602));
              o.pushAutoBackupPipe({
                [e]: t
              });
            } catch (e) {}
          })(this.backupFileKey, e).catch();
        }, {
          fireImmediately: e,
          equals: (e, t) => {
            const i = this.convertBackupEquals(e),
              s = this.convertBackupEquals(t);
            return mobx.d.structural(i, s);
          },
          delay: 40
        });
      }
      initAutoBackup(e, t) {
        if (registeredBackupFileKeys.has(e)) throw new Error("file key 重复");
        registeredBackupFileKeys.add(e), 0 !== t.length && (this.backupFileKey = e, this.backupValueKeys = [...t]);
      }
      async getBackupData() {
        const e = {};
        return this.backupValueKeys.forEach((t) => {
          e[t] = Object(mobx.j)(this[t]);
        }), e;
      }
    }
    __decorate([mobx.g], SyncStoreBase.prototype, "firstSync", void 0), __decorate([mobx.g], SyncStoreBase.prototype, "syncTabTime", void 0), __decorate([mobx.b], SyncStoreBase.prototype, "initSyncStore", null);
    const storageSync = (e) => {
      const t = syncStoreRegistry[e];
      (null == t ? void 0 : t._lockRollback) || t.rollbackFromStorage();
    };
  },
  311: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return analytics;
    });
    i(7);
    var config = i(0),
      apiModule = i(22);
    const analytics = new class {
      constructor() {
        this.ga = null, this.localKey = "analytics-status-time", this.gap = 432e5, this.getPermission = async () => {
          let e = !1;
          if (config.n) try {
            const {
              privacyStore: t
            } = await Promise.all([i.e(8), i.e(7), i.e(40)]).then(i.bind(null, 601));
            1 !== t.collectData && (e = !1);
          } catch (t) {
            e = !1;
          }
          return e;
        }, this.sendPageView = async (e) => {
          if (!(await this.getPermission())) return;
          const t = this.ga.getPageviewUrl(e);
          apiModule.b.sendLog(t);
        }, this.sendEvent = async (e, t = !1) => {
          (await this.getPermission()) && Object.keys(e).forEach((i) => {
            const o = e[i];
            if ("object" == typeof o) Object.keys(o).forEach((e) => {
              const n = o[e],
                r = this.ga.getEventUrl({
                  category: i,
                  action: e,
                  label: String(n),
                  nonInteraction: t
                });
              apiModule.b.sendLog(r);
            });else {
              const e = this.ga.getEventUrl({
                category: i,
                action: String(o),
                nonInteraction: t
              });
              apiModule.b.sendLog(e);
            }
          });
        };
      }
      async sendStatus(e) {
        try {
          this.sendEvent(e, !0), localStorage.setItem(this.localKey, "" + Date.now());
        } catch (e) {}
      }
    }();
  },
  315: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return MessageScheduler;
    });
    class MessageScheduler {
      constructor() {
        this._events = new Map();
      }
      listenTask(e, t) {
        if ("function" != typeof t) return;
        this._events.has(e) || this._events.set(e, new Set());
        this._events.get(e).add(t);
      }
      execTask(e, t, ...i) {
        if (this._events.has(e)) {
          const o = this._events.get(e);
          for (const e of o) e(t, ...i);
        }
      }
    }
  },
  334: function (e, t, i) {
    "use strict";

    var iframeMessageTypes;
    i.d(t, "a", function () {
      return iframeMessageTypes;
    }), i.d(t, "b", function () {
      return iframeMessenger;
    }), function (e) {
      e.openAiModal = "master:openIframeAi", e.authToken = "master:authToken", e.needLogin = "slave:needLogin", e.openLogin = "slave:openLogin", e.closeAiModal = "slave:closeIframeAi", e.logout = "master:logout", e.needBindPhone = "slave:needBindPhone", e.updateIframeData = "master:updateIframeData";
    }(iframeMessageTypes || (iframeMessageTypes = {}));
    const iframeMessenger = new class {
      constructor() {
        this.postIframeMessage = (e) => {
          this.$chatai && this.$chatai.contentWindow.postMessage(e, "*");
        }, this.updateIframe = (e) => {
          this.$chatai = e;
        };
      }
    }();
  },
  383: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return todoStore;
    });
    i(7);
    var mobx = i(2),
      s = i(403),
      n = i.n(s),
      syncStoreBase = i(309),
      utilsModule = i(24),
      storage = i(13),
      slaveModule = i(161),
      __decorate = function (e, t, i, o) {
        var s,
          n = arguments.length,
          r = n < 3 ? t : null === o ? o = Object.getOwnPropertyDescriptor(t, i) : o;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) r = Reflect.decorate(e, t, i, o);else for (var a = e.length - 1; a >= 0; a--) (s = e[a]) && (r = (n < 3 ? s(r) : n > 3 ? s(t, i, r) : s(t, i)) || r);
        return n > 3 && r && Object.defineProperty(t, i, r), r;
      };
    const defaultTodoList = [{
      text: i18n("todo_welcome"),
      todoId: "todo-id1dtkk87it2iepal6dv4hr2uig0c",
      time: Date.now(),
      updatetime: 0,
      done: !1
    }];
    class TodoStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.todoList = defaultTodoList, this.currenetState = "done", this.listLength = localStorage.getItem("todo-length") || 0;
      }
      toggleState(e) {
        this.currenetState = e;
      }
      get needNotificationPermission() {
        return this.todoList.some((e) => !!e.dueDate);
      }
      diffRemote(e) {
        const t = (e) => {
            if (null == e ? void 0 : e.updatetime) {
              const t = {
                updatetime: void 0
              };
              return e.done = !!e.done, Object.assign(Object.assign({}, e), t);
            }
          },
          i = n()(e.todoList || [], t),
          s = n()(Object(mobx.j)(this.todoList), t);
        return !mobx.d.structural(i, s);
      }
      mergeRemote(e, t) {
        if (e.todoList) if (t) this.todoList = e.todoList;else {
          const t = this.todoList,
            i = e.todoList,
            {
              result: o
            } = utilsModule.a.mergeArray(t, i, "todoId");
          this.todoList = o;
        }
      }
      edit(e) {
        this.todoList = this.todoList.map((t) => t.todoId === e ? Object.assign(Object.assign({}, t), {
          edit: !t.edit
        }) : t);
      }
      get hasDoneTodo() {
        return this.todoList.filter((e) => e.done).length;
      }
      async addTodo(e) {
        if (!e.trim().length) return;
        const t = {
          done: !1,
          time: +new Date(),
          todoId: utilsModule.a.randomId("todo-"),
          updatetime: await utilsModule.a.getTimestamp(),
          text: e
        };
        Object(mobx.i)(() => {
          this.todoList = [t, ...this.todoList];
        });
      }
      removeTodo() {
        this.todoList = this.todoList.filter((e) => !e.done);
      }
      deleteTodo(e) {
        this.todoList = this.todoList.filter((t) => t.todoId !== e);
      }
      async toggleTodo(e) {
        const t = await utilsModule.a.getTimestamp();
        Object(mobx.i)(() => {
          this.todoList = this.todoList.map((i) => i.todoId === e ? Object.assign(Object.assign({}, i), {
            done: !i.done,
            updatetime: t
          }) : Object.assign({}, i));
        });
      }
      async updateTodo(e, t) {
        const i = await utilsModule.a.getTimestamp();
        Object(mobx.i)(() => {
          this.todoList = this.todoList.map((o) => o.todoId === e ? Object.assign(Object.assign(Object.assign({}, o), t), {
            updatetime: i,
            edit: !1
          }) : Object.assign({}, o));
        });
      }
      removeTime(e) {
        this.todoList = this.todoList.map((t) => t.todoId === e ? Object.assign(Object.assign({}, t), {
          dueDate: "",
          dueTime: "",
          dueTimestamp: null
        }) : t);
      }
    }
    __decorate([mobx.g], TodoStore.prototype, "todoList", void 0), __decorate([mobx.g], TodoStore.prototype, "currenetState", void 0), __decorate([mobx.b], TodoStore.prototype, "toggleState", null), __decorate([mobx.e], TodoStore.prototype, "needNotificationPermission", null), __decorate([mobx.b], TodoStore.prototype, "mergeRemote", null), __decorate([mobx.b], TodoStore.prototype, "edit", null), __decorate([mobx.g], TodoStore.prototype, "listLength", void 0), __decorate([mobx.e], TodoStore.prototype, "hasDoneTodo", null), __decorate([mobx.b], TodoStore.prototype, "addTodo", null), __decorate([mobx.b], TodoStore.prototype, "removeTodo", null), __decorate([mobx.b], TodoStore.prototype, "deleteTodo", null), __decorate([mobx.b], TodoStore.prototype, "toggleTodo", null), __decorate([mobx.b], TodoStore.prototype, "updateTodo", null), __decorate([mobx.b], TodoStore.prototype, "removeTime", null);
    const todoStore = new TodoStore();
    todoStore.initSyncStore(storage.k, ["todoList", "listLength"], {}), todoStore.initAutoBackup("todo", ["todoList"]), Object(mobx.c)(() => {
      if (todoStore.firstSync) {
        const e = todoStore.todoList.filter((e) => !e.done).length;
        Object(mobx.i)(() => {
          todoStore.listLength = e;
        }), localStorage.setItem("todo-length", e + "");
      }
    });
    let skippedInitialTodoSync = !1;
    Object(mobx.c)(() => {
      if (todoStore.firstSync) {
        const e = todoStore.todoList.filter((e) => !e.done && e.dueTimestamp > Date.now()).map((e) => Object(mobx.j)(e));
        if (!skippedInitialTodoSync) return void (skippedInitialTodoSync = !0);
        slaveModule.slave.postTask("slave:change-todo", e);
      }
    }), Object(mobx.c)(() => {
      let e = !1;
      const {
        todoList: t
      } = todoStore;
      for (let i = 0; i < t.length - 1; i++) {
        const {
            done: o
          } = t[i],
          s = t[i + 1].done;
        if (o && !s) {
          e = !0;
          break;
        }
      }
      e && (Object(mobx.i)(() => {
        const e = t.filter((e) => e.done),
          i = t.filter((e) => !e.done);
        todoStore.todoList = [...i, ...e];
      }), e = !1);
    }, {
      delay: 300
    });
  },
  395: function (e, t, i) {
    "use strict";

    i.r(t);
    var o = i(5),
      s = i.n(o),
      litMobxBase = i(225),
      userStoreModule = i(429),
      lit = i(1),
      mobx = i(2),
      bubbleStyles = lit.b`.i-bubble {
  position: fixed;
  top: 80px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 99999999;
}
.i-bubble.network-error .i-bubble-wrap,
.i-bubble.error .i-bubble-wrap,
.i-bubble.success .i-bubble-wrap {
  padding-left: 30px;
  padding-right: 32px;
}
.i-bubble + .i-bubble-mask {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: rgba(255, 255, 255, 0.7);
  z-index: 999999;
  display: none;
  opacity: 0;
  transition: opacity 150ms ease-in 0s;
}
.i-bubble.loading + .i-bubble-mask {
  display: block;
}
.i-bubble.loading.popup + .i-bubble-mask {
  opacity: 1;
}
.i-bubble .i-bubble-wrap {
  margin: 0 auto;
  box-sizing: border-box;
  padding: 12px 20px;
  background-color: #333;
  box-shadow: 0px 2px 20px 0px rgba(0, 0, 0, 0.1);
  border-radius: 4px;
  display: flex;
  flex-flow: row nowrap;
  align-items: center;
  font-size: 14px;
  line-height: 1.4em;
  transition: opacity 0.15s cubic-bezier(0, 0, 0.2, 1) 0ms, transform 0.15s cubic-bezier(0, 0, 0.2, 1) 0ms;
  transform: scale(0.8);
  opacity: 0;
  box-shadow: 0 3px 5px -1px rgba(0, 0, 0, 0.2), 0 6px 10px 0 rgba(0, 0, 0, 0.14), 0 1px 18px 0 rgba(0, 0, 0, 0.12);
  max-width: 600px;
}
.i-bubble.popup .i-bubble-wrap {
  transform: scale(1);
  opacity: 1;
}
@keyframes spin {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}
.i-bubble .icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  margin-right: 12px;
  display: none;
}
.i-bubble .icon.icon-loading {
  animation: spin 700ms linear infinite;
}
.i-bubble .i-bubble-text {
  color: #e4e4e4;
  display: block;
  box-sizing: border-box;
  flex-grow: 1;
  width: 100%;
  word-break: break-all;
}
.i-bubble .i-bubble-button {
  width: 70px;
  height: 28px;
  color: #4caf50;
  background-color: initial;
  border: none;
  padding: 0;
  cursor: pointer;
  transition: color, background-color 200ms;
  border-radius: 4px;
  outline: none;
  max-width: 180px;
  margin-left: 46px;
  flex-shrink: 0;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
.i-bubble .i-bubble-button:hover {
  background-color: rgba(76, 175, 80, 0.14);
}
`,
      utilsModule = i(24),
      assetUrls = i(51),
      __decorate = function (e, t, i, o) {
        var s,
          n = arguments.length,
          r = n < 3 ? t : null === o ? o = Object.getOwnPropertyDescriptor(t, i) : o;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) r = Reflect.decorate(e, t, i, o);else for (var a = e.length - 1; a >= 0; a--) (s = e[a]) && (r = (n < 3 ? s(r) : n > 3 ? s(t, i, r) : s(t, i)) || r);
        return n > 3 && r && Object.defineProperty(t, i, r), r;
      };
    const networkErrorIcon = Object(assetUrls.a)("network-error.png", !1),
      errorIcon = Object(assetUrls.a)("error.png", !1),
      successIcon = Object(assetUrls.a)("success.png", !1),
      loadingIcon = Object(assetUrls.a)("loading.png", !1);
    class IBubble extends litMobxBase.a {
      constructor() {
        super(...arguments), this.popup = !1, this.showButton = !1;
      }
      static _timeToHideHandler(e) {
        if (e.showButton) {
          const t = e.shadowRoot.querySelector(".i-bubble .i-bubble-button");
          t.onclick && (t.onclick = null);
        }
        const t = e.shadowRoot.querySelector(".i-bubble > .i-bubble-wrap");
        let i = !1;
        const o = () => {
          e.onmouseenter = null, e.onmouseleave = null, document.body.contains(e) && document.body.removeChild(e), i = !0;
        };
        t.addEventListener("transitionend", o, {
          once: !0
        }), t.addEventListener("transitioncancel", o, {
          once: !0
        }), setTimeout(() => {
          i || o();
        }, 150), e.setPopup(!1);
      }
      static _setTimerToHide(e, t) {
        this._clearTimerToHide(e), e.hideTimer = setTimeout(() => this._timeToHideHandler(e), t);
      }
      static _clearTimerToHide(e) {
        e.hideTimer && (clearTimeout(e.hideTimer), e.hideTimer = null);
      }
      static _messageMisc(e, t, i) {
        this.setText(e), document.body.appendChild(this), window.customElements.whenDefined("i-bubble").then(() => (this.offsetWidth, this.setPopup(!0), new s.a((e) => requestAnimationFrame(e)))).then(() => {
          i && i(this);
        }), t > 0 && IBubble._setTimerToHide(this, t);
      }
      static message(e, t) {
        const i = document.createElement("i-bubble");
        i.setType("message"), t = null != t ? t : this.duration, this._messageMisc.call(i, e, t);
      }
      static networkError(e, t) {
        const i = document.createElement("i-bubble");
        i.setType("network-error"), t = null != t ? t : this.duration, this._messageMisc.call(i, e, t);
      }
      static success(e, t) {
        const i = document.createElement("i-bubble");
        i.setType("success"), t = null != t ? t : this.duration, this._messageMisc.call(i, e, t);
      }
      static error(e, t) {
        const i = document.createElement("i-bubble");
        i.setType("error"), t = null != t ? t : this.duration, this._messageMisc.call(i, e, t);
      }
      static popupLogin(e) {
        const t = this.popup(i18n("reqeust_login_message"), {
            showButton: !0,
            btnValue: i18n("to_login"),
            type: "message",
            onBtnClick: null != e ? e : () => {
              userStoreModule.userStore.openModal();
            }
          }),
          i = Date.now();
        let o = this.duration2;
        t.onmouseenter = () => {
          o = Date.now() - i, IBubble._clearTimerToHide(t);
        }, t.onmouseleave = () => {
          IBubble._setTimerToHide(t, o);
        };
      }
      static popupAddHomeAI(e) {
        const t = this.popup(i18n("add_infinity_ai"), {
            showButton: !0,
            btnValue: i18n("add_now"),
            type: "message",
            onBtnClick: e,
            duration: 8e3
          }),
          i = Date.now();
        let o = this.duration2;
        t.onmouseenter = () => {
          o = Date.now() - i, IBubble._clearTimerToHide(t);
        }, t.onmouseleave = () => {
          IBubble._setTimerToHide(t, o);
        };
      }
      static popupLoading(e) {
        const t = this.popup(i18n("wallpaper_loading"), {
          duration: 0,
          showButton: !0,
          btnValue: i18n("cancel"),
          type: "loading",
          onBtnClick: e
        });
        return () => setTimeout(() => this._timeToHideHandler(t), IBubble.waitForReady);
      }
      static loading(e) {
        const t = this.popup(e, {
          type: "loading",
          duration: 0
        });
        return () => setTimeout(() => this._timeToHideHandler(t), IBubble.waitForReady);
      }
      static popup(e, t) {
        const {
            duration: i = this.duration2,
            btnValue: o,
            onBtnClick: s,
            type: n,
            showButton: r
          } = t,
          a = document.createElement("i-bubble");
        return a.setType(n), o && a.setBtnValue(o), r && a.setShowButton(r), this._messageMisc.call(a, e, i, () => {
          if (a.showButton) {
            a.shadowRoot.querySelector(".i-bubble .i-bubble-button").onclick = (e) => {
              s && s(e), this._timeToHideHandler(a);
            };
          }
        }), a;
      }
      firstUpdated() {
        const e = "\n      background-size: cover;\n      background-repeat: no-repeat;\n      background-position: center;\n      display: block;\n    ",
          t = document.createElement("style");
        t.appendChild(document.createTextNode(`\n      .i-bubble .icon.icon-network-error{\n        background-image: url(${networkErrorIcon});${e}\n      }\n      .i-bubble .icon.icon-success{\n        background-image: url(${successIcon});${e}\n      }\n      .i-bubble .icon.icon-error{\n        background-image: url(${errorIcon});${e}\n      }\n      .i-bubble .icon.icon-loading{\n        background-image: url(${loadingIcon});${e}\n      }\n      `)), this.shadowRoot.appendChild(t);
      }
      render() {
        return lit.e`
      <section class="i-bubble ${this.type}${this.popup ? " popup" : ""}">
        <section class="i-bubble-wrap">
          <i class="icon icon-${this.type}"></i>
          <span class="i-bubble-text">${this.text}</span>
          <input
            class="i-bubble-button"
            type="button"
            .value=${this.btnValue}
            style="${this.showButton ? "" : "display: none;"}"
          />
        </section>
      </section>
      <section class="i-bubble-mask" @click=${utilsModule.a.stopBubble}></section>
    `;
      }
      setType(e) {
        this.type = e;
      }
      setText(e) {
        this.text = e;
      }
      setBtnValue(e) {
        this.btnValue = e;
      }
      setPopup(e) {
        this.popup = e;
      }
      setShowButton(e) {
        this.showButton = e;
      }
    }
    IBubble.duration = 3e3, IBubble.duration2 = 5e3, IBubble.waitForReady = 1e3 / 60, IBubble.styles = bubbleStyles, __decorate([mobx.g], IBubble.prototype, "type", void 0), __decorate([mobx.g], IBubble.prototype, "text", void 0), __decorate([mobx.g], IBubble.prototype, "btnValue", void 0), __decorate([mobx.g], IBubble.prototype, "popup", void 0), __decorate([mobx.g], IBubble.prototype, "showButton", void 0), __decorate([mobx.b], IBubble.prototype, "setType", null), __decorate([mobx.b], IBubble.prototype, "setText", null), __decorate([mobx.b], IBubble.prototype, "setBtnValue", null), __decorate([mobx.b], IBubble.prototype, "setPopup", null), __decorate([mobx.b], IBubble.prototype, "setShowButton", null), window.customElements.define("i-bubble", IBubble);
    t.default = IBubble;
  },
  396: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return DeferredCallCache;
    }), i.d(t, "b", function () {
      return createDeferredProxy;
    });
    class DeferredCallCache {
      constructor() {
        this._caches = {}, this._setCaches = (e) => (...t) => {
          this._caches[e] = t;
        };
      }
    }
    const s = [],
      createDeferredProxy = (e) => new Proxy(e, {
        set: (e, t, i) => null === i ? (e[t] = i, !0) : "function" == typeof e[t] ? (console.warn("失败：重复注册"), !0) : (e[t] = i, s.includes(t) && delete e._caches[t], e._caches.hasOwnProperty(t) && (e[t](...e._caches[t]), delete e._caches[t]), !0),
        get: (e, t) => "function" == typeof e[t] ? e[t] : e._setCaches(t)
      });
  },
  398: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return requestNotificationPermission;
    });
    var o = i(5),
      s = i.n(o),
      config = (i(7), i(0)),
      permissions = i(85);
    async function requestNotificationPermission() {
      if (config.s || config.r) {
        if ("granted" !== (await new s.a((e) => {
          !function () {
            try {
              Notification.requestPermission().then();
            } catch (e) {
              return !1;
            }
            return !0;
          }() ? Notification.requestPermission(e) : Notification.requestPermission().then(e);
        }))) throw new Error();
      } else await permissions.a.request(["notifications"]);
    }
  },
  429: function (e, t, i) {
    "use strict";

    i.r(t), i.d(t, "userStore", function () {
      return userStore;
    });
    i(7), i(19);
    var o = i(5),
      s = i.n(o),
      mobx = i(2),
      syncStoreBase = i(309),
      apiModule = i(22),
      config = i(0),
      messageModule = i(106),
      p = i(23),
      h = i.n(p),
      d = i(162),
      slaveModule = i(161),
      pluginStoreModule = i(431),
      settingStoreModule = i(430),
      storage = i(13),
      f = i(36),
      iframeBridge = i(334),
      i18nModule = i(6),
      __decorate = function (e, t, i, o) {
        var s,
          n = arguments.length,
          r = n < 3 ? t : null === o ? o = Object.getOwnPropertyDescriptor(t, i) : o;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) r = Reflect.decorate(e, t, i, o);else for (var a = e.length - 1; a >= 0; a--) (s = e[a]) && (r = (n < 3 ? s(r) : n > 3 ? s(t, i, r) : s(t, i)) || r);
        return n > 3 && r && Object.defineProperty(t, i, r), r;
      };
    class UserStore extends syncStoreBase.a {
      constructor() {
        super(), this.isExpired = !1, this.isLogin = !1, this.token = "", this.userInfo = {}, this.refreshToken = "", this.mobileloginExpire = 0, this.mobileloginUrl = "", this.areaCodeList = [], this.thirdList = [{
          type: apiModule.f.ThirdLoginType.wechat,
          title: i18n("wechat"),
          bindStatus: !1,
          nick_name: ""
        }, {
          type: apiModule.f.ThirdLoginType.qq,
          title: "QQ",
          bindStatus: !1,
          nick_name: ""
        }, {
          type: apiModule.f.ThirdLoginType.google,
          title: "Google",
          bindStatus: !1,
          nick_name: ""
        }, {
          type: apiModule.f.ThirdLoginType.facebook,
          title: "Facebook",
          bindStatus: !1,
          abondon: !0,
          nick_name: ""
        }, {
          type: apiModule.f.ThirdLoginType.weibo,
          title: i18n("xin_lang_weibo"),
          bindStatus: !1,
          abondon: !0,
          nick_name: ""
        }], this.userProfilePromise = s.a.resolve(), this.wpColorUpdate = 0, this.logining = !1, this.modalOpen = !1, this.removeAccountDisableSec = 10, this.removeAccountDisableTimer = null, this.showLoginTipModal = !1, this.profileModal = !1, this.syncListModal = !1, this.isModify = !1, this.openMiniWindow = (e) => {
          const t = Math.floor(window.screenY + 200),
            i = Math.floor(window.screenX + window.innerWidth / 3);
          return window.open(e, "_blank", `top=${t},left=${i},height=600,width=770,menubar=no,toolbar=yes,location=yes,status=no,resizable=no`);
        }, this.binding = !1, this.bindListener = (e) => {
          let t;
          const i = () => {
            t = setTimeout(() => {
              e.postMessage({
                from: "origin_login"
              }, "*"), e.closed ? (window.removeEventListener("message", o), this.binding = !1) : i();
            }, 500);
          };
          i();
          const o = async (e) => {
            try {
              if (!e.data || !e.data.key || "bind" !== e.data.key) return;
              clearTimeout(t), window.removeEventListener("message", o, !1);
              const {
                message: i
              } = e.data;
              let s;
              switch (i.type) {
                case apiModule.f.ThirdLoginType.weibo:
                case apiModule.f.ThirdLoginType.google:
                case apiModule.f.ThirdLoginType.facebook:
                case apiModule.f.ThirdLoginType.wechat:
                case apiModule.f.ThirdLoginType.qq:
                  s = await apiModule.f.bindThird(i.type, i.code);
              }
              if (s.error) return void messageModule.message.error(s.error.message);
              this.bindSuccess("third", s.data), messageModule.message.success(i18n("bind_success"));
            } catch (e) {
              messageModule.message.error(i18n("network_error"));
            } finally {
              this.binding = !1;
            }
          };
          window.addEventListener("message", o, !1);
        }, this.countdownTimer = null, this.checkMobileUrlTimer = null, this.isShowLogoutConfirm = !1, this.showConfirmOpt = "", this.isShowSecondProfileModal = !1, this.isModalFromAi = !1, this.secondProfileModalType = null, this.clearAllData = !1, this.loading = !1, this.URL = config.y;
      }
      get renderAI() {
        return !f.a || this.isLogin && this.userInfo.renderAI;
      }
      get thirdAccountList() {
        const e = {};
        return this.userInfo.third_account && this.userInfo.third_account.forEach((t) => {
          e[t.platform] = t;
        }), this.thirdList.map((t) => e[t.type] ? Object.assign(Object.assign({}, t), {
          bindStatus: !0,
          nick_name: e[t.type].nick_name
        }) : t);
      }
      setWpColorUpdate(e) {
        this.wpColorUpdate = e;
      }
      closeModal() {
        this.modalOpen = !1;
      }
      openModal() {
        this.modalOpen = !0;
      }
      toggleLoginTipModal() {
        this.showLoginTipModal = !this.showLoginTipModal;
      }
      closeLoginTipModal() {
        this.showLoginTipModal = !1;
      }
      closeProfileModal() {
        this.profileModal = !1;
      }
      openProfileModal() {
        this.profileModal = !0, this.openModify();
      }
      closeSyncListModal() {
        this.syncListModal = !1;
      }
      openSyncListModal() {
        this.syncListModal = !0;
      }
      openModify() {
        this.isModify = !0;
      }
      async modifyProfile(e) {
        try {
          const t = await apiModule.f.updateProfile(e);
          Object(mobx.i)(() => {
            if (t && 0 === t.code) {
              const {
                user: {
                  name: e,
                  gender: i,
                  avatar: o
                }
              } = t.data;
              this.userInfo.name = e, this.userInfo.gender = i, this.userInfo.avatar = o;
            } else messageModule.message.error(i18n("update_data_failure"));
          });
        } catch (e) {
          messageModule.message.error(e.message);
        }
      }
      async getUserProfile() {
        const e = await apiModule.f.getUserProfile();
        Object(mobx.i)(() => {
          if (e) if (0 === e.code && this.isLogin) {
            const {
              gender: t,
              name: i,
              avatar: o
            } = e.data;
            this.userInfo.name = i, this.userInfo.gender = t, this.userInfo.avatar = o, this.userInfo["auto-backup"] = e.data["auto-backup"], this.userInfo["wp-color-update"] = e.data["wp-color-update"], this.userInfo["backup-version-v2"] = e.data["backup-version-v2"], this.userInfo.email = e.data.email, this.userInfo.phone_number = e.data.phone_number, this.userInfo.third_account = e.data.third_account, this.userInfo.renderAI = e.data.renderAI;
          } else 3012 === e.code && (messageModule.message.error(e.message), this.exitAccount());
        });
      }
      async getAreaCodeList() {
        const {
          data: e,
          error: t
        } = await apiModule.f.getAreaCodeList();
        t || (null == e ? void 0 : e.length) && Object(mobx.i)(() => {
          this.areaCodeList = e;
        });
      }
      async updateAvatar(e) {
        try {
          return await apiModule.f.uploadAvatar(e);
        } catch (e) {
          messageModule.message.error(i18n("upload_avatar_failure"));
        }
      }
      closeModify() {
        this.isModify = !1;
      }
      thirdPartyLogin(e) {
        let t;
        switch (this.logining = !0, e) {
          case "facebook":
            t = this.URL + "/login/facebook";
            break;
          case "google":
            t = this.URL + "/login/google";
            break;
          case "qq":
            t = this.URL + "/login/qq";
            break;
          case "sina":
            t = this.URL + "/login/weibo";
            break;
          case "wechat":
            t = this.URL + "/login/wechat";
        }
        setTimeout(async () => {
          const e = this.openMiniWindow(t);
          if (this.opener = e, config.n) return;
          const i = setInterval(() => {
              e.postMessage({
                from: "origin_login"
              }, "*");
            }, 300),
            o = (e) => {
              if (!e.data || !e.data.key || "login" !== e.data.key) return;
              clearInterval(i), window.removeEventListener("message", o, !1);
              const {
                message: t
              } = e.data;
              this.login3rdSuccess(t);
            };
          window.addEventListener("message", o, !1);
        }, 300);
      }
      get isLastId() {
        const e = this.userInfo || {},
          t = e.third_account || [];
        let i = 0;
        return e.email && ++i, e.phone_number && ++i, i += t.length, i <= 1;
      }
      thirdPartyBind(e) {
        if (this.binding) return;
        let t;
        switch (this.binding = !0, e) {
          case apiModule.f.ThirdLoginType.weibo:
          case apiModule.f.ThirdLoginType.google:
          case apiModule.f.ThirdLoginType.facebook:
          case apiModule.f.ThirdLoginType.wechat:
          case apiModule.f.ThirdLoginType.qq:
            t = this.openMiniWindow(`${config.y}/bind/to?type=${e}`), this.bindListener(t);
        }
      }
      async thirdPartyUnbind(e) {
        let t;
        switch (e) {
          case apiModule.f.ThirdLoginType.weibo:
          case apiModule.f.ThirdLoginType.google:
          case apiModule.f.ThirdLoginType.facebook:
          case apiModule.f.ThirdLoginType.qq:
          case apiModule.f.ThirdLoginType.wechat:
            t = await apiModule.f.unbindThird(e);
        }
        return t;
      }
      bindSuccess(e, t) {
        if ("email" === e) this.userInfo.email = t;else if ("phone" === e) this.userInfo.phone_number = t;else if ("third" === e) {
          const e = this.userInfo.third_account || [];
          e.push(t), this.userInfo.third_account = e;
        }
      }
      unbindSuccess(e, t) {
        if ("email" === e) this.userInfo.email = null;else if ("phone" === e) this.userInfo.phone_number = null;else if ("third" === e) {
          const e = this.userInfo.third_account || [],
            i = e.findIndex((e) => e.platform === t);
          if (-1 === i) return;
          e.splice(i, 1), this.userInfo.third_account = e;
        }
      }
      async login(e) {
        const t = {};
        if (t.password = e.password, "email" === e.type) t.email = e.account;else {
          if ("phone" !== e.type) return;
          t.phone_number = e.account;
        }
        const i = await apiModule.f.login(t);
        Object(mobx.i)(() => {
          if (!i || 0 !== i.code) throw messageModule.message.error(i.message), new Error(i.code);
          this.loginEmailSuccess(i.data.user), this.setToken(i.data), this.setRefreshToken(i.data.refreshToken);
        });
      }
      async getMobileloginUrl(e = !1) {
        if (e && (this.mobileloginUrl = "", this.mobileloginExpire = 0), d.f) {
          const {
            data: e,
            error: t
          } = await apiModule.f.getMobileloginUrl();
          if (t) return void Object(mobx.i)(() => {
            this.mobileloginExpire = 0;
          });
          Object(mobx.i)(() => {
            this.mobileloginUrl = e.url, this.mobileloginExpire = Math.floor(e.expire / 1e3);
          }), this.checkMobileloginUrl(e.code, e.type), 0 !== this.mobileloginExpire && (this.countdownTimer = setInterval(() => {
            Object(mobx.i)(() => {
              this.mobileloginExpire -= 1;
            }), this.mobileloginExpire <= 0 && clearInterval(this.countdownTimer);
          }, 1e3));
        }
      }
      async checkMobileloginUrl(e, t, i = 5e3) {
        d.f && this.mobileloginExpire > 3 && (clearTimeout(this.checkMobileUrlTimer), this.checkMobileUrlTimer = setTimeout(async () => {
          const {
            data: o
          } = await apiModule.f.checkMobileloginUrl(e, t);
          if (o && o.expired) return clearInterval(this.countdownTimer), void Object(mobx.i)(() => {
            this.mobileloginExpire = 0;
          });
          this.checkMobileloginUrl(e, t, i);
        }, i));
      }
      async loginEmailSuccess(e) {
        this.logining = !1, this.closeModal(), this.isLogin = !0, this.userInfo = e, this.isExpired = !1, this.settingLoginSuccess();
      }
      setUserData(e) {
        this.logining = !1, this.closeModal(), this.isLogin = e.isLogin, this.userInfo = e, this.isExpired = !1;
        ["token", "refreshToken", "isLogin"].forEach((e) => delete this.userInfo[e]);
      }
      async login3rdSuccess(e) {
        if (!e || !Object.keys(e).length) return void this.cancelLogin();
        const t = e["login-type"];
        if (["qq", "wechat"].includes(t)) {
          const t = await apiModule.f.loginWithUid(e);
          0 === t.code ? Object(mobx.i)(() => {
            this.setUserData(e), this.setToken(t.data), this.setRefreshToken(t.data.refreshToken);
          }) : 3006 === t.code && messageModule.message.error("获取token失败");
        } else this.setUserData(e), this.setToken(e), this.setRefreshToken(e.refreshToken);
        this.settingLoginSuccess();
      }
      settingLoginSuccess() {
        i18nModule.IS_ZH && settingStoreModule.b.changeSetting("view", "isHideIcp", !0);
      }
      cancelLogin() {
        var e;
        this.logining = !1, null === (e = this.opener) || void 0 === e || e.close();
      }
      toggleClear(e) {
        this.clearAllData = e;
      }
      logout(e) {
        this.isShowLogoutConfirm = !0, this.showConfirmOpt = e, "remove" === e && (this.removeAccountDisableSec = 10, clearInterval(this.removeAccountDisableTimer), this.removeAccountDisableTimer = setInterval(() => {
          Object(mobx.i)(() => {
            this.removeAccountDisableSec -= 1, 0 === this.removeAccountDisableSec && (clearInterval(this.removeAccountDisableTimer), this.removeAccountDisableTimer = null);
          });
        }, 1e3));
      }
      showSecondProfileModal(e, t = !1) {
        this.isModalFromAi = t, this.isShowSecondProfileModal = !0, this.secondProfileModalType = e;
      }
      closeSecondProfileModal() {
        this.isShowSecondProfileModal = !1, this.secondProfileModalType = null;
      }
      async exitAccount() {
        this.loading = !0, iframeBridge.b.postIframeMessage({
          type: iframeBridge.a.logout,
          logoutWithClear: this.clearAllData
        }), await new s.a((e) => {
          setTimeout(() => {
            this.clearAllData ? this.clearAllStore().then(e) : e(null);
          }, 200);
        }), Object(mobx.i)(() => {
          this.isLogin = !1, this.userInfo = {}, this.clearToken();
        }), this.clearAllData ? window.location.reload() : (Object(mobx.i)(() => this.loading = !1), this.closeLogoutConfirm(), this.closeProfileModal(), config.s && pluginStoreModule.pluginStore.hideLast());
      }
      async deleteAccount() {
        this.loading = !0;
        const e = await apiModule.f.deleteAccount();
        Object(mobx.i)(() => {
          e && 0 === e.code ? this.exitAccount() : (3012 === e.code && this.exitAccount(), messageModule.message.error(e.message)), this.loading = !1;
        });
      }
      restoreKeysToStorage(e) {
        e.forEach(({
          data: e,
          key: t
        }) => localStorage.setItem(t, e));
      }
      async clearAllStore() {
        this.stopAutoBackupReaction(), this.stopToStorageReaction(), await storage.a.deleteAllForLogout();
        const e = [f.d, f.e];
        await this._deleteIdb(e), slaveModule.slave.sendMessage("tabs-reload");
      }
      async _deleteIdb(e) {
        const t = await new s.a((e) => h.a.keys((t, i) => e(i)));
        await s.a.all(e.map((e) => new s.a((i) => {
          const o = e.split("->");
          if (1 === o.length) return t.includes(e) ? void h.a.removeItem(e, i) : void i(null);
          i(null), t.includes(o[0]) && h.a.getItem(o[0], (e) => {
            o.reduce((e, t, i) => (i === o.length - 1 && Reflect.deleteProperty(e, t), e[t]), e), h.a.setItem(o[0], i);
          });
        })));
      }
      _clearLocalStorage(e) {
        const t = new Map();
        e.filter(Boolean).forEach((e) => {
          const i = e.split("->");
          if (1 === i.length) return void t.set(e, localStorage.getItem(e));
          const o = JSON.parse(localStorage.getItem(i[0]));
          i.slice(1).forEach((e, t) => {
            const s = 0 === t ? o : o[i[t]];
            for (const t in s) e !== t && Reflect.deleteProperty(s, t);
          }), t.set(i[0], JSON.stringify(o));
        }), localStorage.clear();
        for (const e of t.keys()) localStorage.setItem(e, t.get(e));
      }
      closeLogoutConfirm() {
        this.isShowLogoutConfirm = !1;
      }
      setToken(e) {
        this.token = e.token, iframeBridge.b.postIframeMessage({
          type: iframeBridge.a.authToken,
          authToken: userStore.token
        });
      }
      setRefreshToken(e) {
        this.refreshToken = e;
      }
      clearToken() {
        this.token = "", this.refreshToken = "";
      }
      setOutdated() {
        this.isExpired = !0, this.isLogin = !1;
      }
      toggleReLogin() {
        this.isExpired = !1;
      }
      getPhoneNumber() {
        if (this.userInfo.phone_number) {
          const e = this.userInfo.phone_number + "";
          return `${e.slice(0, 3)}****${e.slice(-4)}`;
        }
        return "";
      }
    }
    __decorate([mobx.g], UserStore.prototype, "isExpired", void 0), __decorate([mobx.g], UserStore.prototype, "isLogin", void 0), __decorate([mobx.g], UserStore.prototype, "token", void 0), __decorate([mobx.g], UserStore.prototype, "userInfo", void 0), __decorate([mobx.g], UserStore.prototype, "refreshToken", void 0), __decorate([mobx.g], UserStore.prototype, "mobileloginExpire", void 0), __decorate([mobx.g], UserStore.prototype, "mobileloginUrl", void 0), __decorate([mobx.g], UserStore.prototype, "areaCodeList", void 0), __decorate([mobx.e], UserStore.prototype, "renderAI", null), __decorate([mobx.e], UserStore.prototype, "thirdAccountList", null), __decorate([mobx.g], UserStore.prototype, "wpColorUpdate", void 0), __decorate([mobx.b], UserStore.prototype, "setWpColorUpdate", null), __decorate([mobx.g], UserStore.prototype, "opener", void 0), __decorate([mobx.g], UserStore.prototype, "logining", void 0), __decorate([mobx.g], UserStore.prototype, "modalOpen", void 0), __decorate([mobx.g], UserStore.prototype, "removeAccountDisableSec", void 0), __decorate([mobx.g], UserStore.prototype, "removeAccountDisableTimer", void 0), __decorate([mobx.b], UserStore.prototype, "closeModal", null), __decorate([mobx.b], UserStore.prototype, "openModal", null), __decorate([mobx.g], UserStore.prototype, "showLoginTipModal", void 0), __decorate([mobx.b], UserStore.prototype, "toggleLoginTipModal", null), __decorate([mobx.b], UserStore.prototype, "closeLoginTipModal", null), __decorate([mobx.g], UserStore.prototype, "profileModal", void 0), __decorate([mobx.g], UserStore.prototype, "syncListModal", void 0), __decorate([mobx.b], UserStore.prototype, "closeProfileModal", null), __decorate([mobx.b], UserStore.prototype, "openProfileModal", null), __decorate([mobx.b], UserStore.prototype, "closeSyncListModal", null), __decorate([mobx.b], UserStore.prototype, "openSyncListModal", null), __decorate([mobx.g], UserStore.prototype, "isModify", void 0), __decorate([mobx.b], UserStore.prototype, "openModify", null), __decorate([mobx.b], UserStore.prototype, "modifyProfile", null), __decorate([mobx.b], UserStore.prototype, "getUserProfile", null), __decorate([mobx.b], UserStore.prototype, "getAreaCodeList", null), __decorate([mobx.b], UserStore.prototype, "updateAvatar", null), __decorate([mobx.b], UserStore.prototype, "closeModify", null), __decorate([mobx.b], UserStore.prototype, "thirdPartyLogin", null), __decorate([mobx.g], UserStore.prototype, "binding", void 0), __decorate([mobx.e], UserStore.prototype, "isLastId", null), __decorate([mobx.b], UserStore.prototype, "thirdPartyBind", null), __decorate([mobx.b], UserStore.prototype, "thirdPartyUnbind", null), __decorate([mobx.b], UserStore.prototype, "bindSuccess", null), __decorate([mobx.b], UserStore.prototype, "unbindSuccess", null), __decorate([mobx.b], UserStore.prototype, "login", null), __decorate([mobx.b], UserStore.prototype, "getMobileloginUrl", null), __decorate([mobx.b], UserStore.prototype, "checkMobileloginUrl", null), __decorate([mobx.b], UserStore.prototype, "loginEmailSuccess", null), __decorate([mobx.b], UserStore.prototype, "setUserData", null), __decorate([mobx.b], UserStore.prototype, "login3rdSuccess", null), __decorate([mobx.b], UserStore.prototype, "cancelLogin", null), __decorate([mobx.g], UserStore.prototype, "isShowLogoutConfirm", void 0), __decorate([mobx.g], UserStore.prototype, "showConfirmOpt", void 0), __decorate([mobx.g], UserStore.prototype, "isShowSecondProfileModal", void 0), __decorate([mobx.g], UserStore.prototype, "isModalFromAi", void 0), __decorate([mobx.g], UserStore.prototype, "secondProfileModalType", void 0), __decorate([mobx.g], UserStore.prototype, "clearAllData", void 0), __decorate([mobx.b], UserStore.prototype, "toggleClear", null), __decorate([mobx.b], UserStore.prototype, "logout", null), __decorate([mobx.b], UserStore.prototype, "showSecondProfileModal", null), __decorate([mobx.b], UserStore.prototype, "closeSecondProfileModal", null), __decorate([mobx.g], UserStore.prototype, "loading", void 0), __decorate([mobx.b], UserStore.prototype, "exitAccount", null), __decorate([mobx.b], UserStore.prototype, "deleteAccount", null), __decorate([mobx.b], UserStore.prototype, "clearAllStore", null), __decorate([mobx.b], UserStore.prototype, "closeLogoutConfirm", null), __decorate([mobx.b], UserStore.prototype, "setToken", null), __decorate([mobx.b], UserStore.prototype, "setRefreshToken", null), __decorate([mobx.b], UserStore.prototype, "clearToken", null), __decorate([mobx.b], UserStore.prototype, "setOutdated", null), __decorate([mobx.b], UserStore.prototype, "toggleReLogin", null);
    const userStore = new UserStore();
    Object(mobx.c)(() => {
      userStore.firstSync && (userStore.isLogin ? (userStore.closeModal(), userStore.toggleReLogin(), userStore.userProfilePromise = userStore.getUserProfile()) : (userStore.closeProfileModal(), userStore.closeSecondProfileModal()));
    }), userStore.initSyncStore(storage.l, ["userInfo", "isLogin", "token", "refreshToken", "wpColorUpdate"]), storage.j.injectUserStore(userStore), storage.j.injectSendTabsSync((e) => {
      slaveModule.slave.sendMessage("tabs-sync", e);
    });
  },
  430: function (e, t, i) {
    "use strict";

    i.d(t, "b", function () {
      return settingStore;
    }), i.d(t, "a", function () {
      return updateLayout;
    });
    i(19), i(7);
    var mobx = i(2),
      syncStoreBase = i(309),
      utilsModule = i(24),
      permissions = i(85),
      defaultSettingsModule = i(109),
      layoutModule = i(313),
      config = i(0),
      todoStoreModule = i(383),
      notificationPermission = i(398),
      analyticsModule = i(311),
      storage = i(13),
      __decorate = function (e, t, i, o) {
        var s,
          n = arguments.length,
          r = n < 3 ? t : null === o ? o = Object.getOwnPropertyDescriptor(t, i) : o;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) r = Reflect.decorate(e, t, i, o);else for (var a = e.length - 1; a >= 0; a--) (s = e[a]) && (r = (n < 3 ? s(r) : n > 3 ? s(t, i, r) : s(t, i)) || r);
        return n > 3 && r && Object.defineProperty(t, i, r), r;
      };
    class SettingStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.localSettings = {}, this.innerWidth = window.innerWidth, this.innerHeight = window.innerHeight, this.iconSpaceWidth = 0, this.iconSpaceHeight = 0, this.setting = this.init(), this.updatetime = 0, this.permission = {
          topUseful: -1,
          topBookmark: -1,
          searchSuggest: -1,
          gmailNotice: -1,
          gmailCount: -1,
          todoNotice: -1
        }, this.logs = new Map(), this.permissionMapper = {
          topBookmark: [["bookmarks", "favicon"], []],
          topUseful: [["topSites", "favicon"], []],
          searchSuggest: [[], ["https://suggestion.baidu.com/", "https://google.com/"]],
          gmailNotice: [["notifications"], ["https://mail.google.com/"]],
          gmailCount: [[], ["https://mail.google.com/"]],
          todoNotice: [["notifications"], []]
        }, this.showSettingHomeModal = !1, this.webClickName = "";
      }
      init(e = {}) {
        return {
          notice: Object.assign({}, defaultSettingsModule.b.notice),
          link: Object.assign({}, defaultSettingsModule.b.link),
          view: Object.assign({}, defaultSettingsModule.b.view),
          layout: Object.assign({}, defaultSettingsModule.b.layout),
          animation: Object.assign({}, defaultSettingsModule.b.animation),
          icon: Object.assign({}, defaultSettingsModule.b.icon),
          search: Object.assign({}, defaultSettingsModule.b.search),
          font: Object.assign({}, defaultSettingsModule.b.font),
          _v1Setting: e
        };
      }
      get withPermissionTopUseful() {
        return this.setting.view.topUseful && 1 === this.permission.topUseful;
      }
      get withPermissionTopBookmark() {
        return this.setting.view.topBookmark && 1 === this.permission.topBookmark;
      }
      get withPermissionSearchSuggest() {
        return this.setting.search.searchSuggest && 1 === this.permission.searchSuggest;
      }
      get needPermissionList() {
        const e = [],
          {
            view: t,
            notice: i,
            search: o
          } = this.setting,
          {
            topUseful: s,
            topBookmark: n,
            searchSuggest: r,
            gmailNotice: a,
            gmailCount: c,
            todoNotice: h
          } = this.permission;
        return config.m && o.searchSuggest && 1 !== r && e.push({
          key: "searchSuggest",
          title: i18n("permission_serch_suggest_title"),
          content: i18n("permission_serch_suggest_content")
        }), config.m && i.gmail && 1 !== a && e.push({
          key: "gmailNotice",
          title: i18n("permission_gmail_notice_title"),
          content: i18n("permission_gmail_notice_content")
        }), config.m && i.gmailNumber && 1 !== c && e.push({
          key: "gmailCount",
          title: i18n("permission_gmail_num_title"),
          content: i18n("permission_gmail_num_content")
        }), config.s || config.r || !t.topBookmark || 1 === n || e.push({
          key: "topBookmark",
          title: i18n("permission_top_bookmark_title"),
          content: i18n("permission_top_bookmark_content")
        }), config.s || config.r || !t.topUseful || 1 === s || e.push({
          key: "topUseful",
          title: i18n("permission_top_useful_title"),
          content: i18n("permission_top_useful_content")
        }), todoStoreModule.a.needNotificationPermission && 1 !== h && ((config.s || config.r) && "denied" === Notification.permission || e.push({
          key: "todoNotice",
          title: i18n("permission_todo_notice_title"),
          content: i18n("permission_todo_notice_content")
        })), e;
      }
      get sideRatio() {
        return this.setting.view.scaleSide;
      }
      reset() {
        this.setting = this.init(this.setting._v1Setting), this.changeLayoutCb(this.setting.layout.col, this.setting.layout.row);
      }
      diffRemote(e) {
        return !mobx.d.structural(e.setting || {}, this.setting);
      }
      sendSettingValue() {
        Object.keys(this.localSettings).length && (analyticsModule.a.sendEvent({
          settingValue: this.localSettings
        }), this.localSettings = {});
      }
      async mergeRemote(e) {
        const t = e.setting;
        if (!e.setting) return;
        const i = this.setting;
        this.setting = {
          notice: Object.assign(Object.assign({}, i.notice), t.notice),
          link: Object.assign(Object.assign({}, i.link), t.link),
          view: Object.assign(Object.assign({}, i.view), t.view),
          layout: Object.assign(Object.assign({}, i.layout), t.layout),
          animation: Object.assign(Object.assign({}, i.animation), t.animation),
          icon: Object.assign(Object.assign({}, i.icon), t.icon),
          search: Object.assign(Object.assign({}, i.search), t.search),
          font: Object.assign(Object.assign({}, i.font), t.font),
          _v1Setting: t._v1Setting
        };
        const s = await utilsModule.a.getTimestamp();
        Object(mobx.i)(() => {
          this.updatetime = s;
        });
      }
      sendSettingLog(e, t) {
        this.logs.has(e) && clearTimeout(this.logs.get(e)), this.logs.set(e, setTimeout(() => {
          analyticsModule.a.sendEvent({
            settingAction: {
              [e]: t
            }
          }), this.logs.delete(e);
        }, 2e3));
      }
      async changeSetting(e, t, i) {
        if (this.setting[e][t] === i) return;
        this.setting[e][t] = i, "layout" === e && ("custom" === t && !0 === i || "customItem" === t) && (this.setting.layout.row = this.setting.layout.customItem[0], this.setting.layout.col = this.setting.layout.customItem[1], this.changeLayoutCb(this.setting.layout.col, this.setting.layout.row));
        let s = `${e}_${t}`,
          r = i;
        "layout" !== e || "col" !== t && "row" !== t || (this.changeLayoutCb(this.setting.layout.col, this.setting.layout.row), s = "layout", r = this.setting.layout.row + "*" + this.setting.layout.col), this.sendSettingLog(s, r), this.localSettings[s] = r;
        const a = await utilsModule.a.getTimestamp();
        Object(mobx.i)(() => {
          this.updatetime = a;
        }), this.changeSettingEffect(e, t, i);
      }
      changeLayoutCb(e, t) {
        console.log("col, row", e, t), console.log("changeLayoutCb 未注册");
      }
      changeLayout(e) {
        this.changeLayoutCb = e;
      }
      changeSettingEffect(e, t, i) {
        switch (!0) {
          case "topBookmark" === t:
            i && this.requestPermission("topBookmark", !0);
            break;
          case "topUseful" === t:
            i && this.requestPermission("topUseful", !0);
            break;
          case "notice" === e && "gmail" === t:
            i && this.requestPermission("gmailNotice", !0);
            break;
          case "notice" === e && "gmailNumber" === t:
            i && this.requestPermission("gmailCount", !0);
            break;
          case "searchSuggest" === t:
            i && this.requestPermission("searchSuggest", !0);
        }
      }
      async checkPermission(e) {
        if (config.s || config.r) {
          switch (e) {
            case "todoNotice":
            case "gmailNotice":
              return void ("granted" === Notification.permission ? this.permission[e] = 1 : "default" === Notification.permission ? this.permission[e] = -1 : this.permission[e] = 0);
          }
          if (config.s) return;
        }
        if (1 === this.permission[e]) {
          const t = this.permissionMapper[e];
          try {
            if (await permissions.a.has(t[0], t[1])) return;
          } catch (e) {
            console.log(e);
          }
          Object(mobx.i)(() => {
            this.permission[e] = -1;
          });
        }
        const t = this.permissionMapper[e];
        try {
          (await permissions.a.has(t[0], t[1])) && Object(mobx.i)(() => {
            this.permission[e] = 1;
          });
        } catch (e) {}
      }
      async requestPermission(e, t = !1) {
        if ((config.s || config.r) && ["todoNotice", "gmailNotice"].includes(e)) return await Object(notificationPermission.a)(), void Object(mobx.i)(() => {
          this.permission.todoNotice = 1, this.permission.gmailNotice = 1;
        });
        const i = this.permissionMapper[e];
        if (t || 0 !== this.permission[e] && 1 !== this.permission[e]) try {
          await permissions.a.request(i[0], i[1]), Object(mobx.i)(() => {
            this.permission[e] = 1;
          }), "gmailNotice" === e && this.checkPermission("todoNotice");
        } catch (t) {
          t && "REJECT" === t.message && Object(mobx.i)(() => {
            this.permission[e] = 0;
          });
        }
      }
      async requestAllPermission() {
        if (config.s || config.r) return await Object(notificationPermission.a)(), void Object(mobx.i)(() => {
          this.permission.todoNotice = 1, this.permission.gmailNotice = 1;
        });
        const e = [[], []];
        this.needPermissionList.forEach((t) => {
          const i = this.permissionMapper[t.key];
          e[0].push(...i[0]), i && e[1].push(...i[1]);
        });
        try {
          await permissions.a.request(e[0], e[1]), Object(mobx.i)(() => {
            this.needPermissionList.forEach((e) => {
              this.permission[e.key] = 1;
            });
          });
        } catch (e) {
          Object(mobx.i)(() => {
            this.needPermissionList.forEach((e) => {
              this.permission[e.key] = 0;
            });
          });
        }
      }
      resetPermission(e) {
        this.permission[e] = -1;
      }
      setIconSpace(e) {
        this.setting.icon.scale = e.iconScale, this.setting.layout.colGap = e.colGap, this.setting.layout.rowGap = e.rowGap, this.setting.search.scale = e.searchScale;
      }
      openSearchSuggest() {
        this.setting.search.searchSuggest ? this.requestPermission("searchSuggest", !0) : this.setting.search.searchSuggest = !0;
      }
      get sideScaleRatio() {
        return this.setting.view.scaleSide;
      }
      toggleShowSettingHome(e) {
        this.setting.view.isShowHomepageBtn = !e;
      }
      toggleSettingHomeModal() {
        this.webClickName = "", this.showSettingHomeModal = !this.showSettingHomeModal;
      }
      closeSettingHomeModal() {
        this.showSettingHomeModal = !1;
      }
      setWebClickName(e) {
        this.webClickName = e;
      }
    }
    __decorate([mobx.g], SettingStore.prototype, "innerWidth", void 0), __decorate([mobx.g], SettingStore.prototype, "innerHeight", void 0), __decorate([mobx.g], SettingStore.prototype, "iconSpaceWidth", void 0), __decorate([mobx.g], SettingStore.prototype, "iconSpaceHeight", void 0), __decorate([mobx.g], SettingStore.prototype, "setting", void 0), __decorate([mobx.g], SettingStore.prototype, "updatetime", void 0), __decorate([mobx.g], SettingStore.prototype, "permission", void 0), __decorate([mobx.e], SettingStore.prototype, "withPermissionTopUseful", null), __decorate([mobx.e], SettingStore.prototype, "withPermissionTopBookmark", null), __decorate([mobx.e], SettingStore.prototype, "withPermissionSearchSuggest", null), __decorate([mobx.e], SettingStore.prototype, "needPermissionList", null), __decorate([mobx.e], SettingStore.prototype, "sideRatio", null), __decorate([mobx.b], SettingStore.prototype, "reset", null), __decorate([mobx.b], SettingStore.prototype, "mergeRemote", null), __decorate([mobx.b], SettingStore.prototype, "changeSetting", null), __decorate([mobx.b], SettingStore.prototype, "checkPermission", null), __decorate([mobx.b], SettingStore.prototype, "requestPermission", null), __decorate([mobx.b], SettingStore.prototype, "requestAllPermission", null), __decorate([mobx.b], SettingStore.prototype, "resetPermission", null), __decorate([mobx.b], SettingStore.prototype, "setIconSpace", null), __decorate([mobx.b], SettingStore.prototype, "openSearchSuggest", null), __decorate([mobx.e], SettingStore.prototype, "sideScaleRatio", null), __decorate([mobx.b], SettingStore.prototype, "toggleShowSettingHome", null), __decorate([mobx.g], SettingStore.prototype, "showSettingHomeModal", void 0), __decorate([mobx.b], SettingStore.prototype, "toggleSettingHomeModal", null), __decorate([mobx.b], SettingStore.prototype, "closeSettingHomeModal", null), __decorate([mobx.g], SettingStore.prototype, "webClickName", void 0), __decorate([mobx.b], SettingStore.prototype, "setWebClickName", null);
    const settingStore = new SettingStore();
    settingStore.initSyncStore(storage.h, ["setting", "permission", "updatetime"], defaultSettingsModule.b), settingStore.initAutoBackup("setting", ["setting"]), Object(mobx.c)(() => {
      settingStore.firstSync && settingStore.setting.view.topBookmark && settingStore.checkPermission("topBookmark");
    }, {
      delay: 50
    }), Object(mobx.c)(() => {
      settingStore.firstSync && settingStore.setting.view.topUseful && settingStore.checkPermission("topUseful");
    }, {
      delay: 50
    }), Object(mobx.c)(() => {
      settingStore.firstSync && settingStore.setting.notice.gmail && settingStore.checkPermission("gmailNotice");
    }, {
      delay: 50
    }), Object(mobx.c)(() => {
      todoStoreModule.a.firstSync && todoStoreModule.a.needNotificationPermission && settingStore.checkPermission("todoNotice");
    }, {
      delay: 50
    }), Object(mobx.c)(() => {
      settingStore.firstSync && settingStore.setting.notice.gmailNumber && settingStore.checkPermission("gmailCount");
    }, {
      delay: 50
    }), Object(mobx.c)(() => {
      settingStore.firstSync && settingStore.setting.search.searchSuggest && settingStore.checkPermission("searchSuggest");
    }, {
      delay: 50
    }), Object(mobx.c)(() => {
      settingStore.firstSync && 1 === settingStore.permission.gmailNotice && utilsModule.a.send({
        key: "bg-notice-gmail-permission",
        data: !0
      });
    }), Object(mobx.c)(() => {
      if (settingStore.firstSync) {
        const {
            gmail: e,
            gmailVoice: t,
            gmailNumber: i
          } = settingStore.setting.notice,
          {
            gmailCount: o,
            gmailNotice: s
          } = settingStore.permission;
        utilsModule.a.send({
          key: "bg-notice-gmail-updated",
          data: {
            gmail: e && 1 === s,
            gmailVoice: t,
            gmailNumber: i && (1 === s || 1 === o)
          }
        });
      }
    }, {
      delay: 100
    }), Object(mobx.c)(() => {
      if (settingStore.firstSync) {
        const e = {
          "--side-ratio": settingStore.sideRatio,
          "--main-ratio": settingStore.setting.view.scaleMain,
          "--icon-radius": Math.round(100 * settingStore.setting.icon.radius) + "%",
          "--icon-font-color": settingStore.setting.font.color,
          "--icon-font-size": Math.ceil(Math.max(settingStore.setting.font.size * settingStore.setting.view.scaleMain, 12)) + "px",
          "--icon-opacity": settingStore.setting.icon.opacity,
          "--icon-visible": settingStore.setting.icon.isHideIconName ? "hidden" : "visible",
          "--search-radius": "" + settingStore.setting.search.radius,
          "--search-opacity": settingStore.setting.search.opacity
        };
        utilsModule.a.setStyle(e);
      }
    }, {
      delay: 50
    }), Object(mobx.c)(() => {
      if (settingStore.firstSync) {
        let e = 0,
          t = 20;
        settingStore.withPermissionTopBookmark && (e += 36), settingStore.withPermissionTopUseful && (t += 26);
        const i = {
          "--top-bar-height": e + "px",
          "--settings-icon-top-offset": t + "px"
        };
        utilsModule.a.setStyle(i);
      }
    });
    const applyCssVars = (e) => {
        const t = {
          "--search-height": e.searchHeight,
          "--search-width": e.searchWidth,
          "--search-margin-top": e.searchMarginTop,
          "--search-margin-bottom": e.searchMarginBottom,
          "--search-ratio": e.searchRatio,
          "--icon-box-width": e.iconBoxWidth,
          "--icon-box-height": e.iconBoxHeight,
          "--icon-one-height": e.iconOneHeight,
          "--icon-width": e.iconWidth,
          "--mini-icon-padding": e.miniIconPadding,
          "--icon-ratio": e.iconRatio,
          "--icon-row": settingStore.setting.layout.row,
          "--icon-col": settingStore.setting.layout.col,
          "--main-icons-margin": e.iconsMargin
        };
        utilsModule.a.setStyle(t);
      },
      updateLayout = (e = !0) => {
        const t = {
          row: settingStore.setting.layout.row,
          col: settingStore.setting.layout.col,
          rowGap: settingStore.setting.layout.rowGap,
          colGap: settingStore.setting.layout.colGap,
          iconScale: settingStore.setting.icon.scale,
          searchScale: settingStore.setting.search.scale,
          innerHeight: innerHeight,
          innerWidth: innerWidth,
          miniMode: settingStore.setting.icon.miniMode,
          fontSize: settingStore.setting.font.size,
          topUseful: settingStore.withPermissionTopUseful,
          topBookmark: settingStore.withPermissionTopBookmark,
          mainRatio: settingStore.setting.view.scaleMain
        };
        if (e) requestIdleCallback(() => {
          const e = Object(layoutModule.a)(t);
          applyCssVars(e);
        });else {
          const e = Object(layoutModule.a)(t);
          applyCssVars(e);
        }
      };
    Object(mobx.c)(() => {
      settingStore.firstSync && updateLayout(!1);
    }, {
      delay: 40
    }), window.addEventListener("resize", utilsModule.a.throttle(() => {
      updateLayout(!1);
    }, 56));
  },
  431: function (e, t, i) {
    "use strict";

    i.r(t), i.d(t, "pluginStore", function () {
      return pluginStore;
    });
    i(7);
    var mobx = i(2),
      permissions = i(85),
      deferredCallModule = i(396);
    class PluginBase extends deferredCallModule.a {
      opened(e) {}
    }
    const pluginOpenedNotifier = Object(deferredCallModule.b)(new PluginBase());
    var __decorate = function (e, t, i, o) {
      var s,
        n = arguments.length,
        r = n < 3 ? t : null === o ? o = Object.getOwnPropertyDescriptor(t, i) : o;
      if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) r = Reflect.decorate(e, t, i, o);else for (var a = e.length - 1; a >= 0; a--) (s = e[a]) && (r = (n < 3 ? s(r) : n > 3 ? s(t, i, r) : s(t, i)) || r);
      return n > 3 && r && Object.defineProperty(t, i, r), r;
    };
    class PluginStore {
      constructor() {
        this.pluginsMap = {
          "infinity://weather": "side-weather",
          "infinity://todos": "side-todos",
          "infinity://notes": "side-notes",
          "infinity://history": "side-history",
          "infinity://bookmarks": "side-bookmarks",
          "infinity://extension": "side-extension",
          "infinity://chrome-apps": "chrome-apps",
          "infinity://wallpaper": "wallpaper",
          "infinity://settings": "side-profile",
          search: "side-search",
          profile: "side-profile",
          editIcon: "side-editicon",
          "side-tutorial": "side-tutorial",
          "infinity://chatai": "chatai"
        }, this.pluginsTags = {
          "side-weather": !1,
          "side-todos": !1,
          "side-notes": !1,
          "side-history": !1,
          "side-bookmarks": !1,
          "side-extension": !1,
          "chrome-apps": !1,
          "side-profile": !1,
          "side-search": !1,
          "side-editicon": !1,
          "side-tutorial": !1,
          wallpaper: !1,
          chatai: !1
        }, this.pluginViews = [], this.focusRepair = !1, Object(mobx.h)(() => this.pluginViews.map((e) => e), ([e]) => {
          pluginOpenedNotifier.opened(e);
        });
      }
      initDom(e) {
        this.pluginsTags[e] = !0;
      }
      async show(e) {
        if (this.pluginViews.includes(e)) return;
        const t = this.pluginsMap[e];
        if (!1 === this.pluginsTags[t]) try {
          await this.requestPermission(t), Object(mobx.i)(() => {
            this.pluginsTags[t] = !0, this.pluginViews.push(e);
          });
        } catch (e) {
          console.log("show:", e);
        } else this.pluginViews.push(e);
      }
      async showRepair() {
        this.focusRepair = !0, this.show("profile");
      }
      async showRepairBadVersion() {
        this.focusRepair = !0, this.show("profile");
      }
      blurRepair() {
        this.focusRepair = !1;
      }
      requestPermission(e) {
        switch (e) {
          case "side-bookmarks":
            return permissions.a.request(["bookmarks", "favicon"]);
          case "side-extension":
          case "chrome-apps":
            return permissions.a.request(["management"]);
          case "side-history":
            return permissions.a.request(["history", "favicon"]);
        }
      }
      hideLast() {
        const e = this.pluginViews.pop();
        return 0 === this.pluginViews.length && document.getElementsByTagName("newtab-main")[0].shadowRoot.querySelector(".swiper-content").style.setProperty("transform", "none"), e;
      }
    }
    __decorate([mobx.g], PluginStore.prototype, "pluginsTags", void 0), __decorate([mobx.b], PluginStore.prototype, "initDom", null), __decorate([mobx.g], PluginStore.prototype, "pluginViews", void 0), __decorate([mobx.g], PluginStore.prototype, "focusRepair", void 0), __decorate([mobx.b], PluginStore.prototype, "show", null), __decorate([mobx.b], PluginStore.prototype, "showRepair", null), __decorate([mobx.b], PluginStore.prototype, "showRepairBadVersion", null), __decorate([mobx.b], PluginStore.prototype, "blurRepair", null), __decorate([mobx.b], PluginStore.prototype, "hideLast", null);
    const pluginStore = new PluginStore();
  },
  433: function (e, t, i) {
    e.exports = i.p + "images/error.f782e7c.png";
  },
  434: function (e, t, i) {
    e.exports = i.p + "images/remind.896ff6f.png";
  }
}]);