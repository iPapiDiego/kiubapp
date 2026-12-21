(function () {
  var root = document.documentElement;
  function readStored() {
    try {
      return window.localStorage.getItem('theme');
    } catch (error) {
      return null;
    }
  }
  function resolve(value, prefersDark) {
    if (value === 'dark' || value === 'light') return value;
    if (value === 'system') return prefersDark ? 'dark' : 'light';
    return 'light';
  }
  var darkQuery = window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;
  root.setAttribute('data-theme', resolve(readStored(), Boolean(darkQuery && darkQuery.matches)));
  if (darkQuery) {
    var onChange = function () {
      if (readStored() !== 'system') return;
      root.setAttribute('data-theme', darkQuery.matches ? 'dark' : 'light');
    };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onChange);
    else if (darkQuery.addListener) darkQuery.addListener(onChange);
  }
})();
