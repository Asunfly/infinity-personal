(window.webpackJsonp=window.webpackJsonp||[]).push([[28,10],{304:function(t,e,i){"use strict";i.r(e),i.d(e,"slave",(function(){return r}));i(9);var s=i(10),n=i.n(s);class a{constructor(){this._events=new Map}listenTask(t,e){if("function"!=typeof e)return;this._events.has(t)||this._events.set(t,new Set);this._events.get(t).add(e)}execTask(t,e,...i){if(this._events.has(t)){const s=this._events.get(t);for(const t of s)t(e,...i)}}}var o=i(123);const r=new class{constructor(){if(this.channel=null,this.initResolve=[],this.initReject=[],this.messageScheduler=new a,this.initChannel=()=>{"serviceworker"===o.b?this.initServiceworker():"background"===o.b&&this.initBackground()},this.awaitChannel=()=>new n.a(async(t,e)=>{"serviceworker"===o.b?this.channel?(await this.channel.active,await this.channel.controlling,t(null)):(this.initResolve.push(t),this.initReject.push(e)):"background"===o.b&&t(null)}),this.initServiceworker=()=>{const __sid=("object"==typeof window?(window.__INF_TAB_ID||(window.__INF_TAB_ID=Math.random().toString(36).slice(2)+Date.now().toString(36))):Math.random().toString(36).slice(2));this._bcId=__sid;if("function"==typeof BroadcastChannel){try{const __bc=new BroadcastChannel("infinity-tabs-sync");__bc.onmessage=__ev=>{const __d=__ev&&__ev.data;if(!__d||"string"!=typeof __d.type||(__d.sender&&__d.sender===__sid))return;this.messageScheduler.execTask(__d.type,__d.payload)};this._bc=__bc}catch(__e){}}const __done=Promise.resolve();this.channel={active:__done,controlling:__done,postTask:__m=>{if(__m&&"slave:bordcast-message"===__m.type&&__m.payload&&__m.payload.data&&this._bc){try{this._bc.postMessage({type:__m.payload.data.type,payload:__m.payload.data.payload,sender:__sid})}catch(__e){}}return Promise.resolve(null)}};const __res=this.initResolve.splice(0);this.initReject.length=0;__res.forEach(__fn=>{__fn()})},this.initBackground=()=>{this.channel={postTask:t=>new n.a((e,i)=>{chrome.runtime.sendMessage(t,t=>{chrome.runtime.lastError&&i(chrome.runtime.lastError),e(t)})})},chrome.runtime.onMessage.addListener(({type:t,payload:e,ignoreId:i})=>{"master:bordcast-message"===t?chrome.tabs.getCurrent(t=>{t&&i!==t.id&&this.messageScheduler.execTask(e.type,e.payload)}):"slave:bordcast-message"===t&&this.messageScheduler.execTask(e.data.type,e.data.payload)})},o.a)throw new Error("it's not page");this.initChannel()}postTask(t,e,i){return new n.a(async(s,n)=>{let a=!1;await this.awaitChannel();const r=Object.assign(Object.assign(Object.assign({},o.d),{taskId:Object(o.c)()}),i);r.timeout&&setTimeout(()=>{a||s({error:"timeout"})},r.timeout);try{const i=await this.channel.postTask({type:t,payload:Object.assign({data:e},r)});a=!0,s(i)}catch(t){s({error:t})}})}listenMessage(t,e){this.messageScheduler.listenTask(t,e)}sendMessage(t,e=""){if(this._bc){try{this._bc.postMessage({type:t,payload:e,sender:this._bcId});return}catch(__e){}}this.postTask("slave:bordcast-message",{type:t,payload:e})}}},784:function(t,e,i){"use strict";i.r(e),i.d(e,"Imodal",(function(){return c}));i(9);var s=i(427),n=i(450),a=(i(453),i(304)),o=i(0),r=function(t,e,i,s){var n,a=arguments.length,o=a<3?e:null===s?s=Object.getOwnPropertyDescriptor(e,i):s;if("object"==typeof Reflect&&"function"==typeof Reflect.decorate)o=Reflect.decorate(t,e,i,s);else for(var r=t.length-1;r>=0;r--)(n=t[r])&&(o=(a<3?n(o):a>3?n(e,i,o):n(e,i))||o);return a>3&&o&&Object.defineProperty(e,i,o),o};let c=class extends s.a{constructor(){super(...arguments),this.step="loading"}showError(){this.step="error"}async reUpdate(){a.slave.sendMessage("tabs-reload"),setTimeout(()=>{location.reload()},0)}async showRepair(){if(this.step=null,document.querySelector("i-updating").classList.add("hide"),localStorage.setItem("user-checkout-repair",o.z),localStorage.getItem("updating-manual"))return;const{pluginStore:t}=await Promise.all([i.e(1),i.e(31)]).then(i.bind(null,438));t.showRepair()}render(){return"loading"===this.step?s.e`
        <div class="step-loading">
          <img
            src="/cdn/icon/assets/updating.png?imageView2/2/w/490/format/webp/interlace/1"
            alt=""
          />
          <p>${i18n("bg_updating")}</p>
        </div>
      `:"error"===this.step?s.e`
        <div class="step-error">
          <infinito-modal style="--modal-padding:0;" .open=${!0} .closeable="${!1}">
            <div slot="body">
              <div class="content">
                <div class="tips">
                  <span> ${i18n("update_error_desc1")} </span>
                  <span>
                    ${Object(n.a)(i18n("update_error_desc2",'<img style="width:18px;height:18px;vertical-align: middle;" src="/cdn/icon/assets/btn-setting.png" alt="">'))}
                  </span>
                </div>
                <div class="btns">
                  <infinito-button @click="${this.reUpdate}" primary>${i18n("re_update")}</infinito-button>
                  <infinito-button @click="${this.showRepair}">${i18n("do_later")}</infinito-button>
                </div>
              </div>
            </div>
          </infinito-modal>
        </div>
      `:void 0}};c.styles=s.b`
    .step-loading,
    .step-error {
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
    }
    .step-loading {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      background: #2b2b2c;
      z-index: 11111111;
    }

    .step-loading img {
      width: 245px;
      margin-bottom: 34px;
    }
    .step-loading p {
      height: 20px;
      font-size: 14px;
      font-weight: 400;
      color: #ffffff;
      line-height: 20px;
    }
    .step-error infinito-modal {
      --modal-top: 50vh;
    }
    .step-error .content {
      width: 478px;
      box-sizing: border-box;
      padding: 28px 48px 30px;
    }
    .step-error .tips {
      font-size: 13px;
      font-weight: 400;
      color: #b3b3b3;
      line-height: 20px;
    }
    .tips span {
      display: block;
    }
    .step-error .btns {
      margin-top: 24px;
      display: flex;
      justify-content: center;
    }
    infinito-button {
      min-width: 128px;
      height: 42px;
    }
    .step-error infinito-button:first-child {
      margin-right: 18px;
    }
  `,r([Object(s.g)({type:String})],c.prototype,"step",void 0),c=r([Object(s.c)("i-updating")],c)}}]);