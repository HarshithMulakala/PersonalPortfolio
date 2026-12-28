/* ==========================================================================
   harshithm.com
   Starfield.
   No dependencies.
   ========================================================================== */

(function () {
  "use strict";

  function guard(fn) {
    try {
      fn();
    } catch (err) {
      if (window.console) console.error(err);
    }
  }

  /* ------------------------------------------------------------------ *
   * Starfield
   * ------------------------------------------------------------------ */

  guard(function () {
    var CELL = 6;        /* the dot pitch of the canyon floor */
    var HALF = 1300;     /* covers a 2600px wide window */
    var DEPTH = 1900;
    var COLORS = ["#fecb99", "#fecb99", "#faf7f3", "#e78b34"];
    var layers = [
      { id: "stars1", count: 620 },
      { id: "stars2", count: 260 },
      { id: "stars3", count: 60 }
    ];

    function snap(n) { return Math.round(n / CELL) * CELL; }

    function build(count) {
      var parts = [];
      for (var i = 0; i < count; i++) {
        var x = snap((Math.random() * 2 - 1) * HALF);
        /* the power pulls most of them up toward the horizon */
        var y = snap(Math.pow(Math.random(), 1.7) * DEPTH);
        parts.push(x + "px " + y + "px " + COLORS[Math.floor(Math.random() * COLORS.length)]);
      }
      return parts.join(",");
    }

    for (var i = 0; i < layers.length; i++) {
      var el = document.getElementById(layers[i].id);
      if (el) el.style.setProperty("--stars", build(layers[i].count));
    }
  });

})();
