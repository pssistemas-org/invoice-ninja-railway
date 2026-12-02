/*
 * Adiciona o item "Recebimentos" ao menu lateral do Invoice Ninja,
 * logo abaixo de "Relatórios". Injetado pelo nginx em todas as páginas do app.
 */
(function () {
  'use strict';
  var HREF = '/recebimentos/';
  var LABEL = 'Recebimentos';
  var ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="1.275rem" height="1.275rem" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>';

  function itemRoot(a) {
    var node = a, last = a;
    while (node && node.parentElement) {
      var p = node.parentElement;
      if (p.querySelectorAll('a[href]').length > 3) return last; // chegou no container da lista
      last = p; node = p;
    }
    return null;
  }

  function inject() {
    var links = document.querySelectorAll('a[href="/reports"]');
    links.forEach(function (a) {
      var root = itemRoot(a);
      if (!root || !root.parentElement) return;
      if (root.nextElementSibling && root.nextElementSibling.hasAttribute('data-recebimentos')) return;
      if (root.parentElement.querySelector('[data-recebimentos]')) return;

      var clone = root.cloneNode(true);
      clone.setAttribute('data-recebimentos', '1');
      var links2 = clone.querySelectorAll('a');
      for (var i = 1; i < links2.length; i++) links2[i].remove(); // botões extras / subitens
      var link = links2[0];
      link.setAttribute('href', HREF);
      link.removeAttribute('aria-current');
      link.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        window.location.href = HREF;
      }, true);

      var svg = link.querySelector('svg');
      var color = svg ? (svg.getAttribute('stroke') || svg.getAttribute('color') || getComputedStyle(svg).color) : '';
      if (svg) {
        var wrap = document.createElement('span');
        wrap.innerHTML = ICON;
        var mine = wrap.firstChild;
        if (color && color !== 'currentColor') mine.setAttribute('stroke', color);
        svg.replaceWith(mine);
      }
      var span = link.querySelector('span');
      if (span) span.textContent = LABEL;
      link.setAttribute('title', 'Recebimentos e Inadimplência');

      root.parentElement.insertBefore(clone, root.nextSibling);
    });
  }

  var scheduled = false;
  var obs = new MutationObserver(function () {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () { scheduled = false; inject(); });
  });

  function start() {
    inject();
    obs.observe(document.body, { childList: true, subtree: true });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
