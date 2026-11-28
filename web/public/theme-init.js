// Aplica o tema salvo antes da primeira pintura. Mantido mínimo e síncrono de propósito.
(function () {
  try {
    var t = localStorage.getItem('theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
})();
