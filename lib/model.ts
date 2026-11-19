// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and adds the
// early radar: every other pre-token protocol that passes the same definition the house applied to
// the watchlist itself, so the board ranks the snapshot's whole rankable pre-token universe. A protocol is pre-token when its index entry records no token (no
// market cap, no CoinGecko id, no symbol); the snapshot's live-token protocols are kept apart and
// shown as the market's own values, never mixed into the ranked board.
//
// Implied value is calibrated from the snapshot's own traded protocols, not a flat house multiple:
//
//   peers      = the protocols that already trade (a market cap is recorded), CEX aside: an
//                exchange's token against an exchange's TVL is not a price for a DeFi protocol.
//   multiple   = the median market-cap / TVL ratio of the traded protocols in the protocol's own
//                category, shrunk toward the global pre-token median when the category is thin:
//                a category with fewer than SHRINK_THRESHOLD peers is trusted only in proportion
//                n/(n+SHRINK_K), so a one-peer category moves the price only 1/7 of the way from
//                the global median to its own. A category with no traded peers at all is priced
//                at the global median outright. A median, so one freak ratio moves nothing, and
//                every multiple is clamped to [MULTIPLE_FLOOR, MULTIPLE_CAP] before use.
//   confidence = 0–100 per row, from the pricing peer group: more peers and a tighter spread of
//                peer multiples (IQR relative to the median) both raise it; see confidenceFor.
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   implied    = max(1, round(tvl_usd x multiple x growthMult x maturity))
//
// The category a protocol sits in is therefore worth real money in the estimate: the snapshot's
// traded lending protocols change hands near 0.13x their TVL while its traded DEXes sit near 0.34x,
// and a flat multiple would misprice both. MODEL.base_multiple is the slot the calibrated global
// median fills at build time (see buildRadar); each row records the multiple it was actually
// scored with. No protocol name is ever special-cased: the same function scores every row.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-3';

/** How many traded peers a category needs before its own median multiple is trusted. */
export const MIN_PEERS = 3;

/** Shrinkage calibration: a category with fewer peers than this has its median shrunk toward the global median. */
export const SHRINK_THRESHOLD = 8;

/** The shrinkage prior strength: a category of n peers is weighted n/(n+SHRINK_K) against the global median. */
export const SHRINK_K = 6;

/** Every category or global multiple is clamped into this band before it prices a row. */
export const MULTIPLE_FLOOR = 0.02;
export const MULTIPLE_CAP = 3;

/** The early radar's floor: the snapshot's own inclusion floor, so no pre-token protocol in the file is beneath notice. */
export const EARLY_FLOOR_USD = 5_000_000;

/** The early radar's cap, by TVL: set far above the snapshot's protocol count so the board ranks every rankable pre-token protocol — full coverage, the cap is a safeguard, not a selection. */
export const EARLY_ROWS = 10000;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One category's calibrated multiple: the median mcap/TVL of its traded peers, how many peers priced it, and the quartiles of their ratios (the dispersion the confidence score reads). */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  peers: number;
  q1: number;
  q3: number;
}

/** The calibration the snapshot itself supplies: a global fallback multiple and one median per category. */
export interface Calibration {
  global_multiple: number;
  global_peers: number;
  global_q1: number;
  global_q3: number;
  min_peers: number;
  shrink_threshold: number;
  shrink_k: number;
  multiple_floor: number;
  multiple_cap: number;
  categories: CategoryMultiple[];
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A farm plan's estimated all-in cost range, in USD: the capital position plus gas and fees. */
export interface CostRange {
  low: number;
  high: number;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  peer_count: number;
  peer_multiple: number;
  multiple_used: number;
  growth_mult: number;
  maturity_mult: number;
  confidence: number;
  est_cost_usd: CostRange;
  est_hours: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  base_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  peer_count: number;
  peer_multiple: number;
  multiple_used: number;
  growth_mult: number;
  maturity_mult: number;
  confidence: number;
  est_cost_usd: CostRange;
  est_hours: number;
  set: 'watchlist' | 'early';
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the model it runs and its calibration. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  calibration: Calibration;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback` — the guard a snapshot figure passes before it may move a price. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** The median of a non-empty list: the middle value, or the mean of the two middle ones. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A multiple kept inside the band the model trusts, at the precision the board records. */
function clampMultiple(n: number): number {
  return round6(Math.min(MULTIPLE_CAP, Math.max(MULTIPLE_FLOOR, n)));
}

/** Tukey quartiles of a non-empty list: q1 and q3 are the medians of the lower and upper halves. */
function quartiles(values: number[]): { q1: number; q3: number } {
  const s = [...values].sort((a, b) => a - b);
  if (s.length === 1) return { q1: s[0]!, q3: s[0]! };
  const mid = s.length >> 1;
  const lower = s.slice(0, mid);
  const upper = s.length % 2 === 1 ? s.slice(mid + 1) : s.slice(mid);
  return { q1: round6(median(lower)), q3: round6(median(upper)) };
}

/**
 * The calibration: what the snapshot's traded protocols say a unit of TVL is worth, per category and
 * overall. A peer is a protocol with a recorded market cap and a positive TVL, CEX aside. Each
 * category records its median and its quartiles; thin categories are shrunk toward the global
 * median at pricing time (see pricingFor).
 */
export function calibrate(snapshot: Snapshot): Calibration {
  const byCategory = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    if (p.category === 'CEX') continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    all.push(ratio);
    if (p.category !== null) {
      const list = byCategory.get(p.category);
      if (list === undefined) byCategory.set(p.category, [ratio]);
      else list.push(ratio);
    }
  }
  const categories = [...byCategory.entries()]
    .map(([category, ratios]) => {
      const q = quartiles(ratios);
      return { category, multiple: clampMultiple(median(ratios)), peers: ratios.length, q1: q.q1, q3: q.q3 };
    })
    .sort((a, b) => (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  const gq = all.length > 0 ? quartiles(all) : { q1: 0, q3: 0 };
  return {
    global_multiple: all.length > 0 ? clampMultiple(median(all)) : MODEL.base_multiple,
    global_peers: all.length,
    global_q1: gq.q1,
    global_q3: gq.q3,
    min_peers: MIN_PEERS,
    shrink_threshold: SHRINK_THRESHOLD,
    shrink_k: SHRINK_K,
    multiple_floor: MULTIPLE_FLOOR,
    multiple_cap: MULTIPLE_CAP,
    categories,
  };
}

/**
 * A row's confidence, 0–100, from the peer group that priced it: 60% peer depth (n/(n+4), so depth
 * saturates rather than dominating) and 40% tightness. Tightness reads the group's IQR on a log
 * scale — peer multiples span orders of magnitude, so a linear IQR would swamp the signal — scored
 * relative to the global pool: dispFactor = globalLogIqr / (globalLogIqr + logIqr), which is 0.5
 * for a group exactly as dispersed as the whole pool and rises toward 1 as the group tightens.
 * A group under 4 peers cannot demonstrate a spread, so its tightness is a fixed low 0.35 —
 * thinness is itself the uncertainty. A row priced from the global fallback (no category peers at
 * all) is discounted x0.8: the global group is deep but not specific to the row's category.
 */
export function confidenceFor(peers: number, q1: number, q3: number, fallback: boolean, globalLogIqr: number): number {
  const peerFactor = peers / (peers + 4);
  let dispFactor = 0.35;
  if (peers >= 4) {
    dispFactor = q1 > 0 && q3 > q1 ? globalLogIqr / (globalLogIqr + Math.log(q3 / q1)) : 0.25;
  }
  let score = Math.round(100 * (0.6 * peerFactor + 0.4 * dispFactor));
  if (fallback) score = Math.round(score * 0.8);
  return Math.min(100, Math.max(0, score));
}

/** How one protocol is priced: its peer group, the group's raw median multiple, the multiple actually used after shrinkage, and the confidence that group earns. */
export interface Pricing {
  peerCount: number;
  peerMultiple: number;
  multipleUsed: number;
  confidence: number;
}

/**
 * The pricing of one protocol. Shrinkage calibration: a category with at least SHRINK_THRESHOLD
 * traded peers is priced at its own median outright. Below that, the category median is shrunk
 * toward the global pre-token median with weight n/(n+SHRINK_K) — the thinner the category, the
 * closer the price sits to the global median — and the result is clamped to the trusted band.
 * A protocol with no traded category peers is priced at the global median itself.
 */
export function pricingFor(protocol: SnapshotProtocol, calibration: Calibration): Pricing {
  const globalLogIqr = calibration.global_q1 > 0 && calibration.global_q3 > calibration.global_q1
    ? Math.log(calibration.global_q3 / calibration.global_q1)
    : 1;
  const entry = protocol.category !== null ? calibration.categories.find((c) => c.category === protocol.category) : undefined;
  if (entry !== undefined) {
    const n = entry.peers;
    const w = n / (n + SHRINK_K);
    const used = n >= SHRINK_THRESHOLD ? entry.multiple : clampMultiple(w * entry.multiple + (1 - w) * calibration.global_multiple);
    return { peerCount: n, peerMultiple: entry.multiple, multipleUsed: used, confidence: confidenceFor(n, entry.q1, entry.q3, false, globalLogIqr) };
  }
  return {
    peerCount: calibration.global_peers,
    peerMultiple: calibration.global_multiple,
    multipleUsed: calibration.global_multiple,
    confidence: confidenceFor(calibration.global_peers, calibration.global_q1, calibration.global_q3, true, globalLogIqr),
  };
}

/** The multiple one protocol is priced with: its category's median, shrunk toward the global median when the category is thin. */
export function multipleFor(protocol: SnapshotProtocol, calibration: Calibration): number {
  return pricingFor(protocol, calibration).multipleUsed;
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are wrapped, staked or bridged products of another protocol, or an exchange itself. */
const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A whole word that marks a wrapped or staked product in a protocol's name. */
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;

/** An exchange's name at the head of a protocol's name: the product of an exchange, not a launch of its own. */
const EXCHANGE_HEAD = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and passing the watchlist's own definition —
 * not a versioned pool, not a wrapped, staked or bridged product, not an exchange's product. (The
 * definition's parent-protocol clause cannot be applied: the snapshot carries no parent field, and
 * the house already applied it when it drew the watchlist.)
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return (
    isPreToken(p) &&
    !(p.category !== null && PRODUCT_CATEGORIES.has(p.category)) &&
    !VERSIONED.test(p.name) &&
    !PRODUCT_WORD.test(p.name) &&
    !EXCHANGE_HEAD.test(p.name)
  );
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const calibration = calibrate(snapshot);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every remaining pre-token protocol that passes the watchlist's own definition,
  // at or above the snapshot's inclusion floor — above the watchlist floor as well as below it, so
  // the board's coverage is every rankable pre-token protocol in the snapshot, not a sample of
  // them. Never a replacement for a watchlist row: a chosen protocol stays chosen.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd >= EARLY_FLOOR_USD)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const pricing = pricingFor(p, calibration);
    const rowModel = { ...model, base_multiple: pricing.multipleUsed };
    const { implied, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, rowModel);
    const totals = farmTotals(p, age);
    return { p, implied, growthPct, growthMult, maturityMult, age, multiple: pricing.multipleUsed, pricing, totals };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    peer_count: s.pricing.peerCount,
    peer_multiple: s.pricing.peerMultiple,
    multiple_used: s.pricing.multipleUsed,
    growth_mult: round4(s.growthMult),
    maturity_mult: round4(s.maturityMult),
    confidence: s.pricing.confidence,
    est_cost_usd: { low: s.totals.low, high: s.totals.high },
    est_hours: s.totals.hours,
    model: {
      base_multiple: s.multiple,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** A plain-language gas estimate for working on a chain: mainnet is dear, everything else here is cheap. */
function gasFor(chain: string): string {
  return chain === 'Ethereum' ? 'about $12 of gas' : 'about $2 of gas';
}

/** The same gas estimate as a number, for the plan totals: Ethereum $12 a transaction, other chains $2. */
function gasUsdFor(chain: string): number {
  return chain === 'Ethereum' ? 12 : 2;
}

/** A farm plan's totals: the estimated all-in cost range and the active time the plan asks for. */
export interface FarmTotals {
  low: number;
  high: number;
  hours: number;
  capital: number;
  hold_days: number;
}

/**
 * The totals of one protocol's plan, from the same deterministic inputs as its steps — the first
 * chain's gas, the TVL capital tier and the age-based hold. Cost low: the capital position plus
 * setup gas (funding plus the two core actions), one upkeep transaction a week across the hold,
 * and a final claim. Cost high: a second weekly action and a $15 buffer for fees and price drift.
 * Hours: 45 minutes of setup, understanding and logging, plus 10 minutes a week of upkeep.
 */
export function farmTotals(p: SnapshotProtocol, age: number | null): FarmTotals {
  const gas = gasUsdFor(chainOf(p));
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.ceil(hold / 7);
  const feesLow = 4 * gas + weeks * gas;
  const feesHigh = feesLow + weeks * gas + 15;
  return {
    low: capital + feesLow,
    high: capital + feesHigh,
    hours: Math.round(((45 + 10 * weeks) / 60) * 10) / 10,
    capital,
    hold_days: hold,
  };
}

/**
 * The two core actions of a protocol's farm plan, from its category: what a farmer actually does in
 * the app, twice over — open the position, then deepen it the way the category's own mechanics reward.
 * Every other step of the plan is shared; these are the ones that differ by category.
 */
function coreSteps(p: SnapshotProtocol, capital: number, chain: string): FarmStep[] {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const gas = gasFor(chain);
  if (c.includes('cdp') || c.includes('collateral')) {
    return [
      { text: `Deposit $${capital} of the main collateral asset (ETH or a liquid staking token) into a ${name} vault on ${chain} and mint its stablecoin against it, keeping the collateral ratio above 200% so the position survives a sharp drop.`, cost: `$${capital} of collateral and ${gas}`, time: '15 minutes to set up' },
      { text: `Park the minted stablecoin in ${name}'s own stability pool or savings rate if it offers one, so both sides of the position — the vault and the stablecoin — sit in your wallet's history.`, cost: 'no extra capital, the minted coins are reused', time: '10 minutes' },
    ];
  }
  if (c.includes('lend')) {
    return [
      { text: `Supply $${capital} of USDC to ${name}'s main market on ${chain}; if the market lists ETH or a stablecoin pair you already hold, supply that instead so the deposit is a real lending position, not a pass-through.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Borrow no more than 40% of what your collateral allows against the position and re-supply the borrowed asset once, then leave the loop alone: a live borrow is the usage lending protocols weigh most, and a conservative one will not be liquidated by an ordinary dip.`, cost: 'the borrow is covered by your own collateral', time: '10 minutes, then nothing weekly but a health check' },
    ];
  }
  if (c.includes('dex')) {
    return [
      { text: `Swap $${capital} of USDC for the chain's main asset and back on ${name} on ${chain}, in two or three separate transactions on different days, so your wallet builds a genuine trading history rather than one wash-sized trade.`, cost: `$${capital} of trading capital and ${gas} per swap`, time: '10 minutes per swap' },
      { text: `Add $${capital} as liquidity to ${name}'s busiest stable or majors pool on ${chain} and keep the LP position open; liquidity that stays through a full week counts for more than volume that flashes in and out.`, cost: `$${capital} in the pool, earning its trading fees`, time: '15 minutes to set up' },
    ];
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return [
      { text: `Deposit $${capital} of USDC into a ${name} vault on ${chain} — pick the vault with the longest track record, not the highest advertised yield — and keep the vault shares in the wallet that deposited.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Once a month, add a small top-up or move a slice of the position to a second ${name} vault on ${chain}, so the wallet shows continuing allocation decisions rather than a single forgotten deposit.`, cost: 'about $25 per top-up and $2 of gas', time: '10 minutes a month' },
    ];
  }
  if (c.includes('yield') || c.includes('farm') || c.includes('liquidity manager')) {
    return [
      { text: `Deposit $${capital} of USDC (or the stable pair the vault asks for) into ${name}'s main vault on ${chain} and keep the receipt shares; a managed position that compounds is exactly the usage a yield protocol can verify later.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim any rewards the vault pays each week and redeposit them into the same ${name} vault, so the wallet's history shows the full deposit–earn–compound loop the product is built around.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    ];
  }
  if (c.includes('rwa')) {
    return [
      { text: `Complete ${name}'s onboarding or allowlist step if it runs one, then mint $${capital} of its yield-bearing asset on ${chain}; for real-world-asset protocols the verified, held position is the whole game.`, cost: `$${capital} of capital and ${gas}, plus any onboarding fee it names`, time: '20 minutes including onboarding' },
      { text: `Hold the asset through at least one full distribution or interest period on ${chain} and claim the payout from ${name}'s own page, so the wallet shows a complete hold-and-receive cycle.`, cost: 'nothing while you hold', time: 'one distribution period' },
    ];
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('option') || c.includes('synthetic')) {
    return [
      { text: `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small, hedged position — long the asset you hold elsewhere or a tiny short — sized so a bad week cannot liquidate it.`, cost: `$${capital} of margin and ${gas}`, time: '20 minutes to set up' },
      { text: `Trade a modest amount each week on ${name} — adjust the hedge, roll it, or open and close one small position — so the wallet accumulates real trading days, the metric derivatives venues can actually verify.`, cost: 'about $2 of gas and normal trading fees a week', time: '15 minutes a week' },
    ];
  }
  if (c.includes('basis')) {
    return [
      { text: `Deposit $${capital} of USDC into ${name}'s basis vault on ${chain} and keep the shares; the strategy only exists while capital stays in, so an uninterrupted hold is the signal.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim the vault's yield from ${name}'s page each month and redeposit it, adding one claim-and-compound cycle per period to the wallet's history.`, cost: 'about $2 of gas a month', time: '10 minutes a month' },
    ];
  }
  if (c.includes('stak') || c.includes('restak')) {
    return [
      { text: `Stake $${capital} of ${chain}'s native staking asset through ${name} and keep the receipt token in the same wallet; unstaking and restaking elsewhere breaks the history you are building.`, cost: `$${capital} of the staking asset and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim staking rewards from ${name} each month and restake them, so the position grows by the protocol's own yield rather than by fresh deposits alone.`, cost: 'about $2 of gas a month', time: '10 minutes a month' },
    ];
  }
  if (c === 'chain') {
    return [
      { text: `Bridge $${capital} of USDC onto ${name}'s chain and keep it there: hold a balance, pay gas in the native token and make the chain itself your home chain for this farm.`, cost: `$${capital} moved over and a few dollars of bridge and gas fees`, time: '20 minutes to set up' },
      { text: `Use two or three of the chain's native apps each week — a swap, a lending deposit, a name or NFT mint — so the wallet reads as a real resident of ${name}, not a tourist.`, cost: 'about $2 of gas a week', time: '15 minutes a week' },
    ];
  }
  if (c.includes('insurance')) {
    return [
      { text: `Buy $${capital} of cover from ${name} on ${chain} against a position you genuinely hold — a lending deposit or LP position — for the longest term it offers at that size.`, cost: `the cover premium on $${capital}, typically a few dollars a month`, time: '15 minutes to set up' },
      { text: `Renew the cover when it lapses rather than letting it expire, so the wallet shows continuous protected usage of ${name} across more than one period.`, cost: 'the renewal premium', time: '10 minutes per renewal' },
    ];
  }
  if (c.includes('stable') || c.includes('algo')) {
    return [
      { text: `Mint or deposit $${capital} through ${name} on ${chain} to hold its stable asset (or the staked form of it), using the protocol's own mint page rather than only buying on an exchange.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Use the stable asset once a week — a payment, a swap, or a deposit into a partner market ${name} lists — so the wallet shows the coin in circulation, not just minted and idle.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    ];
  }
  if (c.includes('bridge')) {
    return [
      { text: `Bridge $${capital} of USDC from ${chain} to a second chain ${name} supports, then bridge a smaller amount back a week later, so the wallet has genuine two-way crossings rather than a single hop.`, cost: `$${capital} moved and a few dollars of bridge fees`, time: '20 minutes per crossing' },
      { text: `After each crossing, use the bridged funds in one app on the destination chain — a swap or a deposit — before moving on, which is the behaviour bridges say they reward when they launch.`, cost: 'about $2 of gas per use', time: '10 minutes per crossing' },
    ];
  }
  if (c.includes('index')) {
    return [
      { text: `Buy $${capital} of ${name}'s index token on ${chain} through its own mint page if it has one, and hold the token in the minting wallet.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Add a small top-up each month rather than trading in and out, so the wallet shows the steady holding pattern index products are built for.`, cost: 'about $25 per top-up', time: '10 minutes a month' },
    ];
  }
  if (c.includes('payment') || c.includes('card')) {
    return [
      { text: `Fund a ${name} account or card with $${capital} from your wallet on ${chain}, completing whatever identity step the product itself requires.`, cost: `$${capital} of funding and any fee the product names`, time: '20 minutes to set up' },
      { text: `Make real payments with ${name} each week — ordinary spending, not transfers to yourself — since transaction count from genuine use is the only history a payments product can reward.`, cost: 'your normal spending, no extra capital', time: 'a few minutes a week' },
    ];
  }
  if (c.includes('prediction')) {
    return [
      { text: `Fund $${capital} on ${name} and take small positions in two or three liquid markets you have an actual view on, sized so being wrong costs a few dollars.`, cost: `$${capital} of funding and normal market fees`, time: '20 minutes to set up' },
      { text: `Trade once a week — open, adjust or settle a position — and claim settlements from ${name}'s own page, building the steady participation record prediction markets can verify.`, cost: 'a few dollars of positions a week', time: '15 minutes a week' },
    ];
  }
  if (c.includes('launchpad')) {
    return [
      { text: `Register the wallet with ${name} on ${chain} and complete its participation steps (allowlist, KYC where the sale itself requires it) before any sale opens, not after.`, cost: 'no capital until a sale you choose', time: '20 minutes to register' },
      { text: `Take a small allocation — around $${capital} — in one sale and hold whatever it distributes for at least a month, rather than flipping it on the first day.`, cost: `$${capital} only in a sale you have read`, time: '15 minutes per sale' },
    ];
  }
  return [
    { text: `Deposit $${capital} of USDC into ${name} on ${chain} through its main app and keep the position open; use the product the way its own documentation describes, not a side door.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
    { text: `Return to ${name} once a week for one real action — a deposit, a claim, a vote or a setting change — so the wallet accumulates the repeated, dated usage that distinguishes a user from a passer-by.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
  ];
}

/** Why a plan like this may qualify, in the category's own terms: what launches in this space have historically weighted. */
function whyStep(p: SnapshotProtocol, chain: string): FarmStep {
  const c = (p.category ?? '').toLowerCase();
  let reason = 'sustained deposits and repeated, dated transactions from one wallet';
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) reason = 'supply and borrow balances held across many weeks, not deposits that arrive and leave in a day';
  else if (c.includes('dex')) reason = 'real swap volume spread over many days plus liquidity that stays in the pool';
  else if (c.includes('curator') || c.includes('allocator') || c.includes('yield')) reason = 'vault shares held through several reward periods, with claims and compounding on record';
  else if (c.includes('derivative') || c.includes('perpetual')) reason = 'trading days and fees paid over time from an account that keeps its margin in place';
  else if (c.includes('stak') || c.includes('restak')) reason = 'an unbroken staking position and rewards claimed and restaked on schedule';
  else if (c.includes('bridge') || c === 'chain') reason = 'genuine crossings and on-chain activity on the far side, spread across weeks';
  else if (c.includes('rwa') || c.includes('basis') || c.includes('stable')) reason = 'a verified position held through full distribution periods, with payouts claimed from the protocol itself';
  return {
    text: `Why this may qualify: ${p.name} has announced no token, so nothing here is promised — but when protocols in this category have launched, they have typically weighted ${reason}. The plan above is built to leave exactly that record on ${chain}.`,
    cost: 'nothing beyond the plan itself',
    time: '5 minutes to understand before you start',
  };
}

/**
 * A protocol's farm plan: six steps — set up safely (carrying the plan's estimated total cost and
 * time, from farmTotals), the category's two core actions, a weekly cadence with a hold, why the
 * plan may qualify, and how to claim and keep records. The plan is derived from the protocol's
 * own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const totals = farmTotals(p, age);
  const moreChains = p.chains.length > 1 ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}: repeat the core action there too if gas is cheap, since multi-chain users are the easiest for a protocol to recognise.` : '';
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm ${p.name} with, keep its seed phrase offline, and fund it with the gas token for ${chain} before you touch the app. Budget the whole plan at $${totals.low}–$${totals.high} all-in — the $${capital} position plus gas and fees — and about ${totals.hours} hours of active time across the ${hold}-day hold.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    ...coreSteps(p, capital, chain),
    {
      text: `Keep the position open for at least ${hold} days and repeat the core action weekly, so the activity lands in more than one weekly snapshot of ${p.name}'s usage.${moreChains}`,
      cost: `the $${capital} stays in the position, plus about $2 of gas a week`,
      time: `${hold} days, 10 minutes a week`,
    },
    whyStep(p, chain),
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes — never from a search result or a message — then write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, onWatchlist: boolean): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    base_multiple: row.model.base_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    peer_count: row.peer_count,
    peer_multiple: row.peer_multiple,
    multiple_used: row.multiple_used,
    growth_mult: row.growth_mult,
    maturity_mult: row.maturity_mult,
    confidence: row.confidence,
    est_cost_usd: row.est_cost_usd,
    est_hours: row.est_hours,
    set: onWatchlist ? 'watchlist' : 'early',
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const calibration = calibrate(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    // The constants as run: base_multiple states the calibrated global median, the fallback every
    // thin category is priced with; each row's own multiple is recorded on the row.
    model: { ...model, base_multiple: calibration.global_multiple },
    model_version: MODEL_VERSION,
    calibration,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, watchlist.has(r.slug))),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
