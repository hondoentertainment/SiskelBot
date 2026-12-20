/**
 * Coalesces rapid UI updates to one requestAnimationFrame (streaming SSE, agent progress).
 * Phase: client performance — path-to-100 modular helper (loaded before inline app script).
 */
(function (global) {
  function createRafBatcher() {
    let scheduled = false;
    var pending = [];
    return function batch(fn) {
      pending.push(fn);
      if (!scheduled) {
        scheduled = true;
        requestAnimationFrame(function () {
          scheduled = false;
          var cbs = pending;
          pending = [];
          for (var i = 0; i < cbs.length; i++) {
            try {
              cbs[i]();
            } catch (_) {}
          }
        });
      }
    };
  }
  global.SiskelRafBatcher = { create: createRafBatcher };
})(typeof window !== "undefined" ? window : globalThis);
