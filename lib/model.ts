// Token Radar — pricing model (round 4 internals).
//
// Pipeline overview
// -----------------
// Input:  one frozen snapshot describing a universe of protocols.
// Output: a ranked board of pre-token protocols plus the compact dataset the
//         dashboard renders.
//
// The board starts from the snapshot watchlist and then widens to every other
// pre-token protocol that satisfies the same eligibility definition the
// watchlist itself was drawn with. Protocols that already trade stay out of
// the ranking; they are reported separately at the market's own values.
//
// Round 4 adds two things to every row, both computed from the same peer
// group that priced it: the traded peers nearest in TVL, named with their
// own figures (so a reader can audit the multiple), and a value range —
// the same TVL and factors re-priced at the peer group's first and third
// quartile multiples, so the point estimate never travels alone.
//
// Round 5 adds a second, orthogonal signal beside the value: a launch
// score (0-100) estimating how strongly the snapshot itself argues that a
// token launch is plausible for this protocol. It blends five factors the
// snapshot can actually support — the protocol's scale among board rows,
// how often its category already trades, the confidence of its pricing,
// its tokenless maturity and its seven-day momentum — at published
// weights, and every row carries the five factor scores so the blend can
// be audited factor by factor. The dataset also gains per-category board
// statistics and the full traded-peer group behind each board category,
// so the dashboard can plot a row against every peer that priced it.
//
// How a pre-token protocol gets a value
// -------------------------------------
// The estimate is anchored in the snapshot's traded protocols rather than in
// a single house multiplier, in four explicit phases:
//
//   phase 1  collect  — gather mcap/TVL ratios from traded, non-CEX protocols,
//                       grouped by category, plus one pooled list.
//   phase 2  summarise — reduce each ratio list to a median and Tukey
//                       quartiles, clamping medians into a trusted band.
//   phase 3  shrink   — at pricing time a category median is blended toward
//                       the pooled median unless the category has enough
//                       peers to stand on its own (see `priceOne`).
//   phase 4  price    — implied = TVL x multiple x growth x maturity, where
//                       growth reacts to the clamped 7-day TVL change and
//                       maturity ramps with tokenless age.
//
// Confidence (0-100) is a property of the peer group behind a row, not of the
// row itself: deeper groups and tighter spreads score higher. No protocol is
// ever looked up by name — one code path scores every row.

/** One protocol record exactly as the sealed snapshot carries it. */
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

/** The snapshot document as a whole. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Tunable model constants; the dashboard quotes these and the sandbox may override them. */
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

/** Version label shown by the dashboard and quoted by the rules. */
export const MODEL_VERSION = 'radar-5';

/** Minimum traded peers for a category to appear in calibration at all. */
export const MIN_PEERS = 3;

/** Peer count at (and above) which a category median is applied without shrinkage. */
export const SHRINK_THRESHOLD = 8;

/** Prior strength for shrinkage: a group of n peers weighs n/(n+SHRINK_K) against the pooled median. */
export const SHRINK_K = 6;

/** Trusted band that every multiple is clamped into before it prices anything. */
export const MULTIPLE_FLOOR = 0.02;
export const MULTIPLE_CAP = 3;

/** Early-radar TVL floor — the snapshot's own inclusion floor. */
export const EARLY_FLOOR_USD = 5_000_000;

/** Safety cap on early rows; deliberately far above the snapshot size so coverage stays complete. */
export const EARLY_ROWS = 10000;

/** Size of the live-token view, ordered by market cap. */
export const LIVE_ROWS = 24;

/**
 * Launch-score factor weights, in percent; they sum to 100. Scale leads
 * because a launch is worth most where the locked value is; tokenization
 * follows because a category whose peers already trade has shown the path;
 * evidence is the pricing confidence reused, so a score never outruns the
 * peer group behind it; maturity and momentum adjust at the margin.
 */
export const LAUNCH_WEIGHTS = { scale: 30, tokenization: 25, evidence: 20, maturity: 15, momentum: 10 };

/** One step of a farm plan: the action plus its stated cost and time. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** Inclusive USD range for a plan's all-in estimated cost. */
export interface CostRange {
  low: number;
  high: number;
}

/** Summary of one calibrated category: median ratio, peer count and ratio quartiles. */
export interface CategoryMultiple {
  category: string;
  multiple: number;
  peers: number;
  q1: number;
  q3: number;
}

/** Everything calibration learned from the snapshot, pooled and per category. */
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

/** One traded protocol that can price others: its identity and its own figures. */
export interface PeerRecord {
  name: string;
  mcap_usd: number;
  tvl_usd: number;
  multiple: number;
}

/** Inclusive USD range: a row's implied value re-priced at its peer group's quartiles. */
export interface ValueRange {
  low: number;
  high: number;
}

/**
 * The five launch-score factors of one row, each 0-100. Scale is the row's
 * log-TVL percentile among board rows; tokenization is the share of its
 * category that already trades; evidence is the pricing confidence;
 * maturity is its position on the maturity ramp; momentum is its clamped
 * seven-day change mapped onto the growth band.
 */
export interface LaunchFactors {
  scale: number;
  momentum: number;
  tokenization: number;
  maturity: number;
  evidence: number;
}

/** One ranked board row (the board.json shape). */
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
  value_range: ValueRange;
  peers: PeerRecord[];
  peer_count: number;
  peer_multiple: number;
  multiple_used: number;
  growth_mult: number;
  maturity_mult: number;
  confidence: number;
  launch_score: number;
  launch_factors: LaunchFactors;
  category_traded: number;
  category_total: number;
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

/** The dashboard's compact per-row shape; farm plans are regenerated in the page. */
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
  value_range: ValueRange;
  peers: PeerRecord[];
  base_multiple: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  peer_count: number;
  peer_multiple: number;
  multiple_used: number;
  growth_mult: number;
  maturity_mult: number;
  confidence: number;
  launch_score: number;
  launch_factors: LaunchFactors;
  category_traded: number;
  category_total: number;
  est_cost_usd: CostRange;
  est_hours: number;
  set: 'watchlist' | 'early';
}

/** A protocol that already trades: shown at market value, never modelled. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One board category's aggregate: its rows, their combined value, and how much of the category already trades. */
export interface CategoryStat {
  category: string;
  rows: number;
  combined_implied_usd: number;
  traded_peers: number;
  tokenized_share: number;
  median_confidence: number;
}

/** The complete dataset handed to the dashboard. */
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
  category_stats: CategoryStat[];
  peer_groups: Record<string, PeerRecord[]>;
  launch_weights: typeof LAUNCH_WEIGHTS;
}

/** Raised when a snapshot cannot be scored by this model. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

// ---------------------------------------------------------------------------
// Small numeric helpers
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;

/** Use `value` when it is a finite number, otherwise substitute `fallback`. */
function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Whole days between a listing date and the snapshot date, floored at zero.
 * Returns null when either side is missing or unparseable.
 */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / MS_PER_DAY));
}

/** Round to four decimal places (the board's recorded multiplier precision). */
function to4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** Round to six decimal places (the precision multiples are stored at). */
function to6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Ascending sorted copy; the input list is left untouched. */
function ascending(values: number[]): number[] {
  return [...values].sort((a, b) => a - b);
}

/** Median of a non-empty list: middle element, or the mean of the middle pair. */
function middleOf(values: number[]): number {
  const s = ascending(values);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** Clamp a candidate multiple into the trusted band and round it for storage. */
function bandLimit(n: number): number {
  return to6(Math.min(MULTIPLE_CAP, Math.max(MULTIPLE_FLOOR, n)));
}

/**
 * Tukey quartiles of a non-empty list. Each quartile is the median of its half;
 * for odd lengths the overall median element belongs to neither half.
 */
function quartilePair(values: number[]): { q1: number; q3: number } {
  const s = ascending(values);
  if (s.length === 1) return { q1: s[0]!, q3: s[0]! };
  const mid = s.length >> 1;
  const lowerHalf = s.slice(0, mid);
  const upperHalf = s.length % 2 === 1 ? s.slice(mid + 1) : s.slice(mid);
  return { q1: to6(middleOf(lowerHalf)), q3: to6(middleOf(upperHalf)) };
}

// ---------------------------------------------------------------------------
// Calibration — phases 1 (collect) and 2 (summarise)
// ---------------------------------------------------------------------------

/** Raw ratio collection: one pooled list plus one list per category. */
interface RatioCollection {
  pooled: number[];
  perCategory: Map<string, number[]>;
}

/**
 * Phase 1 — walk the snapshot once and collect mcap/TVL ratios from every
 * protocol that can act as a pricing peer: it must trade (positive market
 * cap), hold positive TVL, and not be a centralised exchange.
 */
function collectPeerRatios(snapshot: Snapshot): RatioCollection {
  const collected: RatioCollection = { pooled: [], perCategory: new Map() };
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    if (p.category === 'CEX') continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    collected.pooled.push(ratio);
    if (p.category === null) continue;
    const bucket = collected.perCategory.get(p.category);
    if (bucket === undefined) collected.perCategory.set(p.category, [ratio]);
    else bucket.push(ratio);
  }
  return collected;
}

/** Phase 2 helper — summarise one ratio list into a stored category entry. */
function summariseCategory(category: string, ratios: number[]): CategoryMultiple {
  const q = quartilePair(ratios);
  return { category, multiple: bandLimit(middleOf(ratios)), peers: ratios.length, q1: q.q1, q3: q.q3 };
}

/** Alphabetical comparator for category entries (stable, locale-free). */
function byCategoryName(a: CategoryMultiple, b: CategoryMultiple): number {
  return a.category < b.category ? -1 : a.category > b.category ? 1 : 0;
}

/**
 * Run calibration phases 1-2 over the snapshot: collect peer ratios, then
 * summarise the pooled list and each category list. Shrinkage itself is
 * deferred to pricing time, where the row's own category is known.
 */
export function calibrate(snapshot: Snapshot): Calibration {
  const collected = collectPeerRatios(snapshot);
  const categories: CategoryMultiple[] = [];
  for (const [category, ratios] of collected.perCategory) {
    categories.push(summariseCategory(category, ratios));
  }
  categories.sort(byCategoryName);
  const pooledQuartiles = collected.pooled.length > 0 ? quartilePair(collected.pooled) : { q1: 0, q3: 0 };
  return {
    global_multiple: collected.pooled.length > 0 ? bandLimit(middleOf(collected.pooled)) : MODEL.base_multiple,
    global_peers: collected.pooled.length,
    global_q1: pooledQuartiles.q1,
    global_q3: pooledQuartiles.q3,
    min_peers: MIN_PEERS,
    shrink_threshold: SHRINK_THRESHOLD,
    shrink_k: SHRINK_K,
    multiple_floor: MULTIPLE_FLOOR,
    multiple_cap: MULTIPLE_CAP,
    categories,
  };
}

// ---------------------------------------------------------------------------
// Confidence and pricing — phases 3 (shrink) and the confidence score
// ---------------------------------------------------------------------------

/**
 * Confidence for a peer group, 0-100.
 *
 * Two ingredients are blended 60/40:
 *   depth      — peers/(peers+4): rewards more peers with diminishing returns.
 *   tightness  — where the group has at least four peers, its log-scale IQR is
 *                compared with the pooled log IQR; a group as dispersed as the
 *                whole pool scores 0.5 and tighter groups approach 1. Groups
 *                too small to show a spread get a fixed low 0.35, and a group
 *                with a degenerate quartile pair gets 0.25.
 * Rows priced from the pooled fallback are then discounted by 0.8, because
 * depth without category specificity is weaker evidence.
 */
export function confidenceFor(peers: number, q1: number, q3: number, fallback: boolean, globalLogIqr: number): number {
  const depth = peers / (peers + 4);
  let tightness = 0.35;
  if (peers >= 4) {
    tightness = q1 > 0 && q3 > q1 ? globalLogIqr / (globalLogIqr + Math.log(q3 / q1)) : 0.25;
  }
  let score = Math.round(100 * (0.6 * depth + 0.4 * tightness));
  if (fallback) score = Math.round(score * 0.8);
  return Math.min(100, Math.max(0, score));
}

/** The pricing outcome for one protocol: group size, raw median, shrunk multiple, confidence. */
export interface Pricing {
  peerCount: number;
  peerMultiple: number;
  multipleUsed: number;
  confidence: number;
  /** Quartiles of the group that priced the row (its category's, or the pooled set's). */
  groupQ1: number;
  groupQ3: number;
  /** True when the pooled set priced the row because its category has no traded peers. */
  fallback: boolean;
}

/** Log-scale spread of the pooled peer ratios; 1 when the quartiles cannot define one. */
function pooledLogSpread(calibration: Calibration): number {
  return calibration.global_q1 > 0 && calibration.global_q3 > calibration.global_q1
    ? Math.log(calibration.global_q3 / calibration.global_q1)
    : 1;
}

/** The calibration entry for a category name, if the snapshot priced that category. */
function categoryEntry(calibration: Calibration, category: string | null): CategoryMultiple | undefined {
  if (category === null) return undefined;
  return calibration.categories.find((c) => c.category === category);
}

/**
 * Phase 3 — blend a thin category's median toward the pooled median. The
 * category keeps weight n/(n+SHRINK_K) of the blend; the pooled median takes
 * the rest. The blend is clamped into the trusted band.
 */
function shrinkTowardsGlobal(entry: CategoryMultiple, calibration: Calibration): number {
  const n = entry.peers;
  const w = n / (n + SHRINK_K);
  return bandLimit(w * entry.multiple + (1 - w) * calibration.global_multiple);
}

/**
 * Price one protocol. A category with at least SHRINK_THRESHOLD peers is
 * trusted outright; a thinner category is shrunk (see above); a protocol
 * whose category has no traded peers falls back to the pooled median.
 */
export function pricingFor(protocol: SnapshotProtocol, calibration: Calibration): Pricing {
  const logSpread = pooledLogSpread(calibration);
  const entry = categoryEntry(calibration, protocol.category);
  if (entry === undefined) {
    return {
      peerCount: calibration.global_peers,
      peerMultiple: calibration.global_multiple,
      multipleUsed: calibration.global_multiple,
      confidence: confidenceFor(calibration.global_peers, calibration.global_q1, calibration.global_q3, true, logSpread),
      groupQ1: calibration.global_q1,
      groupQ3: calibration.global_q3,
      fallback: true,
    };
  }
  const n = entry.peers;
  const used = n >= SHRINK_THRESHOLD ? entry.multiple : shrinkTowardsGlobal(entry, calibration);
  return {
    peerCount: n,
    peerMultiple: entry.multiple,
    multipleUsed: used,
    confidence: confidenceFor(n, entry.q1, entry.q3, false, logSpread),
    groupQ1: entry.q1,
    groupQ3: entry.q3,
    fallback: false,
  };
}

/** Convenience accessor: only the multiple a protocol would be priced with. */
export function multipleFor(protocol: SnapshotProtocol, calibration: Calibration): number {
  return pricingFor(protocol, calibration).multipleUsed;
}

// ---------------------------------------------------------------------------
// Named peers and the value range — the audit trail behind each multiple
// ---------------------------------------------------------------------------

/** Traded peers grouped the way calibration groups them: one pooled list, one list per category. */
export interface PeerGroups {
  pooled: PeerRecord[];
  perCategory: Map<string, PeerRecord[]>;
}

/**
 * Collect the peer records behind the calibration ratios. The inclusion rule
 * is phase 1's own — trades (positive market cap), positive TVL, not a
 * centralised exchange — so the named peers are exactly the protocols whose
 * ratios the calibration summarised, never a second, different set.
 */
export function collectPeers(snapshot: Snapshot): PeerGroups {
  const groups: PeerGroups = { pooled: [], perCategory: new Map() };
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    if (p.category === 'CEX') continue;
    const record: PeerRecord = { name: p.name, mcap_usd: p.mcap_usd, tvl_usd: p.tvl_usd, multiple: to6(p.mcap_usd / p.tvl_usd) };
    groups.pooled.push(record);
    if (p.category === null) continue;
    const bucket = groups.perCategory.get(p.category);
    if (bucket === undefined) groups.perCategory.set(p.category, [record]);
    else bucket.push(record);
  }
  return groups;
}

/** Up to `limit` peers of one group, nearest to `tvl` on a log scale (name breaks ties). */
export function nearestPeers(group: PeerRecord[], tvl: number, limit: number): PeerRecord[] {
  const target = Math.log(Math.max(1, tvl));
  const distance = (r: PeerRecord) => Math.abs(Math.log(Math.max(1, r.tvl_usd)) - target);
  return [...group]
    .sort((a, b) => distance(a) - distance(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, limit);
}

/** The peer group that priced a protocol: its category's peers, or the pooled set on fallback. */
function pricingGroup(p: SnapshotProtocol, groups: PeerGroups): PeerRecord[] {
  if (p.category !== null) {
    const bucket = groups.perCategory.get(p.category);
    if (bucket !== undefined && bucket.length > 0) return bucket;
  }
  return groups.pooled;
}

/**
 * A row's value range: its own TVL and factors, re-priced at the first and
 * third quartile multiples of the group that priced it — the group's own
 * quartiles when the group is deep enough to show a spread, the pooled
 * quartiles otherwise. The quartile ratios are applied to the multiple
 * actually used (post-shrinkage), so the point value always sits inside
 * its range.
 */
export function valueRange(tvl: number, pricing: Pricing, calibration: Calibration, growthMult: number, maturityMult: number, implied: number): ValueRange {
  let lowRatio: number;
  let highRatio: number;
  if (!pricing.fallback && pricing.peerCount >= 4 && pricing.peerMultiple > 0 && pricing.groupQ1 > 0 && pricing.groupQ3 > pricing.groupQ1) {
    lowRatio = pricing.groupQ1 / pricing.peerMultiple;
    highRatio = pricing.groupQ3 / pricing.peerMultiple;
  } else {
    lowRatio = calibration.global_multiple > 0 ? calibration.global_q1 / calibration.global_multiple : 1;
    highRatio = calibration.global_multiple > 0 ? calibration.global_q3 / calibration.global_multiple : 1;
  }
  const lowMultiple = bandLimit(pricing.multipleUsed * Math.min(1, lowRatio));
  const highMultiple = bandLimit(pricing.multipleUsed * Math.max(1, highRatio));
  const low = Math.min(implied, Math.max(1, Math.round(tvl * lowMultiple * growthMult * maturityMult)));
  const high = Math.max(implied, Math.round(tvl * highMultiple * growthMult * maturityMult));
  return { low, high };
}

// ---------------------------------------------------------------------------
// Phase 4 — turning a multiple into an implied value
// ---------------------------------------------------------------------------

/** Growth factor: the clamped 7-day change, weighted, shifted so flat growth is neutral (x1). */
function growthFactor(change7d: number | null, model: ModelConstants): { pct: number; factor: number } {
  const pct = Math.min(model.growth_cap, Math.max(model.growth_floor, numberOr(change7d, 0)));
  return { pct, factor: 1 + (pct / 100) * model.growth_weight };
}

/** Maturity factor: a linear ramp over `maturity_days`, starting at `maturity_floor`. */
function maturityFactor(age: number | null, model: ModelConstants): number {
  const effectiveAge = age ?? model.unknown_age_days;
  const cappedAge = Math.min(Math.max(effectiveAge, 0), model.maturity_days);
  return model.maturity_floor + (cappedAge / model.maturity_days) * model.maturity_range;
}

/** Apply phase 4 to one protocol under `model` and report every intermediate. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const growth = growthFactor(protocol.change_7d, model);
  const maturityMult = maturityFactor(age, model);
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growth.factor * maturityMult));
  return { implied, growthPct: growth.pct, growthMult: growth.factor, maturityMult, age };
}

// ---------------------------------------------------------------------------
// Eligibility — which protocols the board may rank
// ---------------------------------------------------------------------------

/** Name pattern for a versioned release of another protocol (DefiLlama's marker rule). */
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories describing a wrapped/staked/bridged product of another protocol, or an exchange. */
const DERIVATIVE_PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A standalone word in a name that marks a wrapped or staked product. */
const PRODUCT_WORD_PATTERN = /\b(wrapped|staked|staking)\b/i;

/** Exchange names that, at the head of a protocol name, mark that exchange's own product. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** True when the record shows no token evidence at all: no cap, no Gecko id, no symbol. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Rankability = pre-token AND none of the exclusion markers fire: derivative
 * product category, versioned-pool name, wrapped/staked wording in the name,
 * or an exchange prefix. (The watchlist definition's parent-protocol clause
 * cannot be re-checked here — the snapshot has no parent field — because the
 * house already applied it when drawing the watchlist.)
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && DERIVATIVE_PRODUCT_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (PRODUCT_WORD_PATTERN.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** Index a protocol list by slug for O(1) watchlist lookups. */
function indexBySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  const index = new Map<string, SnapshotProtocol>();
  for (const p of protocols) index.set(p.slug, p);
  return index;
}

// ---------------------------------------------------------------------------
// Farm plans — totals first, then the step texts built from the same inputs
// ---------------------------------------------------------------------------

/** Render a step as a single board string, enforcing the gate's 20..600 character window. */
export function stepText(step: FarmStep): string {
  let rendered = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (rendered.length > 600) rendered = `${rendered.slice(0, 596)}...`;
  if (rendered.length < 20) rendered = `${rendered} Hold the position and check the protocol's own page.`;
  return rendered;
}

/** The chain a plan is written against: the first listed chain, else a neutral phrase. */
function primaryChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Position size for a plan, tiered by the protocol's own TVL. */
function positionSize(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** Hold length in days, tiered by age: younger protocols earn a longer qualifying window. */
function holdWindow(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Human-readable per-transaction gas wording for a chain. */
function gasPhrase(chain: string): string {
  return chain === 'Ethereum' ? 'about $12 of gas' : 'about $2 of gas';
}

/** The same gas estimate as a number, used by the totals arithmetic. */
function gasAmount(chain: string): number {
  return chain === 'Ethereum' ? 12 : 2;
}

/** Aggregated cost/time figures for one protocol's plan. */
export interface FarmTotals {
  low: number;
  high: number;
  hours: number;
  capital: number;
  hold_days: number;
}

/**
 * Derive a plan's totals from the same inputs as its steps.
 *   low  — position capital + setup gas (funding plus two core actions)
 *          + one upkeep transaction per week of the hold + a final claim.
 *   high — low, plus a second weekly action and a flat $15 fee/drift buffer.
 *   time — 45 minutes of setup/logging plus 10 minutes per upkeep week.
 */
export function farmTotals(p: SnapshotProtocol, age: number | null): FarmTotals {
  const gas = gasAmount(primaryChain(p));
  const capital = positionSize(p);
  const hold = holdWindow(age);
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

// ---------------------------------------------------------------------------
// Farm plans — the two category-specific core actions
//
// The rules below are tried in declaration order and the first match wins,
// exactly like a hand-written if/else ladder, but each rule is data: a test
// over the lower-cased category plus a builder for its two steps. Every other
// step of a plan (setup, cadence, rationale, claim) is shared across rows.
// ---------------------------------------------------------------------------

interface CoreRule {
  matches: (categoryLower: string) => boolean;
  build: (p: SnapshotProtocol, capital: number, chain: string, gas: string) => FarmStep[];
}

/** Helper for the common rule shape: any of `needles` appears in the category. */
function anyNeedle(...needles: string[]): (categoryLower: string) => boolean {
  return (c) => needles.some((n) => c.includes(n));
}

const CORE_RULES: CoreRule[] = [
  {
    matches: anyNeedle('cdp', 'collateral'),
    build: (p, capital, chain, gas) => [
      { text: `Deposit $${capital} of the main collateral asset (ETH or a liquid staking token) into a ${p.name} vault on ${chain} and mint its stablecoin against it, keeping the collateral ratio above 200% so the position survives a sharp drop.`, cost: `$${capital} of collateral and ${gas}`, time: '15 minutes to set up' },
      { text: `Park the minted stablecoin in ${p.name}'s own stability pool or savings rate if it offers one, so both sides of the position — the vault and the stablecoin — sit in your wallet's history.`, cost: 'no extra capital, the minted coins are reused', time: '10 minutes' },
    ],
  },
  {
    matches: anyNeedle('lend'),
    build: (p, capital, chain, gas) => [
      { text: `Supply $${capital} of USDC to ${p.name}'s main market on ${chain}; if the market lists ETH or a stablecoin pair you already hold, supply that instead so the deposit is a real lending position, not a pass-through.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Borrow no more than 40% of what your collateral allows against the position and re-supply the borrowed asset once, then leave the loop alone: a live borrow is the usage lending protocols weigh most, and a conservative one will not be liquidated by an ordinary dip.`, cost: 'the borrow is covered by your own collateral', time: '10 minutes, then nothing weekly but a health check' },
    ],
  },
  {
    matches: anyNeedle('dex'),
    build: (p, capital, chain, gas) => [
      { text: `Swap $${capital} of USDC for the chain's main asset and back on ${p.name} on ${chain}, in two or three separate transactions on different days, so your wallet builds a genuine trading history rather than one wash-sized trade.`, cost: `$${capital} of trading capital and ${gas} per swap`, time: '10 minutes per swap' },
      { text: `Add $${capital} as liquidity to ${p.name}'s busiest stable or majors pool on ${chain} and keep the LP position open; liquidity that stays through a full week counts for more than volume that flashes in and out.`, cost: `$${capital} in the pool, earning its trading fees`, time: '15 minutes to set up' },
    ],
  },
  {
    matches: anyNeedle('curator', 'allocator'),
    build: (p, capital, chain, gas) => [
      { text: `Deposit $${capital} of USDC into a ${p.name} vault on ${chain} — pick the vault with the longest track record, not the highest advertised yield — and keep the vault shares in the wallet that deposited.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Once a month, add a small top-up or move a slice of the position to a second ${p.name} vault on ${chain}, so the wallet shows continuing allocation decisions rather than a single forgotten deposit.`, cost: 'about $25 per top-up and $2 of gas', time: '10 minutes a month' },
    ],
  },
  {
    matches: anyNeedle('yield', 'farm', 'liquidity manager'),
    build: (p, capital, chain, gas) => [
      { text: `Deposit $${capital} of USDC (or the stable pair the vault asks for) into ${p.name}'s main vault on ${chain} and keep the receipt shares; a managed position that compounds is exactly the usage a yield protocol can verify later.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim any rewards the vault pays each week and redeposit them into the same ${p.name} vault, so the wallet's history shows the full deposit–earn–compound loop the product is built around.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    ],
  },
  {
    matches: anyNeedle('rwa'),
    build: (p, capital, chain, gas) => [
      { text: `Complete ${p.name}'s onboarding or allowlist step if it runs one, then mint $${capital} of its yield-bearing asset on ${chain}; for real-world-asset protocols the verified, held position is the whole game.`, cost: `$${capital} of capital and ${gas}, plus any onboarding fee it names`, time: '20 minutes including onboarding' },
      { text: `Hold the asset through at least one full distribution or interest period on ${chain} and claim the payout from ${p.name}'s own page, so the wallet shows a complete hold-and-receive cycle.`, cost: 'nothing while you hold', time: 'one distribution period' },
    ],
  },
  {
    matches: anyNeedle('derivative', 'perpetual', 'option', 'synthetic'),
    build: (p, capital, chain, gas) => [
      { text: `Deposit $${capital} of USDC as margin on ${p.name} on ${chain} and open one small, hedged position — long the asset you hold elsewhere or a tiny short — sized so a bad week cannot liquidate it.`, cost: `$${capital} of margin and ${gas}`, time: '20 minutes to set up' },
      { text: `Trade a modest amount each week on ${p.name} — adjust the hedge, roll it, or open and close one small position — so the wallet accumulates real trading days, the metric derivatives venues can actually verify.`, cost: 'about $2 of gas and normal trading fees a week', time: '15 minutes a week' },
    ],
  },
  {
    matches: anyNeedle('basis'),
    build: (p, capital, chain, gas) => [
      { text: `Deposit $${capital} of USDC into ${p.name}'s basis vault on ${chain} and keep the shares; the strategy only exists while capital stays in, so an uninterrupted hold is the signal.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim the vault's yield from ${p.name}'s page each month and redeposit it, adding one claim-and-compound cycle per period to the wallet's history.`, cost: 'about $2 of gas a month', time: '10 minutes a month' },
    ],
  },
  {
    matches: anyNeedle('stak', 'restak'),
    build: (p, capital, chain, gas) => [
      { text: `Stake $${capital} of ${chain}'s native staking asset through ${p.name} and keep the receipt token in the same wallet; unstaking and restaking elsewhere breaks the history you are building.`, cost: `$${capital} of the staking asset and ${gas}`, time: '15 minutes to set up' },
      { text: `Claim staking rewards from ${p.name} each month and restake them, so the position grows by the protocol's own yield rather than by fresh deposits alone.`, cost: 'about $2 of gas a month', time: '10 minutes a month' },
    ],
  },
  {
    matches: (c) => c === 'chain',
    build: (p, capital, chain, gas) => [
      { text: `Bridge $${capital} of USDC onto ${p.name}'s chain and keep it there: hold a balance, pay gas in the native token and make the chain itself your home chain for this farm.`, cost: `$${capital} moved over and a few dollars of bridge and gas fees`, time: '20 minutes to set up' },
      { text: `Use two or three of the chain's native apps each week — a swap, a lending deposit, a name or NFT mint — so the wallet reads as a real resident of ${p.name}, not a tourist.`, cost: 'about $2 of gas a week', time: '15 minutes a week' },
    ],
  },
  {
    matches: anyNeedle('stable', 'algo'),
    build: (p, capital, chain, gas) => [
      { text: `Mint or deposit $${capital} through ${p.name} on ${chain} to hold its stable asset (or the staked form of it), using the protocol's own mint page rather than only buying on an exchange.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
      { text: `Use the stable asset once a week — a payment, a swap, or a deposit into a partner market ${p.name} lists — so the wallet shows the coin in circulation, not just minted and idle.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
    ],
  },
  {
    matches: anyNeedle('bridge'),
    build: (p, capital, chain, gas) => [
      { text: `Bridge $${capital} of USDC from ${chain} to a second chain ${p.name} supports, then bridge a smaller amount back a week later, so the wallet has genuine two-way crossings rather than a single hop.`, cost: `$${capital} moved and a few dollars of bridge fees`, time: '20 minutes per crossing' },
      { text: `After each crossing, use the bridged funds in one app on the destination chain — a swap or a deposit — before moving on, which is the behaviour bridges say they reward when they launch.`, cost: 'about $2 of gas per use', time: '10 minutes per crossing' },
    ],
  },
  {
    matches: anyNeedle('payment', 'card'),
    build: (p, capital, chain, gas) => [
      { text: `Fund a ${p.name} account or card with $${capital} from your wallet on ${chain}, completing whatever identity step the product itself requires.`, cost: `$${capital} of funding and any fee the product names`, time: '20 minutes to set up' },
      { text: `Make real payments with ${p.name} each week — ordinary spending, not transfers to yourself — since transaction count from genuine use is the only history a payments product can reward.`, cost: 'your normal spending, no extra capital', time: 'a few minutes a week' },
    ],
  },
  {
    matches: anyNeedle('prediction'),
    build: (p, capital, chain, gas) => [
      { text: `Fund $${capital} on ${p.name} and take small positions in two or three liquid markets you have an actual view on, sized so being wrong costs a few dollars.`, cost: `$${capital} of funding and normal market fees`, time: '20 minutes to set up' },
      { text: `Trade once a week — open, adjust or settle a position — and claim settlements from ${p.name}'s own page, building the steady participation record prediction markets can verify.`, cost: 'a few dollars of positions a week', time: '15 minutes a week' },
    ],
  },
  {
    matches: anyNeedle('launchpad'),
    build: (p, capital, chain, gas) => [
      { text: `Register the wallet with ${p.name} on ${chain} and complete its participation steps (allowlist, KYC where the sale itself requires it) before any sale opens, not after.`, cost: 'no capital until a sale you choose', time: '20 minutes to register' },
      { text: `Take a small allocation — around $${capital} — in one sale and hold whatever it distributes for at least a month, rather than flipping it on the first day.`, cost: `$${capital} only in a sale you have read`, time: '15 minutes per sale' },
    ],
  },
];

/** Fallback core actions for categories no rule recognises: use the product as documented, weekly. */
function genericCoreSteps(p: SnapshotProtocol, capital: number, chain: string, gas: string): FarmStep[] {
  return [
    { text: `Deposit $${capital} of USDC into ${p.name} on ${chain} through its main app and keep the position open; use the product the way its own documentation describes, not a side door.`, cost: `$${capital} of capital and ${gas}`, time: '15 minutes to set up' },
    { text: `Return to ${p.name} once a week for one real action — a deposit, a claim, a vote or a setting change — so the wallet accumulates the repeated, dated usage that distinguishes a user from a passer-by.`, cost: 'about $2 of gas a week', time: '10 minutes a week' },
  ];
}

/** Pick the first matching category rule (or the fallback) and build its two core steps. */
function coreSteps(p: SnapshotProtocol, capital: number, chain: string): FarmStep[] {
  const categoryLower = (p.category ?? '').toLowerCase();
  const gas = gasPhrase(chain);
  for (const rule of CORE_RULES) {
    if (rule.matches(categoryLower)) return rule.build(p, capital, chain, gas);
  }
  return genericCoreSteps(p, capital, chain, gas);
}

// ---------------------------------------------------------------------------
// Farm plans — rationale step and full plan assembly
// ---------------------------------------------------------------------------

/**
 * Ordered rationale rules: the first category pattern that matches supplies
 * the "what launches here have historically weighted" phrase. Order matters
 * for categories that mention several patterns at once.
 */
const RATIONALE_RULES: { matches: (categoryLower: string) => boolean; reason: string }[] = [
  { matches: anyNeedle('lend', 'cdp', 'collateral'), reason: 'supply and borrow balances held across many weeks, not deposits that arrive and leave in a day' },
  { matches: anyNeedle('dex'), reason: 'real swap volume spread over many days plus liquidity that stays in the pool' },
  { matches: anyNeedle('curator', 'allocator', 'yield'), reason: 'vault shares held through several reward periods, with claims and compounding on record' },
  { matches: anyNeedle('derivative', 'perpetual'), reason: 'trading days and fees paid over time from an account that keeps its margin in place' },
  { matches: anyNeedle('stak', 'restak'), reason: 'an unbroken staking position and rewards claimed and restaked on schedule' },
  { matches: (c) => c.includes('bridge') || c === 'chain', reason: 'genuine crossings and on-chain activity on the far side, spread across weeks' },
  { matches: anyNeedle('rwa', 'basis', 'stable'), reason: 'a verified position held through full distribution periods, with payouts claimed from the protocol itself' },
];

/** The "why this may qualify" step: category rationale wrapped in the shared disclaimer wording. */
function rationaleStep(p: SnapshotProtocol, chain: string): FarmStep {
  const categoryLower = (p.category ?? '').toLowerCase();
  let reason = 'sustained deposits and repeated, dated transactions from one wallet';
  for (const rule of RATIONALE_RULES) {
    if (rule.matches(categoryLower)) {
      reason = rule.reason;
      break;
    }
  }
  return {
    text: `Why this may qualify: ${p.name} has announced no token, so nothing here is promised — but when protocols in this category have launched, they have typically weighted ${reason}. The plan above is built to leave exactly that record on ${chain}.`,
    cost: 'nothing beyond the plan itself',
    time: '5 minutes to understand before you start',
  };
}

/**
 * The monthly review step: two exit/act triggers and a standing instruction
 * to leave the position alone otherwise. Farming folklore rewards churn;
 * what a launch can actually verify is an unbroken, dated position, so the
 * plan says so in as many words.
 */
function reviewStep(p: SnapshotProtocol): FarmStep {
  return {
    text: `Review the position on the first day of each month and act on two triggers only: if ${p.name} announces a token, a points programme or a snapshot, follow the steps its own page publishes within a week; if its TVL has fallen by more than a third since you entered, or the app is being wound down, withdraw in an orderly way instead of riding it to zero. Every other month, leave the position exactly as it is — extra transactions are not extra credit.`,
    cost: 'nothing unless a trigger fires',
    time: '10 minutes a month',
  };
}

/**
 * Assemble one protocol's seven-step plan in order:
 *   1 setup/safety (carrying the totals from `farmTotals`)
 *   2-3 the category's core actions
 *   4 weekly cadence across the hold (with a multi-chain note when relevant)
 *   5 rationale
 *   6 monthly review: the two triggers that justify touching the position
 *   7 claim/record-keeping
 * Everything derives from the protocol's own record — category, chains, TVL
 * and age — never from a per-name lookup.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = primaryChain(p);
  const capital = positionSize(p);
  const hold = holdWindow(age);
  const totals = farmTotals(p, age);
  const moreChains = p.chains.length > 1 ? ` It also runs on ${p.chains.slice(1, 3).join(' and ')}: repeat the core action there too if gas is cheap, since multi-chain users are the easiest for a protocol to recognise.` : '';
  const steps: FarmStep[] = [];
  steps.push({
    text: `Use a fresh wallet that holds only the funds you plan to farm ${p.name} with, keep its seed phrase offline, and fund it with the gas token for ${chain} before you touch the app. Budget the whole plan at $${totals.low}–$${totals.high} all-in — the $${capital} position plus gas and fees — and about ${totals.hours} hours of active time across the ${hold}-day hold.`,
    cost: 'under $3 of gas for the first transaction',
    time: '5 minutes',
  });
  steps.push(...coreSteps(p, capital, chain));
  steps.push({
    text: `Keep the position open for at least ${hold} days and repeat the core action weekly, so the activity lands in more than one weekly snapshot of ${p.name}'s usage.${moreChains}`,
    cost: `the $${capital} stays in the position, plus about $2 of gas a week`,
    time: `${hold} days, 10 minutes a week`,
  });
  steps.push(rationaleStep(p, chain));
  steps.push(reviewStep(p));
  steps.push({
    text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes — never from a search result or a message — then write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
    cost: 'no fee to check, and never pay to claim',
    time: '10 minutes',
  });
  return steps;
}

// ---------------------------------------------------------------------------
// Board assembly — selection, scoring, ranking
// ---------------------------------------------------------------------------

/** Counts quoted by the headline summary. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/**
 * Selection stage. The watchlist is a floor: every slug the snapshot still
 * carries is selected first. Then every remaining rankable pre-token protocol
 * at or above the inclusion floor joins it, largest TVL first (slug breaks
 * ties), up to the safety cap. Selection is a set, so a watchlist row can
 * never be displaced by an early find.
 */
function selectBoardProtocols(snapshot: Snapshot): Map<string, SnapshotProtocol> {
  const index = indexBySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const candidates = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd >= EARLY_FLOOR_USD)
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of candidates) chosen.set(p.slug, p);
  return chosen;
}

/** Internal scored form of one selected protocol, before ranks are assigned. */
interface ScoredProtocol {
  p: SnapshotProtocol;
  implied: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  age: number | null;
  multiple: number;
  pricing: Pricing;
  totals: FarmTotals;
  range: ValueRange;
  peers: PeerRecord[];
  launchScore: number;
  launchFactors: LaunchFactors;
  categoryTraded: number;
  categoryTotal: number;
}

/** Scoring stage for one protocol: price it, value it, range it, name its peers, total its farm plan. */
function scoreProtocol(p: SnapshotProtocol, snapshot: Snapshot, model: ModelConstants, calibration: Calibration, groups: PeerGroups): ScoredProtocol {
  const pricing = pricingFor(p, calibration);
  const rowModel = { ...model, base_multiple: pricing.multipleUsed };
  const valued = impliedValue(p, snapshot.as_of, rowModel);
  return {
    p,
    implied: valued.implied,
    growthPct: valued.growthPct,
    growthMult: valued.growthMult,
    maturityMult: valued.maturityMult,
    age: valued.age,
    multiple: pricing.multipleUsed,
    pricing,
    totals: farmTotals(p, valued.age),
    range: valueRange(p.tvl_usd, pricing, calibration, valued.growthMult, valued.maturityMult, valued.implied),
    peers: nearestPeers(pricingGroup(p, groups), p.tvl_usd, 4),
    // Launch fields are attached by buildBoard, which can see every row at
    // once (the scale factor is a percentile among board rows).
    launchScore: 0,
    launchFactors: { scale: 0, momentum: 0, tokenization: 0, maturity: 0, evidence: 0 },
    categoryTraded: 0,
    categoryTotal: 0,
  };
}

/** Snapshot-wide protocol counts, overall and per category, split by whether a protocol already trades. */
interface CategoryCounts {
  total: number;
  traded: number;
}

function categoryCounts(snapshot: Snapshot): { perCategory: Map<string, CategoryCounts>; global: CategoryCounts } {
  const perCategory = new Map<string, CategoryCounts>();
  const global: CategoryCounts = { total: 0, traded: 0 };
  for (const p of snapshot.protocols) {
    const trades = p.mcap_usd !== null && p.mcap_usd > 0;
    global.total += 1;
    if (trades) global.traded += 1;
    if (p.category === null) continue;
    const entry = perCategory.get(p.category) ?? { total: 0, traded: 0 };
    entry.total += 1;
    if (trades) entry.traded += 1;
    perCategory.set(p.category, entry);
  }
  return { perCategory, global };
}

/**
 * Attach the launch score to every scored protocol. Each factor is 0-100
 * and reproduces from figures the row itself carries: scale is the row's
 * midrank log-TVL percentile among the board's rows, tokenization is the
 * traded share of its category across the whole snapshot (the snapshot-wide
 * share when the protocol records no category), evidence is the pricing
 * confidence, maturity is the row's position on the maturity ramp and
 * momentum is its clamped seven-day change mapped across the growth band.
 * The score is the LAUNCH_WEIGHTS blend of the five, rounded.
 */
function attachLaunch(scored: ScoredProtocol[], snapshot: Snapshot, model: ModelConstants): void {
  const counts = categoryCounts(snapshot);
  const logTvls = scored.map((s) => Math.log(Math.max(1, s.p.tvl_usd))).sort((a, b) => a - b);
  for (const s of scored) {
    const lt = Math.log(Math.max(1, s.p.tvl_usd));
    let below = 0;
    let ties = 0;
    for (const v of logTvls) {
      if (v < lt) below += 1;
      else if (v === lt) ties += 1;
    }
    const scale = scored.length > 1 ? Math.round(((below + ties / 2) / scored.length) * 100) : 100;
    const own = s.p.category === null ? undefined : counts.perCategory.get(s.p.category);
    const used = own ?? counts.global;
    const tokenization = used.total > 0 ? Math.round((used.traded / used.total) * 100) : 0;
    const maturity = Math.round(Math.min(1, Math.max(0, (s.maturityMult - model.maturity_floor) / model.maturity_range)) * 100);
    const momentum = Math.round(((s.growthPct - model.growth_floor) / (model.growth_cap - model.growth_floor)) * 100);
    const factors: LaunchFactors = {
      scale,
      momentum: Math.min(100, Math.max(0, momentum)),
      tokenization,
      maturity,
      evidence: s.pricing.confidence,
    };
    s.launchFactors = factors;
    s.categoryTraded = used.traded;
    s.categoryTotal = used.total;
    s.launchScore = Math.round(
      (LAUNCH_WEIGHTS.scale * factors.scale +
        LAUNCH_WEIGHTS.tokenization * factors.tokenization +
        LAUNCH_WEIGHTS.evidence * factors.evidence +
        LAUNCH_WEIGHTS.maturity * factors.maturity +
        LAUNCH_WEIGHTS.momentum * factors.momentum) / 100,
    );
  }
}

/** Materialise one scored protocol as a board row at a given rank. */
function toBoardRow(s: ScoredProtocol, rank: number): BoardRow {
  return {
    rank,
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
    value_range: s.range,
    peers: s.peers,
    peer_count: s.pricing.peerCount,
    peer_multiple: s.pricing.peerMultiple,
    multiple_used: s.pricing.multipleUsed,
    growth_mult: to4(s.growthMult),
    maturity_mult: to4(s.maturityMult),
    confidence: s.pricing.confidence,
    launch_score: s.launchScore,
    launch_factors: s.launchFactors,
    category_traded: s.categoryTraded,
    category_total: s.categoryTotal,
    est_cost_usd: { low: s.totals.low, high: s.totals.high },
    est_hours: s.totals.hours,
    model: {
      base_multiple: s.multiple,
      growth_pct: s.growthPct,
      growth_multiplier: to4(s.growthMult),
      maturity_multiplier: to4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  };
}

/** Build the ranked board: select, score, sort by implied value (slug breaks ties), assign ranks. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const calibration = calibrate(snapshot);
  const groups = collectPeers(snapshot);
  const chosen = selectBoardProtocols(snapshot);
  const scored: ScoredProtocol[] = [];
  for (const p of chosen.values()) scored.push(scoreProtocol(p, snapshot, model, calibration, groups));
  attachLaunch(scored, snapshot, model);
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => toBoardRow(s, i + 1));
}

/** Live-token protocols for the dashboard's separate view, largest market cap first. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  const trading = snapshot.protocols.filter((p) => !isPreToken(p) && p.category !== 'CEX');
  trading.sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd);
  return trading.slice(0, LIVE_ROWS).map((p) => ({
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    mcap_usd: p.mcap_usd,
    change_7d: p.change_7d,
  }));
}

/** Compact a board row for data.js; the page regenerates the farm plan itself. */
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
    value_range: row.value_range,
    peers: row.peers,
    base_multiple: row.model.base_multiple,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    peer_count: row.peer_count,
    peer_multiple: row.peer_multiple,
    multiple_used: row.multiple_used,
    growth_mult: row.growth_mult,
    maturity_mult: row.maturity_mult,
    confidence: row.confidence,
    launch_score: row.launch_score,
    launch_factors: row.launch_factors,
    category_traded: row.category_traded,
    category_total: row.category_total,
    est_cost_usd: row.est_cost_usd,
    est_hours: row.est_hours,
    set: onWatchlist ? 'watchlist' : 'early',
  };
}

/**
 * Per-category board aggregates for the dashboard's calibration table: how
 * many board rows a category holds, what they are jointly worth, how many
 * traded peers priced them, what share of the category already trades and
 * the median confidence of its rows.
 */
function categoryStats(board: BoardRow[], snapshot: Snapshot, calibration: Calibration): CategoryStat[] {
  const counts = categoryCounts(snapshot);
  const peersByCategory = new Map(calibration.categories.map((c) => [c.category, c.peers]));
  const grouped = new Map<string, BoardRow[]>();
  for (const r of board) {
    const key = r.category ?? 'Uncategorised';
    const bucket = grouped.get(key);
    if (bucket === undefined) grouped.set(key, [r]);
    else bucket.push(r);
  }
  const stats: CategoryStat[] = [];
  for (const [category, rows] of grouped) {
    const own = counts.perCategory.get(category);
    const confidences = rows.map((r) => r.confidence).sort((a, b) => a - b);
    stats.push({
      category,
      rows: rows.length,
      combined_implied_usd: rows.reduce((n, r) => n + r.implied_value_usd, 0),
      traded_peers: peersByCategory.get(category) ?? 0,
      tokenized_share: own !== undefined && own.total > 0 ? Math.round((own.traded / own.total) * 1000) / 1000 : 0,
      median_confidence: middleOf(confidences),
    });
  }
  stats.sort((a, b) => b.combined_implied_usd - a.combined_implied_usd || (a.category < b.category ? -1 : a.category > b.category ? 1 : 0));
  return stats;
}

/**
 * The full traded-peer groups behind the board's categories, for the
 * dashboard's scatter: every peer record of each category that prices at
 * least one board row, plus the pooled set under '__pooled' for rows whose
 * category has no peers of its own. Groups are sorted by TVL so the plot
 * is stable.
 */
function peerGroupsFor(board: BoardRow[], snapshot: Snapshot): Record<string, PeerRecord[]> {
  const groups = collectPeers(snapshot);
  const wanted = new Set<string>();
  for (const r of board) if (r.category !== null) wanted.add(r.category);
  const out: Record<string, PeerRecord[]> = {};
  const byTvl = (a: PeerRecord, b: PeerRecord) => a.tvl_usd - b.tvl_usd || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for (const category of [...wanted].sort()) {
    const bucket = groups.perCategory.get(category);
    if (bucket !== undefined && bucket.length > 0) out[category] = [...bucket].sort(byTvl);
  }
  out['__pooled'] = [...groups.pooled].sort(byTvl);
  return out;
}

/** Build board and dashboard dataset together, sharing one calibration. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const calibration = calibrate(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  let earlyCount = 0;
  for (const r of board) if (!watchlist.has(r.slug)) earlyCount += 1;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    // Report the constants as actually run: base_multiple becomes the pooled
    // median — the fallback multiple — while each row keeps its own multiple.
    model: { ...model, base_multiple: calibration.global_multiple },
    model_version: MODEL_VERSION,
    calibration,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: earlyCount,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, watchlist.has(r.slug))),
    live,
    category_stats: categoryStats(board, snapshot, calibration),
    peer_groups: peerGroupsFor(board, snapshot),
    launch_weights: LAUNCH_WEIGHTS,
  };
  return { board, radar };
}

// ---------------------------------------------------------------------------
// Snapshot parsing — envelope first, then one record at a time
// ---------------------------------------------------------------------------

/** Validate the snapshot envelope (everything except the protocol records). */
function checkEnvelope(o: Record<string, unknown>): void {
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
}

/** Optional string field: the string itself, or null for anything else. */
function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Optional finite-number field: the number itself, or null for anything else. */
function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Convert one raw protocol record, refusing records without slug, name or a finite TVL. */
function convertProtocol(v: unknown, i: number): SnapshotProtocol {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
  const p = v as Record<string, unknown>;
  if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
    throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
  }
  return {
    slug: p.slug,
    name: p.name,
    category: stringOrNull(p.category),
    chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: p.tvl_usd,
    change_7d: finiteOrNull(p.change_7d),
    mcap_usd: finiteOrNull(p.mcap_usd),
    listed_at: stringOrNull(p.listed_at),
    gecko_id: stringOrNull(p.gecko_id),
    symbol: stringOrNull(p.symbol),
  };
}

/** Parse snapshot text into a Snapshot, or throw SnapshotError explaining the first defect. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  checkEnvelope(o);
  const protocols: SnapshotProtocol[] = [];
  (o.protocols as unknown[]).forEach((v, i) => protocols.push(convertProtocol(v, i)));
  return {
    as_of: o.as_of as string,
    source: o.source as string,
    floor_usd: o.floor_usd as number,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

// ---------------------------------------------------------------------------
// Board gate and dashboard data script
// ---------------------------------------------------------------------------

/** Gate check 1 — every watchlist slug must be present on the board. */
function coverageIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  return null;
}

/** Gate check 2 — ranks are exactly 1..n and rows are in non-increasing implied-value order. */
function orderingIssue(board: BoardRow[]): string | null {
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  return null;
}

/** Gate check 3 — a board whose first and last rows share a value ranks nothing. */
function spreadIssue(board: BoardRow[]): string | null {
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  return null;
}

/** Gate check 4 — every row's farm plan shape and implied value are sane. */
function rowIssue(board: BoardRow[]): string | null {
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** Run the gate checks in order and report the first failure, or null when the board passes. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  return coverageIssue(board, snapshot) ?? orderingIssue(board) ?? spreadIssue(board) ?? rowIssue(board);
}

/** Serialise the dashboard dataset as a single self-contained script. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
