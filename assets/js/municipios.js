(() => {
  'use strict';

  const norm = value => String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');

  const byCode = new Map();
  const bySite = new WeakMap();

  let towns = [];
  let ready = false;
  let lastQuery = null;
  let lastCodes = null;

  // ==========================================
  // EXTRACAO DO CODIGO MUNICIPAL
  // ==========================================

  function decode(site) {
    const match = String(site.co_iphan ?? '')
      .trim()
      .toUpperCase()
      .match(/^([A-Z]{2})(\d{7})(?!\d)/);

    if (!match) return null;

    const town = byCode.get(match[2]);

    const uf = String(site.uf ?? '')
      .trim()
      .toUpperCase();

    return town &&
      town.uf === match[1] &&
      (!uf || uf === town.uf)
        ? town
        : null;
  }

  // ==========================================
  // INTERPRETACAO DA PESQUISA
  // ==========================================

  function parse(query) {
    const q = norm(query);

    const explicit =
      /^(municipio|mun)\s*:/.test(q);

    const text = q.replace(
      /^(municipio|mun)\s*:\s*/, ''
    );

    const suffix = text.match(
      /^(.*?)\s*[-/]\s*([a-z]{2})$/
    );

    return {
      explicit: explicit || Boolean(suffix),

      term: suffix
        ? suffix[1].trim()
        : text,

      uf: suffix
        ? suffix[2].toUpperCase()
        : ''
    };
  }

  function candidates(term, uf) {
    return towns.filter(t =>
      (!uf || t.uf === uf) &&
      (
        t.key.includes(term) ||
        t.code === term
      )
    );
  }

  // ==========================================
  // FILTRO MUNICIPAL
  // ==========================================

  function match(site, query) {
    if (!ready) return null;

    // Calcula a lista de códigos somente uma vez
    // para cada nova pesquisa.

    if (query !== lastQuery) {

      lastQuery = query;

      const {
        explicit,
        term,
        uf
      } = parse(query);

      lastCodes = null;

      if (explicit) {

        const found = term
          ? candidates(term, uf)
          : [];

        const exact = found.filter(t =>
          t.key === term ||
          t.code === term
        );

        lastCodes = new Set(
          (exact.length ? exact : found)
            .map(t => t.code)
        );
      }
    }

    // null devolve o controle à pesquisa
    // original da ProxiMetria.

    return lastCodes === null
      ? null
      : lastCodes.has(bySite.get(site));
  }

  // ==========================================
  // SUGESTOES AUTOMATICAS
  // ==========================================

  function installSuggestions(
    input,
    ufFilter,
    calculateButton
  ) {

    const panel = document.createElement('div');

    panel.hidden = true;

    panel.style.cssText = `
      display: grid;
      gap: 5px;
      margin-top: 6px;
      max-height: 240px;
      overflow-y: auto;
    `;

    panel.setAttribute(
      'aria-label',
      'Sugestões de municípios'
    );

    const field = input.closest('.field') || input;

    field.insertAdjacentElement(
      'afterend',
      panel
    );

    function hide() {
      panel.hidden = true;
      panel.replaceChildren();
    }

    function suggest() {

      hide();

      const { term, uf } = parse(input.value);

      // Não apresenta sugestões durante
      // a digitação de coordenadas.

      if (
        term.length < 3 ||
        !/^[a-z]/.test(term) ||
        term.includes(':')
      ) {
        return;
      }

      const matches = candidates(
        term,
        uf || ufFilter.value
      )
      .sort((a, b) =>
        Number(b.key === term) -
        Number(a.key === term) ||

        Number(b.key.startsWith(term)) -
        Number(a.key.startsWith(term)) ||

        a.nome.localeCompare(b.nome, 'pt-BR') ||

        a.uf.localeCompare(b.uf)
      )
      .slice(0, 6);

      if (!matches.length) return;

      const label = document.createElement('small');

      label.textContent =
        'Municípios sugeridos (IBGE)';

      panel.append(label);

      for (const town of matches) {

        const button = document.createElement('button');

        button.type = 'button';

        button.className =
          'button ghost compact';

        button.style.textAlign = 'left';

        button.textContent =
          `${town.nome} — ${town.uf} · ` +
          `${town.count} sítio(s)`;

        button.addEventListener('click', () => {

          input.value =
            `municipio: ${town.nome} - ${town.uf}`;

          hide();

          // Executa a pesquisa original.
          calculateButton.click();
        });

        panel.append(button);
      }

      panel.hidden = false;
    }

    input.addEventListener(
      'input', suggest
    );

    input.addEventListener(
      'focus', suggest
    );

    input.addEventListener('keydown', event => {
      if (
        event.key === 'Escape' ||
        event.key === 'Enter'
      ) {
        hide();
      }
    });

    calculateButton.addEventListener(
      'click', hide
    );

    ufFilter.addEventListener(
      'change', hide
    );

    document.addEventListener('pointerdown', event => {

      if (
        event.target !== input &&
        !panel.contains(event.target)
      ) {
        hide();
      }

    });

    document.addEventListener('focusin', event => {

      if (
        event.target !== input &&
        !panel.contains(event.target)
      ) {
        hide();
      }

    });
  }

  // ==========================================
  // CARREGAMENTO E ASSOCIACAO DOS MUNICIPIOS
  // ==========================================

  async function init(
    sites,
    input,
    ufFilter,
    calculateButton
  ) {

    try {

      const controller = new AbortController();

      const timer = setTimeout(
        () => controller.abort(),
        5000
      );

      let raw;

      try {

        const response = await fetch(
          './dados/municipios_ibge.json',
          {
            signal: controller.signal
          }
        );

        if (!response.ok) {
          throw new Error(
            `HTTP ${response.status}`
          );
        }

        raw = await response.json();

      } finally {

        clearTimeout(timer);

      }

      for (const [code, value] of Object.entries(raw)) {

        if (
          !/^\d{7}$/.test(code) ||
          !Array.isArray(value) ||
          typeof value[0] !== 'string' ||
          !/^[A-Z]{2}$/.test(value[1])
        ) {
          continue;
        }

        const [nome, uf] = value;

        byCode.set(code, {
          code,
          nome,
          uf,
          key: norm(nome),
          count: 0
        });
      }

      towns = [...byCode.values()];

      if (!towns.length) {
        throw new Error(
          'Dicionário municipal vazio.'
        );
      }

      let matched = 0;

      // Relacionamento entre a base IBGE
      // e os registros arqueológicos SICG.

      for (const site of sites) {

        const town = decode(site);

        if (!town) continue;

        bySite.set(site, town.code);

        // Complementa o registro em memória.
        // Não modifica o JSON original do SICG.

        if (!site.municipio_cadastral) {
          site.municipio_cadastral = town.nome;
        }

        town.count++;

        matched++;
      }

      ready = true;

      installSuggestions(
        input,
        ufFilter,
        calculateButton
      );

      console.info(
        `[ProxiMetria] Municípios: ${towns.length}; ` +
        `sítios associados: ${matched}/${sites.length}`
      );

    } catch (error) {

      console.warn(
        '[ProxiMetria] Dicionário municipal indisponível:',
        error
      );

      // A aplicação original continua funcionando
      // mesmo se a base municipal estiver indisponível.

    }
  }

  // Interface de comunicação com o app.js.

  window.PMMunicipios = {
    init,
    match
  };

})();
