(window.webpackJsonp = window.webpackJsonp || []).push([[7], {
  164: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return fetchAsBlob;
    }), i.d(t, "f", function () {
      return checkImageLoadable;
    }), i.d(t, "g", function () {
      return saveWallpaperImage;
    }), i.d(t, "c", function () {
      return getWallpaperImage;
    }), i.d(t, "e", function () {
      return isLocalFileTooLarge;
    }), i.d(t, "b", function () {
      return normalizeCloudWallpapers;
    }), i.d(t, "d", function () {
      return normalizeUserLibraryWallpapers;
    });
    var n = i(5),
      s = i.n(n),
      localForage = (i(7), i(23)),
      o = i.n(localForage),
      wallpaperConsts = i(36),
      wallpaperApi = i(165);
    async function fetchAsBlob(e) {
      let t;
      return t = await fetch(e).then((e) => e.blob()), t;
    }
    const checkImageLoadable = (e, t = 0) => new s.a((i) => {
        let n = document.createElement("img");
        n.onload = () => i(!0), n.onerror = () => i(!1), n.src = e, t > 0 && setTimeout(() => {
          n.src = "", n = null, i(!1);
        }, t);
      }),
      saveWallpaperImage = (e) => o.a.setItem(wallpaperConsts.e, e);
    function getWallpaperImage() {
      return o.a.getItem(wallpaperConsts.e);
    }
    function isLocalFileTooLarge(e) {
      return !["image/gif"].includes(e.type) && e.size > window.__INFINITY__.maxLocalFileSize;
    }
    function normalizeCloudWallpapers(e, t = "cloud") {
      return e.map((e) => ({
        type: t,
        id: e._id,
        url: e.url,
        content: e.thumbnail,
        like: e.like,
        source: e.source,
        rawUrl: e.rawUrl
      }));
    }
    function normalizeUserLibraryWallpapers(e) {
      return e.map((e) => {
        const {
          content: t,
          url: i,
          rawUrl: n
        } = Object(wallpaperApi.convertURL)(e.url);
        return e.type = "user-library", e.content = t, e.url = i, e.rawUrl = n, e;
      });
    }
  },
  251: function (e, t, i) {
    "use strict";

    i.d(t, "j", function () {
      return myChromeSearchEngine;
    }), i.d(t, "a", function () {
      return baiduEngine;
    }), i.d(t, "n", function () {
      return defaultSearchEngines;
    }), i.d(t, "g", function () {
      return jdUuid;
    }), i.d(t, "f", function () {
      return jdPromoUrlLegacy;
    }), i.d(t, "e", function () {
      return jdPromoUrl;
    }), i.d(t, "d", function () {
      return infinityGamesUuid;
    }), i.d(t, "c", function () {
      return gamesUrlLegacy;
    }), i.d(t, "b", function () {
      return gamesUrl;
    }), i.d(t, "p", function () {
      return weatherSiteEntry;
    }), i.d(t, "h", function () {
      return aiSiteEntry;
    }), i.d(t, "m", function () {
      return buildDefaultSites;
    }), i.d(t, "o", function () {
      return wallpaperSources;
    }), i.d(t, "i", function () {
      return presetWallpaperColors;
    }), i.d(t, "l", function () {
      return getDefaultSearchEngine;
    }), i.d(t, "k", function () {
      return getDefaultSearchEngines;
    });
    var i18nModule = i(6),
      config = i(0),
      assetUrls = i(51),
      wallpaperConsts = i(36);
    const myChromeSearchEngine = {
        name: Object(i18nModule.i18n)("search"),
        uuid: "dd3af9cc97ad7de8984baaf59514bb52",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/mychromesearch.png",
        desc: "",
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://www.google.com/search?q="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://www.google.com/search?tbm=isch&q="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://www.google.com/search?tbm=nws&q="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://www.google.com/search?tbm=vid&q="
        }, {
          name: Object(i18nModule.i18n)("map"),
          url: "https://www.google.com/maps/preview?q="
        }]
      },
      baiduEngine = {
        name: Object(i18nModule.i18n)("baidu"),
        uuid: "0c47016a8cd2d631bc618d4f3a741335",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/baidu.png",
        desc: Object(i18nModule.i18n)("most_used_in_chinese"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://www.baidu.com/s?ie=utf-8&wd="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://image.baidu.com/search/index?tn=baiduimage&word="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://news.baidu.com/ns?tn=news&ie=utf-8&word="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://video.baidu.com/v?ie=utf-8&word="
        }, {
          name: Object(i18nModule.i18n)("map"),
          url: "http://map.baidu.com/?newmap=1&ie=utf-8&s=s%26wd%3D"
        }]
      },
      googleEngine = {
        name: Object(i18nModule.i18n)("google"),
        uuid: "a22dcc25c75de3f58cb518e32c576865",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/google.png",
        desc: Object(i18nModule.i18n)("google_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://www.google.com/search?q="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://www.google.com/search?tbm=isch&q="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://www.google.com/search?tbm=nws&q="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://www.google.com/search?tbm=vid&q="
        }, {
          name: Object(i18nModule.i18n)("map"),
          url: "https://www.google.com/maps/preview?q="
        }]
      },
      bingEngine = {
        name: Object(i18nModule.i18n)("bing"),
        uuid: "5a6afaa65c95a841f6149c4e1591a637",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/bing_new.png",
        desc: Object(i18nModule.i18n)("bing_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://cn.bing.com/search?itype=web&q="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://cn.bing.com/images/search?q="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://global.bing.com/news/search?q="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://cn.bing.com/videos/search?q="
        }, {
          name: Object(i18nModule.i18n)("map"),
          url: "https://www.bing.com/ditu/?q="
        }]
      },
      defaultSearchEngines = [baiduEngine, bingEngine, {
        name: Object(i18nModule.i18n)("yahoo"),
        uuid: "C26068F55492EF9E93E05E34A3B31139",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/yahoo.png",
        desc: Object(i18nModule.i18n)("yahoo_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://search.yahoo.com/search?itype=web&p="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://images.search.yahoo.com/search?p="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://news.search.yahoo.com/search?p="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://video.search.yahoo.com/search/video?p="
        }]
      }, {
        name: Object(i18nModule.i18n)("yandex"),
        uuid: "f33155f8c51a36fb76dad667dec7e44f",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/yandex.png",
        desc: Object(i18nModule.i18n)("yandex_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://yandex.com/search/?itype=web&text="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://yandex.com/images/search?text="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://news.yandex.com/yandsearch?text="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://yandex.com/video/search?text="
        }]
      }, {
        name: Object(i18nModule.i18n)("duckduckgo"),
        uuid: "569CD6FB4F6502B918DB8B30EC235384",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/duckduckgo.png",
        desc: Object(i18nModule.i18n)("duckduckgo_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://duckduckgo.com/?itype=web&q="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://duckduckgo.com/?t=h_&dbexp=a&iax=1&ia=images&q="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://duckduckgo.com/?t=h_&dbexp=a&ia=news&q="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://duckduckgo.com/?t=h_&iax=1&ia=videos&q="
        }]
      }, {
        name: Object(i18nModule.i18n)("n_360"),
        uuid: "70adaba7374f6089aca0374dea85df00",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/360.png",
        desc: Object(i18nModule.i18n)("360_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://www.so.com/s?q="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://image.so.com/i?q="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "http://news.so.com/ns?q="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "http://video.so.com/v?q="
        }]
      }, {
        name: Object(i18nModule.i18n)("sougou"),
        uuid: "a3e908082e31a92396970f8b58583863",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/sougou.png",
        desc: Object(i18nModule.i18n)("sougou_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://www.sogou.com/sogou?itype=web&query="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://pic.sogou.com/pics?ie=utf8&query="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "http://news.sogou.com/news?ie=utf8&query="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "http://v.sogou.com/v?ie=utf8&query="
        }, {
          name: Object(i18nModule.i18n)("wechat"),
          url: "http://weixin.sogou.com/weixin?type=2&ie=utf8&query="
        }]
      }, {
        name: Object(i18nModule.i18n)("yarndex_ru"),
        uuid: "ff1ca8c4e6661d52440b7f2e15cb6a13",
        logo: "http://127.0.0.1:17841/cdn/permanent/infinity/search-add/russia-yandex.png",
        desc: Object(i18nModule.i18n)("yandex_desc"),
        types: [{
          name: Object(i18nModule.i18n)("html"),
          url: "https://yandex.ru/search/?text="
        }, {
          name: Object(i18nModule.i18n)("photos"),
          url: "https://yandex.ru/images/search?text="
        }, {
          name: Object(i18nModule.i18n)("news"),
          url: "https://news.yandex.ru/yandsearch?text="
        }, {
          name: Object(i18nModule.i18n)("videos"),
          url: "https://yandex.ru/video/search?text="
        }]
      }],
      jdUuid = "6dcbbe4e9dc6ef2fd68da7d8befd117c",
      jdPromoUrlLegacy = "https://www.jd.com/",
      jdPromoUrl = "https://www.jd.com/",
      infinityGamesUuid = "5001b4d70b1c62f14859b51a6e8abd6f",
      gamesUrlLegacy = "about:blank",
      gamesUrl = "about:blank",
      defaultSitesByLocale = {
        "zh-CN": [{
          name: Object(i18nModule.i18n)("settings"),
          uuid: "552fa3a378b29375843fa3d021cbe129",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/9622b98e90dd4f107d23481566095b34.png",
          type: "app",
          target: "infinity://settings"
        }, {
          name: "京东商城",
          uuid: jdUuid,
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/cee009549b352def723ba09d6da4b742.png",
          type: "web",
          target: jdPromoUrl
        }, {
          name: "天猫精选",
          uuid: "be0ab26cf4dc6239c98791f7b18b633a",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/2f301c86bb2d0efeec3d49930147157f.png",
          type: "web",
          target: "https://www.tmall.com/"
        }, {
          name: "爱淘宝",
          uuid: "c34f380f9d9136fc3b4dbd32f24feea3",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/346647fb95fbac4d303c93fa0a4936d3.png",
          type: "web",
          target: "https://www.taobao.com/"
        }, {
          name: "唯品会",
          uuid: "237ae8efe805e4bd741fa32f040b4571",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/150127100741.png.png",
          target: "https://www.vip.com/",
          type: "web"
        }, {
          name: "稿定设计",
          uuid: "f0b90e0f436466b121ebcc46297cbfc1",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/f0b90e0f436466b121ebcc46297cbfc1.png",
          target: "https://www.gaoding.com/",
          type: "web"
        }, {
          name: "百度",
          uuid: "aeb990ca3978666676b1fbb811bb0dfc",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/c9f7546ad597dd7fb53e8129b6c07877.png",
          target: "https://www.baidu.com/",
          type: "web"
        }, {
          name: "论文猫",
          uuid: "ebd5cc9193bde437e76de2ca1abd2121",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/ebd5cc9193bde437e76de2ca1abd2121.png",
          target: "https://papercat.pro/",
          type: "web"
        }, {
          name: "携程网",
          uuid: "afe7a96e6db449e6199df118756d5672",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/1502895222082.png",
          target: "https://www.ctrip.com/",
          type: "web"
        }, {
          name: "DeepSider",
          uuid: "dbd6895d645eceb05cbcc5926952c505",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/dbd6895d645eceb05cbcc5926952c505.png",
          target: "https://deepsider.ai/",
          type: "web"
        }, {
          name: "爱奇艺",
          uuid: "3d3a7777700d30c5f29be964835f398d",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/226c6aff617dbc253ce26d23be07c446.png",
          target: "https://www.iqiyi.com/",
          type: "web"
        }, {
          name: "狐猴",
          uuid: "7e6e38a85dc4b7873d6e36ae00753142",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/7e6e38a85dc4b7873d6e36ae00753142.png",
          target: "https://www.lemurbrowser.com/",
          type: "web"
        }, null && {
          name: "Infinity Games",
          uuid: infinityGamesUuid,
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/5001b4d70b1c62f14859b51a6e8abd6f.png",
          type: "web",
          target: gamesUrl
        }, null && {
          name: "Infinitytab",
          uuid: "bc545d7b32d3dc84c3041ca092fb2689",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/bc545d7b32d3dc84c3041ca092fb2689.png",
          type: "web",
          target: "about:blank"
        }, (config.i || config.k) && {
          name: "扩展管理",
          uuid: "194dd7b46ac16ac93becf5386f14bcca",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/194dd7b46ac16ac93becf5386f14bcca.png",
          type: "app",
          target: "infinity://extension"
        }, {
          name: "壁纸库",
          uuid: "76e8e8a1cb47ef88dc9faaf52167aa9a",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/76e8e8a1cb47ef88dc9faaf52167aa9a.png",
          type: "app",
          target: "infinity://wallpaper"
        }, config.k && {
          name: Object(i18nModule.i18n)("edge_app_store"),
          uuid: "744e63c4998c83753d7d37a4fbd3e26f",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/eeedf66223852ae037aa58284858187d.png",
          type: "web",
          target: "https://microsoftedge.microsoft.com/addons"
        }, config.n && {
          name: Object(i18nModule.i18n)("firefox_app_store"),
          uuid: "743965befe82a5255fb48dcf7b848bbb",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/7ef4532818b99d9320879c3e4979fc01.png",
          type: "web",
          target: "https://addons.mozilla.org"
        }, {
          name: "小米有品",
          uuid: "f3e3cb59c45d1bc6687b8393b4f271b1",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/img/custom-icon/9001cf4suf1jwn7y3b7juxl0x1tpbc.png",
          target: "https://www.xiaomiyoupin.com/",
          type: "web"
        }, {
          name: "哔哩哔哩",
          uuid: "ae50fb1b26d79a1a7bf89b02b5d30fb1",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/d8b62f4d64bda8800b1c788cd5ba3c68.png",
          target: "http://www.bilibili.com/",
          type: "web"
        }, {
          name: "知乎",
          uuid: "86626e617258ad15b93e249c8d81a9f4",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/2b89ebe968d8cafe77a5c587daa79c7f.png",
          target: "https://www.zhihu.com/",
          type: "web"
        }, {
          name: "GitHub",
          uuid: "a23b4cf17327527ae66aad5d13f059da",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/a23b4cf17327527ae66aad5d13f059da.png",
          target: "https://github.com/",
          type: "web"
        }, {
          name: "华为商城",
          uuid: "940dba4bb4740f5340b2115a90582e6b",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/940dba4bb4740f5340b2115a90582e6b.png",
          target: "https://www.vmall.com/",
          type: "web",
          bgColor: ""
        }, {
          name: "斗鱼",
          uuid: "78f61134f1b7826bd587ac290b1781e1",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/66f3d54ad9a6e62fbcb13bbf96211f67.png",
          target: "http://www.douyutv.com/",
          type: "web"
        }, {
          name: "当当网",
          uuid: "25bbf99ce3252149703a0a9b71dcd6b3",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/513b4167dd3c9bfd83f6ceae56d7bf7f.png",
          target: "http://www.dangdang.com/",
          type: "web"
        }, {
          name: "微软",
          uuid: "422f830b299a5d3a3f3c4d5a939d25bf",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/2f580fd771401efdc2118f0562e3ab45.png",
          target: "https://www.microsoft.com/zh-cn/",
          type: "web"
        }, {
          name: "新浪微博",
          uuid: "0485f5de0396bd313ec0e4ab22080bb9",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/0f2ab700f8fff5b6e9ebc7d6a976981f.png",
          target: "http://weibo.com/",
          type: "web"
        }],
        default: [{
          uuid: "080772d54828d47e7f8ce223c66f36df",
          name: "Booking",
          target: "https://www.booking.com/",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/83e58c13ed40dc8393297d43d2639cce.png",
          bgType: "image",
          type: "web"
        }, {
          uuid: "66117abb3659ad746baadc8c1e0b28df",
          name: "Twitter",
          target: "https://twitter.com",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/0c7e5d8b40c38cde576595b23546cc91.png",
          bgType: "image",
          type: "web"
        }, {
          uuid: "4299970b2e054e9a39450e6f854a684c",
          name: "Amazon",
          target: "https://www.amazon.com/",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/e67eed044bf08fbcac16a0527fcc165a.png",
          bgType: "image",
          type: "web"
        }, {
          uuid: "912ed4e109a1cde4b956fa8a1670fae2",
          name: "eBay",
          target: "https://www.ebay.com/",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/ebay.png",
          bgType: "image",
          type: "web"
        }, {
          name: "Youtube",
          uuid: "60e546111669c1d829f962c8831a0926",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/37d396f9975e494b10ac8696d64ebb2a.png",
          type: "web",
          target: "https://youtube.com"
        }, {
          name: "Gmail",
          uuid: "01d0a35ebb602dde4dadd63887cc2a91",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/gmail_2.png",
          type: "app",
          target: "infinity://gmail"
        }, {
          name: "AliExpress",
          uuid: "c4cbd39c0ff571475f3f4d09df79426c",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/07ec46eac62dca559954f3c21736b5c0.png",
          target: "https://www.aliexpress.com/",
          type: "web"
        }, {
          name: "Settings",
          uuid: "552fa3a378b29375843fa3d021cbe129",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/9622b98e90dd4f107d23481566095b34.png",
          type: "app",
          target: "infinity://settings"
        }, {
          name: "Spotify",
          uuid: "f91b1d1670595c8e7a5459fcc32ad0d4",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/a0fdd81b4dda32d7394a9151f6d274ef.png",
          target: "https://www.spotify.com/",
          type: "web"
        }, {
          name: "Walmart",
          uuid: "778bb326cdf44093d702f6f016754cec",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/150127100751.png",
          target: "https://www.walmart.com/",
          type: "web"
        }, {
          name: "Microsoft",
          uuid: "cbad4a1402d12a5574cabf9c0cc10634",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/150127092730.png",
          target: "https://www.microsoft.com/",
          type: "web"
        }, {
          name: "Lemur",
          uuid: "24f02a8178e6236d22dc563857bf32f8",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/24f02a8178e6236d22dc563857bf32f8.png",
          target: "https://www.lemurbrowser.com/",
          type: "web"
        }, {
          name: "Turbotax",
          uuid: "b170651fde3c3b89289c588266c582a3",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/b170651fde3c3b89289c588266c582a3.png",
          target: "https://turbotax.intuit.com/",
          type: "web"
        }, {
          name: "Samsung",
          uuid: "4f7ffdfa59a5879cba9bfd41e8b5b9f6",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/ea07e21040037300243e520d89e0e818.png",
          target: "https://www.samsung.com/",
          type: "web"
        }, {
          name: "Alibaba",
          uuid: "8c94edee5ce4c028a2fcd80fbaed84ea",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/656ff7858665d1adcc5efeba588d5871.png",
          target: "http://www.alibaba.com/",
          type: "web"
        }, {
          name: "Wallpapers library",
          uuid: "76e8e8a1cb47ef88dc9faaf52167aa9a",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/76e8e8a1cb47ef88dc9faaf52167aa9a.png",
          type: "app",
          target: "infinity://wallpaper"
        }, config.i && {
          name: Object(i18nModule.i18n)("chrome_app_store"),
          uuid: "744e698c837a43c49fbd3e26753d7d3f",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/d2085270ca1ded965bfaac2d2a6b12dc.png",
          type: "web",
          target: "https://chrome.google.com/webstore/category/extensions"
        }, config.k && {
          name: Object(i18nModule.i18n)("edge_app_store"),
          uuid: "744e63c4998c83753d7d37a4fbd3e26f",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/eeedf66223852ae037aa58284858187d.png",
          type: "web",
          target: "https://microsoftedge.microsoft.com/addons"
        }, config.n && {
          name: Object(i18nModule.i18n)("firefox_app_store"),
          uuid: "743965befe82a5255fb48dcf7b848bbb",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/7ef4532818b99d9320879c3e4979fc01.png",
          type: "web",
          target: "https://addons.mozilla.org"
        }, null && {
          name: "Infinitytab",
          uuid: "bc545d7b32d3dc84c3041ca092fb2689",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/bc545d7b32d3dc84c3041ca092fb2689.png",
          type: "web",
          target: "about:blank"
        }, null && {
          name: "Infinity Games",
          uuid: infinityGamesUuid,
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/5001b4d70b1c62f14859b51a6e8abd6f.png",
          type: "web",
          target: gamesUrl
        }, (config.i || config.k) && {
          name: "Extensions",
          uuid: "194dd7b46ac16ac93becf5386f14bcca",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/194dd7b46ac16ac93becf5386f14bcca.png",
          type: "app",
          target: "infinity://extension"
        }, {
          name: "Target",
          uuid: "cdcca78e7ecbc8c627d51cc783a4fd07",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/79c6cad0aca11ad3b7726f075d9a5371.png",
          target: "http://www.target.com",
          type: "web"
        }, {
          name: "TripAdvisor",
          uuid: "c4b68571e44bb47d16456c5182e590ee",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/9001c8a3ah8l05e5u2fqhoxf8rh9ek.png.png",
          target: "https://www.tripadvisor.com/",
          type: "web"
        }, {
          name: "Indeed",
          uuid: "69a66cfb185c3aef3539de59316d8e28",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/69a66cfb185c3aef3539de59316d8e28.png",
          target: "https://www.indeed.com/",
          type: "web"
        }, {
          name: "Hulu",
          uuid: "ae3c79247f84079e195ba1290e6c7946",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/150127092951.png",
          target: "https://www.hulu.com/",
          type: "web"
        }, {
          name: "Lenovo",
          uuid: "04d2045593f65a947d5d8a225e2d966d",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/04d2045593f65a947d5d8a225e2d966d.png",
          target: "https://www.lenovo.com/",
          type: "web"
        }, {
          name: "macys",
          uuid: "174e3ea9866bdaad35be4899a3890f5e",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/174e3ea9866bdaad35be4899a3890f5e.png",
          target: "https://www.macys.com/",
          type: "web"
        }, {
          name: "Expedia",
          uuid: "0aac2322924424d864d45919527a4bd9",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/0aac2322924424d864d45919527a4bd9.png",
          target: "https://www.expedia.com/",
          type: "web"
        }, {
          name: "Airbnb",
          uuid: "e76e90dc2b1acac991f19e82c58f5259",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/5bcf01b6d7301fd2adf4155a807262ac.png",
          target: "https://www.airbnb.com/",
          type: "web"
        }, {
          name: "AT&T",
          uuid: "e0f4649ae91a59cb296b3f266cd9eb80",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/icon/e0f4649ae91a59cb296b3f266cd9eb80.png",
          target: "https://www.att.com/",
          type: "web"
        }]
      },
      weatherSiteEntry = {
        name: Object(i18nModule.i18n)("weather"),
        uuid: "eed2a9287b324510678cd5e714888e99",
        bgType: "image",
        bgImage: "http://127.0.0.1:17841/cdn/icon/assets/weather/default.png",
        type: "app",
        bgColor: "#36B3FF",
        target: "infinity://weather"
      },
      aiSiteEntry = {
        name: "Infinity AI",
        uuid: "eed2a9287b324510678cd5e723788e11",
        bgType: "image",
        bgImage: "http://127.0.0.1:17841/cdn/icon/assets/infiityai-icon.png",
        type: "app",
        target: "infinity://chatai"
      },
      buildDefaultSites = (e) => [!wallpaperConsts.a && config.l && aiSiteEntry, weatherSiteEntry, {
        name: Object(i18nModule.i18n)("todos"),
        uuid: "c09f31db43d7faca5bf659fadad3967c",
        bgType: "image",
        bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/6e49210c084629259f22609980c48ecf.png",
        type: "app",
        target: "infinity://todos"
      }, {
        name: Object(i18nModule.i18n)("notes"),
        uuid: "ea5ac5d9e9e08c1d57ad413e9e38d376",
        bgType: "image",
        bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/006b88c07a2e87d5a61f3c969a70575c.png",
        type: "app",
        target: "infinity://notes"
      }, config.l && !config.r && {
        name: Object(i18nModule.i18n)("folder"),
        uuid: "folder-1gso53bkma3hh6lqtjkjpx7lyh1",
        children: [{
          name: Object(i18nModule.i18n)("bookmarks"),
          uuid: "96646a13688f5bfd0aaf4811a579aee1",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/31a36139ccf4b9b005ec55445bf833b0.png",
          type: "app",
          target: "infinity://bookmarks"
        }, {
          name: Object(i18nModule.i18n)("history"),
          uuid: "4528cef4f8d66e661cb3143af733694e",
          bgType: "image",
          bgImage: "http://127.0.0.1:17841/cdn/icon/user-share-icon/history_2.png",
          type: "app",
          target: "infinity://history"
        }]
      }, ...(defaultSitesByLocale[e] || defaultSitesByLocale.default)].filter((e) => !!e).reduce((e, t, i) => {
        t.id || (t.id = "siteId-" + t.uuid), t.updatetime = 0, t.children && t.children.forEach((e) => {
          e.id = "siteId-" + e.uuid, e.updatetime = 0;
        });
        const n = Math.floor(i / 18);
        return e[n] || (e[n] = []), e[n].push(t), e;
      }, []),
      wallpaperSources = [{
        name: Object(i18nModule.i18n)("all_wallpaper_sources"),
        value: "all",
        desc: Object(i18nModule.i18n)("all_wallpaper_sources_desc"),
        img: Object(assetUrls.a)("source-all.png", !0)
      }, {
        name: Object(i18nModule.i18n)("infinity_landscape_wallpaper_source"),
        value: "InfinityLandscape",
        desc: Object(i18nModule.i18n)("infinity_landscape_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-infinity-landscape.png", !0)
      }, {
        name: Object(i18nModule.i18n)("infinity_comic_wallpaper_source"),
        value: "Infinity",
        desc: Object(i18nModule.i18n)("infinity_comic_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-infinity-comic.png", !0)
      }, {
        name: "Bing",
        value: "bing",
        desc: Object(i18nModule.i18n)("bing_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-bing.png", !0)
      }, {
        name: "Unsplash",
        value: "Unsplash",
        desc: Object(i18nModule.i18n)("unsplash_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-unsplash.png", !0)
      }, {
        name: "Life Of Pix",
        value: "Life Of Pix",
        desc: Object(i18nModule.i18n)("life_of_pix_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-life-of-pix.png", !0)
      }, {
        name: "MMT",
        value: "MMT",
        desc: Object(i18nModule.i18n)("mmt_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-mmt.png", !0)
      }, {
        name: "Realistic Shots",
        value: "Realistic Shots",
        desc: Object(i18nModule.i18n)("realistic_shots_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-realistic-shots.png", !0)
      }, {
        name: "Jay Mantri",
        value: "Jay Mantri",
        desc: Object(i18nModule.i18n)("jay_mantri_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-jay-mantri.png", !0)
      }, {
        name: "Free Nature Stock",
        value: "Free Nature Stock",
        desc: Object(i18nModule.i18n)("free_nature_stock_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-free-nature-stock.png", !0)
      }, {
        name: "Skitter Photo",
        value: "Skitter Photo",
        desc: Object(i18nModule.i18n)("skitter_photo_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-skitter-photo.png", !0)
      }, {
        name: "Startup Stock Photos",
        value: "Startup Stock Photos",
        desc: Object(i18nModule.i18n)("startup_stock_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-startup-stock-photos.png", !0)
      }, {
        name: "Barn Images",
        value: "Barn Images",
        desc: Object(i18nModule.i18n)("barn_images_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-barn.png", !0)
      }, {
        name: "Picography",
        value: "Picography",
        desc: Object(i18nModule.i18n)("picography_wallpaper_source_desc"),
        img: Object(assetUrls.a)("source-picography.png", !0)
      }],
      presetWallpaperColors = ["c00018", "de8930", "f7d946", "cbe582", "506f37", "60a8d8", "184878", "be7ab9"],
      getDefaultSearchEngine = () => i18nModule.IS_ZH ? baiduEngine : config.i ? myChromeSearchEngine : bingEngine,
      getDefaultSearchEngines = () => i18nModule.IS_ZH ? [Object.assign(Object.assign({}, baiduEngine), {
        updatetime: 0
      }), Object.assign(Object.assign({}, bingEngine), {
        updatetime: 0
      })] : [Object.assign(Object.assign({}, bingEngine), {
        updatetime: 0
      }), Object.assign(Object.assign({}, googleEngine), {
        updatetime: 0
      })];
  },
  254: function (e, t, i) {
    "use strict";

    i.d(t, "c", function () {
      return setWallpaperFilter;
    }), i.d(t, "a", function () {
      return setWallpaperColor;
    }), i.d(t, "b", function () {
      return setWallpaperImage;
    });
    i(5), i(19), i(64), i(7), i(23), i(0);
    var wallpaperConsts = i(36);
    function setWallpaperFilter(e = 15, t = 0) {
      const i = {
        "--wallpaper-alpha": e / 100,
        "--wallpaper-filter": t / 5 + "px"
      };
      Object.keys(i).forEach((e) => {
        document.body.style.setProperty(e, i[e]);
      });
    }
    const wallpaperEl = document.querySelector(".wallpaper");
    function setWallpaperColor(e) {
      wallpaperEl.style.backgroundImage && (wallpaperEl.style.backgroundImage = ""), wallpaperEl.style.backgroundColor = e;
    }
    const setWallpaperImage = (e) => {
      wallpaperEl.style.backgroundColor && (wallpaperEl.style.backgroundColor = "");
      let t = e;
      wallpaperConsts.f && (t = e.replace(wallpaperConsts.g, "")), wallpaperEl.style.backgroundImage = `url(${t})`;
    };
  },
  384: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return wallpaperIntervalMs;
    }), i.d(t, "d", function () {
      return blobToDataUrl;
    }), i.d(t, "b", function () {
      return getBingWallpaperItem;
    }), i.d(t, "c", function () {
      return getCustomColors;
    });
    var n = i(5),
      s = i.n(n),
      config = (i(7), i(0)),
      wallpaperHelpers = i(164),
      wallpaperApi = i(165);
    function wallpaperIntervalMs(e) {
      let t = 0;
      switch (e) {
        case "per-hour":
          t = config.q ? 36e5 : 2e4;
          break;
        case "twelve-hour":
          t = 432e5;
          break;
        case "one-day":
          t = 864e5;
      }
      return t;
    }
    async function blobToDataUrl(e) {
      let t;
      var i;
      return t = "string" == typeof e ? await (i = e, fetch(i).then((e) => e.blob())) : e, await new s.a((e, i) => {
        const n = new FileReader();
        n.readAsDataURL(t), n.onload = () => {
          e(n.result);
        }, n.onerror = i;
      });
    }
    async function getBingWallpaperItem() {
      const e = await Object(wallpaperApi.getBingWallpaper)();
      if (e.error) throw e.error;
      const [t] = Object(wallpaperHelpers.b)([e.data]);
      return t;
    }
    async function getCustomColors() {
      const e = await Object(wallpaperApi.getCustomColor)();
      if (!e.error) return e.data.map((e) => (e.type = "color", e));
      console.warn(e.error);
    }
  },
  474: function (e, t, i) {
    e.exports = i.p + "images/wallpaper.c4eff18.webp";
  },
  602: function (e, t, i) {
    "use strict";

    i.r(t), i.d(t, "syncStore", function () {
      return syncStore;
    });
    var n = i(5),
      s = i.n(n),
      mobx = (i(7), i(2)),
      apiModule = i(22),
      syncStoreBase = i(309),
      siteStoreModule = i(612),
      settingStoreModule = i(430),
      searchStoreModule = i(613),
      wallpaperStoreModule = i(609),
      todoStoreModule = i(383),
      noteStoreModule = i(614),
      userStoreModule = i(429),
      weatherStoreModule = i(610),
      lit = i(1),
      litMobxBase = i(225),
      modalStyles = lit.b`.container {
  width: 410px;
  box-sizing: border-box;
  padding: 40px 40px 34px 40px;
  background: #ffffff;
  border-radius: 6px;
}
.header {
  text-align: center;
  line-height: 30px;
  height: 28px;
  font-size: 20px;
  font-weight: 500;
  color: #333333;
  line-height: 28px;
}
.main {
  margin: 24px auto 40px;
}
.tips {
  margin-bottom: 30px;
  font-size: 14px;
  font-weight: 400;
  color: #656565;
  line-height: 20px;
}
.checkbox {
  display: flex;
  align-items: center;
  position: relative;
  margin-bottom: 20px;
  font-size: 14px;
  font-weight: 400;
  color: #333333;
  cursor: pointer;
}
.checkbox .input-box {
  display: flex;
  align-items: center;
  position: relative;
}
.checkbox label {
  box-sizing: border-box;
  position: absolute;
  top: 0;
  left: 0;
  width: 16px;
  height: 16px;
  border: 2px solid #333;
  border-radius: 8px;
  cursor: pointer;
}
.checkbox label::after {
  content: '';
  width: 9px;
  height: 5px;
  position: absolute;
  top: 1px;
  left: 1px;
  border: 2px solid #333;
  border-top: none;
  border-right: none;
  background: transparent;
  opacity: 0;
  transform: rotate(-45deg);
}
.checkbox input {
  visibility: hidden;
}
.checkbox input:checked + label::after {
  opacity: 1;
}
.checkbox:last-of-type {
  margin-bottom: 0;
}
.btn {
  width: 330px;
  height: 52px;
}
.footer-import {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.btn-import {
  width: 155px;
  height: 52px;
}
`,
      decorateModalFirstSync = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      };
    let ModalFirstSync = class extends litMobxBase.a {
      constructor() {
        super(...arguments), this.onChecked = (e) => {}, this.show = !1, this.checked = 0, this.handleCheck = (e) => {
          this.show = !1, "function" == typeof this.onChecked && this.onChecked(e), this.checked = 0, this.onChecked = () => {};
        };
      }
      static create(e) {
        const t = document.body.querySelector("#modal-first-sync");
        if (t) {
          if (!this.instance) {
            const e = document.createElement("modal-first-sync");
            t.appendChild(e), this.instance = e;
          }
          return this.instance.show = !0, this.instance.onChecked = e, this.instance;
        }
      }
      static hide() {
        this.instance && this.instance.show && this.instance.handleCheck(null);
      }
      firstUpdated() {}
      checkOne(e) {
        this.checked = e;
      }
      updated() {
        this.radios[this.checked].checked = !0;
      }
      render() {
        return lit.e`<infinito-modal style="--modal-padding:0;" .closeable="${!1}" .open=${this.show}>
      <div slot="body">
        <div class="container">
          <div class="header">${i18n("choose_sync_type")}</div>
          <div class="main">
            <div class="tips">${i18n("sync_type_tips")}</div>
            <div class="checkbox-box">
              <div class="checkbox" @click="${() => this.checkOne(0)}">
                <div class="input-box">
                  <input name="first_sync" type="radio" value="0" id="first_sync_0" />
                  <label for="first_sync_0"></label>
                </div>
                <span>${i18n("merge_cloud_local")}</span>
              </div>
              <div class="checkbox" @click="${() => this.checkOne(1)}">
                <div class="input-box">
                  <input name="first_sync" type="radio" value="1" id="first_sync_1" />
                  <label for="first_sync_1"></label>
                </div>
                <span>${i18n("use_local")}</span>
              </div>
              <div class="checkbox" @click="${() => this.checkOne(2)}">
                <div class="input-box">
                  <input name="first_sync" type="radio" value="2" id="first_sync_2" />
                  <label for="first_sync_2"></label>
                </div>
                <span>${i18n("use_cloud")}</span>
              </div>
            </div>
          </div>
          <div class="footer">
            <infinito-button
              primary
              class="btn"
              @click="${() => {
          this.handleCheck(this.checked);
        }}"
              >${i18n("confirm")}</infinito-button
            >
          </div>
        </div>
      </div>
    </infinito-modal> `;
      }
    };
    ModalFirstSync.styles = modalStyles, ModalFirstSync.instance = null, decorateModalFirstSync([Object(lit.g)()], ModalFirstSync.prototype, "onChecked", void 0), decorateModalFirstSync([Object(lit.g)({
      type: Boolean
    })], ModalFirstSync.prototype, "show", void 0), decorateModalFirstSync([Object(lit.g)({
      type: Number
    })], ModalFirstSync.prototype, "checked", void 0), decorateModalFirstSync([Object(lit.i)('[name="first_sync"]')], ModalFirstSync.prototype, "radios", void 0), ModalFirstSync = decorateModalFirstSync([Object(lit.c)("modal-first-sync")], ModalFirstSync);
    var decorateModalImportType = function (e, t, i, n) {
      var s,
        a = arguments.length,
        o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
      if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
      return a > 3 && o && Object.defineProperty(t, i, o), o;
    };
    let ModalImportType = class extends litMobxBase.a {
      constructor() {
        super(...arguments), this.onChecked = (e) => {}, this.show = !1, this.checked = 0, this.handleCheck = (e) => {
          this.show = !1, "function" == typeof this.onChecked && this.onChecked(e), this.checked = 0, this.onChecked = () => {};
        };
      }
      static create(e) {
        const t = document.body.querySelector("#modal-import-type");
        if (t) {
          if (!this.instance) {
            const e = document.createElement("modal-import-type");
            t.appendChild(e), this.instance = e;
          }
          return this.instance.show = !0, this.instance.onChecked = e, this.instance;
        }
      }
      static hide() {
        this.instance && this.instance.show && this.instance.handleCheck(null);
      }
      firstUpdated() {}
      checkOne(e) {
        this.checked = e;
      }
      updated() {
        this.radios[this.checked].checked = !0;
      }
      render() {
        return lit.e`<infinito-modal style="--modal-padding:0;" .closeable="${!1}" .open=${this.show}>
      <div slot="body">
        <div class="container">
          <div class="header">${i18n("import_select_tile")}</div>
          <div class="main">
            <div class="tips">${i18n("inportdata_desc")}</div>
            <div class="checkbox-box">
              <div class="checkbox" @click="${() => this.checkOne(0)}">
                <div class="input-box">
                  <input name="first_sync" type="radio" value="0" id="first_sync_0" />
                  <label for="first_sync_0"></label>
                </div>
                <span>${i18n("merge_data")}</span>
              </div>
              <div class="checkbox" @click="${() => this.checkOne(1)}">
                <div class="input-box">
                  <input name="first_sync" type="radio" value="1" id="first_sync_1" />
                  <label for="first_sync_1"></label>
                </div>
                <span>${i18n("overwrite_data")}</span>
              </div>
            </div>
          </div>
          <div class="footer-import">
            <infinito-button
              class="btn-import"
              @click="${() => {
          this.handleCheck(null);
        }}"
              >${i18n("cancel")}</infinito-button
            >
            <infinito-button
              primary
              class="btn-import"
              @click="${() => {
          this.handleCheck(this.checked);
        }}"
              >${i18n("confirm")}</infinito-button
            >
          </div>
        </div>
      </div>
    </infinito-modal> `;
      }
    };
    ModalImportType.styles = modalStyles, ModalImportType.instance = null, decorateModalImportType([Object(lit.g)()], ModalImportType.prototype, "onChecked", void 0), decorateModalImportType([Object(lit.g)({
      type: Boolean
    })], ModalImportType.prototype, "show", void 0), decorateModalImportType([Object(lit.g)({
      type: Number
    })], ModalImportType.prototype, "checked", void 0), decorateModalImportType([Object(lit.i)('[name="first_sync"]')], ModalImportType.prototype, "radios", void 0), ModalImportType = decorateModalImportType([Object(lit.c)("modal-import-type")], ModalImportType);
    var slaveModule = i(161),
      wallpaperHelpers = i(384),
      analyticsModule = i(311),
      storage = i(13),
      decorateSyncStore = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      };
    const backupStores = [siteStoreModule.a, settingStoreModule.b, wallpaperStoreModule.a, searchStoreModule.a, todoStoreModule.a, noteStoreModule.a, weatherStoreModule.weatherStore];
    class SyncStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.timmer = null, this.downloading = !1, this.backuping = !1, this.isBackup = !1, this.isOpenSync = !0, this.syncId = "", this.lastSyncTime = 0, this.syncSucsess = !1, this.syncFail = !1, this.syncFailMsg = "", this.autosSyncList = [], this.waitMergeData = null, this.waitMergeId = null, this.manualSyncList = {}, this.isRecovered = !1, this.recoverErrorTimes = 0, this.master = !1, this.prerender = [], this.autoBackupPipe = {
          data: {},
          websocketKeys: [],
          timestamp: 0
        }, this.getAllBackupData = async () => {
          const e = {};
          return await s.a.all(backupStores.map(async (t) => {
            const i = await t.getBackupData();
            e[t.backupFileKey] = i;
          })), e;
        }, this.getAutoLatest = async (e = "all") => {
          const t = localStorage.getItem("lock-auto-recover");
          if (t && Date.now() - Number(t) < 3e3) return;
          localStorage.setItem("lock-auto-recover", "" + Date.now());
          try {
            if (await this.getSyncList(), 0 === this.autosSyncList.length) {
              const e = userStoreModule.userStore.userInfo["backup-version-v2"];
              if (userStoreModule.userStore.userInfo["auto-backup"] && !e) {
                const e = userStoreModule.userStore.userInfo.email ? "basic" : "pro";
                await this.getV1RemoteData(e);
              } else if (window.__IPS && window.__IPS.onEmptyCloud) {
                await window.__IPS.onEmptyCloud(this);
              } else this.tiggerBackup();
              return;
            }
            const i = this.autosSyncList[0];
            if (window.__IPS && window.__IPS.pullAutoLatest) {
              await window.__IPS.pullAutoLatest(this, i, e);
              return;
            }
            if ((null == i ? void 0 : i.id) === this.syncId || this.waitMergeId === (null == i ? void 0 : i.id)) return;
            const n = localStorage.getItem("pre-sync-id");
            n && (null == i ? void 0 : i.id) === n || (await this.getDetail(i.id, "auto", e, !1, !0));
          } finally {
            localStorage.removeItem("lock-auto-recover");
          }
        }, this.changeSyncStatus = (e) => {
          this.master = !1, this.downloading = e.downloading, this.backuping = e.backuping, this.isBackup = e.isBackup, this.syncFail = e.syncFail, this.syncFailMsg = e.syncFailMsg, this.syncSucsess = e.syncSucsess, (this.syncSucsess || this.syncFail) && this.syncEnd();
        };
      }
      get autoSyncing() {
        return this.downloading || this.backuping;
      }
      async changeSyncSwitch(e) {
        this.isOpenSync = e;
      }
      async autoBackup(e, t = "") {
        if (window.__IPS && window.__IPS.runAutoBackup) return window.__IPS.runAutoBackup(this, e, t, (__d) => {
          Object(mobx.i)(() => {
            this.autosSyncList = __d;
          });
        });
        const i = await this.toSync(!0, e, t);
        return i.error || (Object(mobx.i)(() => {
          this.autosSyncList = i.data;
        }), window.__IPS && window.__IPS.onAutoBackupDone && window.__IPS.onAutoBackupDone(this, Object.keys(e || {}), i, e)), i;
      }
      async manualBackup() {
        const {
            default: e
          } = await Promise.resolve().then(i.bind(null, 395)),
          t = e.loading(i18n("backing_up")),
          {
            error: n,
            data: s
          } = await this.toSync();
        t(), n ? e.error(i18n("backup_failed")) : Object(mobx.i)(() => {
          this.manualSyncList = s;
        });
      }
      async toSync(e = !1, t = {}, i = "", __ipE) {
        var n, a;
        let c;
        if (this.master = !0, e) this.isBackup = !0, this.backuping = !0, c = await apiModule.d.autoBackup(t, i, __ipE);else {
          const e = {};
          await s.a.all(backupStores.map(async (t) => {
            const i = await t.getBackupData();
            e[t.backupFileKey] = i;
          })), c = await apiModule.d.manualBackup(e);
        }
        const {
          error: r,
          data: l = []
        } = c;
        return e && (r || slaveModule.slave.postTask("slave:sync-to-server", i), r ? this.backupEnd(r.message || "auto-backup error", null === (n = l[0]) || void 0 === n ? void 0 : n.id) : this.backupEnd(null, null === (a = l[0]) || void 0 === a ? void 0 : a.id)), c;
      }
      backupEnd(e, t = "") {
        Object(mobx.i)(() => {
          this.master = !0, this.backuping = !1, e ? this.syncFail = !0 : (this.syncSucsess = !0, t && (this.syncId = t, this.lastSyncTime = Date.now()));
        }), this.syncEnd();
      }
      downloadEnd(e, t = "") {
        Object(mobx.i)(() => {
          this.master = !0, this.downloading = !1, this.backuping = !1, e ? this.syncFail = !0 : (this.syncSucsess = !0, t && (this.syncId = t, this.lastSyncTime = Date.now()));
        }), this.syncEnd();
      }
      syncEnd() {
        clearTimeout(this.timmer), this.timmer = setTimeout(() => {
          Object(mobx.i)(() => {
            this.syncFail = !1, this.syncFailMsg = "", this.syncSucsess = !1, this.isBackup = !1;
          });
        }, 3e3);
      }
      async getSyncList() {
        const {
          data: e,
          error: t
        } = await apiModule.d.getSyncList();
        if (t) throw t;
        Object(mobx.i)(() => {
          this.autosSyncList = e.auto, this.manualSyncList = e.manual;
        }), window.__IPS && (window.__IPS.onSyncList ? window.__IPS.onSyncList(e) : window.__IPS.cloudMissing(e.missing));
      }
      async getDetail(e, t, n = "all", s = !1, a = !1) {
        let c, r;
        if (this.master = !0, s) {
          const {
            default: e
          } = await Promise.resolve().then(i.bind(null, 395));
          c = e, r = c.loading(i18n("syncing"));
        } else this.downloading = !0, this.isBackup = !1;
        const {
          data: l,
          error: d
        } = await apiModule.d.getSyncDetail(a ? "latest" : e, t, n, a && this.isRecovered ? this.syncId : "");
        s && (null == r || r()), d ? s ? null == c || c.error(i18n("sync_fail")) : this.downloadEnd(d.message || "download error") : (await this.useRemote(l, s), !s && !this.waitMergeId && window.__IPS && window.__IPS.onDownloadApplied && window.__IPS.onDownloadApplied(this, Object.keys(l || {}), e, l), this.downloadEnd(null, e), this.tiggerBackup());
      }
      tiggerBackup() {
        var e;
        this.changeRecoveredStatus(!0), (null === (e = this.autoBackupPipe.websocketKeys) || void 0 === e ? void 0 : e.length) && (this.autoBackupPipe.timestamp = Date.now());
      }
      async getV1RemoteData(e, t = !1) {
        let n, s;
        if (this.master = !0, t) {
          const {
            default: e
          } = await Promise.resolve().then(i.bind(null, 395));
          n = e, s = n.loading(i18n("syncing"));
        } else this.downloading = !0, this.isBackup = !1;
        const {
          error: c,
          data: r
        } = await apiModule.d.getV2DataFromV1(e);
        t && (null == s || s()), c ? (t ? null == n || n.error(i18n("sync_fail")) : this.downloadEnd(c.message || "download v1 error"), Object(mobx.i)(() => {
          this.recoverErrorTimes += 1;
        })) : (this.downloadEnd(null), await this.useRemote(r, t, !0), this.tiggerBackup());
      }
      changeRecoveredStatus(e) {
        if (!e && window.__IPS && window.__IPS.isSessionRecovered && window.__IPS.isSessionRecovered()) return;
        this.isRecovered = e, window.__IPS && window.__IPS.onRecoveredChange && window.__IPS.onRecoveredChange(this, e);
      }
      autoRunGetAutoLatest() {
        setTimeout(() => {
          this.getAutoLatest();
        }, 0);
      }
      showModalAndCheckType(e = !1) {
        return new s.a((t, i) => {
          var n;
          if (e && ModalFirstSync.hide(), null === (n = ModalFirstSync.instance) || void 0 === n ? void 0 : n.show) return void t(null);
          const o = Object(mobx.j)(this.waitMergeData);
          ModalFirstSync.create(async (n) => {
            this.mergeType = n, this.diffColorItems();
            try {
              localStorage.setItem("restoring", "1"), await s.a.all(backupStores.map(async (e) => {
                if (o && o[e.backupFileKey]) if (1 === n) window.__IPS && window.__IPS.adoptGarden(e, o[e.backupFileKey]), e.restartAutoBackupReaction(!0);else if (2 === n) try {
                  await e.mergeRemote(o[e.backupFileKey], !0), "site" === e.backupFileKey && siteStoreModule.a.setRedirectVersion("");
                } catch (e) {} else {
                  if (0 !== n) throw new Error("not check");
                  try {
                    await e.mergeRemote(o[e.backupFileKey], !1), "site" === e.backupFileKey && siteStoreModule.a.setRedirectVersion("");
                  } catch (e) {}
                  e.restartAutoBackupReaction(!0);
                }
              })), window.__IPS && window.__IPS.onDownloadApplied && window.__IPS.onDownloadApplied(this, Object.keys(this.waitMergeData || {}), this.waitMergeId, this.waitMergeData, this.mergeType), this.downloadEnd(null, this.waitMergeId), this.tiggerBackup(), Object(mobx.i)(() => {
                this.waitMergeData = null, this.waitMergeId = null;
              });
            } catch (t) {
              e && i(t);
            }
            localStorage.removeItem("restoring"), t(null);
          });
        });
      }
      useLocalData(e) {
        backupStores.map(async (t) => {
          if (null == e ? void 0 : e[t.backupFileKey]) try {
            await t.mergeRemote(e[t.backupFileKey], !0);
          } catch (e) {
            console.error("Store ~ syncStores.map ~ error", e);
          }
        });
      }
      async useLocalDataWithCheck(e) {
        backupStores.some((t) => {
          if (e && e[t.backupFileKey]) {
            console.log("diffData ~ st.backupFileKey", t.backupFileKey);
            return t.diffRemote(e[t.backupFileKey]);
          }
          return !1;
        }) ? await this.showModalAndCheckImportType(e) : this.useLocalData(e);
      }
      showModalAndCheckImportType(e) {
        return new s.a((t) => {
          ModalImportType.create(async (i) => {
            try {
              await s.a.all(backupStores.map(async (t) => {
                if (e && e[t.backupFileKey]) if (1 === i) try {
                  await t.mergeRemote(e[t.backupFileKey], !0), "site" === t.backupFileKey && siteStoreModule.a.setRedirectVersion("");
                } catch (e) {} else {
                  if (0 !== i) throw new Error("not check");
                  try {
                    await t.mergeRemote(e[t.backupFileKey], !1), "site" === t.backupFileKey && siteStoreModule.a.setRedirectVersion("");
                  } catch (e) {}
                }
              }));
            } catch (e) {
              console.log("ModalImportType.create ~ error", e);
            }
            t(null);
          });
        });
      }
      useRemote(e, t, i = !1) {
        return new s.a(async (n) => {
          if (Object(mobx.i)(() => {
            this.waitMergeData = null, this.waitMergeId = null;
          }), t) await s.a.all(backupStores.map(async (t) => {
            if (null == e ? void 0 : e[t.backupFileKey]) try {
              await t.mergeRemote(e[t.backupFileKey], !0), "site" === t.backupFileKey && siteStoreModule.a.setRedirectVersion("");
            } catch (e) {}
          })), this.mergeType = 2, this.diffColorItems(), n(null);else if (this.isRecovered) await s.a.all(backupStores.map(async (t) => {
            if (null == e ? void 0 : e[t.backupFileKey]) if (i) try {
              await t.mergeRemote(e[t.backupFileKey], !0);
            } catch (e) {} else if (window.__IPS && window.__IPS.applyRemoteStore) await window.__IPS.applyRemoteStore(this, t, e[t.backupFileKey]);else {
              t.stopAutoBackupReaction();
              try {
                await t.mergeRemote(e[t.backupFileKey], !0);
              } catch (e) {}
              t.restartAutoBackupReaction();
            }
          })), n(null);else {
            backupStores.some((t) => {
              if (e && e[t.backupFileKey]) {
                console.log("diffData ~ st.backupFileKey", t.backupFileKey);
                return t.diffRemote(e[t.backupFileKey]);
              }
              return !1;
            }) ? (Object(mobx.i)(() => {
              var t;
              this.waitMergeData = e, this.waitMergeId = null === (t = this.autosSyncList[0]) || void 0 === t ? void 0 : t.id;
            }), await this.showModalAndCheckType(!0), n(null)) : (this.mergeType = 2, this.diffColorItems(), await s.a.all(backupStores.map(async (t) => {
              if (null == e ? void 0 : e[t.backupFileKey]) try {
                await t.mergeRemote(e[t.backupFileKey], !0);
              } catch (e) {}
            })), n(null));
          }
        });
      }
      pushAutoBackupPipe(e) {
        userStoreModule.userStore.isLogin && this.isOpenSync && (Object.keys(e).forEach((t) => {
          this.autoBackupPipe.data[t] = e[t], this.autoBackupPipe.websocketKeys.includes(t) || this.autoBackupPipe.websocketKeys.push(t);
        }), this.autoBackupPipe.timestamp = Date.now(), window.__IPS && window.__IPS.recordPipePush && window.__IPS.recordPipePush(this, e));
      }
      cleanupPipe(e) {
        e === this.autoBackupPipe.timestamp && (this.autoBackupPipe = {
          data: {},
          websocketKeys: [],
          timestamp: 0
        });
      }
      clearList() {
        this.autosSyncList = [], this.manualSyncList = [];
      }
      async diffColorItems() {
        await userStoreModule.userStore.userProfilePromise;
        const e = userStoreModule.userStore.userInfo["wp-color-update"];
        if (e === userStoreModule.userStore.wpColorUpdate) return;
        const {
            mergeType: t
          } = this,
          i = await Object(wallpaperHelpers.c)(),
          n = Object(mobx.j)(wallpaperStoreModule.a.customColorItems);
        await wallpaperStoreModule.a.mergeCustomColor(n, i, Number(t), !0), userStoreModule.userStore.setWpColorUpdate(e);
      }
    }
    decorateSyncStore([mobx.g], SyncStore.prototype, "downloading", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "backuping", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "isBackup", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "isOpenSync", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "syncId", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "lastSyncTime", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "syncSucsess", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "syncFail", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "syncFailMsg", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "autosSyncList", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "waitMergeData", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "waitMergeId", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "manualSyncList", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "isRecovered", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "recoverErrorTimes", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "master", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "prerender", void 0), decorateSyncStore([mobx.g], SyncStore.prototype, "autoBackupPipe", void 0), decorateSyncStore([mobx.e], SyncStore.prototype, "autoSyncing", null), decorateSyncStore([mobx.b], SyncStore.prototype, "changeSyncSwitch", null), decorateSyncStore([mobx.b], SyncStore.prototype, "autoBackup", null), decorateSyncStore([mobx.b], SyncStore.prototype, "manualBackup", null), decorateSyncStore([mobx.b], SyncStore.prototype, "toSync", null), decorateSyncStore([mobx.b], SyncStore.prototype, "backupEnd", null), decorateSyncStore([mobx.b], SyncStore.prototype, "downloadEnd", null), decorateSyncStore([mobx.b], SyncStore.prototype, "syncEnd", null), decorateSyncStore([mobx.b], SyncStore.prototype, "getSyncList", null), decorateSyncStore([mobx.b], SyncStore.prototype, "getDetail", null), decorateSyncStore([mobx.b], SyncStore.prototype, "tiggerBackup", null), decorateSyncStore([mobx.b], SyncStore.prototype, "getV1RemoteData", null), decorateSyncStore([mobx.b], SyncStore.prototype, "changeRecoveredStatus", null), decorateSyncStore([mobx.b], SyncStore.prototype, "getAutoLatest", void 0), decorateSyncStore([mobx.b], SyncStore.prototype, "pushAutoBackupPipe", null), decorateSyncStore([mobx.b], SyncStore.prototype, "cleanupPipe", null), decorateSyncStore([mobx.b], SyncStore.prototype, "clearList", null), decorateSyncStore([mobx.b], SyncStore.prototype, "changeSyncStatus", void 0);
    const syncStore = new SyncStore();
    syncStore.initSyncStore(storage.j, ["autoBackupPipe", "syncId", "lastSyncTime", "isOpenSync", "isRecovered", "recoverErrorTimes", "prerender", "waitMergeData", "waitMergeId", "manualSyncList", "autosSyncList"], void 0, 50);
    window.__IPS && window.__IPS.attachSync(syncStore, () => userStoreModule.userStore, backupStores, mobx, apiModule.d);
    Object(mobx.c)(() => {
      var e;
      if (syncStore.firstSync) {
        const {
          isOpenSync: t,
          isRecovered: i,
          downloading: n
        } = syncStore;
        if (userStoreModule.userStore.isLogin && t && i && !n && !(null === (e = ModalFirstSync.instance) || void 0 === e ? void 0 : e.show)) {
          const {
            data: e,
            websocketKeys: t,
            timestamp: i
          } = syncStore.autoBackupPipe;
          (async (e) => {
            const {
                data: t,
                websocketKeys: i,
                timestamp: n
              } = e,
              o = Object.assign({}, t);
            if (Object.keys(o).length) try {
              const e = localStorage.getItem("lock-auto-backup");
              if (e && Date.now() - Number(e) < 4e3) return;
              localStorage.setItem("lock-auto-backup", "" + Date.now()), 0 === syncStore.autosSyncList.length ? await s.a.all(backupStores.map(async (e) => {
                const t = await e.getBackupData();
                o[e.backupFileKey] = t;
              })) : await s.a.all(backupStores.map(async (e) => {
                if (i.includes(e.backupFileKey)) {
                  const t = await e.getBackupData();
                  o[e.backupFileKey] = t;
                }
              }));
              const {
                error: t
              } = await syncStore.autoBackup(Object(mobx.j)(o), i.join(","));
              if (t) {
                localStorage.removeItem("lock-auto-backup");
                return;
              }
              window.__IPS && window.__IPS.cleanupPipe ? window.__IPS.cleanupPipe(syncStore, n, Object.keys(o)) : syncStore.cleanupPipe(n), localStorage.removeItem("lock-auto-backup");
            } catch (e) {}
          })({
            data: e,
            websocketKeys: t,
            timestamp: i
          });
        }
      }
    }, {
      delay: 4e3
    }), Object(mobx.c)(() => {
      if (syncStore.firstSync) {
        const e = syncStore.isOpenSync && userStoreModule.userStore.isLogin;
        slaveModule.slave.postTask("slave:change-sync", {
          status: e,
          userInfo: {
            uid: userStoreModule.userStore.userInfo.uid,
            secret: userStoreModule.userStore.userInfo.secret
          }
        }), e ? syncStore.autoRunGetAutoLatest() : userStoreModule.userStore.isLogin && 0 === syncStore.autosSyncList.length && 0 === syncStore.manualSyncList.length ? syncStore.getSyncList() : userStoreModule.userStore.isLogin || syncStore.clearList();
      }
    }, {
      delay: 100
    }), Object(mobx.c)(() => {
      syncStore.firstSync && (syncStore.isOpenSync && userStoreModule.userStore.isLogin || (syncStore.changeRecoveredStatus(!1), Object(mobx.i)(() => {
        syncStore.syncId = "", syncStore.waitMergeId = null, syncStore.waitMergeData = null;
      }), localStorage.removeItem("pre-sync-id"), window.__IPS && window.__IPS.clearStoreRevs && window.__IPS.clearStoreRevs()));
    }), Object(mobx.c)(() => {
      syncStore.firstSync && userStoreModule.userStore.isLogin && 0 === userStoreModule.userStore.userInfo["auto-backup"] && 0 === syncStore.autosSyncList.length && siteStoreModule.a.restartAutoBackupReaction(!0);
    }), Object(mobx.c)(() => {
      if (syncStore.firstSync && syncStore.master) {
        const e = {
          downloading: syncStore.downloading,
          backuping: syncStore.backuping,
          syncSucsess: syncStore.syncSucsess,
          syncFail: syncStore.syncFail,
          syncFailMsg: syncStore.syncFailMsg,
          isBackup: syncStore.isBackup
        };
        slaveModule.slave.sendMessage("tabs-sync-status", e);
      }
    }, {
      delay: 20
    }), Object(mobx.c)(() => {
      var e;
      syncStore.firstSync && syncStore.autosSyncList.length && (syncStore.waitMergeId === (null === (e = syncStore.autosSyncList[0]) || void 0 === e ? void 0 : e.id) ? syncStore.showModalAndCheckType() : ModalFirstSync.hide());
    }, {
      delay: 1
    }), window.addEventListener("beforeunload", () => {
      syncStore.master && slaveModule.slave.sendMessage("tabs-sync-status", {
        downloading: !1,
        backuping: !1,
        syncSucsess: !1,
        syncFail: !1,
        syncFailMsg: "",
        isBackup: !1
      });
    }), Object(mobx.h)(() => syncStore.firstSync, async (e) => {}, {
      delay: 1e3
    }), analyticsModule.a.sendPageView({
      page: "newtab"
    });
  },
  609: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return wallpaperStore;
    });
    i(19), i(64), i(7);
    var mobx = i(2),
      wallpaperConsts = i(36),
      syncStoreBase = i(309),
      messageModule = i(106),
      config = i(0),
      storage = i(13),
      slaveModule = i(161),
      wallpaperDom = i(254),
      wallpaperData = i(384);
    function clearWallpaperTimer() {
      slaveModule.slave.postTask("slave:bg-run-clear-wallpaper-timer-task");
    }
    var wallpaperHelpers = i(164),
      userStoreModule = i(429),
      wallpaperApi = i(165),
      mimeTypes = i(623),
      m = i.n(mimeTypes),
      utilsModule = i(24),
      nanoid = i(620),
      bubbleModule = i(395),
      nextWallpaperStore = i(624),
      __decorate = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      };
    const defaultWallpaperAsset = i(474);
    class WallpaperStore extends syncStoreBase.a {
      constructor() {
        super(), this.url = defaultWallpaperAsset, this.urlInUI = defaultWallpaperAsset, this.rawUrl = defaultWallpaperAsset, this.setWpSouceCount = (e) => this.wpSourceCount = e, this.type = "default", this.switchType = "disabled", this.setSwitchType = (e) => {
          this.switchType = e, this._updateTimer(!0);
        }, this.setWpSourceCount = (e) => this.wpSourceCount = e, this.wpExt = "png", this.list = [], this.index = -1, this.timeEnd = 0, this.remoteData = [], this.opacity = 40, this.blur = 0, this.setOpacity = (e) => this.opacity = e, this.setBlur = (e) => this.blur = e, this.liked = [], this.setLiked = (e) => {
          this.liked = e;
        }, this.customColorItems = [], this.setCustomColorItems = (e) => this.customColorItems = e, this._rgbaToHex = (e) => {
          const t = e.replace(/rgba?\(/, "").replace(/\)/, "").replace(/[\s+]/g, "").split(","),
            i = parseFloat(t[3] || "1"),
            n = Math.floor(i * parseInt(t[0]) + 255 * (1 - i)),
            s = Math.floor(i * parseInt(t[1]) + 255 * (1 - i)),
            a = Math.floor(i * parseInt(t[2]) + 255 * (1 - i));
          return ("0" + n.toString(16)).slice(-2) + ("0" + s.toString(16)).slice(-2) + ("0" + a.toString(16)).slice(-2);
        }, this._maxCollectionlen = 100, this.cloudCollection = [], this.appendCloudCollection = (e) => this.cloudCollection.push(e), this.setCloudCollection = (e) => this.cloudCollection = e, this._maxRecentUsedLen = 100, this.cloudRecentUsedOrder = {}, this.setCloudRecentUsedOrder = (e) => {
          const {
              cloudRecentUsedOrder: t,
              cloudRecentUsed: i
            } = this,
            n = {};
          Object.keys(t).forEach((e) => {
            i.includes(e) && (n[e] = t[e]);
          }), n[e] = Date.now(), this.cloudRecentUsedOrder = n;
        }, this.cloudRecentUsed = [], this.setCloudRecentUsed = (e) => {
          const t = Object.keys(this.cloudRecentUsedOrder);
          e.forEach((e) => {
            const i = t.indexOf(e);
            -1 !== i && t.splice(i, 1);
          }), t.length > 0 && t.forEach((e) => {
            delete this.localRecentUsedOrder[e];
          }), this.cloudRecentUsed = e;
        }, this.appendCloudRecentUsed = (e) => {
          this.cloudRecentUsed.push(e), this.cloudRecentUsed = Array.from(new Set(this.cloudRecentUsed));
        }, this.localRecentUsedOrder = {}, this.setLocalRecentUsedOrder = (e) => {
          this.localRecentUsedOrder[e] = Date.now();
        }, this.localRecentUsed = [], this.setLocalRecentUsed = (e) => {
          const t = Object.keys(this.localRecentUsedOrder);
          e.forEach((e) => {
            const i = t.indexOf(e);
            -1 !== i && t.splice(i, 1);
          }), t.length > 0 && t.forEach((e) => {
            delete this.localRecentUsedOrder[e];
          }), this.localRecentUsed = e;
        }, this.appendLocalRecentUsed = (e) => {
          this.localRecentUsed.push(e), this.localRecentUsed = Array.from(new Set(this.localRecentUsed));
        }, this.isLibraryItem = (e) => e.includes(window.__INFINITY__.wpLibraryItemId), this.isLocal = (e) => e.includes(window.__INFINITY__.wpId), this.isColorItem = (e) => e.includes(window.__INFINITY__.wpColorId), this.isCurrentWp = (e) => this.id === e, this.diffRemote = (e) => {
          const t = ["type", "switchType", "timeEnd", "id", "wpSource", "opacity", "blur", "customColorItems"],
            i = Object.keys(e).every((i) => !t.includes(i) || mobx.d.structural(this[i], e[i]));
          let s = !1;
          return "local" !== e.type && e.url && (s = this.urlInUI !== e.url), !i || s;
        }, this.nextPage = 0, this.totalPage = -1, this.delay = -1, this._whenLocalSynced = async () => {
          switch (function (e) {
            Object(mobx.c)(() => {
              const {
                  opacity: t,
                  blur: i
                } = e,
                n = {
                  "--wallpaper-alpha": t / 100,
                  "--wallpaper-filter": i / 5 + "px"
                };
              Object.keys(n).forEach((e) => {
                document.body.style.setProperty(e, n[e]);
              });
            }), Object(mobx.h)(() => e.type, (t) => {
              t.includes("Auto") || ("bing" !== t ? e.wpSource && (e.wpSource = void 0) : e.wpSource = t, e.switchType = "disabled", clearWallpaperTimer());
            }), Object(mobx.c)(() => {
              const {
                id: t
              } = e;
              t && e.addRecentUsedP(t);
            });
            const t = document.querySelector(".wallpaper");
            Object(mobx.h)(() => [e.urlInUI, e.color], ([i, n]) => {
              "color" !== e.type ? t.style.backgroundColor ? (Object(wallpaperDom.a)("#999"), setTimeout(() => {
                Object(wallpaperDom.b)(i);
              }, 200)) : Object(wallpaperDom.b)(i) : Object(wallpaperDom.a)(n);
            });
          }(this), await nextWallpaperStore.a.initStore(), this.isAuto && this._setCloudAutoAfterInit(), this.type) {
            case "bing":
              this._setBingAfterInit();
              break;
            case "userLibraryAuto":
              this._checkLibraryExists();
          }
        }, this._syncLock = !1, this.mergeRemote = async (e, t) => {
          try {
            if (this._syncLock) return;
            if (this._syncLock = !0, !("type" in e)) return;
            if (config.n && delete e.blur, "cloudRecentUsed" in e) {
              if (t) this.setCloudRecentUsed(e.cloudRecentUsed);else {
                const t = Array.from(new Set(e.cloudRecentUsed.concat(this.cloudRecentUsed)));
                this.setCloudRecentUsed(t);
              }
              delete e.cloudRecentUsed;
            }
            if ("customColorItems" in e && (this.mergeCustomColor(this.customColorItems, e.customColorItems, t ? 2 : 0), delete e.customColorItems), "local" === e.type) return void (await this._mergeLocal(e));
            e.urlInUI = e.url, this._merge(e), this._afterSynced();
          } catch (e) {
            console.log(e);
          } finally {
            this._syncLock = !1;
          }
        }, this.windmillRotating = !1, this._windmillPrevRotateSpeed = 0, this._windmillPrevRotateDegree = 0, this._windmillPrevRotateTime = -1, this.performWindmillRotate = (e) => {
          if (-1 === this._windmillPrevRotateTime) return this._windmillPrevRotateTime = e, void requestAnimationFrame(this.performWindmillRotate);
          const t = e - this._windmillPrevRotateTime;
          let i = this._windmillPrevRotateDegree;
          const {
            _windmillPrevRotateSpeed: n
          } = this;
          let s = n,
            a = 0;
          if (this.windmillRotating) {
            if (n < .46) {
              let e, i;
              s += 36e-5 * t, s > .46 ? (i = (s - .46) / 36e-5, e = t - i, s = .46) : (e = t, i = 0), a = .46 * i + n * e + 18e-5 * e * e;
            } else a = .46 * t;
          } else {
            let i;
            s -= 36e-5 * t, s < 0 ? (i = n / 36e-5, s = 0) : i = t, 0 === s && (e = -1), a = n * i - 18e-5 * i * i;
          }
          i -= a, i %= 360, i < 0 && (i = 360 + i), this.windmillParent && this.windmillParent.rotateWindMill(i), this._windmillPrevRotateDegree = i, this._windmillPrevRotateTime = e, this._windmillPrevRotateSpeed = s, 0 !== s && requestAnimationFrame(this.performWindmillRotate);
        }, this._lockLoadRandomP = !1, this.needSwitchWallpaper = !1, this._afterWpAutoSwitched = () => {
          if (this._updateTimer(!0), !nextWallpaperStore.a.onlyOneItem) return this._prepareNextWp();
        }, this._lockSwitchWallpaper = !1, this.timeToSwitchWallpaper = async () => {
          if (!nextWallpaperStore.a.onlyOneItem && !this._lockSwitchWallpaper) {
            this._lockSwitchWallpaper = !0;
            try {
              await this.switchWallpaper(), await this._afterWpAutoSwitched();
            } finally {
              this._lockSwitchWallpaper = !1;
            }
          }
        }, this.switchToNextWallpaper = async () => {
          try {
            await this.timeToSwitchWallpaper();
          } catch (e) {
            messageModule.message.top(i18n("wallpaper_switch_failure"));
          }
        }, this.initAutoBackup("wallpaper", ["id", "url", "rawUrl", "wpSource", "wpSourceName", "type", "switchType", "color", "timeEnd", "index", "opacity", "blur", "cloudRecentUsed", "cloudRecentUsedOrder", "customColorItems", "nextPage", "totalPage", "wpExt"]), function (e) {
          return e.initSyncStore(storage.n, ["id", "urlInUI", "rawUrl", "wpSource", "wpSourceCount", "wpSourceName", "type", "switchType", "imageName", "imageSource", "imageType", "color", "index", "timeEnd", "remoteData", "opacity", "blur", "cloudRecentUsed", "localRecentUsed", "cloudRecentUsedOrder", "localRecentUsedOrder", "nextPage", "totalPage", "wpExt", "customColorItems", "delay"], void 0);
        }(this).then(this._whenLocalSynced), setTimeout(() => {
          this.windmillParent = document.querySelector("newtab-main");
        });
      }
      _updateTimer(e = !1) {
        const {
          switchType: t
        } = this;
        if (["disabled", "when-newtab"].includes(t)) clearWallpaperTimer(), this.setTimeEnd(0);else {
          if (e) {
            const e = Date.now();
            this.setTimeEnd(e + Object(wallpaperData.a)(t));
          }
          !function (e, t) {
            const i = Date.now(),
              n = Object(wallpaperData.a)(t),
              s = e.timeEnd;
            let a;
            s > i ? a = s - i : (a = n, e.setTimeEnd(i + n)), slaveModule.slave.postTask("slave:bg-run-timer-to-switch-wallpaper", a);
          }(this, t);
        }
      }
      setWpSourceName(e) {
        this.wpSourceName = e;
      }
      setWallpaper(e) {
        const {
          url: t,
          urlInUI: i,
          rawUrl: n,
          id: s,
          name: a,
          source: o
        } = e;
        a && (this.imageName = a), this.id = s, this.url = t, this.urlInUI = i, this.rawUrl = n, this.imageSource = o, this.setBase64Wallpaper();
      }
      async setBase64Wallpaper() {
        const {
          type: e,
          url: t
        } = this;
        if (["local", "color"].includes(e)) return;
        const i = await Object(wallpaperData.d)(t);
        await Object(wallpaperHelpers.g)(i);
      }
      setColor(e) {
        this.type = "color", this.id = e.id, this.color = e.content, this.urlInUI = void 0;
      }
      setCloudWallpaper(e) {
        this.type = "cloud", this.setCloudWallpaperRaw(e);
      }
      setCloudWallpaperRaw(e) {
        this.setWallpaper({
          type: e.type,
          id: e.id,
          url: e.url,
          urlInUI: e.url,
          rawUrl: e.rawUrl,
          source: e.source
        });
      }
      setAutoWallpaperRaw(e) {
        this.setWallpaper({
          type: e.type,
          id: e.id,
          url: e.url,
          urlInUI: e.url,
          rawUrl: e.rawUrl,
          source: e.source
        });
      }
      setWpExt(e) {
        this.wpExt = e;
      }
      async setLocalWallpaper(e) {
        const {
          file: t
        } = e;
        this.setWpExt(m.a.getExtension(t.type));
        const i = await Object(wallpaperData.d)(t);
        await Object(wallpaperHelpers.g)(i), this.setType("local"), this.setWallpaper({
          type: e.type,
          url: null,
          urlInUI: e.url,
          rawUrl: e.url,
          id: e.id
        });
      }
      async enableBingWallpaper(e) {
        this.type = "bing", this.wpSource = "bing", this.setBingWallpaper(e);
      }
      setBingWallpaper(e) {
        this.setCloudWallpaperRaw(e);
      }
      setList(e) {
        this.list = e;
      }
      pushList(e) {
        this.list.push(...e);
      }
      setIndex(e) {
        this.index = e;
      }
      setTimeEnd(e) {
        this.timeEnd = e;
      }
      setRemoteData(e) {
        this.remoteData = e;
      }
      pushRemoteData(e) {
        this.remoteData.push(...e);
      }
      spliceRemoteData(e, t = 0) {
        this.remoteData.splice(t, e);
      }
      get isAuto() {
        return this.type.includes("Auto");
      }
      removeLiked(e) {
        const t = this.liked.indexOf(e);
        -1 !== t && this.liked.splice(t, 1);
      }
      addLiked(e) {
        const t = Object(mobx.j)(this.liked);
        t.push(e);
        const i = Array.from(new Set(t));
        this.setLiked(i);
      }
      includeLiked(e) {
        return this.liked.includes(e);
      }
      async loadCollectionP() {
        const e = await Object(wallpaperApi.getCollectionWallpaper)();
        e.error || this.setCloudCollection(e.data);
      }
      async loadLikedP() {
        const e = await Object(wallpaperApi.getLikedWallpaper)();
        e.error || this.setLiked(e.data);
      }
      pushCustomColor(e) {
        this.customColorItems.push(...e);
      }
      includesColorItem(e) {
        return -1 !== this.customColorItems.findIndex(({
          content: t
        }) => e === t);
      }
      appendCustomColor(e) {
        if (-1 === this.customColorItems.findIndex(({
          content: t
        }) => t === e.content)) {
          const t = Object(mobx.j)(this.customColorItems);
          this.setCustomColorItems([e].concat(t));
        }
      }
      removeCustomColor(e) {
        const t = this.customColorItems.findIndex(({
          id: t
        }) => t === e);
        -1 !== t && this.customColorItems.splice(t, 1);
      }
      _rgbToHex(e) {
        return e.map((e) => e.toString(16).padStart(0)).reduce((e, t) => e + t);
      }
      async addCustomColorItem(e) {
        if (this.includesColorItem(e)) return;
        const t = this._rgbaToHex(e),
          i = window.__INFINITY__.color_list,
          n = i.map((e) => utilsModule.a.hexColorDelta(t, e)),
          s = i[n.indexOf(Math.max.apply(null, n))],
          a = {
            id: `${window.__INFINITY__.wpColorId}${Object(nanoid.a)()}`,
            content: e,
            similarColor: s
          };
        try {
          userStoreModule.userStore.isLogin && (await Object(wallpaperApi.addCustomColor)(a)), this.appendCustomColor(Object.assign({
            type: "color"
          }, a)), bubbleModule.default.success(i18n("add_success"));
        } catch (e) {
          bubbleModule.default.error(i18n("network_error"));
        }
      }
      addCloudCollectionP(e) {
        if (this.cloudCollection.includes(e)) return;
        this.appendCloudCollection(e);
        const t = this._maxCollectionlen - this.collectionLen;
        if (t < 0) {
          const e = Object(mobx.j)(this.cloudCollection).reverse();
          e.length += t, this.setCloudCollection(e.reverse());
        }
      }
      removeCloudCollectionP(e) {
        const t = this.cloudCollection.indexOf(e);
        -1 !== t && this.cloudCollection.splice(t, 1);
      }
      get collectionLen() {
        return this.cloudCollection.length;
      }
      removeCollectionP(e) {
        this.removeCloudCollectionP(e);
      }
      addCollectionP(e) {
        this.addCloudCollectionP(e);
      }
      includeCollection(e) {
        return this.cloudCollection.includes(e);
      }
      dropCloudRecentUsed(e) {
        const t = this.cloudRecentUsed.indexOf(e);
        -1 !== t && this.cloudRecentUsed.splice(t, 1);
      }
      get recentUsedLen() {
        return this.cloudRecentUsed.length + this.localRecentUsed.length;
      }
      addLocalRecentP(e) {
        if (this.setLocalRecentUsedOrder(e), this.localRecentUsed.includes(e)) return;
        this.appendLocalRecentUsed(e);
        const t = this._maxRecentUsedLen - this.recentUsedLen;
        if (t < 0) {
          const e = Object(mobx.j)(this.localRecentUsed).reverse();
          e.length += t, this.setLocalRecentUsed(e.reverse());
        }
      }
      addCloudRecentP(e) {
        if (this.setCloudRecentUsedOrder(e), this.cloudRecentUsed.includes(e)) return;
        this.appendCloudRecentUsed(e);
        const t = this._maxRecentUsedLen - this.recentUsedLen;
        if (t < 0) {
          const e = Object(mobx.j)(this.cloudRecentUsed).reverse();
          e.length += t, this.setCloudRecentUsed(e.reverse());
        }
      }
      removeCloudRecentUsedP(e) {
        const t = Object(mobx.j)(this.cloudRecentUsed);
        e.forEach((e) => {
          const i = t.indexOf(e);
          -1 !== i && t.splice(i, 1);
        }), this.setCloudRecentUsed(t);
      }
      addRecentUsedP(e) {
        this.addCloudRecentP(e);
      }
      async getBackupData() {
        const e = {};
        this.backupValueKeys.forEach((t) => {
          e[t] = Object(mobx.j)(this[t]);
        });
        try {
          if ("local" === this.type) {
            const t = await Object(wallpaperHelpers.c)();
            e.url = t;
          } else e.url = this.urlInUI;
        } catch (t) {
          e.type = "default";
        }
        return e;
      }
      async _setBingAfterInit() {
        const e = await Object(wallpaperData.b)();
        this.id !== e.id && this.setCloudWallpaperRaw(e);
      }
      setDefaultWallpaper() {
        this.id = null, this.type = "default", this.urlInUI = this.url = Object(wallpaperConsts.c)(), this.rawUrl = wallpaperConsts.b;
      }
      async _checkLibraryExists() {
        try {
          const e = await Object(wallpaperApi.hasWallpaperLibrary)(this.wpSource);
          if (e.error) throw e.error;
          1 !== e.data && this.setDefaultWallpaper();
        } catch (e) {}
      }
      _setCloudAutoAfterInit() {
        nextWallpaperStore.a.ready ? this._updateTimer(!0) : this._afterWpAutoSwitched();
      }
      setType(e) {
        this.type = e;
      }
      _merge(e) {
        Object.keys(e).forEach((t) => {
          this[t] !== e[t] && (this[t] = e[t]);
        });
      }
      async _mergeLocal(e) {
        if ("local" === this.type && this.urlInUI.startsWith("blob:")) {
          if ((await Object(wallpaperHelpers.c)()) !== e.url) {
            const t = await Object(wallpaperHelpers.a)(e.url);
            e.urlInUI = e.rawUrl = window.URL.createObjectURL(t), await Object(wallpaperHelpers.g)(e.url);
          } else delete e.urlInUI, delete e.rawUrl;
        } else {
          const t = await Object(wallpaperHelpers.a)(e.url);
          e.urlInUI = e.rawUrl = window.URL.createObjectURL(t), await Object(wallpaperHelpers.g)(e.url);
        }
        delete e.url;
        const t = e.wpExt;
        delete e.wpExt, this._merge(e), e.id ? this.setWpExt(t) : this.setWpExt(""), this._afterSynced();
      }
      async mergeCustomColor(e, t, i, n = !1) {
        switch (i) {
          case 1:
            if (0 === e.length) return;
            await Object(wallpaperApi.setCustomColorItems)(e.map((e) => (delete e.type, e)));
            break;
          case 2:
            wallpaperStore.setCustomColorItems(t.map((e) => (e.type = "color", e)));
            break;
          case 0:
            {
              const i = [],
                s = [];
              for (let t = 0, n = e.length; t < n; ++t) {
                const n = e[t];
                s.includes(n.id) || (i.push(n), s.push(n.id));
              }
              for (let e = 0, n = t.length; e < n; ++e) {
                const n = t[e];
                s.includes(n.id) || (i.push(n), s.push(n.id));
              }
              n && (await Object(wallpaperApi.setCustomColorItems)(i.map((e) => (delete e.type, e)))), wallpaperStore.setCustomColorItems(i.map((e) => ("type" in e || (e.type = "color"), e)));
            }
        }
      }
      _afterSynced() {
        wallpaperConsts.f && Object(mobx.i)(() => {
          this.url = this.url.replace(wallpaperConsts.g, ""), this.urlInUI = this.urlInUI.replace(wallpaperConsts.g, "");
        }), this.setBase64Wallpaper(), this.isAuto && (this._updateTimer(), this._prepareNextWp());
      }
      startRotateWindmill() {
        this.windmillRotating = !0, 0 === this._windmillPrevRotateSpeed && requestAnimationFrame(this.performWindmillRotate);
      }
      endRotateWindmill() {
        this.windmillRotating = !1;
      }
      async randomWallpaper() {
        if (!this._lockLoadRandomP) {
          this._lockLoadRandomP = !0, this.startRotateWindmill();
          try {
            if ("object" == typeof window && window.__IPS && window.__IPS.windmillSwitch && (await window.__IPS.windmillSwitch(this))) return;
            const {
              data: e,
              error: t
            } = await Object(wallpaperApi.getRandomWallpaper)();
            if (t) throw new Error(JSON.stringify(t));
            const i = await Object(wallpaperHelpers.f)(e.url);
            if (!i) throw new Error("fetch res to check :" + i);
            this.setCloudWallpaper(Object.assign({
              type: "cloud"
            }, e)), messageModule.message.top(i18n("wallpaper_switch_success"));
          } catch (e) {
            messageModule.message.top(i18n("wallpaper_switch_failure"));
          } finally {
            this._lockLoadRandomP = !1, this.endRotateWindmill();
          }
        }
      }
      async getNextWp(...e) {
        const {
            data: t
          } = await Object(wallpaperApi.getNextWallpaper)(...e),
          [i] = Object(wallpaperHelpers.b)([t]);
        return i;
      }
      async _prepareNextWp() {
        try {
          const e = "userLibraryAuto" !== this.type ? "library" : "userLibrary",
            t = await this.getNextWp(this.wpSource, this.id, e);
          t.id === this.id ? nextWallpaperStore.a.setOnlyOneItem(!0) : nextWallpaperStore.a.setOnlyOneItem(!1), await Object(wallpaperHelpers.f)(t.url), nextWallpaperStore.a.setNextId(t.id), nextWallpaperStore.a.setNextRawURL(t.rawUrl), nextWallpaperStore.a.setNextURL(t.url), nextWallpaperStore.a.setNextItem(t), nextWallpaperStore.a.setReady(!0);
        } catch (e) {
          if (!e.__CANCEL__) throw e;
        }
      }
      enableUserLibraryAuto({
        libraryId: e,
        libraryName: t
      }, i, n) {
        this.type = "userLibraryAuto", this.switchType = i, this.wpSource = e, this.wpSourceName = t, this._afterEnableWpAuto(n);
      }
      enableCloudAuto(e, t, i) {
        this.type = "cloudAuto", this.wpSource = e, this.switchType = t, this._afterEnableWpAuto(i);
      }
      _afterEnableWpAuto(e) {
        this.setAutoWallpaperRaw(e), nextWallpaperStore.a.setOnlyOneItem(!1), this._afterWpAutoSwitched();
      }
      async switchWallpaper() {
        nextWallpaperStore.a.onlyOneItem || nextWallpaperStore.a.ready || (await this._prepareNextWp()), this.setAutoWallpaperRaw(nextWallpaperStore.a.nextItem), nextWallpaperStore.a.setReady(!1), nextWallpaperStore.a.clearNextData();
      }
    }
    __decorate([mobx.g], WallpaperStore.prototype, "id", void 0), __decorate([mobx.g], WallpaperStore.prototype, "url", void 0), __decorate([mobx.g], WallpaperStore.prototype, "urlInUI", void 0), __decorate([mobx.g], WallpaperStore.prototype, "rawUrl", void 0), __decorate([mobx.g], WallpaperStore.prototype, "wpSource", void 0), __decorate([mobx.g], WallpaperStore.prototype, "wpSourceCount", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setWpSouceCount", void 0), __decorate([mobx.g], WallpaperStore.prototype, "type", void 0), __decorate([mobx.g], WallpaperStore.prototype, "switchType", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setSwitchType", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setWpSourceCount", void 0), __decorate([mobx.g], WallpaperStore.prototype, "wpSourceName", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setWpSourceName", null), __decorate([mobx.g], WallpaperStore.prototype, "imageName", void 0), __decorate([mobx.g], WallpaperStore.prototype, "imageSource", void 0), __decorate([mobx.g], WallpaperStore.prototype, "imageType", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setWallpaper", null), __decorate([mobx.g], WallpaperStore.prototype, "color", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setColor", null), __decorate([mobx.b], WallpaperStore.prototype, "setCloudWallpaper", null), __decorate([mobx.b], WallpaperStore.prototype, "setCloudWallpaperRaw", null), __decorate([mobx.b], WallpaperStore.prototype, "setAutoWallpaperRaw", null), __decorate([mobx.g], WallpaperStore.prototype, "wpExt", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setWpExt", null), __decorate([mobx.b], WallpaperStore.prototype, "enableBingWallpaper", null), __decorate([mobx.b], WallpaperStore.prototype, "setBingWallpaper", null), __decorate([mobx.g], WallpaperStore.prototype, "list", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setList", null), __decorate([mobx.b], WallpaperStore.prototype, "pushList", null), __decorate([mobx.g], WallpaperStore.prototype, "index", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setIndex", null), __decorate([mobx.g], WallpaperStore.prototype, "timeEnd", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setTimeEnd", null), __decorate([mobx.g], WallpaperStore.prototype, "remoteData", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setRemoteData", null), __decorate([mobx.b], WallpaperStore.prototype, "pushRemoteData", null), __decorate([mobx.b], WallpaperStore.prototype, "spliceRemoteData", null), __decorate([mobx.g], WallpaperStore.prototype, "opacity", void 0), __decorate([mobx.g], WallpaperStore.prototype, "blur", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setOpacity", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setBlur", void 0), __decorate([mobx.e], WallpaperStore.prototype, "isAuto", null), __decorate([mobx.g], WallpaperStore.prototype, "liked", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setLiked", void 0), __decorate([mobx.b], WallpaperStore.prototype, "removeLiked", null), __decorate([mobx.b], WallpaperStore.prototype, "addLiked", null), __decorate([mobx.g], WallpaperStore.prototype, "customColorItems", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setCustomColorItems", void 0), __decorate([mobx.b], WallpaperStore.prototype, "pushCustomColor", null), __decorate([mobx.b], WallpaperStore.prototype, "removeCustomColor", null), __decorate([mobx.b], WallpaperStore.prototype, "addCustomColorItem", null), __decorate([mobx.g], WallpaperStore.prototype, "cloudCollection", void 0), __decorate([mobx.b], WallpaperStore.prototype, "appendCloudCollection", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setCloudCollection", void 0), __decorate([mobx.b], WallpaperStore.prototype, "addCloudCollectionP", null), __decorate([mobx.b], WallpaperStore.prototype, "removeCloudCollectionP", null), __decorate([mobx.e], WallpaperStore.prototype, "collectionLen", null), __decorate([mobx.g], WallpaperStore.prototype, "cloudRecentUsed", void 0), __decorate([mobx.b], WallpaperStore.prototype, "dropCloudRecentUsed", null), __decorate([mobx.b], WallpaperStore.prototype, "setCloudRecentUsed", void 0), __decorate([mobx.b], WallpaperStore.prototype, "appendCloudRecentUsed", void 0), __decorate([mobx.g], WallpaperStore.prototype, "localRecentUsed", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setLocalRecentUsed", void 0), __decorate([mobx.b], WallpaperStore.prototype, "appendLocalRecentUsed", void 0), __decorate([mobx.e], WallpaperStore.prototype, "recentUsedLen", null), __decorate([mobx.b], WallpaperStore.prototype, "addLocalRecentP", null), __decorate([mobx.b], WallpaperStore.prototype, "addCloudRecentP", null), __decorate([mobx.b], WallpaperStore.prototype, "removeCloudRecentUsedP", null), __decorate([mobx.g], WallpaperStore.prototype, "delay", void 0), __decorate([mobx.b], WallpaperStore.prototype, "setDefaultWallpaper", null), __decorate([mobx.b], WallpaperStore.prototype, "_setCloudAutoAfterInit", null), __decorate([mobx.b], WallpaperStore.prototype, "setType", null), __decorate([mobx.b], WallpaperStore.prototype, "_merge", null), __decorate([mobx.b], WallpaperStore.prototype, "mergeRemote", void 0), __decorate([mobx.b], WallpaperStore.prototype, "randomWallpaper", null), __decorate([mobx.b], WallpaperStore.prototype, "enableUserLibraryAuto", null), __decorate([mobx.b], WallpaperStore.prototype, "enableCloudAuto", null), __decorate([mobx.b], WallpaperStore.prototype, "switchWallpaper", null);
    const wallpaperStore = new WallpaperStore();
  },
  610: function (e, t, i) {
    "use strict";

    i.r(t), i.d(t, "weatherStore", function () {
      return weatherStore;
    }), i.d(t, "getCurrentWeather", function () {
      return getCurrentWeather;
    });
    var n = i(5),
      s = i.n(n),
      mobx = (i(7), i(2)),
      apiModule = i(22),
      utilsModule = i(24),
      syncStoreBase = i(309),
      config = i(0);
    const weatherConditionText = {
        100: i18n("w_100"),
        101: i18n("w_101"),
        102: i18n("w_102"),
        103: i18n("w_103"),
        104: i18n("w_104"),
        200: i18n("w_200"),
        201: i18n("w_201"),
        202: i18n("w_202"),
        203: i18n("w_203"),
        204: i18n("w_204"),
        205: i18n("w_205"),
        206: i18n("w_206"),
        207: i18n("w_207"),
        208: i18n("w_208"),
        209: i18n("w_209"),
        210: i18n("w_210"),
        211: i18n("w_211"),
        212: i18n("w_212"),
        213: i18n("w_213"),
        300: i18n("w_300"),
        301: i18n("w_301"),
        302: i18n("w_302"),
        303: i18n("w_303"),
        304: i18n("w_304"),
        305: i18n("w_305"),
        306: i18n("w_306"),
        307: i18n("w_307"),
        308: i18n("w_308"),
        309: i18n("w309"),
        310: i18n("w_310"),
        311: i18n("w_311"),
        312: i18n("w_312"),
        313: i18n("w_313"),
        314: i18n("w_314"),
        315: i18n("w_315"),
        316: i18n("w_316"),
        317: i18n("w_317"),
        318: i18n("w_318"),
        399: i18n("w_399"),
        400: i18n("w_400"),
        401: i18n("w_401"),
        402: i18n("w_402"),
        403: i18n("w_403"),
        404: i18n("w_404"),
        405: i18n("w_405"),
        406: i18n("w_406"),
        407: i18n("w_407"),
        408: i18n("w_408"),
        409: i18n("w_409"),
        410: i18n("w_410"),
        499: i18n("w_499"),
        500: i18n("w_500"),
        501: i18n("w_501"),
        502: i18n("w_502"),
        503: i18n("w_503"),
        504: i18n("w_504"),
        507: i18n("w_507"),
        508: i18n("w_508"),
        509: i18n("w_509"),
        510: i18n("w_510"),
        511: i18n("w_511"),
        512: i18n("w_512"),
        513: i18n("w_513"),
        514: i18n("w_514"),
        515: i18n("w_515"),
        900: i18n("w_900"),
        901: i18n("w_901"),
        999: i18n("w_999")
      },
      weatherDisplayHelpers = {
        alyBGColor(e) {
          let t = "#36B3FF";
          switch (e.conditionCode) {
            case "100":
            case "101":
            case "102":
            case "103":
            case "104":
              t = "#0F7CFF";
              break;
            case "200":
            case "201":
            case "202":
            case "203":
            case "204":
            case "205":
            case "206":
              t = "#10BDFF";
              break;
            case "207":
            case "208":
            case "209":
            case "210":
            case "211":
            case "212":
              t = "#096BB2";
              break;
            case "213":
            case "900":
              t = "#FF7F3B";
              break;
            case "300":
            case "301":
            case "302":
            case "303":
            case "304":
            case "305":
            case "306":
            case "307":
            case "308":
            case "309":
            case "310":
            case "311":
            case "312":
            case "313":
            case "314":
            case "315":
            case "316":
            case "317":
            case "318":
            case "399":
              t = "#427BD1";
              break;
            case "301":
            case "300":
            case "402":
            case "403":
            case "404":
            case "405":
            case "406":
            case "407":
            case "408":
            case "409":
            case "410":
            case "4991":
              t = "#87A6D5";
              break;
            case "500":
            case "501":
            case "502":
            case "503":
            case "504":
            case "505":
            case "506":
            case "507":
            case "508":
            case "509":
            case "510":
            case "511":
            case "512":
            case "513":
            case "514":
            case "515":
            case "999":
              t = "#98A6BD";
              break;
            default:
              t = "#0441C5";
          }
          return t;
        },
        alyWIcon: (e) => `${config.a}/weather/code_${e.conditionCode}.png`,
        alyText: (e) => weatherConditionText[e.conditionCode]
      };
    function formatTemperature(e, t, i) {
      let n, s;
      return "celsius" === t ? (n = e, s = "°C") : (n = Math.floor(1.8 * e + 32), s = "°F"), i && (n += s), n;
    }
    var analyticsModule = i(311),
      storage = i(13),
      __decorate = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      },
      __rest = function (e, t) {
        var i = {};
        for (var n in e) Object.prototype.hasOwnProperty.call(e, n) && t.indexOf(n) < 0 && (i[n] = e[n]);
        if (null != e && "function" == typeof Object.getOwnPropertySymbols) {
          var s = 0;
          for (n = Object.getOwnPropertySymbols(e); s < n.length; s++) t.indexOf(n[s]) < 0 && Object.prototype.propertyIsEnumerable.call(e, n[s]) && (i[n[s]] = e[n[s]]);
        }
        return i;
      };
    class WeatherStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.localData = {}, this.list = [], this.lastUpdated = +new Date(), this.unit = "celsius", this.isShowModal = !1, this.isShowSetting = !1, this.searchState = "none", this.citys = [];
      }
      get formateList() {
        return this.list.filter((e) => e.items).map((e) => {
          var t = __rest(e, []);
          return t.items = t.items.map((e, t) => {
            var i = __rest(e, []);
            return 0 === t && (i._bgColor = weatherDisplayHelpers.alyBGColor(i), i._text = weatherDisplayHelpers.alyText(i)), i._bgImg = weatherDisplayHelpers.alyWIcon(i), i;
          }), t;
        });
      }
      sortList(e) {
        this.list = e;
      }
      changeIndex(e, t) {
        var i;
        if (e === t) return;
        let n = [...this.list];
        const s = n.findIndex((t) => t.cid === e);
        if (-1 === s) return;
        if ("bottom" === t) {
          const [e] = n.splice(s, 1);
          n.push(e);
        } else if ("top" === t) {
          const [e] = n.splice(s, 1);
          n.unshift(e);
        } else {
          const e = n.findIndex((e) => e.cid === t);
          if (-1 === e) return;
          const [i] = n.splice(s, 1);
          n.splice(e, 0, i);
        }
        const a = (null === (i = this.list.filter((e) => e.top)[0]) || void 0 === i ? void 0 : i.name) || "";
        (a === e || a === t) && (n = this.list.map((e) => e.top ? Object.assign(Object.assign({}, e), {
          top: 0
        }) : e)), this.list = n;
      }
      openModal() {
        this.isShowModal = !0;
      }
      closeModal() {
        this.isShowModal = !1, this.searchCitys("");
      }
      updateList(e) {
        this.list = e;
      }
      diffRemote(e) {
        var t;
        if ((null === (t = null == e ? void 0 : e.list) || void 0 === t ? void 0 : t.length) !== this.list.length) return !0;
        if (this.unit !== e.unit) return !0;
        return this.list.some((t, i) => t.cid !== e.list[i].cid);
      }
      async mergeRemote(e, t) {
        if (e.list) try {
          const i = await this.getWeatherByCid(e.list);
          Object(mobx.i)(() => {
            if (this.unit = e.unit, t) this.list = i;else {
              const e = this.list,
                t = i,
                {
                  result: n
                } = utilsModule.a.mergeArray(e, t, "cid", "updateTime");
              this.list = n;
            }
            const __ipW = "object" == typeof window && window.__IPS && window.__IPS.weatherLastUpdated ? window.__IPS.weatherLastUpdated(this.list, this.lastUpdated) : null;
            "number" == typeof __ipW && isFinite(__ipW) && (this.lastUpdated = __ipW);
          });
        } catch (e) {}
      }
      async getWeatherByCid(e) {
        e = e.filter((e) => e && e.name && e.cid && e.items);
        return (await s.a.all(e.map(async (e) => {
          if (e.cid) {
            const t = await apiModule.h.getForecastWeather(e.cid);
            const __ipD = null == t ? void 0 : t.data;
            if ("object" == typeof window && window.__IPS && window.__IPS.mergeWeatherEntry) return window.__IPS.mergeWeatherEntry(e, __ipD, e.cid, e.name);
            if (__ipD && Array.isArray(__ipD.items) && __ipD.items.length) {
              const __ipO = Object.assign({}, e, __ipD, {
                cid: e.cid,
                name: e.name
              });
              if ("boolean" != typeof __ipD.stale) delete __ipO.stale;
              return __ipO;
            }
            return Object.assign({}, e, {
              cid: e.cid,
              name: e.name,
              stale: !0
            });
          }
          return e;
        }))).filter(Boolean);
      }
      async initLocal() {
        const e = await apiModule.h.getLocalCity();
        Object(mobx.i)(() => {
          e && (this.localData = e.data);
        });
      }
      async addCity(e, t) {
        const {
          data: i
        } = await apiModule.h.getForecastWeather(e);
        if (!i) throw new Error(i18n("no_current_city_weather_data"));
        Object(mobx.i)(() => {
          for (const t in this.list) if (this.list[t].cid === e) throw new Error(i18n("repeat_city"));
          this.list.push(Object.assign(Object.assign({}, i), {
            cid: e,
            name: t
          })), this.lastUpdated = "object" == typeof window && window.__IPS && window.__IPS.weatherLastUpdated ? window.__IPS.weatherLastUpdated(this.list, i.updatedAt) : "number" == typeof i.updatedAt && isFinite(i.updatedAt) ? i.updatedAt : +new Date(), this.closeModal();
        });
      }
      async searchCitys(e) {
        if (!e) return this.citys = [], void (this.searchState = "none");
        this.searchState = "ing";
        try {
          const {
            data: t
          } = await apiModule.h.getCityList(e);
          t ? Object(mobx.i)(() => {
            if (200 === t.status) {
              this.searchState = "done";
              const e = t.cities.filter((e) => !this.filterCity(e.cid));
              this.citys = e;
            }
          }) : Object(mobx.i)(() => {
            this.searchState = "error";
          });
        } catch (e) {
          Object(mobx.i)(() => {
            this.searchState = "error";
          });
        }
      }
      filterCity(e) {
        const t = e.substr(e.length - 1);
        return /^[a-zA-Z]+$/.test(t);
      }
      changeSelected(e, t) {
        this.citys[e].selected = t;
      }
      deleteCityWeather(e) {
        let t = -1;
        for (const i in this.list) e === this.list[i].cid && (t = Number(i));
        this.list.splice(t, 1), this.lastUpdated = "object" == typeof window && window.__IPS && window.__IPS.weatherLastUpdated ? window.__IPS.weatherLastUpdated(this.list, +new Date()) : +new Date();
      }
      changeUnit() {
        this.unit = "celsius" === this.unit ? "fahrenheit" : "celsius", analyticsModule.a.sendEvent({
          settingAction: {
            weatherUnit: this.unit
          }
        });
      }
      toggleSetting() {
        this.isShowSetting = !this.isShowSetting;
      }
      closeSetting() {
        this.isShowSetting = !1;
      }
      reset() {
        this.isShowSetting = !1, this.isShowModal = !1;
      }
      toTop(e, t) {
        this.list = this.list.map((i) => i.cid === e ? Object.assign(Object.assign({}, i), {
          top: 0 === t ? 1 : 0
        }) : Object.assign(Object.assign({}, i), {
          top: 0
        })).sort((e, t) => t.top - e.top);
      }
      toggleOpen(e) {
        this.list = this.list.map((t) => t.cid === e ? Object.assign(Object.assign({}, t), {
          open: 0 === t.open ? 1 : 0
        }) : Object.assign({}, t));
      }
    }
    __decorate([mobx.g], WeatherStore.prototype, "localData", void 0), __decorate([mobx.g], WeatherStore.prototype, "list", void 0), __decorate([mobx.g], WeatherStore.prototype, "lastUpdated", void 0), __decorate([mobx.g], WeatherStore.prototype, "unit", void 0), __decorate([mobx.g], WeatherStore.prototype, "isShowModal", void 0), __decorate([mobx.g], WeatherStore.prototype, "isShowSetting", void 0), __decorate([mobx.g], WeatherStore.prototype, "searchState", void 0), __decorate([mobx.g], WeatherStore.prototype, "citys", void 0), __decorate([mobx.e], WeatherStore.prototype, "formateList", null), __decorate([mobx.b], WeatherStore.prototype, "sortList", null), __decorate([mobx.b], WeatherStore.prototype, "changeIndex", null), __decorate([mobx.b], WeatherStore.prototype, "openModal", null), __decorate([mobx.b], WeatherStore.prototype, "closeModal", null), __decorate([mobx.b], WeatherStore.prototype, "updateList", null), __decorate([mobx.b], WeatherStore.prototype, "mergeRemote", null), __decorate([mobx.b], WeatherStore.prototype, "addCity", null), __decorate([mobx.b], WeatherStore.prototype, "searchCitys", null), __decorate([mobx.b], WeatherStore.prototype, "changeSelected", null), __decorate([mobx.b], WeatherStore.prototype, "deleteCityWeather", null), __decorate([mobx.b], WeatherStore.prototype, "changeUnit", null), __decorate([mobx.b], WeatherStore.prototype, "toggleSetting", null), __decorate([mobx.b], WeatherStore.prototype, "closeSetting", null), __decorate([mobx.b], WeatherStore.prototype, "reset", null), __decorate([mobx.b], WeatherStore.prototype, "toTop", null), __decorate([mobx.b], WeatherStore.prototype, "toggleOpen", null);
    const weatherStore = new WeatherStore();
    weatherStore.initSyncStore(storage.o, ["localData", "list", "unit", "lastUpdated"], {}), weatherStore.initAutoBackup("weather", ["list", "unit"]);
    const getCurrentWeather = () => {
      const e = weatherStore.formateList[0],
        t = null == e ? void 0 : e.items[0];
      if (!t) return {};
      return {
        name: formatTemperature(t.tmpMax, weatherStore.unit, !0),
        bgColor: t._bgColor,
        bgImg: t._bgImg
      };
    };
    Object(mobx.c)(() => {
      weatherStore.list.some((e) => !e || !e.cid) && (config.j && alert("error"), Object(mobx.i)(() => {
        weatherStore.list = weatherStore.list.filter((e) => (null == e ? void 0 : e.name) && (null == e ? void 0 : e.cid) && (null == e ? void 0 : e.items));
      }));
    });
  },
  612: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return siteStore;
    });
    i(7);
    var mobx = i(2),
      s = i(403),
      a = i.n(s),
      syncStoreBase = i(309),
      settingStoreModule = i(430),
      utilsModule = i(24),
      config = i(0),
      builtinConfig = i(251),
      pluginStoreModule = i(431),
      weatherStoreModule = i(610),
      storage = i(13),
      __decorate = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      };
    class SiteStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.sites = [], this.secretGarden = null, this.editingId = null, this.currentPageIndex = 0, this.redirectVersion = "", this.updatedIconVersion = "", this.mergeSiteArray = (e, t, i) => {
          const n = (e) => {
              if ("object" == typeof e) {
                if (e.target === builtinConfig.p.target) {
                  return ["target", "uuid"].reduce((t, i) => t + e[i], "");
                }
                return Object.keys(e).filter((e) => "id" !== e && "updatetime" !== e).sort().reduce((t, i) => t + e[i], "");
              }
            },
            s = ((e) => {
              const t = Object.create(null),
                i = (e) => {
                  e.forEach((e) => {
                    var n;
                    if (Array.isArray(e)) i(e);else if (e && e.id) {
                      const s = e.id;
                      t[s] = e, (null === (n = e.children) || void 0 === n ? void 0 : n.length) > 0 && i(e.children);
                    }
                  });
                };
              return i(e), t;
            })(t),
            a = ((e) => {
              const t = Object.create(null),
                i = (e) => {
                  e.forEach((e) => {
                    var s;
                    if (Array.isArray(e)) i(e);else if ("object" == typeof e) if ((null === (s = e.children) || void 0 === s ? void 0 : s.length) > 0) i(e.children);else {
                      const i = n(e);
                      t[i] = !0;
                    }
                  });
                };
              return i(e), t;
            })(t);
          let o = !1;
          e.forEach((t, i) => {
            e[i] = t.filter((e) => {
              var t;
              const i = s[e.id],
                c = e.updatetime || 0;
              if ((null === (t = e.children) || void 0 === t ? void 0 : t.length) > 0) {
                if (i) {
                  return c > (i.updatetime || 0) && (o = !0, i.name = e.name), e.children.forEach((e) => {
                    if (s[e.id]) {
                      const t = s[e.id].updatetime || 0;
                      (e.updatetime || 0) > t && (o = !0, Object.assign(s[e.id], e));
                    } else o = !0, i.children.push(e);
                  }), !1;
                }
                return e.children = e.children.filter((e) => {
                  if (s[e.id]) {
                    const t = s[e.id].updatetime || 0;
                    return (e.updatetime || 0) > t && (o = !0, Object.assign(s[e.id], e)), !1;
                  }
                  return !0;
                }), 0 !== e.children.length && (1 === e.children.length && (Object.assign(e, e.children[0]), delete e.children), !0);
              }
              {
                if (!e.updatetime) return !1;
                const t = n(e);
                if (a[t]) return !1;
                if (i) {
                  return c > (i.updatetime || 0) && (o = !0, Object.assign(s[e.id], e)), !1;
                }
                return !0;
              }
            });
          });
          const c = [];
          if (e.forEach((e) => {
            e.forEach((e) => {
              c.push(e);
            });
          }), c.length > 0 && t.length > 0) {
            o = !0;
            let e = t.length - 1;
            c.forEach((n) => {
              t[e].length < i ? t[e].push(n) : (e += 1, t[e] = [n]);
            });
          }
          return {
            result: t,
            isLocalEffective: o
          };
        }, this.convertBackupEquals = (e) => {
          const {
            sites: t
          } = e;
          return (null == t ? void 0 : t.length) && t.forEach((e) => {
            (null == e ? void 0 : e.length) && e.forEach((e) => {
              (null == e ? void 0 : e.uuid) === builtinConfig.p.uuid ? (e.name = void 0, e.bgColor = void 0, e.bgImage = void 0) : (null == e ? void 0 : e.children) && e.children.forEach((e) => {
                (null == e ? void 0 : e.uuid) === builtinConfig.p.uuid && (e.name = void 0, e.bgColor = void 0, e.bgImage = void 0);
              });
            });
          }), e;
        }, this.reSortTimer = null, this.reSort = (e, t) => {
          clearTimeout(this.reSortTimer), this.reSortTimer = setTimeout(() => {
            const i = e * t,
              s = this.sites.reduce((e, t) => e.concat(t), []),
              a = Array(Math.ceil(s.length / i)).fill(null);
            Object(mobx.i)(() => {
              this.sites = a.map((e, t) => s.slice(t * i, (t + 1) * i));
            });
          }, 0);
        };
      }
      get uids() {
        const e = new Set();
        return (pluginStoreModule.pluginStore.pluginViews.includes("infinity://chatai") || pluginStoreModule.pluginStore.pluginViews.includes("infinity://settings") || pluginStoreModule.pluginStore.pluginViews.includes("profile")) && this.sites.forEach((t) => {
          t.filter((e) => e).forEach((t) => {
            t.children ? t.children.forEach((t) => {
              e.add(t.uuid + "#" + t.target);
            }) : e.add(t.uuid + "#" + t.target);
          });
        }), e;
      }
      changeCurrentPage(e) {
        this.currentPageIndex = e;
      }
      diffRemote(e) {
        const t = (e) => {
            if ((null == e ? void 0 : e.target) === builtinConfig.p.target) {
              const t = {
                name: void 0,
                bgColor: void 0,
                bgImage: void 0
              };
              return Object.assign(Object.assign({}, e), t);
            }
          },
          i = a()(e.sites || [], t),
          s = a()(Object(mobx.j)(this.sites), t);
        return !mobx.d.structural(i, s);
      }
      mergeRemote(e, t) {
        if (!e.sites) return;
        const __ipG = window.__IPS && window.__IPS.beforeMerge(this, e, t);
        const i = Object(weatherStoreModule.getCurrentWeather)();
        if (t) this.setWeatherIcon(e.sites, i), this.sites = e.sites;else {
          const {
              col: t,
              row: s
            } = settingStoreModule.b.setting.layout,
            a = t * s,
            {
              result: o
            } = this.mergeSiteArray(Object(mobx.j)(this.sites), e.sites, a);
          this.setWeatherIcon(o, i), this.sites = o;
        }
        window.__IPS && window.__IPS.afterMerge(this, __ipG);
        this.sites.length ? this.sites.length - 1 < this.currentPageIndex && document.querySelector("newtab-main").toPage(this.sites.length - 1) : this.currentPageIndex = 0;
      }
      clearEditSite() {
        this.editingId = null;
      }
      setEditSite(e) {
        this.editingId = e;
      }
      delSites(e = [], t = !0) {
        var i, n, s;
        const [a, o, c] = e;
        let r,
          l = null;
        return 2 === e.length ? r = this.sites[a].splice(o, 1) : 3 === e.length && (r = null === (n = null === (i = this.sites[a][o]) || void 0 === i ? void 0 : i.children) || void 0 === n ? void 0 : n.splice(c, 1)), t && this.finishingSites(e[0]), 2 === e.length && 0 === (null === (s = this.sites[a]) || void 0 === s ? void 0 : s.length) && (l = a), {
          data: r,
          clearPageIndex: l
        };
      }
      insertSite(e = [], t) {
        var i, n;
        const [s, a, o] = e;
        2 === e.length ? s !== this.sites.length || this.sites[s] ? this.sites[s].splice(a, 0, t) : this.sites.push([t]) : 3 === e.length && (null === (n = null === (i = this.sites[s][a]) || void 0 === i ? void 0 : i.children) || void 0 === n || n.splice(o, 0, t));
      }
      handelStatus(e, t, i, n, s) {
        const [a] = e;
        let [o] = t;
        if (null !== s && s < o && (o -= 1, document.querySelector("newtab-main")._toPrevPage(!0)), 3 === e.length && i.children.length < 2) {
          const e = this.findIndex(a, i.id);
          this.destroyFolder(e), o -= 1;
        }
        const c = null !== s ? Math.min(s, o) : o;
        return this.finishingSites(Math.max(c, 0)), this.findIndex(o, n.id);
      }
      findIndex(e, t) {
        const i = [];
        for (let n = Math.max(e || 0, 0); n < this.sites.length; n++) {
          const e = this.sites[n];
          i[0] = n;
          if (e.find((e, n) => e.id === t ? (i[1] = n, !0) : !!e.children && e.children.find((e, s) => e.id === t && (i[1] = n, i[2] = s, !0)))) return i;
        }
      }
      findIcon(e, t) {
        let i = {};
        for (let n = Math.max(e || 0, 0); n < this.sites.length; n++) {
          if (this.sites[n].some((e) => e.id === t ? (i = e, !0) : !!e.children && e.children.some((e) => e.id === t && (i = e, !0)))) return i;
        }
        return i;
      }
      destroyFolder(e) {
        const [t, i] = e,
          n = this.sites[t][i].children;
        if (window.__IPS && window.__IPS.isGarden(this.sites[t][i])) return;
        0 === n.length ? this.sites[t].splice(i, 1) : (this.sites[t][i] = n.shift(), n.length > 0 && this.sites[t].push(...n));
      }
      manualDestroyFolder(e) {
        const [t, i] = e,
          n = this.sites[t][i].children;
        this.sites[t].splice(i, 1);
        const {
            col: s,
            row: a
          } = settingStoreModule.b.setting.layout,
          o = s * a - this.sites[t].length;
        if (o >= n.length) this.sites[t].push(...n);else {
          const e = n.splice(0, o);
          this.sites[t].push(...e);
          const i = this.sites.length - 1;
          this.sites[i].push(...n), this.finishingSites(i);
        }
      }
      finishingSites(e = 0) {
        const {
            col: t,
            row: i
          } = settingStoreModule.b.setting.layout,
          n = t * i,
          s = (e) => {
            if (this.sites.length <= e) return;
            const t = this.sites[e].length;
            if (t > n) {
              const i = e + 1,
                a = this.sites[e].splice(n, t - n);
              this.sites.length > i ? this.sites[i].unshift(...a) : this.sites.push(a), s(i);
            } else 0 === t ? (e && e === this.sites.length - 1 && document.querySelector("newtab-main").toPage(e - 1), this.sites.splice(e, 1), s(e)) : s(e + 1);
          };
        s(e);
        for (let e = 0; e < this.sites.length;) {
          const t = this.sites[e];
          t && t.length || (this.sites.splice(e, 1), e -= 1), e += 1;
        }
      }
      addSite(e, t = 0) {
        if (this.sites.length > t) {
          const {
              col: i,
              row: n
            } = settingStoreModule.b.setting.layout,
            s = i * n;
          return this.sites[t].length < s ? (this.sites[t].push(e), t) : this.addSite(e, t + 1);
        }
        return this.sites[t] = [e], t;
      }
      isIcon(e, t) {
        return !this.findIcon(e, t).children;
      }
      changeFolderName(e, t) {
        const [i, n] = e;
        this.sites[i][n].name = t, this.sites[i][n].updatetime = Date.now();
      }
      setWeatherIcon(e, t) {
        e.forEach((e) => {
          e && e.forEach((e) => {
            e.target === builtinConfig.p.target && (e.name = t.name || builtinConfig.p.name, e.bgColor = t.bgColor || builtinConfig.p.bgColor, e.bgImage = t.bgImg || builtinConfig.p.bgImage), e.children && e.children.forEach((e) => {
              e.target === builtinConfig.p.target && (e.name = t.name || builtinConfig.p.name, e.bgColor = t.bgColor || builtinConfig.p.bgColor, e.bgImage = t.bgImg || builtinConfig.p.bgImage);
            });
          });
        });
      }
      async submitSite(e) {
        const __ipF = window.__IPS ? window.__IPS.takeFolder(e) : void 0;
        if ("color" === e.bgType ? delete e.bgImage : "image" === e.bgType && (delete e.bgFont, delete e.bgText, delete e.bgColorImage, "transparent" === e.bgColor && (e.bgColor = void 0)), e.updatetime = await utilsModule.a.getTimestamp(), this.editingId) {
          const t = document.querySelector("newtab-main").iconSearchShow,
            i = this.findIcon(t ? 0 : this.currentPageIndex, this.editingId);
          let s = {};
          Object(mobx.i)(() => {
            if (s = Object.assign(i, e), s.target === builtinConfig.p.target) {
              const e = Object(weatherStoreModule.getCurrentWeather)();
              this.setWeatherIcon(siteStore.sites, e);
            }
          });
          window.__IPS && window.__IPS.afterEdit(this, this.editingId, __ipF);
        } else {
          const t = Object.assign({
              uuid: utilsModule.a.randomId("site-"),
              id: utilsModule.a.randomId("siteId-"),
              type: "web"
            }, e),
            i = window.__IPS && __ipF ? window.__IPS.addToFolder(this, t, __ipF, this.currentPageIndex) : siteStore.addSite(t, this.currentPageIndex);
          if (t.target === builtinConfig.p.target) {
            const e = Object(weatherStoreModule.getCurrentWeather)();
            this.setWeatherIcon(siteStore.sites, e);
          }
          document.querySelector("newtab-main").toPage(i);
        }
        return null;
      }
      setRedirectVersion(e) {
        this.redirectVersion = e;
      }
      updateIconData() {
        if (!config.j && "11.0.39" === this.updatedIconVersion) return;
        const e = {
          [builtinConfig.g]: {
            oldTarget: builtinConfig.f,
            newTarget: builtinConfig.e
          },
          [builtinConfig.d]: {
            oldTarget: builtinConfig.c,
            newTarget: builtinConfig.b
          }
        };
        this.sites.forEach((t) => {
          t.forEach((t) => {
            var i;
            (null === (i = t.children) || void 0 === i ? void 0 : i.length) ? t.children.forEach((t) => {
              e[t.uuid] && t.target === e[t.uuid].oldTarget && (t.target = e[t.uuid].newTarget);
            }) : e[t.uuid] && t.target === e[t.uuid].oldTarget && (t.target = e[t.uuid].newTarget);
          });
        }), this.sites = [...this.sites], this.updatedIconVersion = "11.0.39";
      }
    }
    __decorate([mobx.g], SiteStore.prototype, "sites", void 0), __decorate([mobx.g], SiteStore.prototype, "secretGarden", void 0), __decorate([mobx.g], SiteStore.prototype, "editingId", void 0), __decorate([mobx.g], SiteStore.prototype, "currentPageIndex", void 0), __decorate([mobx.g], SiteStore.prototype, "redirectVersion", void 0), __decorate([mobx.g], SiteStore.prototype, "updatedIconVersion", void 0), __decorate([mobx.e], SiteStore.prototype, "uids", null), __decorate([mobx.b], SiteStore.prototype, "changeCurrentPage", null), __decorate([mobx.b], SiteStore.prototype, "mergeRemote", null), __decorate([mobx.b], SiteStore.prototype, "clearEditSite", null), __decorate([mobx.b], SiteStore.prototype, "setEditSite", null), __decorate([mobx.b], SiteStore.prototype, "delSites", null), __decorate([mobx.b], SiteStore.prototype, "insertSite", null), __decorate([mobx.b], SiteStore.prototype, "destroyFolder", null), __decorate([mobx.b], SiteStore.prototype, "manualDestroyFolder", null), __decorate([mobx.b], SiteStore.prototype, "finishingSites", null), __decorate([mobx.b], SiteStore.prototype, "reSort", void 0), __decorate([mobx.b], SiteStore.prototype, "addSite", null), __decorate([mobx.b], SiteStore.prototype, "changeFolderName", null), __decorate([mobx.b], SiteStore.prototype, "setWeatherIcon", null), __decorate([mobx.b], SiteStore.prototype, "submitSite", null), __decorate([mobx.b], SiteStore.prototype, "setRedirectVersion", null), __decorate([mobx.b], SiteStore.prototype, "updateIconData", null);
    const siteStore = new SiteStore();
    siteStore.initSyncStore(storage.i, ["sites", "secretGarden", "redirectVersion", "updatedIconVersion"], {
      sites: Object(builtinConfig.m)(config.C.lang)
    }), siteStore.initAutoBackup("site", ["sites", "secretGarden"]), window.__IPS && window.__IPS.attach({
      siteStore: siteStore,
      settingStore: settingStoreModule.b,
      mobx: mobx,
      assetBase: "http://127.0.0.1:17841"
    }), Object(mobx.h)(() => [settingStoreModule.b.setting.layout.col, settingStoreModule.b.setting.layout.row].join(","), () => {
      siteStore.firstSync && setTimeout(() => {
        Object(settingStoreModule.a)(!1);
      }, 0);
    }, {
      delay: 0
    });
    const cleanupEmptySites = () => {
      requestIdleCallback(() => {
        siteStore.firstSync ? (siteStore.sites.forEach((e, t) => {
          e && 0 !== e.length || Object(mobx.i)(() => {
            siteStore.sites.splice(t, 1);
          });
        }), siteStore.sites.forEach((e, t) => {
          e.forEach((e, i) => {
            e || Object(mobx.i)(() => {
              siteStore.sites[t].splice(i, 1);
            });
          });
        })) : cleanupEmptySites();
      });
    };
    setTimeout(() => {
      cleanupEmptySites();
    }, 60), Object(mobx.c)(() => {
      if (weatherStoreModule.weatherStore.firstSync) {
        const e = Object(weatherStoreModule.getCurrentWeather)();
        siteStore.setWeatherIcon(siteStore.sites, e);
      }
    }, {
      delay: 20
    }), Object(mobx.c)(() => {
      siteStore.firstSync && requestIdleCallback(() => {
        siteStore.updateIconData();
      });
    }, {
      delay: 20
    }), settingStoreModule.b.changeLayout(siteStore.reSort);
  },
  613: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return searchStore;
    });
    i(7);
    var mobx = i(2),
      syncStoreBase = i(309),
      searchConfig = i(251),
      utilsModule = i(24),
      apiModule = i(22),
      config = i(0),
      userStoreModule = i(429),
      storage = i(13),
      __decorate = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      };
    class SearchStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.list = [], this.defaultSearch = searchConfig.j, this.listHash = "", this.version = "", this.lang = "", this.ignoreSuggest = !1, this.searchEngine = {
          custom: [],
          addList: [],
          current: Object(searchConfig.l)(),
          all: []
        }, this.convertBackupEquals = (e) => {
          var t, i;
          let n = null === (t = null == e ? void 0 : e.searchEngine) || void 0 === t ? void 0 : t.all,
            s = null === (i = null == e ? void 0 : e.searchEngine) || void 0 === i ? void 0 : i.current;
          if (n && (n = e.searchEngine.all.map((e) => e.uuid)), s && (s = e.searchEngine.current.uuid), n || s) {
            const t = Object.assign(Object.assign({}, e.searchEngine), {
              all: n,
              current: s
            });
            return Object.assign(Object.assign({}, e), {
              searchEngine: t
            });
          }
          return e;
        }, this.mergeAddArray = (e = [], t = []) => {
          const i = "uuid";
          if (!e || 0 === e.length) return {
            result: t || [],
            isLocalEffective: !1
          };
          const n = t.filter((e) => !!e),
            s = (e) => {
              if ("object" == typeof e) {
                return Object.keys(e).filter((e) => "uuid" !== e && "updatetime" !== e).sort().reduce((t, i) => t + e[i], "");
              }
            },
            a = ((e) => {
              const t = Object.create(null);
              return e.forEach((e) => {
                const i = s(e);
                t[i] = !0;
              }), t;
            })(t),
            o = Object.create(null);
          t.forEach((e, t) => {
            if (e[i]) {
              const n = e[i];
              o[n] = t;
            }
          });
          let c = !1;
          return e.filter((e) => 0 !== e.updatetime).forEach((e) => {
            const t = s(e);
            if (a[t]) return;
            const r = e[i],
              l = o[r];
            if (void 0 !== l) {
              (n[l].updatetime || 0) < (e.updatetime || 0) && (n[l] = e, c = !0);
            } else c = !0, n.push(e);
          }), {
            result: n.filter((e) => !!e),
            isLocalEffective: c
          };
        };
      }
      get allItems() {
        return [this.defaultSearch, ...this.searchEngine.all];
      }
      get baiduSearch() {
        const e = this.list.find((e) => e.uuid === searchConfig.a.uuid);
        return e ? e.types[0].url : "";
      }
      get isCurrentInfinity() {
        return this.searchEngine.current.uuid === searchConfig.j.uuid;
      }
      diffRemote(e) {
        var t, i;
        const n = e.searchEngine || {};
        if (JSON.stringify(n.addList || {}) !== JSON.stringify(this.searchEngine.addList)) return !0;
        if (JSON.stringify(n.custom || {}) !== JSON.stringify(this.searchEngine.custom)) return !0;
        if ((null === (t = n.current) || void 0 === t ? void 0 : t.uuid) !== this.searchEngine.current.uuid) return !0;
        if ((null === (i = n.all) || void 0 === i ? void 0 : i.length) !== this.searchEngine.all.length) return !0;
        return this.searchEngine.all.some((e, t) => {
          var i, s;
          return (null === (s = null === (i = n.all) || void 0 === i ? void 0 : i[t]) || void 0 === s ? void 0 : s.uuid) !== e.uuid;
        });
      }
      mergeRemote(e, t) {
        if (e.searchEngine) if (t) this.searchEngine = this.transformSearchI18n(e.searchEngine);else {
          const t = this.searchEngine.custom,
            i = e.searchEngine.custom,
            {
              result: n
            } = utilsModule.a.mergeArray(t, i, "uuid"),
            s = this.searchEngine.addList,
            a = e.searchEngine.addList,
            {
              result: c
            } = this.mergeAddArray(s, a),
            r = this.searchEngine.all,
            l = e.searchEngine.all,
            {
              result: d
            } = utilsModule.a.mergeArray(r, l, "uuid");
          this.searchEngine = this.transformSearchI18n({
            custom: n,
            addList: c,
            current: e.searchEngine.current,
            all: d
          });
        }
      }
      transformSearchI18n(e) {
        const t = Object.create(null);
        this.list.forEach((e) => {
          t[e.uuid] = e;
        });
        const i = (e) => t[e.uuid] ? Object.assign(Object.assign({}, e), t[e.uuid]) : e;
        return {
          custom: e.custom,
          addList: e.addList,
          current: i(e.current),
          all: e.all.map((e) => i(e))
        };
      }
      setActive(e) {
        this.searchEngine.current = this.allItems[e];
      }
      closeSuggestTips() {
        this.ignoreSuggest = !0;
      }
      delShortcut(e) {
        const t = this.searchEngine.all.findIndex((t) => t.uuid === e);
        t > -1 && this.searchEngine.all.splice(t, 1);
      }
      updateShortcut(e) {
        if (e) {
          this.searchEngine.all.some((t, i) => t.uuid === e.uuid && (this.searchEngine.all[i] = e, !0)) || this.searchEngine.all.push(e);
          const t = this.searchEngine.current.uuid;
          e.uuid === t && (this.searchEngine.current = e);
        }
      }
      createEngine(e, t = null) {
        if (null === t) {
          const t = utilsModule.a.randomId("custom-search-"),
            i = Object.assign(Object.assign({}, e), {
              uuid: t
            });
          return this.searchEngine.custom.push(i), i;
        }
        return this.searchEngine.custom[t] = Object.assign(Object.assign({}, this.searchEngine.custom[t]), e), this.searchEngine.custom[t];
      }
      delEngine(e) {
        const {
          uuid: t
        } = this.searchEngine.custom[e];
        return t !== this.searchEngine.current.uuid && (this.delShortcut(t), this.searchEngine.custom.splice(e, 1), !0);
      }
      createEngineAdd(e, t = null) {
        if (null === t) {
          const t = utilsModule.a.randomId("add-search-"),
            i = Object.assign(Object.assign({}, e), {
              uuid: t
            });
          return this.searchEngine.addList.push(Object.assign(Object.assign({}, e), {
            uuid: t
          })), i;
        }
        return this.searchEngine.addList[t] = Object.assign(Object.assign({}, this.searchEngine.addList[t]), e), this.searchEngine.addList[t];
      }
      delEngineAdd(e) {
        return this.searchEngine.addList.splice(e, 1), !0;
      }
      transformSearchList(e) {
        const t = {};
        return e.forEach((e) => {
          e.searchParams && (t[e.uuid] = e.searchParams);
        }), this.list.map((e) => {
          if (t[e.uuid]) {
            const i = e.types[0].url,
              n = t[e.uuid];
            let s = i;
            try {
              const e = new URL(i),
                [t, a] = [...e.searchParams].pop() || [""];
              "" === a && e.searchParams.delete(t), Object.keys(n).forEach((t) => {
                null === n[t] ? e.searchParams.delete(t) : e.searchParams.set(t, n[t]);
              }), "" === a && e.searchParams.append(t, a), s = e.toString();
            } catch (e) {}
            return Object.assign(Object.assign({}, e), {
              types: e.types.map((e, t) => 0 === t ? Object.assign(Object.assign({}, e), {
                url: s
              }) : e)
            });
          }
          return e;
        });
      }
      async getEnginesList() {
        let e = this.version;
        this.lang !== config.C.lang && (e = "");
        const {
          data: t,
          error: i
        } = await apiModule.c.getEnginesList(e);
        if (!i && (Object(mobx.i)(() => {
          var e;
          this.version = null === (e = t.meta) || void 0 === e ? void 0 : e.version, this.lang = config.C.lang;
        }), t.hash !== this.listHash)) {
          const e = this.transformSearchList(t.list);
          if (userStoreModule.userStore.isLogin) this.updateEngines({
            list: e,
            listHash: t.hash
          });else {
            this.stopAutoBackupReaction();
            try {
              this.updateEngines({
                list: e,
                listHash: t.hash
              });
            } catch (i) {}
            this.restartAutoBackupReaction();
          }
        }
      }
      updateEngines({
        list: e,
        listHash: t
      }) {
        this.list = e, this.listHash = t;
        const i = {};
        e.forEach((e) => {
          i[e.uuid] = e;
        });
        const n = this.searchEngine.current.uuid;
        i[n] && (this.searchEngine.current = i[n]);
        const s = this.defaultSearch.uuid;
        i[s] && (this.defaultSearch = i[s]);
        const a = [];
        this.searchEngine.all.forEach((e) => {
          const t = e.uuid;
          i[t] ? 0 === e.updatetime ? a.push(Object.assign(Object.assign({}, i[t]), {
            updatetime: 0
          })) : a.push(Object.assign({}, i[t])) : a.push(e);
        }), this.searchEngine.all = a;
      }
      sortShortcut(e, t) {
        if (e === t) return;
        const i = [...this.searchEngine.all],
          n = i.findIndex((t) => t.uuid === e);
        if (-1 !== n) {
          if ("all" === t) {
            const [e] = i.splice(n, 1);
            i.push(e);
          } else {
            const e = i.findIndex((e) => e.uuid === t);
            if (-1 === e) return;
            const [s] = i.splice(n, 1);
            i.splice(e, 0, s);
          }
          this.searchEngine.all = i;
        }
      }
    }
    __decorate([mobx.g], SearchStore.prototype, "list", void 0), __decorate([mobx.g], SearchStore.prototype, "defaultSearch", void 0), __decorate([mobx.g], SearchStore.prototype, "listHash", void 0), __decorate([mobx.g], SearchStore.prototype, "version", void 0), __decorate([mobx.g], SearchStore.prototype, "lang", void 0), __decorate([mobx.g], SearchStore.prototype, "ignoreSuggest", void 0), __decorate([mobx.g], SearchStore.prototype, "searchEngine", void 0), __decorate([mobx.e], SearchStore.prototype, "allItems", null), __decorate([mobx.e], SearchStore.prototype, "baiduSearch", null), __decorate([mobx.e], SearchStore.prototype, "isCurrentInfinity", null), __decorate([mobx.b], SearchStore.prototype, "mergeRemote", null), __decorate([mobx.b], SearchStore.prototype, "setActive", null), __decorate([mobx.b], SearchStore.prototype, "closeSuggestTips", null), __decorate([mobx.b], SearchStore.prototype, "delShortcut", null), __decorate([mobx.b], SearchStore.prototype, "updateShortcut", null), __decorate([mobx.b], SearchStore.prototype, "createEngine", null), __decorate([mobx.b], SearchStore.prototype, "delEngine", null), __decorate([mobx.b], SearchStore.prototype, "createEngineAdd", null), __decorate([mobx.b], SearchStore.prototype, "delEngineAdd", null), __decorate([mobx.b], SearchStore.prototype, "getEnginesList", null), __decorate([mobx.b], SearchStore.prototype, "updateEngines", null), __decorate([mobx.b], SearchStore.prototype, "sortShortcut", null);
    const searchStore = new SearchStore();
    searchStore.initSyncStore(storage.g, ["searchEngine", "list", "listHash", "ignoreSuggest", "version", "lang"], {
      list: searchConfig.n,
      searchEngine: {
        custom: [],
        addList: [],
        current: Object(searchConfig.l)(),
        all: Object(searchConfig.k)()
      }
    }), searchStore.initAutoBackup("searcher", ["searchEngine"]), Object(mobx.c)(() => {
      searchStore.firstSync && searchStore.getEnginesList();
    });
  },
  614: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return noteStore;
    });
    i(7);
    var mobx = i(2),
      s = i(403),
      a = i.n(s),
      syncStoreBase = i(309),
      apiModule = i(22),
      utilsModule = i(24),
      storage = i(13),
      __decorate = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      };
    const defaultNoteList = [{
      title: "",
      content: "",
      time: +new Date(),
      id: "note-default-1ehj4oc7ubn8bgu9zb2spjip0vj",
      updatetime: 0,
      fontSize: 14
    }];
    class NoteStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.linkModal = !1, this.list = defaultNoteList, this.checkedId = this.list[0].id, this.boldActive = !1;
      }
      toogleLinkModal() {
        this.linkModal = !this.linkModal;
      }
      setBoldActive(e) {
        this.boldActive = e;
      }
      get isEmpty() {
        return 0 === this.list.length;
      }
      get checkedNote() {
        return this.checkedId ? this.list.filter((e) => e.id === this.checkedId)[0] : this.list[0];
      }
      get noteList() {
        const e = [],
          t = [];
        return this.list.forEach((i) => {
          i.sticky ? e.push(i) : t.push(i);
        }), e.concat(t);
      }
      diffRemote(e) {
        const t = (e) => {
            if (null == e ? void 0 : e.updatetime) {
              const t = {
                updatetime: void 0
              };
              return Object.assign(Object.assign({}, e), t);
            }
          },
          i = a()(e.list || [], t),
          s = a()(Object(mobx.j)(this.list), t);
        return !mobx.d.structural(i, s);
      }
      mergeRemote(e, t) {
        if (e.list) if (t) this.list = e.list, this.checkedId = e.checkedId;else {
          const t = this.list,
            i = e.list;
          this.checkedId = e.checkedId;
          const {
            result: n
          } = utilsModule.a.mergeArray(t, i);
          this.list = n;
        }
      }
      async add({
        title: e = "",
        content: t = ""
      }) {
        const i = utilsModule.a.randomId("note-"),
          s = await utilsModule.a.getTimestamp(),
          a = {
            title: e,
            content: t,
            time: +new Date(),
            id: i,
            updatetime: s,
            fontSize: 14
          };
        Object(mobx.i)(() => {
          this.list = [a, ...this.list], this.checkedId = i;
        });
      }
      delete(e) {
        this.list = this.list.filter((t) => t.id !== e), e !== this.checkedId || this.isEmpty || (this.checkedId = this.list[0].id);
      }
      setTop(e) {
        const t = this.list.findIndex((t) => t.id === e);
        if (-1 !== t) {
          const [e] = this.list.splice(t, 1);
          e.sticky = !0, e.updatetime = Math.max(Date.now(), (Number(e.updatetime) || 0) + 1), this.list.unshift(e);
        }
      }
      cancelSetTop(e) {
        const t = this.list.findIndex((t) => t.id === e);
        if (-1 !== t) {
          const [e] = this.list.splice(t, 1);
          e.sticky = !1, e.updatetime = Math.max(Date.now(), (Number(e.updatetime) || 0) + 1), this.list.unshift(e);
        }
      }
      updateId(e) {
        window.__IPS && window.__IPS.beforeNoteSwitch && window.__IPS.beforeNoteSwitch(this, e), this.checkedId = e;
      }
      async updateNote(e) {
        e && "string" == typeof e.content && window.__IPS && window.__IPS.sanitizeNoteContent && (e = Object.assign({}, e, {
          content: window.__IPS.sanitizeNoteContent(e.content)
        }));
        const t = await utilsModule.a.getTimestamp();
        Object(mobx.i)(() => {
          var i;
          (null === (i = this.list) || void 0 === i ? void 0 : i.length) && (this.list = this.list.map((i) => i.id === e.id ? Object.assign(Object.assign(Object.assign({}, i), e), {
            updatetime: t
          }) : Object.assign({}, i)));
        });
      }
      async upload(e, t) {
        var i, n;
        const {
          data: s,
          error: a
        } = await apiModule.e.uploadFile(e, t + ".png", "infinity-notes-img");
        if (a) {
          return {
            error: (null === (n = null === (i = a.response) || void 0 === i ? void 0 : i.data) || void 0 === n ? void 0 : n.error) ? a.response.data.error : a.message,
            data: ""
          };
        }
        return {
          data: s,
          error: ""
        };
      }
    }
    __decorate([mobx.g], NoteStore.prototype, "linkModal", void 0), __decorate([mobx.b], NoteStore.prototype, "toogleLinkModal", null), __decorate([mobx.g], NoteStore.prototype, "list", void 0), __decorate([mobx.g], NoteStore.prototype, "checkedId", void 0), __decorate([mobx.g], NoteStore.prototype, "boldActive", void 0), __decorate([mobx.b], NoteStore.prototype, "setBoldActive", null), __decorate([mobx.e], NoteStore.prototype, "isEmpty", null), __decorate([mobx.e], NoteStore.prototype, "checkedNote", null), __decorate([mobx.e], NoteStore.prototype, "noteList", null), __decorate([mobx.b], NoteStore.prototype, "mergeRemote", null), __decorate([mobx.b], NoteStore.prototype, "add", null), __decorate([mobx.b], NoteStore.prototype, "delete", null), __decorate([mobx.b], NoteStore.prototype, "setTop", null), __decorate([mobx.b], NoteStore.prototype, "cancelSetTop", null), __decorate([mobx.b], NoteStore.prototype, "updateId", null), __decorate([mobx.b], NoteStore.prototype, "updateNote", null), __decorate([mobx.b], NoteStore.prototype, "upload", null);
    const noteStore = new NoteStore();
    noteStore.convertBackupEquals = function (__v) {
      return __v && "object" == typeof __v ? {
        list: __v.list
      } : __v;
    }, noteStore.initSyncStore(storage.d, ["list", "checkedId"], {}), noteStore.initAutoBackup("note", ["list", "checkedId"]);
  },
  624: function (e, t, i) {
    "use strict";

    i.d(t, "a", function () {
      return nextWallpaperStore;
    });
    var storage = i(13),
      mobx = i(2),
      syncStoreBase = i(309),
      __decorate = function (e, t, i, n) {
        var s,
          a = arguments.length,
          o = a < 3 ? t : null === n ? n = Object.getOwnPropertyDescriptor(t, i) : n;
        if ("object" == typeof Reflect && "function" == typeof Reflect.decorate) o = Reflect.decorate(e, t, i, n);else for (var c = e.length - 1; c >= 0; c--) (s = e[c]) && (o = (a < 3 ? s(o) : a > 3 ? s(t, i, o) : s(t, i)) || o);
        return a > 3 && o && Object.defineProperty(t, i, o), o;
      };
    class NextWallpaperStore extends syncStoreBase.a {
      constructor() {
        super(...arguments), this.onlyOneItem = !1, this.ready = !1;
      }
      initStore() {
        return this.initSyncStore(storage.m, ["onlyOneItem", "ready", "nextId", "nextRawURL", "nextURL", "nextItem"]);
      }
      setOnlyOneItem(e) {
        this.onlyOneItem = e;
      }
      setReady(e) {
        this.ready = e;
      }
      setNextId(e) {
        this.nextId = e;
      }
      setNextRawURL(e) {
        this.nextRawURL = e;
      }
      setNextURL(e) {
        this.nextURL = e;
      }
      setNextItem(e) {
        this.nextItem = e;
      }
      clearNextData() {
        this.nextURL = void 0, this.nextRawURL = void 0, this.nextId = void 0, this.nextItem = null;
      }
    }
    __decorate([mobx.g], NextWallpaperStore.prototype, "onlyOneItem", void 0), __decorate([mobx.g], NextWallpaperStore.prototype, "ready", void 0), __decorate([mobx.g], NextWallpaperStore.prototype, "nextId", void 0), __decorate([mobx.g], NextWallpaperStore.prototype, "nextRawURL", void 0), __decorate([mobx.g], NextWallpaperStore.prototype, "nextURL", void 0), __decorate([mobx.g], NextWallpaperStore.prototype, "nextItem", void 0), __decorate([mobx.b], NextWallpaperStore.prototype, "setOnlyOneItem", null), __decorate([mobx.b], NextWallpaperStore.prototype, "setReady", null), __decorate([mobx.b], NextWallpaperStore.prototype, "setNextId", null), __decorate([mobx.b], NextWallpaperStore.prototype, "setNextRawURL", null), __decorate([mobx.b], NextWallpaperStore.prototype, "setNextURL", null), __decorate([mobx.b], NextWallpaperStore.prototype, "setNextItem", null), __decorate([mobx.b], NextWallpaperStore.prototype, "clearNextData", null);
    const nextWallpaperStore = new NextWallpaperStore();
  }
}]);