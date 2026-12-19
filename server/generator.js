/**
 * Synthetic banking data generator for MuleNet.
 *
 * Everything in this module is fictional and generated from a seeded PRNG.
 * The generator creates a realistic baseline of retail activity and legitimate
 * high-volume hubs, then overlays labelled suspicious typologies. Ground-truth
 * labels stay attached to the dataset and are only consumed by the evaluation
 * module — never by the detection engine.
 */

import { BANKS, DEFAULT_DATA_CONFIG, DATA_LIMITS, GENERATOR_VERSION, WINDOW } from './config.js';

const DAY = 86_400_000;
const MINUTE = 60_000;
const HOUR = 3_600_000;
const WINDOW_START = Date.parse(WINDOW.start);

const MERCHANT_NAMES = [
  'Aster & Finch Retail',
  'Northstar Fuel Co.',
  'Kestrel Groceries',
  'Vantage Electronics',
  'Bluebird Travel Group',
  'Linden Home Supply',
  'Copperleaf Pharmacy',
  'Mariner Outfitters',
];

const CORPORATE_NAMES = [
  'Halcyon Logistics Ltd',
  'Vertex Services Group',
  'Linden Foods Co.',
  'Alder & Rowe Consulting',
  'Beacon Facilities Ltd',
  'Quarry Lane Manufacturing',
];

const HARD_NEGATIVE_NAME = 'Tidewater Marketplace Ltd';

export const PATTERN_META = {
  funnel: {
    label: 'Consolidation funnel',
    short: 'Funnel',
    description: 'Multiple feeders collect structured deposits and consolidate into a hub that splits funds to exit accounts.',
  },
  layering: {
    label: 'Multi-hop layering chain',
    short: 'Layering',
    description: 'Value is forwarded through a linear chain of accounts in rapid, near-amount-preserving hops.',
  },
  circular: {
    label: 'Circular flow ring',
    short: 'Circular flow',
    description: 'Funds move around a directed ring of accounts and return to the originating account within hours.',
  },
  smurfing: {
    label: 'Structuring & smurf network',
    short: 'Structuring',
    description: 'Sub-threshold deposits from distinct sources are consolidated by smurf accounts and swept to a collector.',
  },
};

const PATTERN_SEQUENCE = ['funnel', 'layering', 'circular', 'smurfing'];
const PATTERN_SIZE = { funnel: 6, layering: 5, circular: 5, smurfing: 6 };

function hashSeed(seed) {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function createRng(seed) {
  let a = hashSeed(seed) || 1;
  const next = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng = {
    next,
    float: (min, max) => min + next() * (max - min),
    int: (min, max) => Math.floor(min + next() * (max - min + 1)),
    chance: (p) => next() < p,
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    shuffle: (arr) => {
      const out = arr.slice();
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
    gaussian: () => {
      let u = 0;
      let v = 0;
      while (u === 0) u = next();
      while (v === 0) v = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    lognormal: (mu, sigma) => Math.exp(mu + sigma * rng.gaussian()),
  };
  return rng;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function iso(ms) {
  return new Date(Math.min(ms, Date.parse(WINDOW.end))).toISOString();
}

function dayAt(dayIndex, hour, minute = 0) {
  return WINDOW_START + dayIndex * DAY + hour * HOUR + minute * MINUTE;
}

function pickBandAmount(rng) {
  // Structuring-band deposits sit just below the ₹10,000 reporting threshold.
  return round2(rng.float(9050, 9880));
}

export function validateDataConfig(input = {}) {
  const cfg = { ...DEFAULT_DATA_CONFIG, ...input };
  const errors = [];
  const check = (key, val) => {
    const lim = DATA_LIMITS[key];
    if (!Number.isFinite(val) || val < lim.min || val > lim.max) {
      errors.push(`${key} must be between ${lim.min} and ${lim.max}`);
    }
  };
  check('seed', Number(cfg.seed));
  check('accountCount', Number(cfg.accountCount));
  check('clusterCount', Number(cfg.clusterCount));
  check('merchantCount', Number(cfg.merchantCount));
  cfg.seed = Math.trunc(Number(cfg.seed));
  cfg.accountCount = Math.trunc(Number(cfg.accountCount));
  cfg.clusterCount = Math.trunc(Number(cfg.clusterCount));
  cfg.merchantCount = Math.trunc(Number(cfg.merchantCount));

  const muleCount = Array.from({ length: cfg.clusterCount }, (_, i) => PATTERN_SIZE[PATTERN_SEQUENCE[i % PATTERN_SEQUENCE.length]]).reduce(
    (a, b) => a + b,
    0,
  );
  const fixed = cfg.merchantCount + 3 + 1 + muleCount;
  if (cfg.accountCount - fixed < 18) {
    errors.push(
      `With ${cfg.clusterCount} suspicious clusters and ${cfg.merchantCount} merchants, accountCount must be at least ${fixed + 18} to leave room for a normal customer baseline`,
    );
  }
  if (errors.length) {
    const err = new Error(errors.join('; '));
    err.status = 400;
    err.details = errors;
    throw err;
  }
  return cfg;
}

/**
 * Generate a full dataset: accounts, transactions, institutions and labelled
 * ground truth (planted clusters + per-account labels).
 */
export function generateDataset(input = {}) {
  const cfg = validateDataConfig(input);
  const rng = createRng(cfg.seed);

  const rawAccounts = [];
  const addAccount = (role, type, segment, holderName, openingDaysAgo, extra = {}) => {
    const acct = {
      _role: role,
      type,
      segment,
      holderName,
      openedAt: iso(WINDOW_START - openingDaysAgo * DAY),
      ...extra,
    };
    rawAccounts.push(acct);
    return acct;
  };

  // ── Legitimate high-volume hubs ───────────────────────────────────────────
  const merchantNames = rng.shuffle(MERCHANT_NAMES).slice(0, cfg.merchantCount);
  const merchants = merchantNames.map((name) =>
    addAccount('merchant', 'merchant', 'Merchant', name, rng.int(1600, 5200)),
  );
  const corporates = [...CORPORATE_NAMES]
    .slice(0, 3)
    .map((name) => addAccount('corporate', 'business', 'Corporate', name, rng.int(2000, 5400)));
  const hardNegative = addAccount('hard_negative', 'business', 'Business', HARD_NEGATIVE_NAME, 840);

  // ── Planted suspicious clusters ───────────────────────────────────────────
  const plantedClusters = [];
  const muleAccounts = [];
  const patternOrder = [];
  for (let c = 0; c < cfg.clusterCount; c++) {
    const patternType = PATTERN_SEQUENCE[c % PATTERN_SEQUENCE.length];
    patternOrder.push(patternType);
    const size = PATTERN_SIZE[patternType];
    const members = [];
    for (let i = 0; i < size; i++) {
      const acct = addAccount('mule', 'customer', rng.chance(0.82) ? 'Personal' : 'Sole trader', null, rng.int(25, 310));
      members.push(acct);
      muleAccounts.push(acct);
    }
    plantedClusters.push({
      index: c + 1,
      id: `PLT-${String(c + 1).padStart(2, '0')}`,
      patternType,
      members,
      burstDay: Math.min(25, 3 + Math.floor(((c + 0.5) * 22) / cfg.clusterCount)),
      burstStart: dayAt(Math.min(25, 3 + Math.floor(((c + 0.5) * 22) / cfg.clusterCount)), 9 + rng.int(0, 4), rng.int(0, 50)),
    });
  }

  // ── Normal customer baseline ──────────────────────────────────────────────
  const customerTarget = cfg.accountCount - rawAccounts.length;
  if (customerTarget < 18) {
    const err = new Error('Not enough accounts remain for a normal customer baseline');
    err.status = 400;
    throw err;
  }
  const customers = [];
  for (let i = 0; i < customerTarget; i++) {
    customers.push(addAccount('customer', 'customer', 'Personal', null, rng.int(120, 2900)));
  }
  // A handful of genuinely high-value customers: volume alone must never flag them.
  const hnwCount = Math.max(3, Math.round(customerTarget * 0.03));
  const hnw = new Set(rng.shuffle(customers).slice(0, Math.min(hnwCount, customerTarget - 10)));
  for (const c of hnw) {
    c.segment = 'High-value';
    c._hnw = true;
  }

  // Shuffle BEFORE assigning identifiers so IDs and banks reveal nothing about roles.
  const ordered = rng.shuffle(rawAccounts);
  ordered.forEach((acct, i) => {
    const bank = BANKS[i % BANKS.length];
    acct.id = `ACC-${1001 + i}`;
    acct.bankCode = bank.code;
    acct.bankName = bank.name;
    acct.holderName =
      acct.holderName || (acct._role === 'mule' ? `Customer ${String(1041 + i).padStart(4, '0')}` : `Customer ${String(2001 + i).padStart(4, '0')}`);
  });

  // Helper: strip internal markers before returning dataset accounts.
  const publicAccount = (a) => ({
    id: a.id,
    bankCode: a.bankCode,
    bankName: a.bankName,
    type: a.type,
    segment: a.segment,
    holderName: a.holderName,
    openedAt: a.openedAt,
  });

  const accounts = ordered.map(publicAccount);

  // ── Transaction construction ──────────────────────────────────────────────
  const rawTx = [];
  const addTx = (sender, receiver, amount, tsMs, channel, memo, cohort = 'normal') => {
    if (!sender || !receiver || sender.id === receiver.id) return;
    const amt = round2(amount);
    if (!(amt > 0)) return;
    rawTx.push({
      senderId: sender.id,
      receiverId: receiver.id,
      amount: amt,
      ts: Math.min(Math.round(tsMs), Date.parse(WINDOW.end)),
      channel,
      memo,
      _cohort: cohort,
    });
  };

  // Victim / counterparty pool: ordinary customers, cycled deterministically.
  const counterpartyPool = rng.shuffle(customers);
  let cursor = 0;
  const nextCounterparty = () => {
    const a = counterpartyPool[cursor % counterpartyPool.length];
    cursor += 1;
    return a;
  };

  // Seed spent by the customer baseline so pattern bursts use distinct timestamps.
  const normalMerchantTx = [];

  // ── Baseline: merchant purchases (card) ───────────────────────────────────
  for (const c of customers) {
    const count = c._hnw ? rng.int(16, 22) : rng.int(9, 15);
    for (let i = 0; i < count; i++) {
      const merchant = merchants[Math.floor(Math.pow(rng.next(), 1.35) * merchants.length)];
      let amount = rng.lognormal(3.75, 0.62);
      if (c._hnw) amount *= 1.45;
      if (rng.chance(0.035)) amount = rng.float(420, 1450);
      amount = Math.min(Math.max(amount, 6.5), 2400);
      const day = rng.int(0, 29);
      const ts = dayAt(day, rng.int(8, 21), rng.int(0, 59)) + rng.int(0, 59) * 1000;
      const tx = { sender: c, receiver: merchant, amount: round2(amount), ts, channel: rng.chance(0.78) ? 'Card' : 'Instant', memo: `${merchant.holderName} purchase` };
      addTx(tx.sender, tx.receiver, tx.amount, tx.ts, tx.channel, tx.memo, 'normal');
      normalMerchantTx.push({ merchant, amount: round2(amount), ts });
    }
  }

  // ── Baseline: salaries from corporate employers ───────────────────────────
  for (const c of customers) {
    const employer = corporates[rng.int(0, corporates.length - 1)];
    const baseSalary = c._hnw ? rng.float(9200, 15800) : rng.float(2700, 7200);
    for (const payDay of [1, 16]) {
      const ts = dayAt(payDay, rng.int(8, 10), rng.int(0, 55)) + rng.int(0, 59) * 1000;
      addTx(employer, c, baseSalary * rng.float(0.985, 1.015), ts, 'ACH', 'Payroll credit', 'normal');
    }
  }

  // ── Baseline: customer-to-customer transfers ──────────────────────────────
  for (const c of customers) {
    const count = rng.int(3, 6);
    for (let i = 0; i < count; i++) {
      const other = rng.pick(customers);
      if (other === c) continue;
      const roll = rng.next();
      let amount;
      if (roll < 0.66) amount = rng.float(18, 420);
      else if (roll < 0.92) amount = rng.float(480, 1450);
      else amount = c._hnw ? rng.float(2200, 8800) : rng.float(1500, 3900);
      const day = rng.int(0, 29);
      const ts = dayAt(day, rng.int(7, 22), rng.int(0, 59)) + rng.int(0, 59) * 1000;
      const memo = amount > 900 ? 'Rent / shared expenses' : rng.pick(['Transfer', 'Shared dinner', 'Family support', 'Utilities split']);
      addTx(c, other, amount, ts, rng.chance(0.55) ? 'Instant' : 'ACH', memo, 'normal');
    }
  }

  // ── Baseline: mules keep a thin normal cover story ────────────────────────
  for (const m of muleAccounts) {
    const cover = rng.int(2, 3);
    for (let i = 0; i < cover; i++) {
      const merchant = rng.pick(merchants);
      const ts = dayAt(rng.int(0, 29), rng.int(8, 21), rng.int(0, 59));
      addTx(m, merchant, rng.float(7, 85), ts, 'Card', `${merchant.holderName} purchase`, 'cover');
    }
  }

  // ── Baseline: merchant settlement sweeps (scheduled, never rapid) ─────────
  const merchantInflowTotals = new Map(merchants.map((m) => [m.id, 0]));
  for (const rec of normalMerchantTx) {
    merchantInflowTotals.set(rec.merchant.id, merchantInflowTotals.get(rec.merchant.id) + rec.amount);
  }
  for (const m of merchants) {
    const totalIn = merchantInflowTotals.get(m.id) || 0;
    const weeklySweep = (totalIn * 0.5) / 4;
    for (const sweepDay of [6, 13, 20, 27]) {
      const corporate = corporates[rng.int(0, corporates.length - 1)];
      const ts = dayAt(sweepDay, 16, rng.int(5, 45)) + rng.int(0, 59) * 1000;
      addTx(m, corporate, weeklySweep * rng.float(0.93, 1.07), ts, 'ACH', 'Merchant settlement sweep', 'settlement');
    }
  }

  // ── Hard negative: legitimate marketplace settlement account ──────────────
  // Collects sale proceeds from independent buyers and pays sellers quickly.
  // It has a genuine rapid pass-through topology but is NOT a mule network.
  {
    const t0 = dayAt(25, 10, rng.int(0, 25));
    const buyers = [nextCounterparty(), nextCounterparty(), nextCounterparty(), nextCounterparty()];
    const sellers = [nextCounterparty(), nextCounterparty(), nextCounterparty()];
    let totalIn = 0;
    buyers.forEach((buyer, i) => {
      const amt = rng.float(10_600, 13_900);
      totalIn += round2(amt);
      addTx(buyer, hardNegative, amt, t0 + i * rng.int(12, 22) * MINUTE, 'ACH', 'Marketplace sale settlement', 'hard_negative');
    });
    const split = [0.36, 0.31, 0.25];
    sellers.forEach((seller, i) => {
      addTx(hardNegative, seller, totalIn * split[i] * rng.float(0.985, 1.0), t0 + (105 + i * 7) * MINUTE, 'Instant', 'Seller payout', 'hard_negative');
    });
  }

  // ── Planted suspicious clusters ───────────────────────────────────────────
  const plantedGroundTruth = [];
  for (const cluster of plantedClusters) {
    const { members, patternType, burstStart: t0, id: gtId } = cluster;
    const before = rawTx.length;
    const memoTags = {
      funnel: ['Transfer', 'Invoice settlement', 'Payment'],
      layering: ['Consulting invoice', 'Contract settlement', 'Transfer'],
      circular: ['Investment transfer', 'Loan disbursement', 'Transfer'],
      smurfing: ['Service payment', 'Deposit', 'Transfer'],
    }[patternType];
    const memo = () => rng.pick(memoTags);

    if (patternType === 'funnel') {
      const feeders = members.slice(0, 3);
      const hub = members[3];
      const exits = members.slice(4, 6);
      let hubIn = 0;
      feeders.forEach((feeder, i) => {
        let total = 0;
        let lastTs = t0;
        for (let s = 0; s < 3; s++) {
          const source = nextCounterparty();
          const amt = pickBandAmount(rng);
          const ts = t0 + (i * 9 + s * rng.int(11, 17)) * MINUTE + rng.int(0, 45) * 1000;
          total += amt;
          lastTs = Math.max(lastTs, ts);
          addTx(source, feeder, amt, ts, 'Instant', memo(), 'planted');
        }
        const forwardTs = lastTs + rng.int(16, 34) * MINUTE + rng.int(0, 50) * 1000;
        addTx(feeder, hub, total * rng.float(0.925, 0.95), forwardTs, 'Wire', 'Consolidation transfer', 'planted');
        hubIn += total * 0.94;
      });
      // Hub receives from 3 feeders, then splits ~92% of the consolidated balance.
      const hubTs = t0 + 138 * MINUTE + rng.int(0, 40) * 1000;
      const totalHub = rawTx
        .filter((t) => t._cohort === 'planted' && t.receiverId === hub.id)
        .reduce((s, t) => s + t.amount, 0);
      const leg = totalHub * 0.46;
      const exitsIn = [];
      exits.forEach((exit, i) => {
        const ts = hubTs + i * rng.int(4, 9) * MINUTE;
        addTx(hub, exit, leg * rng.float(0.985, 1.01), ts, 'Wire', 'Settlement transfer', 'planted');
        exitsIn.push({ exit, ts, amount: leg });
      });
      exitsIn.forEach(({ exit, ts, amount }, idx) => {
        const splitTs = ts + rng.int(22, 41) * MINUTE + rng.int(0, 59) * 1000;
        const r1 = nextCounterparty();
        const r2 = nextCounterparty();
        addTx(exit, r1, amount * rng.float(0.455, 0.475), splitTs, 'Instant', 'Transfer', 'planted');
        addTx(exit, r2, amount * rng.float(0.445, 0.47), splitTs + rng.int(2, 7) * MINUTE, 'Instant', 'Transfer', 'planted');
      });
    } else if (patternType === 'layering') {
      const [l1, l2, l3, l4, l5] = members;
      const source = nextCounterparty();
      const cashout = nextCounterparty();
      let amount = rng.float(78_000, 96_000);
      let ts = t0;
      addTx(source, l1, amount, ts, 'Wire', 'Contract settlement', 'planted');
      const chain = [l1, l2, l3, l4, l5];
      for (let i = 0; i < chain.length; i++) {
        ts += rng.int(24, 58) * MINUTE + rng.int(0, 59) * 1000;
        amount = amount * rng.float(0.912, 0.938);
        const next = i === chain.length - 1 ? cashout : chain[i + 1];
        addTx(chain[i], next, amount, ts, 'Wire', i === chain.length - 1 ? 'Vendor payment' : memo(), 'planted');
      }
    } else if (patternType === 'circular') {
      const ring = members;
      const source = nextCounterparty();
      const cashout = nextCounterparty();
      let amount = rng.float(46_000, 62_000);
      let ts = t0;
      addTx(source, ring[0], amount, ts, 'Wire', 'Investment transfer', 'planted');
      // R1 -> R2 -> R3 -> R4 -> R5 -> R1, each hop preserving ~93% of value.
      for (let i = 0; i < ring.length; i++) {
        ts += rng.int(26, 52) * MINUTE + rng.int(0, 59) * 1000;
        amount = amount * rng.float(0.925, 0.945);
        const next = ring[(i + 1) % ring.length];
        addTx(ring[i], next, amount, ts, 'Wire', i === ring.length - 1 ? 'Loan repayment' : memo(), 'planted');
      }
      // Ring initiator sweeps the returned funds to a normal external account.
      const finalTs = ts + rng.int(24, 44) * MINUTE + rng.int(0, 59) * 1000;
      addTx(ring[0], cashout, amount * rng.float(0.895, 0.92), finalTs, 'Wire', 'Vendor payment', 'planted');
    } else if (patternType === 'smurfing') {
      const smurfs = members.slice(0, 5);
      const collector = members[5];
      smurfs.forEach((smurf, i) => {
        let total = 0;
        let lastTs = t0;
        for (let s = 0; s < 3; s++) {
          const source = nextCounterparty();
          const amt = pickBandAmount(rng);
          const ts = t0 + (i * 6 + s * rng.int(9, 16)) * MINUTE + rng.int(0, 55) * 1000;
          total += amt;
          lastTs = Math.max(lastTs, ts);
          addTx(source, smurf, amt, ts, 'Instant', s === 2 ? 'Balance top-up' : 'Service payment', 'planted');
        }
        addTx(smurf, collector, total * rng.float(0.922, 0.948), lastTs + rng.int(18, 36) * MINUTE, 'Wire', 'Transfer', 'planted');
      });
      const collectorIn = rawTx
        .filter((t) => t._cohort === 'planted' && t.receiverId === collector.id)
        .reduce((s, t) => s + t.amount, 0);
      const collectorTs = t0 + 150 * MINUTE + rng.int(0, 50) * 1000;
      addTx(collector, nextCounterparty(), collectorIn * 0.462, collectorTs, 'Instant', 'Payout', 'planted');
      addTx(collector, nextCounterparty(), collectorIn * 0.455, collectorTs + rng.int(3, 8) * MINUTE, 'Instant', 'Payout', 'planted');
    }

    const added = rawTx.length - before;
    plantedGroundTruth.push({
      id: gtId,
      patternType,
      label: PATTERN_META[patternType].label,
      accountIds: members.map((m) => m.id),
      burstStart: iso(t0),
      burstDay: cluster.burstDay,
      transactionCount: added,
    });
  }

  // ── Finalize transactions (sort by timestamp, assign IDs) ─────────────────
  rawTx.sort((a, b) => a.ts - b.ts);
  const transactions = rawTx.map((t, i) => {
    const sender = accounts.find((a) => a.id === t.senderId);
    const receiver = accounts.find((a) => a.id === t.receiverId);
    return {
      id: `TXN-${String(i + 1).padStart(6, '0')}`,
      senderId: t.senderId,
      senderBank: sender.bankCode,
      receiverId: t.receiverId,
      receiverBank: receiver.bankCode,
      amount: t.amount,
      timestamp: iso(t.ts),
      channel: t.channel,
      memo: t.memo,
    };
  });

  // ── Ground truth ──────────────────────────────────────────────────────────
  const accountLabels = {};
  for (const a of accounts) {
    accountLabels[a.id] = { planted: false, patternType: null, plantedClusterId: null };
  }
  for (const c of plantedGroundTruth) {
    for (const id of c.accountIds) {
      accountLabels[id] = { planted: true, patternType: c.patternType, plantedClusterId: c.id };
    }
  }

  const datasetId = `MND-${String(cfg.seed).padStart(5, '0')}-${cfg.accountCount}`;
  const generatedAt = new Date().toISOString();

  return {
    datasetId,
    seed: cfg.seed,
    generatedAt,
    generatorVersion: GENERATOR_VERSION,
    window: WINDOW,
    config: cfg,
    banks: BANKS.map((b) => ({ ...b })),
    accounts,
    transactions,
    groundTruth: {
      accountLabels,
      clusters: plantedGroundTruth,
      hardNegativeAccountIds: [hardNegative.id],
      plantedAccountCount: Object.values(accountLabels).filter((l) => l.planted).length,
      patternCounts: plantedGroundTruth.reduce((acc, c) => {
        acc[c.patternType] = (acc[c.patternType] || 0) + 1;
        return acc;
      }, {}),
    },
  };
}
