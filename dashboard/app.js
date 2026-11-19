// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board with search and filters, a per-protocol detail view with the model's arithmetic
// and the protocol's farm plan, the live-token set the calibration is priced from, and the model
// itself. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', set: 'all', conf: 'all', tab: 'board', sort: 'implied', dir: -1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  // A multiple as the page states it: 'x' and up to four decimals, trailing zeros trimmed but one kept.
  function fmtMult(n) { return 'x' + Number(n).toFixed(4).replace(/0+$/, '').replace(/\.$/, '.0'); }

  // The model in one function: the page recomputes a row from the snapshot figures and the multiple
  // the row was scored with, and checks the number board.json carries, so the page's code and the
  // board's data are visibly the same arithmetic.
  function impliedOf(row) {
    var model = DATA.model;
    var growth = Math.min(model.growth_cap, Math.max(model.growth_floor, row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * model.growth_weight;
    var age = row.age_days === null || row.age_days === undefined ? model.unknown_age_days : row.age_days;
    var maturity = model.maturity_floor + (Math.min(Math.max(age, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
    return Math.max(1, Math.round(row.tvl_usd * row.base_multiple * growthMult * maturity));
  }

  // A row's confidence tier, from its model confidence score: how deep and how tight its peer group is.
  function confTierOf(score) {
    if (score >= 60) return 'High';
    if (score >= 40) return 'Medium';
    return 'Low';
  }

  // A row's tier, from its implied value: the board's own scale, stated in the model section.
  function tierOf(row) {
    var v = row.implied_value_usd;
    if (v >= 1e9) return { letter: 'S', name: 'Prime' };
    if (v >= 2.5e8) return { letter: 'A', name: 'Strong' };
    if (v >= 5e7) return { letter: 'B', name: 'Established' };
    if (v >= 1e7) return { letter: 'C', name: 'Emerging' };
    return { letter: 'D', name: 'Speculative' };
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ---------------------------------------------------------------------------
  // The farm plan generator: the same derivation lib/model.ts writes to board.json — category,
  // chains, TVL and age decide the actions, the capital, the hold and every cost and time.
  // No name is special-cased. (Kept in step with the model, word for word.)
  // ---------------------------------------------------------------------------
  function chainOf(p) { return p.chains && p.chains.length > 0 ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function gasFor(chain) { return chain === 'Ethereum' ? 'about $12 of gas' : 'about $2 of gas'; }
  function gasUsdFor(chain) { return chain === 'Ethereum' ? 12 : 2; }

  // The plan's totals, from the same inputs as its steps (mirrors farmTotals in lib/model.ts):
  // capital plus setup and weekly gas across the hold, and 45 minutes plus 10 a week of time.
  function farmTotals(p) {
    var gas = gasUsdFor(chainOf(p));
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var weeks = Math.ceil(hold / 7);
    var feesLow = 4 * gas + weeks * gas;
    return { low: capital + feesLow, high: capital + feesLow + weeks * gas + 15, hours: Math.round(((45 + 10 * weeks) / 60) * 10) / 10, capital: capital, hold: hold };
  }

  function coreSteps(p, capital, chain) {
    var c = (p.category || '').toLowerCase();
    var name = p.name;
    var gas = gasFor(chain);
    if (c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) {
      return [
        { text: `Deposit $${capital} of the main collateral asset (ETH or a liquid staking token) into a ${name} vault on ${chain} and mint its stablecoin against it, keeping the collateral ratio above 200% so the position survives a sharp drop.`, cost: `$${capital} of collateral and ${gas}`, time: '15 minutes to set up' },
        { text: `Park the minted stablecoin in ${name}'s own stability pool or savings rate if it offers one, so both sides of the position — the vault and the stablecoin — sit in your wallet's history.`, cost: 'no extra capital, the minted coins are reused', time: '10 minutes' }
      ];
    }
    if (c.indexOf('lend') >= 0) {
      return [
        { text: `Supply $${capital} of USDC to ${name}'s main market on ${chain}; if the market lists ETH or a stablecoin pair you already hold, supply that instead so the deposit is a real lending position, not a pass-through.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
        { text: `Borrow no more than 40% of what your collateral allows against the position and re-supply the borrowed asset once, then leave the loop alone: a live borrow is the usage lending protocols weigh most, and a conservative one will not be liquidated by an ordinary dip.`, cost: 'the borrow is covered by your own collateral', time: '10 minutes, then nothing weekly but a health check' }
      ];
    }
    if (c.indexOf('dex') >= 0) {
      return [
        { text: `Swap $${capital} of USDC for the chain's main asset and back on ${name} on ${chain}, in two or three separate transactions on different days, so your wallet builds a genuine trading history rather than one wash-sized trade.`, cost: `$${capital} of trading capital and ${gas} per swap`, time: '10 minutes per swap' },
        { text: `Add $${capital} as liquidity to ${name}'s busiest stable or majors pool on ${chain} and keep the LP position open; liquidity that stays through a full week counts for more than volume that flashes in and out.`, cost: `$${capital} in the pool, earning its trading fees`, time: '15 minutes to set up' }
      ];
    }
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0) {
      return [
        { text: `Deposit $${capital} of USDC into a ${name} vault on ${chain} — pick the vault with the longest track record, not the highest advertised yield — and keep the vault shares in the wallet that deposited.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
        { text: `Once a month, add a small top-up or move a slice of the position to a second ${name} vault on ${chain}, so the wallet shows continuing allocation decisions rather than a single forgotten deposit.`, cost: 'about $25 per top-up and $2 of gas', time: '10 minutes a month' }
      ];
    }
    if (c.indexOf('yield') >= 0 || c.indexOf('farm') >= 0 || c.indexOf('liquidity manager') >= 0) {
      return [
        { text: `Deposit $${capital} of USDC (or the stable pair the vault asks for) into ${name}'s main vault on ${chain} and keep the receipt shares; a managed position that compounds is exactly the usage a yield protocol can verify later.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
        { text: `Claim any rewards the vault pays each week and redeposit them into the same ${name} vault, so the wallet's history shows the full deposit–earn–compound loop the product is built around.`, cost: 'about $2 of gas a week', time: '10 minutes a week' }
      ];
    }
    if (c.indexOf('rwa') >= 0) {
      return [
        { text: `Complete ${name}'s onboarding or allowlist step if it runs one, then mint $${capital} of its yield-bearing asset on ${chain}; for real-world-asset protocols the verified, held position is the whole game.`, cost: `$${capital} of capital and ${gas}, plus any onboarding fee it names`, time: '20 minutes including onboarding' },
        { text: `Hold the asset through at least one full distribution or interest period on ${chain} and claim the payout from ${name}'s own page, so the wallet shows a complete hold-and-receive cycle.`, cost: 'nothing while you hold', time: 'one distribution period' }
      ];
    }
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0 || c.indexOf('option') >= 0 || c.indexOf('synthetic') >= 0) {
      return [
        { text: `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small, hedged position — long the asset you hold elsewhere or a tiny short — sized so a bad week cannot liquidate it.`, cost: `$${capital} of margin and ${gas}`, time: '20 minutes to set up' },
        { text: `Trade a modest amount each week on ${name} — adjust the hedge, roll it, or open and close one small position — so the wallet accumulates real trading days, the metric derivatives venues can actually verify.`, cost: 'about $2 of gas and normal trading fees a week', time: '15 minutes a week' }
      ];
    }
    if (c.indexOf('basis') >= 0) {
      return [
        { text: `Deposit $${capital} of USDC into ${name}'s basis vault on ${chain} and keep the shares; the strategy only exists while capital stays in, so an uninterrupted hold is the signal.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
        { text: `Claim the vault's yield from ${name}'s page each month and redeposit it, adding one claim-and-compound cycle per period to the wallet's history.`, cost: 'about $2 of gas a month', time: '10 minutes a month' }
      ];
    }
    if (c.indexOf('stak') >= 0 || c.indexOf('restak') >= 0) {
      return [
        { text: `Stake $${capital} of ${chain}'s native staking asset through ${name} and keep the receipt token in the same wallet; unstaking and restaking elsewhere breaks the history you are building.`, cost: `$${capital} of the staking asset and ${gas}`, time: '15 minutes to set up' },
        { text: `Claim staking rewards from ${name} each month and restake them, so the position grows by the protocol's own yield rather than by fresh deposits alone.`, cost: 'about $2 of gas a month', time: '10 minutes a month' }
      ];
    }
    if (c === 'chain') {
      return [
        { text: `Bridge $${capital} of USDC onto ${name}'s chain and keep it there: hold a balance, pay gas in the native token and make the chain itself your home chain for this farm.`, cost: `$${capital} moved over and a few dollars of bridge and gas fees`, time: '20 minutes to set up' },
        { text: `Use two or three of the chain's native apps each week — a swap, a lending deposit, a name or NFT mint — so the wallet reads as a real resident of ${name}, not a tourist.`, cost: 'about $2 of gas a week', time: '15 minutes a week' }
      ];
    }
    if (c.indexOf('insurance') >= 0) {
      return [
        { text: `Buy $${capital} of cover from ${name} on ${chain} against a position you genuinely hold — a lending deposit or LP position — for the longest term it offers at that size.`, cost: `the cover premium on $${capital}, typically a few dollars a month`, time: '15 minutes to set up' },
        { text: `Renew the cover when it lapses rather than letting it expire, so the wallet shows continuous protected usage of ${name} across more than one period.`, cost: 'the renewal premium', time: '10 minutes per renewal' }
      ];
    }
    if (c.indexOf('stable') >= 0 || c.indexOf('algo') >= 0) {
      return [
        { text: `Mint or deposit $${capital} through ${name} on ${chain} to hold its stable asset (or the staked form of it), using the protocol's own mint page rather than only buying on an exchange.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
        { text: `Use the stable asset once a week — a payment, a swap, or a deposit into a partner market ${name} lists — so the wallet shows the coin in circulation, not just minted and idle.`, cost: 'about $2 of gas a week', time: '10 minutes a week' }
      ];
    }
    if (c.indexOf('bridge') >= 0) {
      return [
        { text: `Bridge $${capital} of USDC from ${chain} to a second chain ${name} supports, then bridge a smaller amount back a week later, so the wallet has genuine two-way crossings rather than a single hop.`, cost: `$${capital} moved and a few dollars of bridge fees`, time: '20 minutes per crossing' },
        { text: `After each crossing, use the bridged funds in one app on the destination chain — a swap or a deposit — before moving on, which is the behaviour bridges say they reward when they launch.`, cost: 'about $2 of gas per use', time: '10 minutes per crossing' }
      ];
    }
    if (c.indexOf('index') >= 0) {
      return [
        { text: `Buy $${capital} of ${name}'s index token on ${chain} through its own mint page if it has one, and hold the token in the minting wallet.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
        { text: `Add a small top-up each month rather than trading in and out, so the wallet shows the steady holding pattern index products are built for.`, cost: 'about $25 per top-up', time: '10 minutes a month' }
      ];
    }
    if (c.indexOf('payment') >= 0 || c.indexOf('card') >= 0) {
      return [
        { text: `Fund a ${name} account or card with $${capital} from your wallet on ${chain}, completing whatever identity step the product itself requires.`, cost: `$${capital} of funding and any fee the product names`, time: '20 minutes to set up' },
        { text: `Make real payments with ${name} each week — ordinary spending, not transfers to yourself — since transaction count from genuine use is the only history a payments product can reward.`, cost: 'your normal spending, no extra capital', time: 'a few minutes a week' }
      ];
    }
    if (c.indexOf('prediction') >= 0) {
      return [
        { text: `Fund $${capital} on ${name} and take small positions in two or three liquid markets you have an actual view on, sized so being wrong costs a few dollars.`, cost: `$${capital} of funding and normal market fees`, time: '20 minutes to set up' },
        { text: `Trade once a week — open, adjust or settle a position — and claim settlements from ${name}'s own page, building the steady participation record prediction markets can verify.`, cost: 'a few dollars of positions a week', time: '15 minutes a week' }
      ];
    }
    if (c.indexOf('launchpad') >= 0) {
      return [
        { text: `Register the wallet with ${name} on ${chain} and complete its participation steps (allowlist, KYC where the sale itself requires it) before any sale opens, not after.`, cost: 'no capital until a sale you choose', time: '20 minutes to register' },
        { text: `Take a small allocation — around $${capital} — in one sale and hold whatever it distributes for at least a month, rather than flipping it on the first day.`, cost: `$${capital} only in a sale you have read`, time: '15 minutes per sale' }
      ];
    }
    return [
      { text: `Deposit $${capital} of USDC into ${name} on ${chain} through its main app and keep the position open; use the product the way its own documentation describes, not a side door.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Return to ${name} once a week for one real action — a deposit, a claim, a vote or a setting change — so the wallet accumulates the repeated, dated usage that distinguishes a user from a passer-by.`, cost: 'about $2 of gas a week', time: '10 minutes a week' }
    ];
  }

  function whyStep(p, chain) {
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

  function stepText(step) {
    var s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
    if (s.length > 600) s = s.slice(0, 596) + '...';
    if (s.length < 20) s = s + ' Hold the position and check the protocol\'s own page.';
    return s;
  }

  function farmSteps(p) {
    var chain = chainOf(p);
    var capital = capitalFor(p);
    var hold = holdDaysFor(p.age_days);
    var totals = farmTotals(p);
    var moreChains = p.chains && p.chains.length > 1 ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}: repeat the core action there too if gas is cheap, since multi-chain users are the easiest for a protocol to recognise.` : '';
    return [
      {
        text: `Use a fresh wallet that holds only the funds you plan to farm ${p.name} with, keep its seed phrase offline, and fund it with the gas token for ${chain} before you touch the app. Budget the whole plan at $${totals.low}–$${totals.high} all-in — the $${capital} position plus gas and fees — and about ${totals.hours} hours of active time across the ${hold}-day hold.`,
        cost: 'under $3 of gas for the first transaction',
        time: '5 minutes'
      }
    ].concat(coreSteps(p, capital, chain)).concat([
      {
        text: `Keep the position open for at least ${hold} days and repeat the core action weekly, so the activity lands in more than one weekly snapshot of ${p.name}'s usage.${moreChains}`,
        cost: `the $${capital} stays in the position, plus about $2 of gas a week`,
        time: `${hold} days, 10 minutes a week`
      },
      whyStep(p, chain),
      {
        text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes — never from a search result or a message — then write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
        cost: 'no fee to check, and never pay to claim',
        time: '10 minutes'
      }
    ]).map(stepText);
  }

  // ---------------------------------------------------------------------------
  // State in the hash, so a view — the board, a filter, one protocol — is a link.
  // ---------------------------------------------------------------------------
  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('set')) state.set = params.get('set');
    if (params.get('conf')) state.conf = params.get('conf');
    if (params.get('tab')) state.tab = params.get('tab');
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.set !== 'all') params.set('set', state.set);
    if (state.conf !== 'all') params.set('conf', state.conf);
    if (state.tab !== 'board') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function rows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.set !== 'all' && r.set !== state.set) return false;
      if (state.conf !== 'all' && confTierOf(r.confidence).toLowerCase() !== state.conf) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'rank') { av = a.rank; bv = b.rank; }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'ratio') { av = a.implied_value_usd / a.tvl_usd; bv = b.implied_value_usd / b.tvl_usd; }
      else if (key === 'conf') { av = a.confidence; bv = b.confidence; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { class: 'brand-name', text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', null, 'Snapshot ', el('b', { text: DATA.as_of })),
        el('span', null, 'Model ', el('b', { text: DATA.model_version })),
        el('span', { text: 'Source: DefiLlama protocol index' })
      )
    );
  }

  function lede() {
    var totalImplied = DATA.rows.reduce(function (n, r) { return n + r.implied_value_usd; }, 0);
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', null, DATA.watchlist_size + ' watchlist protocols with no token yet, ', el('span', { class: 'hl', text: 'ranked by what a launch could be worth' })),
        el('p', { text: 'Every protocol here records no token. The radar prices each one the way the market already prices its traded peers — the median market-cap-to-TVL multiple of its own category, shrunk toward the global median when that category is thin — then adjusts for seven-day growth and for how long it has run tokenless. The watchlist (TVL at or above $' + Math.round(DATA.floor_usd / 1e6) + 'M) is the floor; the board ranks every rankable pre-token protocol in the snapshot. Select any row for its arithmetic and its farm plan.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: DATA.watchlist_size + ' / ' + DATA.watchlist_size })),
        el('div', { class: 'fact' }, el('span', { text: 'Pre-token rows scored' }), el('b', { text: String(DATA.board_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early rows beyond watchlist' }), el('b', { text: String(DATA.early_size) })),
        el('div', { class: 'fact' }, el('span', { text: 'Combined implied value' }), el('b', { text: fmtUsd(totalImplied) }))
      )
    );
  }

  // The methodology strip: the formula in words and the calibration's live figures, from data.js.
  function methodStrip() {
    var covered = DATA.rows.filter(function (r) { return r.set === 'watchlist'; }).length;
    function stat(label, value) { return el('div', { class: 'mstat' }, el('span', { text: label }), el('b', { text: value })); }
    return el('section', { class: 'method' },
      el('p', null, el('b', { text: 'How a value is made: ' }), 'implied value = TVL x peer multiple (shrunk toward the global median when a category has few traded peers) x growth factor x maturity factor. Confidence scores how deep and how tight the peer group behind each multiple is.'),
      el('div', { class: 'mstats' },
        stat('Protocols ranked', String(DATA.board_size)),
        stat('Watchlist covered', covered + ' / ' + DATA.watchlist_size),
        stat('Categories calibrated', String(DATA.calibration.categories.length)),
        stat('Median peer multiple', fmtMult(DATA.model.base_multiple))
      )
    );
  }

  function segmented(label, options, current, onPick) {
    return el('div', { class: 'field' },
      el('span', { class: 'sub', text: label }),
      el('div', { class: 'tabs' }, options.map(function (o) {
        return el('button', { type: 'button', 'aria-pressed': current === o.value ? 'true' : 'false', text: o.label, onclick: function () { onPick(o.value); } });
      }))
    );
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Uncategorised'; }))).sort();
    var chainCounts = {};
    DATA.rows.forEach(function (r) { (r.chains || []).forEach(function (c) { chainCounts[c] = (chainCounts[c] || 0) + 1; }); });
    var chains = Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a] || (a < b ? -1 : 1); });
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () {
      state.q = search.value; writeHash(); render();
      // render() rebuilds the controls, so hand focus and the caret back to the new search box.
      var again = document.getElementById('q');
      if (again) { again.focus(); again.setSelectionRange(again.value.length, again.value.length); }
    });
    var catSelect = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      categories.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    catSelect.addEventListener('change', function () { state.category = catSelect.value; writeHash(); render(); });
    var chainSelect = el('select', { id: 'chain', 'aria-label': 'Filter by chain' },
      el('option', { value: 'all', text: 'All chains' }),
      chains.map(function (c) { return el('option', { value: c, text: c + ' (' + chainCounts[c] + ')', selected: c === state.chain ? 'selected' : null }); })
    );
    chainSelect.addEventListener('change', function () { state.chain = chainSelect.value; writeHash(); render(); });
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), catSelect),
      el('div', { class: 'field' }, el('label', { for: 'chain', text: 'Chain' }), chainSelect),
      segmented('Set', [
        { value: 'all', label: 'All rows' },
        { value: 'watchlist', label: 'Watchlist' },
        { value: 'early', label: 'Early' }
      ], state.set, function (v) { state.set = v; writeHash(); render(); }),
      segmented('Confidence', [
        { value: 'all', label: 'All' },
        { value: 'high', label: 'High' },
        { value: 'medium', label: 'Med' },
        { value: 'low', label: 'Low' }
      ], state.conf, function (v) { state.conf = v; writeHash(); render(); }),
      segmented('View', [
        { value: 'board', label: 'Pre-token board' },
        { value: 'live', label: 'Live tokens' }
      ], state.tab, function (v) { state.tab = v; writeHash(); render(); }),
      el('span', { class: 'count', text: state.tab === 'board' ? rows().length + ' of ' + DATA.board_size + ' rows shown' : DATA.live.length + ' live-token protocols' })
    );
  }

  function sortHeader(key, label, numeric) {
    var active = state.sort === key;
    return el('th', { scope: 'col', class: numeric ? 'numh' : null },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' || key === 'rank' ? 1 : -1; } render(); } },
        label,
        active ? el('span', { class: 'arrow', 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null
      )
    );
  }

  function chainChips(chains) {
    if (!chains || chains.length === 0) return el('span', { class: 'sub', text: '—' });
    var shown = chains.slice(0, 2).map(function (c) { return el('span', { class: 'chip', text: c }); });
    if (chains.length > 2) shown.push(el('span', { class: 'chip', text: '+' + (chains.length - 2) + ' more' }));
    return el('div', { class: 'chips' }, shown);
  }

  function boardTable() {
    var list = sortedRows(rows());
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category, chain or set to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.set = 'all'; state.conf = 'all'; writeHash(); render(); } })
      ));
    }
    var max = Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) || 1;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var tier = tierOf(r);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num rank', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'slug', text: r.slug }))),
        el('td', null, el('span', { text: r.category || 'Uncategorised' }), ' ', el('span', { class: 'badge ' + (r.set === 'watchlist' ? 'wl' : 'early'), text: r.set === 'watchlist' ? 'WATCHLIST' : 'EARLY' })),
        el('td', null, chainChips(r.chains)),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: r.change_7d === null ? 'n/a' : fmtPct(r.change_7d) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'num', text: (r.implied_value_usd / r.tvl_usd).toFixed(2) + 'x' }),
        el('td', { class: 'num' }, el('span', { class: 'conf conf-' + confTierOf(r.confidence), text: r.confidence + ' · ' + confTierOf(r.confidence) })),
        el('td', null, el('span', { class: 'badge tier tier-' + tier.letter, title: tier.name, text: tier.letter }))
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Pre-token protocols, strongest implied value first. Select a row for its model breakdown and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            el('th', { scope: 'col' }, el('button', { type: 'button', class: 'plain', text: 'Category' })),
            el('th', { scope: 'col' }, el('button', { type: 'button', class: 'plain', text: 'Chains' })),
            sortHeader('tvl', 'TVL', true),
            sortHeader('growth', '7d', true),
            sortHeader('implied', 'Implied value', true),
            sortHeader('ratio', 'Impl./TVL', true),
            sortHeader('conf', 'Confidence', true),
            el('th', { scope: 'col' }, el('button', { type: 'button', text: 'Tier' }))
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num rank', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'slug', text: r.slug }))),
        el('td', null, el('span', { text: r.category || 'Uncategorised' })),
        el('td', null, chainChips(r.chains)),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', null, el('div', { class: 'implied' }, el('span', { class: 'num', text: fmtUsd(r.mcap_usd) }))),
        el('td', { class: 'num', text: r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) + 'x' : 'n/a' }),
        el('td', null, el('span', { class: 'status', text: 'already trades' }))
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { text: 'Already trading: the largest live-token protocols in the snapshot. They are never ranked — but their market-cap-to-TVL ratios are the peers the pre-token board is priced from, category by category.' }),
          el('thead', null, el('tr', null,
            el('th', { scope: 'col' }, el('button', { type: 'button', text: 'Status' })),
            el('th', { scope: 'col' }, el('button', { type: 'button', text: 'Protocol' })),
            el('th', { scope: 'col' }, el('button', { type: 'button', text: 'Category' })),
            el('th', { scope: 'col' }, el('button', { type: 'button', text: 'Chains' })),
            el('th', { scope: 'col', class: 'numh' }, el('button', { type: 'button', text: 'TVL' })),
            el('th', { scope: 'col', class: 'numh' }, el('button', { type: 'button', text: '7d' })),
            el('th', { scope: 'col', class: 'numh' }, el('button', { type: 'button', text: 'Market cap' })),
            el('th', { scope: 'col', class: 'numh' }, el('button', { type: 'button', text: 'Mcap/TVL' })),
            el('th', { scope: 'col' }, el('button', { type: 'button', text: 'Token' }))
          )),
          tbody
        )
      )
    );
  }

  function calibrationTable() {
    var cal = DATA.calibration;
    var boardCats = {};
    DATA.rows.forEach(function (r) { if (r.category) boardCats[r.category] = true; });
    var entries = cal.categories.filter(function (c) { return boardCats[c.category]; });
    entries.sort(function (a, b) { return b.peers - a.peers || (a.category < b.category ? -1 : 1); });
    var tbody = el('tbody');
    entries.forEach(function (c) {
      var full = c.peers >= cal.shrink_threshold;
      tbody.appendChild(el('tr', null,
        el('td', { text: c.category }),
        el('td', { class: 'num', text: String(c.peers) }),
        el('td', { class: 'num', text: fmtMult(c.multiple) }),
        el('td', { class: 'sub', text: full ? 'Category median, applied in full to its pre-token rows' : 'Thin group — its median is shrunk toward the global median, weight ' + c.peers + '/(' + c.peers + '+' + cal.shrink_k + ')' })
      ));
    });
    tbody.appendChild(el('tr', null,
      el('td', null, el('b', { text: 'All traded protocols (global median)' })),
      el('td', { class: 'num', text: String(cal.global_peers) }),
      el('td', { class: 'num', text: fmtMult(cal.global_multiple) }),
      el('td', { class: 'sub', text: 'The shrinkage target for thin categories; applied outright where a category has no traded peers' })
    ));
    return el('table', null,
      el('thead', null, el('tr', null,
        el('th', { scope: 'col', text: 'Category' }),
        el('th', { scope: 'col', class: 'numh', text: 'Traded peers' }),
        el('th', { scope: 'col', class: 'numh', text: 'Median mcap / TVL' }),
        el('th', { scope: 'col', text: 'How it is used' })
      )),
      tbody
    );
  }

  function modelPanel() {
    var m = DATA.model;
    var cal = DATA.calibration;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How implied value is computed' }),
      el('p', null, 'There is no flat house multiple. The snapshot itself contains ', el('b', { text: cal.global_peers + ' protocols that already trade' }), ' (a market cap is recorded; centralised exchanges are set aside, since an exchange token against exchange TVL prices nothing else). For each category, the model takes the ', el('b', { text: 'median market-cap-to-TVL ratio' }), ' of that category\u2019s traded protocols and prices its pre-token protocols at that multiple of their own TVL. A median, so one freak ratio moves nothing. A category with fewer than ', el('b', { text: cal.shrink_threshold + ' traded peers' }), ' is thin, so its median is ', el('b', { text: 'shrunk toward the global median' }), ' of ', el('b', { text: fmtMult(cal.global_multiple) }), ' with weight n/(n+' + cal.shrink_k + ') — a one-peer category moves the price only a seventh of the way. Every multiple is clamped to ', el('b', { text: fmtMult(cal.multiple_floor) + '–' + fmtMult(cal.multiple_cap) }), ' before use. Each row also carries a ', el('b', { text: 'confidence score' }), ': how many peers priced it and how tightly their multiples agree (IQR on a log scale).'),
      el('div', { class: 'formula', text: 'implied = round( tvl x category_multiple x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') )' }),
      el('p', { text: 'Two adjustments follow. Growth: a protocol adding TVL is worth more than one bleeding it, so the seven-day change moves the estimate by up to half its (clamped) size. Maturity: a protocol that has run for years with no token has demonstrated the staying power a launch rewards, so the estimate ramps from ' + m.maturity_floor + 'x to ' + (m.maturity_floor + m.maturity_range) + 'x across ' + m.maturity_days + ' days of age; an unknown listing date counts as ' + m.unknown_age_days + ' days. The same function scores every row — no protocol name is special-cased, and every row of the board records the exact multiple it was priced with.' }),
      el('h3', { text: 'The calibration, from this snapshot' }),
      calibrationTable(),
      el('h3', { text: 'What the board covers' }),
      el('ul', null,
        el('li', null, el('b', { text: 'Watchlist: ' }), DATA.watchlist_size + ' protocols at or above $' + Math.round(DATA.floor_usd / 1e6) + 'M TVL with no token on record, none of them a wrapped, staked or bridged product or a versioned pool of another protocol. Every one is on the board.'),
        el('li', null, el('b', { text: 'Early radar: ' }), DATA.early_size + ' more pre-token protocols beyond the watchlist, held to the same definition, down to the snapshot\u2019s own $5M inclusion floor — together the board ranks every rankable pre-token protocol in the snapshot.'),
        el('li', null, el('b', { text: 'Tiers: ' }), 'S (Prime) at $1B+ implied, A (Strong) at $250M+, B (Established) at $50M+, C (Emerging) at $10M+, D (Speculative) below.'),
        el('li', null, el('b', { text: 'Farm plans: ' }), 'each row\u2019s plan is generated from its category and chains — the two core actions are the ones that category\u2019s mechanics reward, with the capital, hold and weekly cadence its size and age call for. No token is announced for any of them; a plan is a way to be a genuine user early, not a promise of a reward.')
      )
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); render(); });

  function multipleNote(row) {
    var cal = DATA.calibration;
    var entry = null;
    cal.categories.forEach(function (c) { if (c.category === row.category) entry = c; });
    if (entry && entry.peers >= cal.shrink_threshold) {
      return 'Median market cap / TVL of the ' + entry.peers + ' traded ' + row.category + ' protocols in this snapshot, applied in full.';
    }
    if (entry) {
      return 'Raw median of ' + entry.peers + ' traded ' + (row.category || '') + ' peer' + (entry.peers === 1 ? '' : 's') + ', shrunk toward the global median (' + fmtMult(cal.global_multiple) + ') with weight ' + entry.peers + '/(' + entry.peers + '+' + cal.shrink_k + ') because the group is thin.';
    }
    return 'No traded peers in this category, so the global median of ' + cal.global_peers + ' traded protocols applies.';
  }

  function eqRow(label, value, why) {
    return el('div', { class: 'row' },
      el('div', null, el('span', { text: label }), why ? el('span', { class: 'why', text: why }) : null),
      el('b', { class: 'num', text: value })
    );
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    var m = DATA.model;
    var tier = tierOf(row);
    var growthPct = Math.min(m.growth_cap, Math.max(m.growth_floor, row.change_7d === null ? 0 : row.change_7d));
    var recomputed = impliedOf(row);
    dialog.textContent = '';
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'sub', text: 'Rank ' + row.rank + ' of ' + DATA.board_size + ' · ' + DATA.model_version }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Uncategorised') + ' · ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'no chains recorded') }),
        el('div', { class: 'badges' },
          el('span', { class: 'badge ' + (row.set === 'watchlist' ? 'wl' : 'early'), text: row.set === 'watchlist' ? 'WATCHLIST' : 'EARLY RADAR' }),
          el('span', { class: 'badge tier tier-' + tier.letter, text: 'TIER ' + tier.letter + ' · ' + tier.name }),
          el('span', { class: 'badge', text: 'NO TOKEN ON RECORD' })
        )
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('span', { text: 'TVL' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) })),
        el('div', { class: 'stat' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })),
        el('div', { class: 'stat' }, el('span', { text: '7d change' }), el('b', { class: 'num ' + (row.change_7d !== null && row.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(row.change_7d) })),
        el('div', { class: 'stat' }, el('span', { text: 'Age tokenless' }), el('b', { class: 'num', text: fmtAge(row.age_days) + (row.listed_at ? '' : '') }))
      )
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Why this value' }),
      el('div', { class: 'equation' },
        eqRow('TVL', fmtUsd(row.tvl_usd), 'Total value locked, from the snapshot of ' + DATA.as_of + (row.listed_at ? '. First tracked ' + row.listed_at + '.' : '. No listing date recorded.')),
        eqRow('x Peer multiple (raw → used)', fmtMult(row.peer_multiple) + ' → ' + fmtMult(row.multiple_used), multipleNote(row)),
        eqRow('x Growth factor', 'x' + row.growth_mult.toFixed(4), 'Seven-day TVL change of ' + fmtPct(row.change_7d) + ', clamped to ' + growthPct.toFixed(2) + '% inside [' + m.growth_floor + '%, +' + m.growth_cap + '%] and weighted x' + m.growth_weight + '.'),
        eqRow('x Maturity factor', 'x' + row.maturity_mult.toFixed(4), 'Age ' + (row.age_days === null ? 'unknown, counted as ' + m.unknown_age_days + ' days' : row.age_days + ' days') + ' on the ' + m.maturity_floor + 'x to ' + (m.maturity_floor + m.maturity_range) + 'x ramp over ' + m.maturity_days + ' days.'),
        el('div', { class: 'row total' },
          el('div', null, el('span', { text: '= Implied value' }), el('span', { class: 'why', text: 'What a token launch at peer valuations would imply. An estimate, not a price.' })),
          el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) })
        )
      ),
      el('div', { class: 'confbox' },
        el('div', { class: 'confhead' }, el('span', { text: 'Confidence' }), el('b', { text: row.confidence + ' / 100 · ' + confTierOf(row.confidence) })),
        el('div', { class: 'meter', 'aria-hidden': 'true' }, el('i', { style: 'width:' + row.confidence + '%' })),
        el('p', { class: 'why', text: 'From ' + row.peer_count + ' traded peer' + (row.peer_count === 1 ? '' : 's') + ' in this category and how tightly their multiples agree. Deeper, tighter peer groups score higher.' })
      ),
      el('p', { class: 'verify', html: null }, 'This page recomputes the row from the snapshot figures as ', el('b', { text: fmtUsd(recomputed) }), recomputed === row.implied_value_usd ? ' — the same number board.json carries.' : ' — which differs from the board: the data would be stale.')
    ));
    var steps = farmSteps(row);
    var totals = farmTotals(row);
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('p', { class: 'plansum', text: 'Estimated total: $' + row.est_cost_usd.low + '–$' + row.est_cost_usd.high + ' all-in (position plus gas and fees) · about ' + row.est_hours + ' hours of active time across the ' + totals.hold + '-day hold.' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), el('span', { class: 'cost', text: tail }));
      }))
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    if (state.tab === 'board') shell.appendChild(methodStrip());
    shell.appendChild(controls());
    if (state.tab === 'board') {
      shell.appendChild(boardTable());
      shell.appendChild(modelPanel());
    } else {
      shell.appendChild(liveTable());
    }
    shell.appendChild(el('p', { class: 'foot', text: 'Implied value is a model built from one frozen snapshot (' + DATA.source + '), not a price, a prediction or financial advice. No protocol here has announced a token.' }));
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
