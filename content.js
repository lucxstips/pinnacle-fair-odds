(function () {
  'use strict';

  // Configurações visuais do badge
  const BADGE_CLASS = 'fair-odds-badge';
  const PROCESSED_ATTR = 'data-pfo';

  let processCount = 0;

  // ---------------------------------------------------------------------------
  // 1. Funções Matemáticas (Fair Odds)
  // ---------------------------------------------------------------------------

  // Remove juice de um mercado 2-way (ex: Handicap, Over/Under, Ambas Marcam)
  function removeJuice2Way(oddA, oddB) {
    if (oddA <= 1 || oddB <= 1) return null;

    const implA = 1 / oddA;
    const implB = 1 / oddB;
    const total = implA + implB;

    // Se total <= 1 (surebet natural ou erro) ou > 1.35 (juice abusivo/erro), ignora
    if (total <= 1 || total > 1.35) return null;

    const fairProbA = implA / total;
    const fairProbB = implB / total;

    return {
      fairA: Math.round((1 / fairProbA) * 1000) / 1000,
      fairB: Math.round((1 / fairProbB) * 1000) / 1000,
      juice: Math.round((total - 1) * 10000) / 100,
      probA: Math.round(fairProbA * 10000) / 100,
      probB: Math.round(fairProbB * 10000) / 100
    };
  }

  // Remove juice de um mercado 3-way (ex: 1X2 - Money Line)
  function removeJuice3Way(oddA, oddD, oddB) {
    if (oddA <= 1 || oddD <= 1 || oddB <= 1) return null;

    const implA = 1 / oddA;
    const implD = 1 / oddD;
    const implB = 1 / oddB;
    const total = implA + implD + implB;

    if (total <= 1 || total > 1.35) return null;

    const pA = implA / total;
    const pD = implD / total;
    const pB = implB / total;

    return {
      fairA: Math.round((1 / pA) * 1000) / 1000,
      fairD: Math.round((1 / pD) * 1000) / 1000,
      fairB: Math.round((1 / pB) * 1000) / 1000,
      juice: Math.round((total - 1) * 10000) / 100,
      probA: Math.round(pA * 10000) / 100,
      probD: Math.round(pD * 10000) / 100,
      probB: Math.round(pB * 10000) / 100
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Manipulação do DOM (Criação e Injeção)
  // ---------------------------------------------------------------------------

  function makeBadge(fairOdd, juice, prob) {
    const el = document.createElement('span');
    el.className = BADGE_CLASS;
    el.textContent = fairOdd.toFixed(3);

    // Tooltip nativo (aparece ao passar o mouse)
    el.title =
      'Fair: ' + fairOdd.toFixed(3) +
      ' | Prob: ' + prob.toFixed(2) + '%' +
      ' | Juice: ' + juice.toFixed(2) + '%';

    // Estilos inline para garantir visualização mesmo se o CSS falhar
    el.style.cssText =
      'display:inline-block;background:linear-gradient(135deg,#00c853,#00e676);' +
      'color:#000;font-size:10px;font-weight:800;padding:1px 4px;border-radius:3px;' +
      'margin-left:4px;font-family:monospace;box-shadow:0 1px 3px rgba(0,200,83,0.4);' +
      'cursor:default;vertical-align:middle;line-height:1.3;';

    return el;
  }

  function injectBadge(item, fairOdd, juice, prob) {
    if (!item || !item.element) return;
    // Se já tiver processado, não adiciona de novo
    if (item.element.getAttribute(PROCESSED_ATTR)) return;

    item.element.setAttribute(PROCESSED_ATTR, 'true');
    item.element.appendChild(makeBadge(fairOdd, juice, prob));
  }

  // ---------------------------------------------------------------------------
  // 3. Lógica de Leitura da Tela (Scraper)
  // ---------------------------------------------------------------------------

  // Extrai valor numérico válido (ex: "1.950" -> 1.95)
  function getOddsValue(text) {
    const trimmed = text.trim();
    // Regex estrito para odds com 3 casas decimais (padrão Pinnacle)
    const match = trimmed.match(/^(\d{1,3}\.\d{3})$/);
    if (!match) return null;

    const val = parseFloat(match[1]);
    // Filtro de segurança para não pegar números aleatórios da tela
    if (val >= 1.01 && val <= 500) return val;

    return null;
  }

  // Encontra todos os elementos de texto que parecem odds
  function findAllOddsElements() {
    const results = [];
    if (!document.body) return results;

    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode: function (node) {
          const text = (node.textContent || '').trim();
          if (!text) return NodeFilter.FILTER_REJECT;
          if (getOddsValue(text) !== null) return NodeFilter.FILTER_ACCEPT;
          return NodeFilter.FILTER_REJECT;
        }
      }
    );

    while (walker.nextNode()) {
      const textNode = walker.currentNode;
      const parent = textNode.parentElement;
      if (!parent) continue;

      // Evita reprocessar badges já criados
      if (parent.closest('.' + BADGE_CLASS)) continue;
      if (parent.getAttribute(PROCESSED_ATTR)) continue;

      const val = getOddsValue(textNode.textContent || '');
      if (val === null) continue;

      const rect = parent.getBoundingClientRect();
      // Ignora elementos invisíveis ou com tamanho zero
      if (rect.width <= 0 || rect.height <= 0) continue;

      results.push({ element: parent, value: val, rect });
    }

    return results;
  }

  // Agrupa odds que estão na mesma linha visual
  function groupByRow(items) {
    const groups = [];
    // Ordena pela posição vertical (topo da tela para baixo)
    const sorted = items.slice().sort((a, b) => a.rect.top - b.rect.top);

    let currentGroup = [];
    let currentY = -Infinity;

    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i];

      // A MÁGICA ESTÁ AQUI: Tolerância reduzida para 15px.
      // Se a diferença de altura for maior que 15px, considera uma nova linha.
      // Isso impede que mercados diferentes (ex: Handicap e Over) se misturem.
      if (item.rect.top - currentY > 15) {
        if (currentGroup.length > 0) groups.push(currentGroup);
        currentGroup = [item];
        currentY = item.rect.top;
      } else {
        currentGroup.push(item);
      }
    }

    if (currentGroup.length > 0) groups.push(currentGroup);
    return groups;
  }

  function clearAll() {
    // Remove badges antigos para evitar duplicatas em atualizações
    document.querySelectorAll('.' + BADGE_CLASS).forEach(b => b.remove());
    document.querySelectorAll('[' + PROCESSED_ATTR + ']').forEach(p => p.removeAttribute(PROCESSED_ATTR));
  }

  // Função Principal
  function processPage() {
    const oddsElements = findAllOddsElements();

    // Log discreto para debug (opcional)
    // console.log('[Pinnacle Fair Odds] Found odds nodes:', oddsElements.length);

    if (oddsElements.length === 0) return;

    const groups = groupByRow(oddsElements);

    for (let g = 0; g < groups.length; g++) {
      const group = groups[g];

      // Ordena da esquerda para direita (Match Odds: 1 -> X -> 2)
      group.sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);

      // CASO 1: Mercado de 3 vias (1x2)
      if (group.length === 3) {
        const r3 = removeJuice3Way(group[0].value, group[1].value, group[2].value);
        if (r3) {
          injectBadge(group[0], r3.fairA, r3.juice, r3.probA);
          injectBadge(group[1], r3.fairD, r3.juice, r3.probD);
          injectBadge(group[2], r3.fairB, r3.juice, r3.probB);
        }
        continue;
      }

      // CASO 2: Mercado de 2 vias (Handicap, O/U) ou múltiplos pares
      // Aceita qualquer número par (2, 4, 6...)
      if (group.length >= 2 && group.length % 2 === 0) {
        for (let i = 0; i < group.length; i += 2) {
          const r = removeJuice2Way(group[i].value, group[i + 1].value);
          if (r) {
            injectBadge(group[i], r.fairA, r.juice, r.probA);
            injectBadge(group[i + 1], r.fairB, r.juice, r.probB);
          }
        }
        continue;
      }

      // Se cair aqui (ex: grupo de 1 ou 5), ignora pois está incompleto/misturado
    }

    processCount++;
    if (processCount <= 3) {
      console.log('[Pinnacle Fair Odds] Processed groups successfully:', groups.length);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Gatilhos de Execução
  // ---------------------------------------------------------------------------

  // Roda algumas vezes no início para garantir carregamento em conexões lentas
  setTimeout(processPage, 1500);
  setTimeout(processPage, 3500);
  setTimeout(processPage, 6000);

  // Observa mudanças no site (SPA) - Navegação, Odds mudando ao vivo
  let debounceTimer;
  const observer = new MutationObserver(() => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      // Limpa tudo antes de recalcular para não duplicar se o layout mudar muito
      clearAll();
      processPage();
    }, 800); // Espera o site "acalmar" por 0.8s antes de rodar
  });

  observer.observe(document.body || document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true // Detecta mudança de texto (odds mudando)
  });

  console.log('[Pinnacle Fair Odds] Extension fully loaded.');

})();