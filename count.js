// legendcog.com の数え上げ（公式サイト・各作品の紹介ページ・ゲーム）。数は /counter.html（パスワードが要る）で見る。
// ページごとの回数だけを残す（SIDERA VEIL のサーバーの sitestats.py）。IP アドレスや端末の情報は保存しない。
// 運営の端末は ?nocount=1 を一度開くと数えない（?nocount=0 で戻す）。手元での確かめ（legendcog.com の外）も数えない。
(function () {
  'use strict';
  var me = document.currentScript;
  if (!me || !/(^|\.)legendcog\.com$/.test(location.hostname)) return;
  var page = me.getAttribute('data-page'), kind = me.getAttribute('data-kind') || 'view';
  var API = 'https://sideraveil.onrender.com/api/site/hit';
  var store = function (k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } };
  var m = /[?&]nocount=([01])/.exec(location.search);
  if (m) store('lc-nocount', m[1] === '1' ? '1' : null);
  if (store('lc-nocount') === '1') return;
  var day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);   // 日本時間の日付
  var key = 'lc-count-' + page + '-' + kind;
  var first = store(key) !== day;
  store(key, day);
  var body = JSON.stringify({ page: page, kind: kind, first: first });
  try {
    if (navigator.sendBeacon && navigator.sendBeacon(API, new Blob([body], { type: 'text/plain' }))) return;
  } catch (e) { /* 下で送り直す */ }
  try { fetch(API, { method: 'POST', body: body, mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' } }); } catch (e) { /* 数え損ねてもページはそのまま */ }
})();
