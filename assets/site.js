/* 日本語版・英語版 共通：小さい画面でのメニューの開閉 */
(function () {
    'use strict';
    document.documentElement.classList.add('js');
    var btn = document.querySelector('.menu-btn');
    var menu = document.querySelector('.menu');
    if (!btn || !menu) return;
    function set(open) {
        menu.classList.toggle('open', open);
        btn.setAttribute('aria-expanded', String(open));
        btn.textContent = open ? btn.dataset.close : btn.dataset.open;
    }
    btn.addEventListener('click', function () { set(btn.getAttribute('aria-expanded') !== 'true'); });
    menu.addEventListener('click', function (e) { if (e.target.closest('a')) set(false); });
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') { set(false); btn.focus(); }
    });
})();
