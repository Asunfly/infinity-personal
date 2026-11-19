(window.webpackJsonp = window.webpackJsonp || []).push([[33, 9], {
  161: function (e, t, require) {
    "use strict";

    require.r(t), require.d(t, "slave", function () {
      return slave;
    });
    require(7);
    var promiseModule = require(5),
      promiseInterop = require.n(promiseModule),
      messageSchedulerModule = require(315),
      runtimeEnv = require(50);
    const slave = new class {
      constructor() {
        if (this.channel = null, this.initResolve = [], this.initReject = [], this.messageScheduler = new messageSchedulerModule.a(), this.initChannel = () => {
          "serviceworker" === runtimeEnv.b ? this.initServiceworker() : "background" === runtimeEnv.b && this.initBackground();
        }, this.awaitChannel = () => new promiseInterop.a(async (e, t) => {
          "serviceworker" === runtimeEnv.b ? this.channel ? (await this.channel.active, await this.channel.controlling, e(null)) : (this.initResolve.push(e), this.initReject.push(t)) : "background" === runtimeEnv.b && e(null);
        }), this.initServiceworker = async () => {
          try {
            const {
                createWorkBox: e
              } = await require.e(10).then(require.bind(null, 603)),
              t = await e();
            if (!t) return;
            t.addEventListener("message", (e) => {
              const {
                type: t,
                payload: s = {}
              } = e.data;
              "master:bordcast-message" === t && this.messageScheduler.execTask(s.type, s.payload);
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
            postTask: (e) => new promiseInterop.a((t, s) => {
              chrome.runtime.sendMessage(e, (e) => {
                chrome.runtime.lastError && s(chrome.runtime.lastError), t(e);
              });
            })
          }, chrome.runtime.onMessage.addListener(({
            type: e,
            payload: t,
            ignoreId: s
          }) => {
            "master:bordcast-message" === e ? chrome.tabs.getCurrent((e) => {
              e && s !== e.id && this.messageScheduler.execTask(t.type, t.payload);
            }) : "slave:bordcast-message" === e && this.messageScheduler.execTask(t.data.type, t.data.payload);
          });
        }, runtimeEnv.a) throw new Error("it's not page");
        this.initChannel();
      }
      postTask(e, t, s) {
        return new promiseInterop.a(async (n, a) => {
          let i = !1;
          await this.awaitChannel();
          const o = Object.assign(Object.assign(Object.assign({}, runtimeEnv.d), {
            taskId: Object(runtimeEnv.c)()
          }), s);
          o.timeout && setTimeout(() => {
            i || n({
              error: "timeout"
            });
          }, o.timeout);
          try {
            const s = await this.channel.postTask({
              type: e,
              payload: Object.assign({
                data: t
              }, o)
            });
            i = !0, n(s);
          } catch (e) {
            n({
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
  315: function (e, t, require) {
    "use strict";

    require.d(t, "a", function () {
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
      execTask(e, t, ...s) {
        if (this._events.has(e)) {
          const n = this._events.get(e);
          for (const e of n) e(t, ...s);
        }
      }
    }
  },
  50: function (e, t, require) {
    "use strict";

    require.d(t, "b", function () {
      return runtimeContext;
    }), require.d(t, "a", function () {
      return isPage;
    }), require.d(t, "d", function () {
      return defaultTaskOptions;
    }), require.d(t, "c", function () {
      return generateTaskId;
    });
    require(19);
    const runtimeContext = require(0).s ? "serviceworker" : "background";
    let isPage = !1;
    "background" === runtimeContext ? isPage = "function" == typeof ServiceWorkerGlobalScope && "object" == typeof chrome : "serviceworker" === runtimeContext && (isPage = "function" == typeof ServiceWorkerGlobalScope);
    const defaultTaskOptions = {
        timeout: 0,
        taskId: ""
      },
      generateTaskId = () => ("" + Date.now() / 1e3 / 1e5).split(".")[1].substr(0, 8) + ("" + Math.random()).split(".")[1].substr(0, 8).padEnd(8, "0");
  }
}]);