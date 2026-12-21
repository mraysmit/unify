(function () {
  "use strict";
  const escapeHtml = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  if (typeof module !== "undefined") module.exports = escapeHtml;
  else UnifyModules.define("html", [], () => escapeHtml);
})();
