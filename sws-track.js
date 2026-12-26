/* Cookie-less GoatCounter click event hook for Simply Wall St outbound links.
 * Sends only aggregate event path + placement label; no cookies, storage, or PII.
 */
(function () {
  'use strict';

  function getPageSlug() {
    var p = (window.location.pathname || '/').replace(/^\/+|\/+$/g, '');
    return p ? p.replace(/[^a-zA-Z0-9_-]+/g, '-').toLowerCase() : 'home';
  }

  function getLinkCode(href) {
    var m = /^https:\/\/goto\.simplywall\.st\/([A-Za-z0-9_-]+)/.exec(href || '');
    return m ? m[1] : 'unknown';
  }

  function getSlot(link) {
    var explicit = link.getAttribute('data-sws-slot');
    if (explicit) return explicit;
    if (link.closest('.sws-strip')) return 'sws-strip';
    if (link.closest('.sws-offer')) return 'sws-offer';
    if (link.closest('.aff-pair')) return 'aff-pair';
    if (link.classList && link.classList.contains('card')) return 'card';
    if (link.closest('.cta')) return 'cta';
    return 'link';
  }

  document.addEventListener('click', function (e) {
    var target = e.target;
    if (!target || typeof target.closest !== 'function') return;
    var link = target.closest('a[href^="https://goto.simplywall.st/"]');
    if (!link) return;
    // Skip if element already uses native GoatCounter click binding to avoid double-counting.
    if (link.hasAttribute('data-goatcounter-click')) return;
    if (!window.goatcounter || typeof window.goatcounter.count !== 'function') return;

    var code = getLinkCode(link.getAttribute('href'));
    var page = getPageSlug();
    var slot = getSlot(link);

    window.goatcounter.count({
      path: 'outbound/sws/' + code + '/' + page + '/' + slot,
      title: 'Simply Wall St click: ' + page + ' (' + slot + ', ' + code + ')',
      event: true
    });
  }, false);
})();
