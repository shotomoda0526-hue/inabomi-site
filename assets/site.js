/* 日本語版・英語版 共通：小さい画面でのメニューの開閉 */
(function () {
    'use strict';
    document.documentElement.classList.add('js');
    var copy = document.querySelector('.copy');
    if (copy) copy.addEventListener('click', function () {
        var link = document.querySelector('.mail');
        var label = copy.dataset.label || (copy.dataset.label = copy.textContent);
        function show(ok) {
            copy.textContent = ok ? copy.dataset.done : copy.dataset.fail;
            setTimeout(function () { copy.textContent = label; }, 2500);
        }
        if (!navigator.clipboard) { show(false); return; }
        navigator.clipboard.writeText(link.textContent.trim()).then(function () { show(true); }, function () { show(false); });
    });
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
