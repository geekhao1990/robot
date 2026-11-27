(() => {
  const sources = {
    eastmoney: 'https://vipmoney.eastmoney.com/collect/app_ranking/ranking/app.html?hashcode=20220117&market=#/stock',
    ths: 'https://eq.10jqka.com.cn/frontend/thsTopRank/index.html?fontzoom=no',
  };
  function select(id) {
    if (!Object.prototype.hasOwnProperty.call(sources, id)) id = 'eastmoney';
    document.querySelectorAll('[data-tab]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.tab === id)));
    for (const key of Object.keys(sources)) {
      const frame = document.getElementById(key);
      frame.hidden = key !== id;
      if (key === id && !frame.getAttribute('src')) frame.setAttribute('src', sources[key]);
    }
  }
  document.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => select(button.dataset.tab)));
  select(new URLSearchParams(location.search).get('tab'));
})();
