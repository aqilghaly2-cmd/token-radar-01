// Token Radar dashboard (round 3 internals). Everything rendered here comes
// from window.RADAR (data.js, written by main.ts) — no fetching, no network.
// Sections: 1 state/formatting, 2 element builder, 3 farm-plan generator,
// 4 hash/filter/sort, 5 section renderers, 6 detail dialog + render loop.
(function () {
  'use strict';

  var RADAR = window.RADAR;
  if (!RADAR) return;
  var mount = document.getElementById('board');

  // The whole interactive state in one place; the hash mirrors it (section 4).
  var view = { q: '', category: 'all', chain: 'all', set: 'all', conf: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null };

  // --- 1. formatting ---------------------------------------------------------

  var plainUsd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

  /** Dollars, abbreviated above a thousand: $999, $12K, $3.4M, $1.25B; 'n/a' when absent. */
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return plainUsd.format(n);
  }

  /** Signed percentage with two decimals; 'n/a' when absent. */
  function pctChange(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  /** Age as days under a year, years (one decimal) above it. */
  function ageLabel(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }

  /** Multiple as printed on the page: 'x' plus up to four decimals, trailing zeros trimmed to one. */
  function multipleLabel(n) { return 'x' + Number(n).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0'); }

  /**
   * Recompute a row's implied value in the page, from the row's own snapshot
   * figures and the multiple it was scored with. The detail dialog compares
   * this against the value data.js carries, so page and board visibly agree.
   */
  function recomputeImplied(row) {
    var model = RADAR.model;
    var rawChange = row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d;
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, rawChange));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * growthMult * maturity));
  }

  /** Confidence wording for a score: High from 60, Medium from 40, otherwise Low. */
  function confidenceTier(score) {
    if (score >= 60) return 'High';
    if (score >= 40) return 'Medium';
    return 'Low';
  }

  /** Board tier for an implied value, on the scale the model section states. */
  function valueTier(row) {
    var v = row.implied_value_usd;
    if (v >= 1e9) return { letter: 'S', name: 'Prime' };
    if (v >= 2.5e8) return { letter: 'A', name: 'Strong' };
    if (v >= 5e7) return { letter: 'B', name: 'Established' };
    if (v >= 1e7) return { letter: 'C', name: 'Emerging' };
    return { letter: 'D', name: 'Speculative' };
  }

  // --- 2. element builder ------------------------------------------------------
  //
  // h(tag, attrs, ...children): attrs keys are attributes, except `class`
  // (className), `text` (textContent) and `on<event>` (a listener). Children
  // may be nodes, strings (becoming text nodes), arrays of nodes, or null
  // (skipped) — which lets renderers inline conditional pieces freely.

  function appendKids(node, kids) {
    kids.forEach(function (kid) {
      if (kid === null || kid === undefined) return;
      if (Array.isArray(kid)) { appendKids(node, kid); return; }
      node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
    });
  }

  function h(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        var value = attrs[key];
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else if (key.slice(0, 2) === 'on') node.addEventListener(key.slice(2), value);
        else if (value !== null && value !== undefined) node.setAttribute(key, value);
      });
    }
    appendKids(node, Array.prototype.slice.call(arguments, 2));
    return node;
  }

  // --- 3. farm-plan generator --------------------------------------------------
  // A mirror of the plan code in lib/model.ts, kept word for word with it:
  // category, chains, TVL and age decide actions, capital, hold, costs, times.

  function firstChain(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }

  function capitalTier(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }

  function holdLength(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }

  function gasText(chain) { return chain === 'Ethereum' ? 'about $12 of gas' : 'about $2 of gas'; }
  function gasCost(chain) { return chain === 'Ethereum' ? 12 : 2; }

  /** Plan totals from the same inputs as the steps: capital plus setup and weekly gas, 45 + 10/week minutes. */
  function planTotals(p) {
    var gas = gasCost(firstChain(p));
    var capital = capitalTier(p);
    var hold = holdLength(p.age_days);
    var weeks = Math.ceil(hold / 7);
    var feesLow = 4 * gas + weeks * gas;
    return { low: capital + feesLow, high: capital + feesLow + weeks * gas + 15, hours: Math.round(((45 + 10 * weeks) / 60) * 10) / 10, capital: capital, hold: hold };
  }

  // The two core actions per category, as an ordered rule table: the first
  // rule whose needles appear in the lower-cased category supplies the steps.
  function needles() {
    var list = Array.prototype.slice.call(arguments);
    return function (c) { return list.some(function (n) { return c.indexOf(n) >= 0; }); };
  }

  var CORE_ACTIONS = [
    { test: needles('cdp', 'collateral'), steps: function (p, capital, chain, gas) { return [
      { text: `Deposit $${capital} of the main collateral asset (ETH or a liquid staking token) into a ${p.name} vault on ${chain} and mint its stablecoin against it, keeping the collateral ratio above 200% so the position survives a sharp drop.`, cost: `$${capital} of collateral and ${gas}`, time: '15 minutes to set up' },
      { text: `Park the minted stablecoin in ${p.name}'s own stability pool or savings rate if it offers one, so both sides of the position — the vault and the stablecoin — sit in your wallet's history.`, cost: 'no extra capital, the minted coins are reused', time: '10 minutes' }
    ]; } },
    { test: needles('lend'), steps: function (p, capital, chain, gas) { return [
      { text: `Supply $${capital} of USDC to ${p.name}'s main market on ${chain}; if the market lists ETH or a stablecoin pair you already hold, supply that instead so the deposit is a real lending position, not a pass-through.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Borrow no more than 40% of what your collateral allows against the position and re-supply the borrowed asset once, then leave the loop alone: a live borrow is the usage lending protocols weigh most, and a conservative one will not be liquidated by an ordinary dip.`, cost: 'the borrow is covered by your own collateral', time: '10 minutes, then nothing weekly but a health check' }
    ]; } },
    { test: needles('dex'), steps: function (p, capital, chain, gas) { return [
      { text: `Swap $${capital} of USDC for the chain's main asset and back on ${p.name} on ${chain}, in two or three separate transactions on different days, so your wallet builds a genuine trading history rather than one wash-sized trade.`, cost: `$${capital} of trading capital and ${gas} per swap`, time: '10 minutes per swap' },
      { text: `Add $${capital} as liquidity to ${p.name}'s busiest stable or majors pool on ${chain} and keep the LP position open; liquidity that stays through a full week counts for more than volume that flashes in and out.`, cost: `$${capital} in the pool, earning its trading fees`, time: '15 minutes to set up' }
    ]; } },
    { test: needles('curator', 'allocator'), steps: function (p, capital, chain, gas) { return [
      { text: `Deposit $${capital} of USDC into a ${p.name} vault on ${chain} — pick the vault with the longest track record, not the highest advertised yield — and keep the vault shares in the wallet that deposited.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Once a month, add a small top-up or move a slice of the position to a second ${p.name} vault on ${chain}, so the wallet shows continuing allocation decisions rather than a single forgotten deposit.`, cost: 'about $25 per top-up and $2 of gas', time: '10 minutes a month' }
    ]; } },
    { test: needles('yield', 'farm', 'liquidity manager'), steps: function (p, capital, chain, gas) { return [
      { text: `Deposit $${capital} of USDC (or the stable pair the vault asks for) into ${p.name}'s main vault on ${chain} and keep the receipt shares; a managed position that compounds is exactly the usage a yield protocol can verify later.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim any rewards the vault pays each week and redeposit them into the same ${p.name} vault, so the wallet's history shows the full deposit–earn–compound loop the product is built around.`, cost: 'about $2 of gas a week', time: '10 minutes a week' }
    ]; } },
    { test: needles('rwa'), steps: function (p, capital, chain, gas) { return [
      { text: `Complete ${p.name}'s onboarding or allowlist step if it runs one, then mint $${capital} of its yield-bearing asset on ${chain}; for real-world-asset protocols the verified, held position is the whole game.`, cost: `$${capital} of capital and ${gas}, plus any onboarding fee it names`, time: '20 minutes including onboarding' },
      { text: `Hold the asset through at least one full distribution or interest period on ${chain} and claim the payout from ${p.name}'s own page, so the wallet shows a complete hold-and-receive cycle.`, cost: 'nothing while you hold', time: 'one distribution period' }
    ]; } },
    { test: needles('derivative', 'perpetual', 'option', 'synthetic'), steps: function (p, capital, chain, gas) { return [
      { text: `Deposit $${capital} of USDC as margin on ${p.name} on ${chain} and open one small, hedged position — long the asset you hold elsewhere or a tiny short — sized so a bad week cannot liquidate it.`, cost: `$${capital} of margin and ${gas}`, time: '20 minutes to set up' },
      { text: `Trade a modest amount each week on ${p.name} — adjust the hedge, roll it, or open and close one small position — so the wallet accumulates real trading days, the metric derivatives venues can actually verify.`, cost: 'about $2 of gas and normal trading fees a week', time: '15 minutes a week' }
    ]; } },
    { test: needles('basis'), steps: function (p, capital, chain, gas) { return [
      { text: `Deposit $${capital} of USDC into ${p.name}'s basis vault on ${chain} and keep the shares; the strategy only exists while capital stays in, so an uninterrupted hold is the signal.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim the vault's yield from ${p.name}'s page each month and redeposit it, adding one claim-and-compound cycle per period to the wallet's history.`, cost: 'about $2 of gas a month', time: '10 minutes a month' }
    ]; } },
    { test: needles('stak', 'restak'), steps: function (p, capital, chain, gas) { return [
      { text: `Stake $${capital} of ${chain}'s native staking asset through ${p.name} and keep the receipt token in the same wallet; unstaking and restaking elsewhere breaks the history you are building.`, cost: `$${capital} of the staking asset and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim staking rewards from ${p.name} each month and restake them, so the position grows by the protocol's own yield rather than by fresh deposits alone.`, cost: 'about $2 of gas a month', time: '10 minutes a month' }
    ]; } },
    { test: function (c) { return c === 'chain'; }, steps: function (p, capital, chain, gas) { return [
      { text: `Bridge $${capital} of USDC onto ${p.name}'s chain and keep it there: hold a balance, pay gas in the native token and make the chain itself your home chain for this farm.`, cost: `$${capital} moved over and a few dollars of bridge and gas fees`, time: '20 minutes to set up' },
      { text: `Use two or three of the chain's native apps each week — a swap, a lending deposit, a name or NFT mint — so the wallet reads as a real resident of ${p.name}, not a tourist.`, cost: 'about $2 of gas a week', time: '15 minutes a week' }
    ]; } },
    { test: needles('insurance'), steps: function (p, capital, chain, gas) { return [
      { text: `Buy $${capital} of cover from ${p.name} on ${chain} against a position you genuinely hold — a lending deposit or LP position — for the longest term it offers at that size.`, cost: `the cover premium on $${capital}, typically a few dollars a month`, time: '15 minutes to set up' },
      { text: `Renew the cover when it lapses rather than letting it expire, so the wallet shows continuous protected usage of ${p.name} across more than one period.`, cost: 'the renewal premium', time: '10 minutes per renewal' }
    ]; } },
    { test: needles('stable', 'algo'), steps: function (p, capital, chain, gas) { return [
      { text: `Mint or deposit $${capital} through ${p.name} on ${chain} to hold its stable asset (or the staked form of it), using the protocol's own mint page rather than only buying on an exchange.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Use the stable asset once a week — a payment, a swap, or a deposit into a partner market ${p.name} lists — so the wallet shows the coin in circulation, not just minted and idle.`, cost: 'about $2 of gas a week', time: '10 minutes a week' }
    ]; } },
    { test: needles('bridge'), steps: function (p, capital, chain, gas) { return [
      { text: `Bridge $${capital} of USDC from ${chain} to a second chain ${p.name} supports, then bridge a smaller amount back a week later, so the wallet has genuine two-way crossings rather than a single hop.`, cost: `$${capital} moved and a few dollars of bridge fees`, time: '20 minutes per crossing' },
      { text: `After each crossing, use the bridged funds in one app on the destination chain — a swap or a deposit — before moving on, which is the behaviour bridges say they reward when they launch.`, cost: 'about $2 of gas per use', time: '10 minutes per crossing' }
    ]; } },
    { test: needles('index'), steps: function (p, capital, chain, gas) { return [
      { text: `Buy $${capital} of ${p.name}'s index token on ${chain} through its own mint page if it has one, and hold the token in the minting wallet.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Add a small top-up each month rather than trading in and out, so the wallet shows the steady holding pattern index products are built for.`, cost: 'about $25 per top-up', time: '10 minutes a month' }
    ]; } },
    { test: needles('payment', 'card'), steps: function (p, capital, chain, gas) { return [
      { text: `Fund a ${p.name} account or card with $${capital} from your wallet on ${chain}, completing whatever identity step the product itself requires.`, cost: `$${capital} of funding and any fee the product names`, time: '20 minutes to set up' },
      { text: `Make real payments with ${p.name} each week — ordinary spending, not transfers to yourself — since transaction count from genuine use is the only history a payments product can reward.`, cost: 'your normal spending, no extra capital', time: 'a few minutes a week' }
    ]; } },
    { test: needles('prediction'), steps: function (p, capital, chain, gas) { return [
      { text: `Fund $${capital} on ${p.name} and take small positions in two or three liquid markets you have an actual view on, sized so being wrong costs a few dollars.`, cost: `$${capital} of funding and normal market fees`, time: '20 minutes to set up' },
      { text: `Trade once a week — open, adjust or settle a position — and claim settlements from ${p.name}'s own page, building the steady participation record prediction markets can verify.`, cost: 'a few dollars of positions a week', time: '15 minutes a week' }
    ]; } },
    { test: needles('launchpad'), steps: function (p, capital, chain, gas) { return [
      { text: `Register the wallet with ${p.name} on ${chain} and complete its participation steps (allowlist, KYC where the sale itself requires it) before any sale opens, not after.`, cost: 'no capital until a sale you choose', time: '20 minutes to register' },
      { text: `Take a small allocation — around $${capital} — in one sale and hold whatever it distributes for at least a month, rather than flipping it on the first day.`, cost: `$${capital} only in a sale you have read`, time: '15 minutes per sale' }
    ]; } }
  ];

  /** Core actions for a protocol: first matching rule, else the generic use-it-weekly pair. */
  function coreActions(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var gas = gasText(chain);
    for (var i = 0; i < CORE_ACTIONS.length; i++) {
      if (CORE_ACTIONS[i].test(c)) return CORE_ACTIONS[i].steps(p, capital, chain, gas);
    }
    return [
      { text: `Deposit $${capital} of USDC into ${p.name} on ${chain} through its main app and keep the position open; use the product the way its own documentation describes, not a side door.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Return to ${p.name} once a week for one real action — a deposit, a claim, a vote or a setting change — so the wallet accumulates the repeated, dated usage that distinguishes a user from a passer-by.`, cost: 'about $2 of gas a week', time: '10 minutes a week' }
    ];
  }

  /** The rationale step: which historical launch weighting the plan is built to leave a record of. */
  function rationaleStep(p, chain) {
    var c = (p.category || '').toLowerCase();
    var reason = 'sustained deposits and repeated, dated transactions from one wallet';
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) reason = 'supply and borrow balances held across many weeks, not deposits that arrive and leave in a day';
    else if (c.indexOf('dex') >= 0) reason = 'real swap volume spread over many days plus liquidity that stays in the pool';
    else if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('yield') >= 0) reason = 'vault shares held through several reward periods, with claims and compounding on record';
    else if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0) reason = 'trading days and fees paid over time from an account that keeps its margin in place';
    else if (c.indexOf('stak') >= 0 || c.indexOf('restak') >= 0) reason = 'an unbroken staking position and rewards claimed and restaked on schedule';
    else if (c.indexOf('bridge') >= 0 || c === 'chain') reason = 'genuine crossings and on-chain activity on the far side, spread across weeks';
    else if (c.indexOf('rwa') >= 0 || c.indexOf('basis') >= 0 || c.indexOf('stable') >= 0) reason = 'a verified position held through full distribution periods, with payouts claimed from the protocol itself';
    return {
      text: `Why this may qualify: ${p.name} has announced no token, so nothing here is promised — but when protocols in this category have launched, they have typically weighted ${reason}. The plan above is built to leave exactly that record on ${chain}.`,
      cost: 'nothing beyond the plan itself',
      time: '5 minutes to understand before you start'
    };
  }

  /** One step rendered as a single string, with the same length window the model applies. */
  function renderStepText(step) {
    var s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Hold the position and check the protocol\'s own page.';
    return s;
  }

  /** The full six-step plan for a row, as rendered strings. */
  function buildFarmPlan(p) {
    var chain = firstChain(p);
    var capital = capitalTier(p);
    var hold = holdLength(p.age_days);
    var totals = planTotals(p);
    var moreChains = p.chains && p.chains.length > 1 ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}: repeat the core action there too if gas is cheap, since multi-chain users are the easiest for a protocol to recognise.` : '';
    var steps = [{
      text: `Use a fresh wallet that holds only the funds you plan to farm ${p.name} with, keep its seed phrase offline, and fund it with the gas token for ${chain} before you touch the app. Budget the whole plan at $${totals.low}–$${totals.high} all-in — the $${capital} position plus gas and fees — and about ${totals.hours} hours of active time across the ${hold}-day hold.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes'
    }];
    steps = steps.concat(coreActions(p, capital, chain));
    steps.push({
      text: `Keep the position open for at least ${hold} days and repeat the core action weekly, so the activity lands in more than one weekly snapshot of ${p.name}'s usage.${moreChains}`,
      cost: `the $${capital} stays in the position, plus about $2 of gas a week`,
      time: `${hold} days, 10 minutes a week`
    });
    steps.push(rationaleStep(p, chain));
    steps.push({
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes — never from a search result or a message — then write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes'
    });
    return steps.map(renderStepText);
  }

  // --- 4. hash state, filtering, sorting ---------------------------------------
  //
  // The hash is the view's address: search, filters, tab and the open protocol
  // all round-trip through it, so any view can be linked or screenshotted.

  function parseHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) view.q = params.get('q');
    if (params.get('p')) view.selected = params.get('p');
    if (params.get('category')) view.category = params.get('category');
    if (params.get('chain')) view.chain = params.get('chain');
    if (params.get('set')) view.set = params.get('set');
    if (params.get('conf')) view.conf = params.get('conf');
    if (params.get('tab')) view.tab = params.get('tab');
  }

  function syncHash() {
    var params = new URLSearchParams();
    if (view.q) params.set('q', view.q);
    if (view.category !== 'all') params.set('category', view.category);
    if (view.chain !== 'all') params.set('chain', view.chain);
    if (view.set !== 'all') params.set('set', view.set);
    if (view.conf !== 'all') params.set('conf', view.conf);
    if (view.tab !== 'board') params.set('tab', view.tab);
    if (view.selected) params.set('p', view.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  /** One row against the active filters and the (already normalised) search text. */
  function rowMatches(r, q) {
    if (view.category !== 'all' && (r.category || 'Uncategorised') !== view.category) return false;
    if (view.chain !== 'all' && (r.chains || []).indexOf(view.chain) < 0) return false;
    if (view.set !== 'all' && r.set !== view.set) return false;
    if (view.conf !== 'all' && confidenceTier(r.confidence).toLowerCase() !== view.conf) return false;
    if (!q) return true;
    var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
    return hay.indexOf(q) >= 0;
  }

  function visibleRows() {
    var q = view.q.trim().toLowerCase();
    return RADAR.rows.filter(function (r) { return rowMatches(r, q); });
  }

  /** The sortable value of a row for a column key; missing growth sorts as -Infinity. */
  function sortValue(r, key) {
    if (key === 'name') return r.name.toLowerCase();
    if (key === 'rank') return r.rank;
    if (key === 'tvl') return r.tvl_usd;
    if (key === 'growth') return r.change_7d === null ? -Infinity : r.change_7d;
    if (key === 'ratio') return r.implied_value_usd / r.tvl_usd;
    if (key === 'conf') return r.confidence;
    return r.implied_value_usd;
  }

  function applySort(list) {
    var key = view.sort;
    return list.slice().sort(function (a, b) {
      var av = sortValue(a, key);
      var bv = sortValue(b, key);
      if (av < bv) return -view.dir;
      if (av > bv) return view.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  // --- 5. section renderers ------------------------------------------------------

  function topBar() {
    return h('header', { class: 'top' },
      h('div', { class: 'brand' }, h('span', { class: 'mark' }), h('span', { class: 'brand-name', text: 'Token Radar' })),
      h('div', { class: 'top-meta' },
        h('span', null, 'Snapshot ', h('b', { text: RADAR.as_of })),
        h('span', null, 'Model ', h('b', { text: RADAR.model_version })),
        h('span', { text: 'Source: DefiLlama protocol index' })
      )
    );
  }

  function introBlock() {
    var totalImplied = RADAR.rows.reduce(function (n, r) { return n + r.implied_value_usd; }, 0);
    return h('section', { class: 'lede' },
      h('div', null,
        h('h1', null, RADAR.watchlist_size + ' watchlist protocols with no token yet, ', h('span', { class: 'hl', text: 'ranked by what a launch could be worth' })),
        h('p', { text: 'Every protocol here records no token. The radar prices each one the way the market already prices its traded peers — the median market-cap-to-TVL multiple of its own category, shrunk toward the global median when that category is thin — then adjusts for seven-day growth and for how long it has run tokenless. The watchlist (TVL at or above $' + Math.round(RADAR.floor_usd / 1e6) + 'M) is the floor; the board ranks every rankable pre-token protocol in the snapshot. Select any row for its arithmetic and its farm plan.' })
      ),
      h('div', { class: 'facts' },
        h('div', { class: 'fact' }, h('span', { text: 'Watchlist covered' }), h('b', { text: RADAR.watchlist_size + ' / ' + RADAR.watchlist_size })),
        h('div', { class: 'fact' }, h('span', { text: 'Pre-token rows scored' }), h('b', { text: String(RADAR.board_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Early rows beyond watchlist' }), h('b', { text: String(RADAR.early_size) })),
        h('div', { class: 'fact' }, h('span', { text: 'Combined implied value' }), h('b', { text: money(totalImplied) }))
      )
    );
  }

  /** The methodology strip: the pricing formula in words plus the calibration's headline figures. */
  function methodBand() {
    var covered = RADAR.rows.filter(function (r) { return r.set === 'watchlist'; }).length;
    function stat(label, value) { return h('div', { class: 'mstat' }, h('span', { text: label }), h('b', { text: value })); }
    return h('section', { class: 'method' },
      h('p', null, h('b', { text: 'How a value is made: ' }), 'implied value = TVL x peer multiple (shrunk toward the global median when a category has few traded peers) x growth factor x maturity factor. Confidence scores how deep and how tight the peer group behind each multiple is.'),
      h('div', { class: 'mstats' },
        stat('Protocols ranked', String(RADAR.board_size)),
        stat('Watchlist covered', covered + ' / ' + RADAR.watchlist_size),
        stat('Categories calibrated', String(RADAR.calibration.categories.length)),
        stat('Median peer multiple', multipleLabel(RADAR.model.base_multiple))
      )
    );
  }

  /** A labelled row of toggle buttons (Set / Confidence / View). */
  function pillGroup(label, options, current, onPick) {
    return h('div', { class: 'field' },
      h('span', { class: 'sub', text: label }),
      h('div', { class: 'tabs' }, options.map(function (o) {
        return h('button', { type: 'button', 'aria-pressed': current === o.value ? 'true' : 'false', text: o.label, onclick: function () { onPick(o.value); } });
      }))
    );
  }

  function buildControls() {
    var categories = Array.from(new Set(RADAR.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort();
    var chainCounts = {};
    RADAR.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { chainCounts[c] = (chainCounts[c] || 0) + 1; }); });
    var chains = Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a] || (a < b ? -1 : 1); });
    var search = h('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: view.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () {
      view.q = search.value; syncHash(); draw();
      // draw() rebuilds the controls, so hand focus and the caret back to the new search box.
      var again = document.getElementById('q');
      if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    });
    var catSelect = h('select', { id: 'category', 'aria-label': 'Filter by category' },
      h('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return h('option', { value: c, text: c, selected: c === view.category ? 'selected' : null }); })
    );
    catSelect.addEventListener('change', function () { view.category = catSelect.value; syncHash(); draw(); });
    var chainSelect = h('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      h('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return h('option', { value: c, text: c + ' (' + chainCounts[c] + ')', selected: c === view.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { view.chain = chainSelect.value; syncHash(); draw(); });
    return h('div', { class: 'controls' },
      h('div', { class: 'field' }, h('label', { for: 'q', text: 'Search' }), search),
      h('div', { class: 'field' }, h('label', { for: 'category', text: 'Category' }), catSelect),
      h('div', { class: 'field' }, h('label', { for: 'chain', text: 'Chain' }), chainSelect),
      pillGroup('Set', [
        { value: 'all', label: 'All rows' },
        { value: 'watchlist', label: 'Watchlist' },
        { value: 'early', label: 'Early' }
      ], view.set, function (v) { view.set = v; syncHash(); draw(); }),
      pillGroup('Confidence', [
        { value: 'all', label: 'All' },
        { value: 'high', label: 'High' },
        { value: 'medium', label: 'Med' },
        { value: 'low', label: 'Low' }
      ], view.conf, function (v) { view.conf = v; syncHash(); draw(); }),
      pillGroup('View', [
        { value: 'board', label: 'Pre-token board' },
        { value: 'live', label: 'Live tokens' }
      ], view.tab, function (v) { view.tab = v; syncHash(); draw(); }),
      h('span', { class: 'count', text: view.tab === 'board' ? visibleRows().length + ' of ' + RADAR.board_size + ' rows shown' : RADAR.live.length + ' live-token protocols' })
    );
  }

  /** A sortable column header; clicking toggles direction or switches column with a sensible default. */
  function columnHead(key, label, numeric) {
    var active = view.sort === key;
    return h('th', { scope: 'col', class: numeric ? 'numh' : null },
      h('button', { type: 'button', onclick: function () { if (view.sort === key) view.dir = -view.dir; else { view.sort = key; view.dir = key === 'name' || key === 'rank' ? 1 : -1; } draw(); } },
        label,
        active ? h('span', { class: 'arrow', 'aria-hidden': 'true', text: view.dir < 0 ? ' ↓' : ' ↑' }) : null
      )
    );
  }

  /** Up to two chain chips plus a "+N more" chip; an em dash when a row records no chains. */
  function chainBadges(chains) {
    if (!chains || chains.length === 0) return h('span', { class: 'sub', text: '—' });
    var shown = chains.slice(0, 2).map(function (c) { return h('span', { class: 'chip', text: c }); });
    if (chains.length > 2) shown.push(h('span', { class: 'chip', text: '+' + (chains.length - 2) + ' more' }));
    return h('div', { class: 'chips' }, shown);
  }

  /** One board row as a table row; the whole row opens the detail dialog. */
  function boardRowNode(r, max) {
    var tier = valueTier(r);
    var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
    return h('tr', {
      'data-selected': view.selected === r.slug ? 'true' : 'false',
      tabindex: '0',
      onclick: function () { showDetail(r.slug); },
      onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDetail(r.slug); } }
    },
      h('td', { class: 'num rank', text: String(r.rank) }),
      h('td', null, h('div', { class: 'name' }, h('b', { text: r.name }), h('span', { class: 'slug', text: r.slug }))),
      h('td', null, h('span', { text: r.category || 'Uncategorised' }), ' ', h('span', { class: 'badge ' + (r.set === 'watchlist' ? 'wl' : 'early'), text: r.set === 'watchlist' ? 'WATCHLIST' : 'EARLY' })),
      h('td', null, chainBadges(r.chains)),
      h('td', { class: 'num', text: money(r.tvl_usd) }),
      h('td', { class: 'num ' + growthClass, text: r.change_7d === null ? 'n/a' : pctChange(r.change_7d) }),
      h('td', null, h('div', { class: 'implied' },
        h('div', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
        h('span', { class: 'num', text: money(r.implied_value_usd) })
      )),
      h('td', { class: 'num', text: (r.implied_value_usd / r.tvl_usd).toFixed(2) + 'x' }),
      h('td', { class: 'num' }, h('span', { class: 'conf conf-' + confidenceTier(r.confidence), text: r.confidence + ' · ' + confidenceTier(r.confidence) })),
      h('td', null, h('span', { class: 'badge tier tier-' + tier.letter, title: tier.name, text: tier.letter }))
    );
  }

  function boardPanel() {
    var list = applySort(visibleRows());
    if (list.length === 0) {
      return h('div', { class: 'panel' }, h('div', { class: 'empty' },
        h('h2', { text: 'No protocol matches that filter' }),
        h('p', { text: 'Clear the search or pick another category, chain or set to see the board again.' }),
        h('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { view.q = ''; view.category = 'all'; view.chain = 'all'; view.set = 'all'; view.conf = 'all'; syncHash(); draw(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = h('tbody');
    list.forEach(function (r) { tbody.appendChild(boardRowNode(r, max)); });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { text: 'Pre-token protocols, strongest implied value first. Select a row for its model breakdown and farm plan.' }),
          h('thead', null, h('tr', null,
            columnHead('rank', 'Rank'),
            columnHead('name', 'Protocol'),
            h('th', { scope: 'col' }, h('button', { type: 'button', class: 'plain', text: 'Category' })),
            h('th', { scope: 'col' }, h('button', { type: 'button', class: 'plain', text: 'Chains' })),
            columnHead('tvl', 'TVL', true),
            columnHead('growth', '7d', true),
            columnHead('implied', 'Implied value', true),
            columnHead('ratio', 'Impl./TVL', true),
            columnHead('conf', 'Confidence', true),
            h('th', { scope: 'col' }, h('button', { type: 'button', text: 'Tier' }))
          )),
          tbody
        )
      )
    );
  }

  function livePanel() {
    var tbody = h('tbody');
    RADAR.live.forEach(function (r) {
      tbody.appendChild(h('tr', null,
        h('td', { class: 'num rank', text: 'live' }),
        h('td', null, h('div', { class: 'name' }, h('b', { text: r.name }), h('span', { class: 'slug', text: r.slug }))),
        h('td', null, h('span', { text: r.category || 'Uncategorised' })),
        h('td', null, chainBadges(r.chains)),
        h('td', { class: 'num', text: money(r.tvl_usd) }),
        h('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: pctChange(r.change_7d) }),
        h('td', null, h('div', { class: 'implied' }, h('span', { class: 'num', text: money(r.mcap_usd) }))),
        h('td', { class: 'num', text: r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + 'x' : 'n/a' }),
        h('td', null, h('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return h('div', { class: 'panel' },
      h('div', { class: 'table-wrap' },
        h('table', null,
          h('caption', { text: 'Already trading: the largest live-token protocols in the snapshot. They are never ranked — but their market-cap-to-TVL ratios are the peers the pre-token board is priced from, category by category.' }),
          h('thead', null, h('tr', null,
            h('th', { scope: 'col' }, h('button', { type: 'button', text: 'Status' })),
            h('th', { scope: 'col' }, h('button', { type: 'button', text: 'Protocol' })),
            h('th', { scope: 'col' }, h('button', { type: 'button', text: 'Category' })),
            h('th', { scope: 'col' }, h('button', { type: 'button', text: 'Chains' })),
            h('th', { scope: 'col', class: 'numh' }, h('button', { type: 'button', text: 'TVL' })),
            h('th', { scope: 'col', class: 'numh' }, h('button', { type: 'button', text: '7d' })),
            h('th', { scope: 'col', class: 'numh' }, h('button', { type: 'button', text: 'Market cap' })),
            h('th', { scope: 'col', class: 'numh' }, h('button', { type: 'button', text: 'Mcap/TVL' })),
            h('th', { scope: 'col' }, h('button', { type: 'button', text: 'Token' }))
          )),
          tbody
        )
      )
    );
  }

  /** The calibration table inside the model panel: board categories only, deepest peer groups first. */
  function calibrationGrid() {
    var cal = RADAR.calibration;
    var boardCats = {};
    RADAR.rows.forEach(function (r) { if (r.category) boardCats[r.category] = true; });
    var entries = cal.categories.filter(function (c) { return boardCats[c.category]; });
    entries.sort(function (a, b) { return b.peers - a.peers || (a.category < b.category ? -1 : 1); });
    var tbody = h('tbody');
    entries.forEach(function (c) {
      var full = c.peers >= cal.shrink_threshold;
      tbody.appendChild(h('tr', null,
        h('td', { text: c.category }),
        h('td', { class: 'num', text: String(c.peers) }),
        h('td', { class: 'num', text: multipleLabel(c.multiple) }),
        h('td', { class: 'sub', text: full ? 'Category median, applied in full to its pre-token rows' : 'Thin group — its median is shrunk toward the global median, weight ' + c.peers + '/(' + c.peers + '+' + cal.shrink_k + ')' })
      ));
    });
    tbody.appendChild(h('tr', null,
      h('td', null, h('b', { text: 'All traded protocols (global median)' })),
      h('td', { class: 'num', text: String(cal.global_peers) }),
      h('td', { class: 'num', text: multipleLabel(cal.global_multiple) }),
      h('td', { class: 'sub', text: 'The shrinkage target for thin categories; applied outright where a category has no traded peers' })
    ));
    return h('table', null,
      h('thead', null, h('tr', null,
        h('th', { scope: 'col', text: 'Category' }),
        h('th', { scope: 'col', class: 'numh', text: 'Traded peers' }),
        h('th', { scope: 'col', class: 'numh', text: 'Median mcap / TVL' }),
        h('th', { scope: 'col', text: 'How it is used' })
      )),
      tbody
    );
  }

  function modelSection() {
    var m = RADAR.model;
    var cal = RADAR.calibration;
    return h('section', { class: 'panel model' },
      h('h2', { text: 'How implied value is computed' }),
      h('p', null, 'There is no flat house multiple. The snapshot itself contains ', h('b', { text: cal.global_peers + ' protocols that already trade' }), ' (a market cap is recorded; centralised exchanges are set aside, since an exchange token against exchange TVL prices nothing else). For each category, the model takes the ', h('b', { text: 'median market-cap-to-TVL ratio' }), ' of that category’s traded protocols and prices its pre-token protocols at that multiple of their own TVL. A median, so one freak ratio moves nothing. A category with fewer than ', h('b', { text: cal.shrink_threshold + ' traded peers' }), ' is thin, so its median is ', h('b', { text: 'shrunk toward the global median' }), ' of ', h('b', { text: multipleLabel(cal.global_multiple) }), ' with weight n/(n+' + cal.shrink_k + ') — a one-peer category moves the price only a seventh of the way. Every multiple is clamped to ', h('b', { text: multipleLabel(cal.multiple_floor) + '–' + multipleLabel(cal.multiple_cap) }), ' before use. Each row also carries a ', h('b', { text: 'confidence score' }), ': how many peers priced it and how tightly their multiples agree (IQR on a log scale).'),
      h('div', { class: 'formula', text: 'implied = round( tvl x category_multiple x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') )' }),
      h('p', { text: 'Two adjustments follow. Growth: a protocol adding TVL is worth more than one bleeding it, so the seven-day change moves the estimate by up to half its (clamped) size. Maturity: a protocol that has run for years with no token has demonstrated the staying power a launch rewards, so the estimate ramps from ' + m.maturity_floor + 'x to ' + (m.maturity_floor + m.maturity_range) + 'x across ' + m.maturity_days + ' days of age; an unknown listing date counts as ' + m.unknown_age_days + ' days. The same function scores every row — no protocol name is special-cased, and every row of the board records the exact multiple it was priced with.' }),
      h('h3', { text: 'The calibration, from this snapshot' }),
      calibrationGrid(),
      h('h3', { text: 'What the board covers' }),
      h('ul', null,
        h('li', null, h('b', { text: 'Watchlist: ' }), RADAR.watchlist_size + ' protocols at or above $' + Math.round(RADAR.floor_usd / 1e6) + 'M TVL with no token on record, none of them a wrapped, staked or bridged product or a versioned pool of another protocol. Every one is on the board.'),
        h('li', null, h('b', { text: 'Early radar: ' }), RADAR.early_size + ' more pre-token protocols beyond the watchlist, held to the same definition, down to the snapshot’s own $5M inclusion floor — together the board ranks every rankable pre-token protocol in the snapshot.'),
        h('li', null, h('b', { text: 'Tiers: ' }), 'S (Prime) at $1B+ implied, A (Strong) at $250M+, B (Established) at $50M+, C (Emerging) at $10M+, D (Speculative) below.'),
        h('li', null, h('b', { text: 'Farm plans: ' }), 'each row’s plan is generated from its category and chains — the two core actions are the ones that category’s mechanics reward, with the capital, hold and weekly cadence its size and age call for. No token is announced for any of them; a plan is a way to be a genuine user early, not a promise of a reward.')
      )
    );
  }

  // --- 6. detail dialog and the render loop --------------------------------------

  var detailDialog = h('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  detailDialog.addEventListener('close', function () { view.selected = null; syncHash(); draw(); });

  /** Explain, for one row, where its multiple came from: full median, shrunk median, or the global fallback. */
  function peerNote(row) {
    var cal = RADAR.calibration;
    var entry = null;
    cal.categories.forEach(function (c) { if (c.category === row.category) entry = c; });
    if (entry && entry.peers >= cal.shrink_threshold) {
      return 'Median market cap / TVL of the ' + entry.peers + ' traded ' + row.category + ' protocols in this snapshot, applied in full.';
    }
    if (entry) {
      return 'Raw median of ' + entry.peers + ' traded ' + (row.category || '') + ' peer' + (entry.peers === 1 ? '' : 's') + ', shrunk toward the global median (' + multipleLabel(cal.global_multiple) + ') with weight ' + entry.peers + '/(' + entry.peers + '+' + cal.shrink_k + ') because the group is thin.';
    }
    return 'No traded peers in this category, so the global median of ' + cal.global_peers + ' traded protocols applies.';
  }

  /** One line of the detail equation: a label (with an optional explanation) and its value. */
  function equationRow(label, value, why) {
    return h('div', { class: 'row' },
      h('div', null, h('span', { text: label }), why ? h('span', { class: 'why', text: why }) : null),
      h('b', { class: 'num', text: value })
    );
  }

  /** One farm step as a list item: bold action text, then the cost/time tail in muted text. */
  function stepItem(s) {
    var at = s.indexOf(' Cost: ');
    var action = at >= 0 ? s.slice(0, at) : s;
    var tail = at >= 0 ? s.slice(at + 1) : '';
    return h('li', null, h('b', { text: action }), h('span', { class: 'cost', text: tail }));
  }

  function showDetail(slug) {
    var row = RADAR.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    view.selected = slug;
    syncHash();
    var m = RADAR.model;
    var tier = valueTier(row);
    var growthPct = Math.min(m.growth_cap, Math.max(m.growth_floor, row.change_7d === null ? 0 : row.change_7d));
    var recomputed = recomputeImplied(row);
    detailDialog.textContent = '';
    detailDialog.appendChild(h('div', { class: 'detail-head' },
      h('div', null,
        h('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + RADAR.board_size + ' · ' + RADAR.model_version }),
        h('h2', { id: 'detail-title', text: row.name }),
        h('p', { class: 'sub', text: (row.category || 'Uncategorised') + ' · ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'no chains recorded') }),
        h('div', { class: 'badges' },
          h('span', { class: 'badge ' + (row.set === 'watchlist' ? 'wl' : 'early'), text: row.set === 'watchlist' ? 'WATCHLIST' : 'EARLY RADAR' }),
          h('span', { class: 'badge tier tier-' + tier.letter, text: 'TIER ' + tier.letter + ' · ' + tier.name }),
          h('span', { class: 'badge', text: 'NO TOKEN ON RECORD' })
        )
      ),
      h('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { detailDialog.close(); } })
    ));
    detailDialog.appendChild(h('section', { class: 'detail-section' },
      h('div', { class: 'stats' },
        h('div', { class: 'stat' }, h('span', { text: 'TVL' }), h('b', { class: 'num', text: money(row.tvl_usd) })),
        h('div', { class: 'stat' }, h('span', { text: 'Implied value' }), h('b', { class: 'num', text: money(row.implied_value_usd) })),
        h('div', { class: 'stat' }, h('span', { text: '7d change' }), h('b', { class: 'num ' + (row.change_7d !== null && row.change_7d >= 0 ? 'pos' : 'neg'), text: pctChange(row.change_7d) })),
        h('div', { class: 'stat' }, h('span', { text: 'Age tokenless' }), h('b', { class: 'num', text: ageLabel(row.age_days) + (row.listed_at ? '' : '') }))
      )
    ));
    detailDialog.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Why this value' }),
      h('div', { class: 'equation' },
        equationRow('TVL', money(row.tvl_usd), 'Total value locked, from the snapshot of ' + RADAR.as_of + (row.listed_at ? '. First tracked ' + row.listed_at + '.' : '. No listing date recorded.')),
        equationRow('x Peer multiple (raw → used)', multipleLabel(row.peer_multiple) + ' → ' + multipleLabel(row.multiple_used), peerNote(row)),
        equationRow('x Growth factor', 'x' + row.growth_mult.toFixed(4), 'Seven-day TVL change of ' + pctChange(row.change_7d) + ', clamped to ' + growthPct.toFixed(2) + '% inside [' + m.growth_floor + '%, +' + m.growth_cap + '%] and weighted x' + m.growth_weight + '.'),
        equationRow('x Maturity factor', 'x' + row.maturity_mult.toFixed(4), 'Age ' + (row.age_days === null ? 'unknown, counted as ' + m.unknown_age_days + ' days' : row.age_days + ' days') + ' on the ' + m.maturity_floor + 'x to ' + (m.maturity_floor + m.maturity_range) + 'x ramp over ' + m.maturity_days + ' days.'),
        h('div', { class: 'row total' },
          h('div', null, h('span', { text: '= Implied value' }), h('span', { class: 'why', text: 'What a token launch at peer valuations would imply. An estimate, not a price.' })),
          h('b', { class: 'num', text: money(row.implied_value_usd) })
        )
      ),
      h('div', { class: 'confbox' },
        h('div', { class: 'confhead' }, h('span', { text: 'Confidence' }), h('b', { text: row.confidence + ' / 100 · ' + confidenceTier(row.confidence) })),
        h('div', { class: 'meter', 'aria-hidden': 'true' }, h('i', { style: 'width:' + row.confidence + '%' })),
        h('p', { class: 'why', text: 'From ' + row.peer_count + ' traded peer' + (row.peer_count === 1 ? '' : 's') + ' in this category and how tightly their multiples agree. Deeper, tighter peer groups score higher.' })
      ),
      h('p', { class: 'verify', html: null }, 'This page recomputes the row from the snapshot figures as ', h('b', { text: money(recomputed) }), recomputed === row.implied_value_usd ? ' — the same number board.json carries.' : ' — which differs from the board: the data would be stale.')
    ));
    var steps = buildFarmPlan(row);
    var totals = planTotals(row);
    detailDialog.appendChild(h('section', { class: 'detail-section' },
      h('h3', { text: 'Farm plan' }),
      h('p', { class: 'plansum', text: 'Estimated total: $' + row.est_cost_usd.low + '–$' + row.est_cost_usd.high + ' all-in (position plus gas and fees) · about ' + row.est_hours + ' hours of active time across the ' + totals.hold + '-day hold.' }),
      h('ol', { class: 'steps' }, steps.map(stepItem))
    ));
    if (typeof detailDialog.showModal === 'function') {
      if (!detailDialog.open) detailDialog.showModal();
    } else {
      detailDialog.setAttribute('open', '');
    }
  }

  /** Rebuild the whole page from the current view state. */
  function draw() {
    mount.textContent = '';
    var shell = h('div', { class: 'shell' });
    shell.appendChild(topBar());
    shell.appendChild(introBlock());
    if (view.tab === 'board') shell.appendChild(methodBand());
    shell.appendChild(buildControls());
    if (view.tab === 'board') {
      shell.appendChild(boardPanel());
      shell.appendChild(modelSection());
    } else {
      shell.appendChild(livePanel());
    }
    shell.appendChild(h('p', { class: 'foot', text: 'Implied value is a model built from one frozen snapshot (' + RADAR.source + '), not a price, a prediction or financial advice. No protocol here has announced a token.' }));
    mount.appendChild(shell);
    mount.setAttribute('aria-busy', 'false');
    if (!detailDialog.isConnected) mount.appendChild(detailDialog);
    if (view.selected) showDetail(view.selected);
  }

  parseHash();
  draw();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && detailDialog.open) detailDialog.close();
  });
})();
