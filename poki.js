/*
 * Poki SDK adapter.
 *
 * Production uses the real PokiSDK loaded from Poki's CDN in index.html.
 * If the SDK is absent or blocked, this adapter becomes a safe no-op:
 * commercial breaks resolve immediately and rewarded breaks resolve false,
 * so play continues and no reward is ever granted without Poki confirming it.
 *
 * The adapter owns the event state machine so gameplayStart/gameplayStop can
 * never double-fire and no SDK event can fire during a break.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SlantloomPoki = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function createAdapter(options) {
    const opts = options || {};
    const getSdk = typeof opts.getSdk === 'function'
      ? opts.getSdk
      : function () { return typeof PokiSDK !== 'undefined' ? PokiSDK : null; };
    const onBreakStart = typeof opts.onBreakStart === 'function' ? opts.onBreakStart : function () {};
    const onBreakEnd = typeof opts.onBreakEnd === 'function' ? opts.onBreakEnd : function () {};
    const log = typeof opts.log === 'function' ? opts.log : function () {};

    let initPromise = null;
    let loadingFinishedSent = false;
    let playing = false;
    let inBreak = false;
    let breakPromise = null;

    function sdk() {
      try { return getSdk() || null; } catch (e) { return null; }
    }
    function call(name) {
      const s = sdk();
      if (!s || typeof s[name] !== 'function') return false;
      try { s[name](); log(name); return true; } catch (e) { return false; }
    }

    function init() {
      if (initPromise) return initPromise;
      const s = sdk();
      if (!s || typeof s.init !== 'function') {
        initPromise = Promise.resolve(false);
        return initPromise;
      }
      try {
        initPromise = Promise.resolve(s.init()).then(
          function () { log('init'); return true; },
          function () { log('init-failed'); return false; }
        );
      } catch (e) {
        initPromise = Promise.resolve(false);
      }
      return initPromise;
    }

    function gameLoadingFinished() {
      if (loadingFinishedSent || inBreak) return false;
      loadingFinishedSent = true;
      return call('gameLoadingFinished');
    }

    function gameplayStart() {
      if (playing || inBreak) return false;
      playing = true;
      return call('gameplayStart');
    }

    function gameplayStop() {
      if (!playing || inBreak) return false;
      playing = false;
      return call('gameplayStop');
    }

    function runBreak(kind) {
      if (breakPromise) return kind === 'rewardedBreak' ? Promise.resolve(false) : breakPromise;
      const wasPlaying = playing;
      if (wasPlaying) gameplayStop();
      inBreak = true;
      let callbackFired = false;
      const onAdStart = function () {
        callbackFired = true;
        try { onBreakStart(kind); } catch (e) { /* game callback must not break ads */ }
      };
      // Disable input/mute immediately as well as in Poki's callback: the
      // callback only fires if an ad actually starts, and input must stay
      // locked for the whole break either way.
      try { onBreakStart(kind); } catch (e) { /* ignore */ }

      const s = sdk();
      let result;
      if (!s || typeof s[kind] !== 'function') {
        result = Promise.resolve(kind === 'rewardedBreak' ? false : undefined);
      } else {
        try {
          result = Promise.resolve(s[kind](onAdStart));
          log(kind);
        } catch (e) {
          result = Promise.resolve(kind === 'rewardedBreak' ? false : undefined);
        }
      }
      breakPromise = result.then(
        function (value) { return kind === 'rewardedBreak' ? value === true : value; },
        function () { return kind === 'rewardedBreak' ? false : undefined; }
      ).then(function (value) {
        inBreak = false;
        breakPromise = null;
        try { onBreakEnd(kind, value, callbackFired); } catch (e) { /* ignore */ }
        return value;
      });
      return breakPromise;
    }

    function commercialBreak() { return runBreak('commercialBreak'); }
    function rewardedBreak() { return runBreak('rewardedBreak'); }

    function movePill(topPercent, topPx) {
      const s = sdk();
      if (!s || typeof s.movePill !== 'function') return false;
      try { s.movePill(topPercent, topPx); return true; } catch (e) { return false; }
    }

    function shareableURL(params) {
      const s = sdk();
      if (!s || typeof s.shareableURL !== 'function') return Promise.resolve(null);
      try {
        return Promise.resolve(s.shareableURL(params || {})).then(
          function (url) { return typeof url === 'string' ? url : null; },
          function () { return null; }
        );
      } catch (e) {
        return Promise.resolve(null);
      }
    }

    return {
      init,
      gameLoadingFinished,
      gameplayStart,
      gameplayStop,
      commercialBreak,
      rewardedBreak,
      movePill,
      shareableURL,
      isPlaying: function () { return playing; },
      isInBreak: function () { return inBreak; },
      hasSdk: function () { return !!sdk(); }
    };
  }

  return { createAdapter };
});
