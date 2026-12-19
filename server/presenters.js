/**
 * Read-side projections. These functions turn the internal store state into
 * API payloads, keeping ground-truth labels out of operational endpoints.
 */

import { BANKS, DEFAULT_SETTINGS, RULE_CATALOG, SETTING_LIMITS, MODEL_VERSION, GENERATOR_VERSION } from './config.js';
import { CLUSTER_PARAMS } from './engine/detection.js';
import { PATTERN_META } from './generator.js';

const BANK_BY_CODE = new Map(BANKS.map((b) => [b.code, b]));

export function datasetMeta(state) {
  const { dataset, result, settings } = state;
  const byType = {};
  const byBank = {};
  for (const a of dataset.accounts) {
    byType[a.type] = (byType[a.type] || 0) + 1;
    byBank[a.bankCode] = (byBank[a.bankCode] || 0) + 1;
  }
  const sortedTimes = dataset.transactions.map((t) => Date.parse(t.timestamp));
  return {
    datasetId: dataset.datasetId,
    seed: dataset.seed,
    generatedAt: dataset.generatedAt,
    generatorVersion: dataset.generatorVersion || GENERATOR_VERSION,
    window: dataset.window,
    config: dataset.config,
    bankCount: dataset.banks.length,
    accountCount: dataset.accounts.length,
    transactionCount: dataset.transactions.length,
    accountsByType: byType,
    accountsByBank: byBank,
    firstTransaction: new Date(Math.min(...sortedTimes)).toISOString(),
    lastTransaction: new Date(Math.max(...sortedTimes)).toISOString(),
    runId: result.runId,
    runAt: result.runAt,
    modelVersion: result.modelVersion || MODEL_VERSION,
    totalDurationMs: result.totalDurationMs,
    thresholds: {
      medium: settings.mediumThreshold,
      flag: settings.flagThreshold,
      high: settings.highThreshold,
    },
  };
}

function reasonSummary(reasons) {
  return reasons.map((r) => ({ code: r.code, label: r.label, points: r.points }));
}

function accountRiskSummary(state, id) {
  const s = state.result.detection.accountScores[id];
  return {
    riskScore: s.score,
    riskBand: s.band,
    flagged: s.flagged,
    clusterId: s.clusterId || null,
    reasonCodes: s.reasons.map((r) => r.code),
    topReason: s.reasons.length ? s.reasons.map((r) => ({ code: r.code, label: r.label, points: r.points }))[0] : null,
  };
}

export function clusterSummary(c) {
  return {
    id: c.id,
    name: c.name,
    classification: c.classification,
    networkScore: c.networkScore,
    band: c.band,
    flaggedAccountCount: c.flaggedAccountCount,
    highRiskCount: c.highRiskCount,
    maxAccountScore: c.maxAccountScore,
    averageAccountScore: c.averageAccountScore,
    memberAccountIds: c.memberAccountIds,
    banks: c.banks,
    stats: c.stats,
    flags: c.flags,
    evidenceCount: c.evidence.length,
  };
}

export function buildOverview(state) {
  const { dataset, result } = state;
  const det = result.detection;
  const evalData = result.evaluation;
  const scores = det.accountScores;
  const clusterById = new Map(det.clusters.map((c) => [c.id, c]));

  // Bank-level participation and exposure from the raw ledger.
  const bankAgg = new Map(
    BANKS.map((b) => [b.code, { code: b.code, name: b.name, short: b.short, accountCount: 0, flaggedAccounts: 0, txCount: 0, sentValue: 0, receivedValue: 0 }]),
  );
  for (const a of dataset.accounts) {
    const b = bankAgg.get(a.bankCode);
    if (b) {
      b.accountCount++;
      if (scores[a.id]?.flagged) b.flaggedAccounts++;
    }
  }
  for (const t of dataset.transactions) {
    const sb = bankAgg.get(t.senderBank);
    const rb = bankAgg.get(t.receiverBank);
    if (sb) {
      sb.sentValue += t.amount;
      sb.txCount++;
    }
    if (rb) {
      rb.receivedValue += t.amount;
      if (t.receiverBank !== t.senderBank) rb.txCount++;
    }
  }
  const totalValue = result.graphStats.totalValue || 1;
  const banks = [...bankAgg.values()].map((b) => ({
    ...b,
    sentValue: Math.round(b.sentValue),
    receivedValue: Math.round(b.receivedValue),
    totalValue: Math.round(b.sentValue + b.receivedValue),
    share: Number(((b.sentValue + b.receivedValue) / (2 * totalValue)).toFixed(4)),
  }));

  const flaggedAccounts = dataset.accounts
    .filter((a) => scores[a.id].flagged)
    .map((a) => ({ account: a, risk: scores[a.id] }))
    .sort((x, y) => y.risk.score - x.risk.score || x.account.id.localeCompare(y.account.id))
    .slice(0, 7)
    .map(({ account, risk }) => ({
      id: account.id,
      holderName: account.holderName,
      bankCode: account.bankCode,
      bankName: account.bankName,
      type: account.type,
      segment: account.segment,
      riskScore: risk.score,
      riskBand: risk.band,
      flagged: risk.flagged,
      clusterId: risk.clusterId || null,
      clusterName: risk.clusterId ? clusterById.get(risk.clusterId)?.name || null : null,
      topReasons: reasonSummary(risk.reasons.slice(0, 2)),
      primaryPattern: risk.reasons[0]?.code || null,
    }));

  return {
    dataset: datasetMeta(state),
    kpis: {
      accountsAnalysed: result.graphStats.nodeCount,
      transactionsProcessed: result.graphStats.edgeCount,
      totalValue: result.graphStats.totalValue,
      crossBankShare: result.graphStats.crossBankShare,
      suspiciousAccounts: det.summary.flaggedAccounts,
      clusters: det.summary.clusters,
      highRiskAccounts: det.summary.highRiskAccounts,
      mediumRiskAccounts: det.summary.mediumRiskAccounts,
      lowRiskAccounts: det.summary.lowRiskAccounts,
      flaggedHighRisk: det.summary.flaggedHighRisk,
      flaggedMediumRisk: det.summary.flaggedMediumRisk,
      clusteredAccounts: det.summary.clusteredAccounts,
      plantedAccounts: evalData.counts.actualPlanted,
      precision: evalData.metrics.precision,
      recall: evalData.metrics.recall,
      fpr: evalData.metrics.fpr,
      f1: evalData.metrics.f1,
    },
    riskDistribution: [
      { band: 'high', label: 'High risk', range: `${state.settings.highThreshold}–100`, count: det.summary.highRiskAccounts, flaggedCount: det.summary.flaggedHighRisk },
      { band: 'medium', label: 'Medium risk', range: `${state.settings.mediumThreshold}–${state.settings.highThreshold - 1}`, count: det.summary.mediumRiskAccounts, flaggedCount: det.summary.flaggedMediumRisk },
      { band: 'low', label: 'Low risk', range: `0–${state.settings.mediumThreshold - 1}`, count: det.summary.lowRiskAccounts, flaggedCount: 0 },
    ],
    clusters: det.clusters.map((c) => ({ ...clusterSummary(c), narrative: c.narrative })),
    topAccounts: flaggedAccounts,
    banks,
    graphStats: result.graphStats,
    pipeline: result.pipeline,
    evaluation: {
      counts: evalData.counts,
      metrics: evalData.metrics,
      clusterComparison: evalData.clusterComparison,
    },
    settings: state.settings,
  };
}

export function buildGraphPayload(state) {
  const { dataset, result } = state;
  const det = result.detection;
  const scores = det.accountScores;
  const clusterById = new Map(det.clusters.map((c) => [c.id, c]));
  const accountById = new Map(dataset.accounts.map((a) => [a.id, a]));
  const flaggedCluster = (id) => scores[id]?.clusterId || null;

  const nodes = dataset.accounts.map((a) => {
    const s = scores[a.id];
    return {
      id: a.id,
      holderName: a.holderName,
      bankCode: a.bankCode,
      bankName: a.bankName,
      type: a.type,
      segment: a.segment,
      riskScore: s.score,
      riskBand: s.band,
      flagged: s.flagged,
      clusterId: s.clusterId || null,
      totalIn: s.featureSummary.totalIn,
      totalOut: s.featureSummary.totalOut,
      uniqueSenders: s.featureSummary.uniqueSenders,
      uniqueReceivers: s.featureSummary.uniqueReceivers,
      chainDepth: s.featureSummary.chainDepth,
      maxCycleLength: s.featureSummary.maxCycleLength,
    };
  });

  const edges = dataset.transactions.map((t) => {
    const sFlag = !!scores[t.senderId]?.flagged;
    const rFlag = !!scores[t.receiverId]?.flagged;
    const sCluster = flaggedCluster(t.senderId);
    const rCluster = flaggedCluster(t.receiverId);
    const internalClusterId = sFlag && rFlag && sCluster && sCluster === rCluster ? sCluster : null;
    const senderType = accountById.get(t.senderId)?.type;
    const receiverType = accountById.get(t.receiverId)?.type;
    let edgeClass = 'normal';
    if (internalClusterId) edgeClass = 'internal';
    else if (sFlag || rFlag) edgeClass = 'exposed';
    else if (senderType === 'merchant' || receiverType === 'merchant') edgeClass = 'commercial';
    return {
      id: t.id,
      source: t.senderId,
      target: t.receiverId,
      amount: t.amount,
      timestamp: t.timestamp,
      sourceBank: t.senderBank,
      targetBank: t.receiverBank,
      channel: t.channel,
      memo: t.memo,
      senderFlagged: sFlag,
      receiverFlagged: rFlag,
      edgeClass,
      internalClusterId,
    };
  });

  return {
    runId: result.runId,
    datasetId: dataset.datasetId,
    nodes,
    edges,
    clusters: det.clusters.map(clusterSummary),
    thresholds: {
      medium: state.settings.mediumThreshold,
      flag: state.settings.flagThreshold,
      high: state.settings.highThreshold,
    },
  };
}

// ── Transactions ────────────────────────────────────────────────────────────

function enrichTx(t, ctx) {
  const { accountById, scores, bankByCode } = ctx;
  const sender = accountById.get(t.senderId);
  const receiver = accountById.get(t.receiverId);
  const sScore = scores[t.senderId];
  const rScore = scores[t.receiverId];
  const flagged = !!(sScore?.flagged || rScore?.flagged);
  const both = !!(sScore?.flagged && rScore?.flagged);
  const statusDetail = both
    ? sScore.clusterId && sScore.clusterId === rScore.clusterId
      ? 'Internal cluster transfer'
      : 'Both counterparties flagged'
    : sScore?.flagged
      ? 'Sender flagged'
      : rScore?.flagged
        ? 'Receiver flagged'
        : 'No flagged counterparty';
  return {
    ...t,
    senderName: sender?.holderName || '—',
    receiverName: receiver?.holderName || '—',
    senderType: sender?.type || 'unknown',
    receiverType: receiver?.type || 'unknown',
    senderBankName: bankByCode.get(t.senderBank)?.name || t.senderBank,
    receiverBankName: bankByCode.get(t.receiverBank)?.name || t.receiverBank,
    senderRisk: { score: sScore?.score ?? 0, band: sScore?.band ?? 'low', flagged: !!sScore?.flagged, clusterId: sScore?.clusterId || null },
    receiverRisk: { score: rScore?.score ?? 0, band: rScore?.band ?? 'low', flagged: !!rScore?.flagged, clusterId: rScore?.clusterId || null },
    detectionStatus: flagged ? 'flagged' : 'clear',
    statusDetail,
    sameBank: t.senderBank === t.receiverBank,
  };
}

export function makeTxContext(state) {
  return {
    accountById: new Map(state.dataset.accounts.map((a) => [a.id, a])),
    scores: state.result.detection.accountScores,
    bankByCode: new Map([...BANK_BY_CODE.entries()].map(([code, b]) => [code, { ...b }])),
  };
}

export function queryTransactions(state, params) {
  const ctx = makeTxContext(state);
  const q = (params.q || '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const bank = params.bank && params.bank !== 'ALL' ? String(params.bank).toUpperCase() : null;
  const status = ['flagged', 'clear'].includes(params.status) ? params.status : 'all';
  const minAmount = params.minAmount !== undefined && params.minAmount !== '' ? Number(params.minAmount) : null;
  const maxAmount = params.maxAmount !== undefined && params.maxAmount !== '' ? Number(params.maxAmount) : null;
  const sortBy = ['id', 'amount', 'timestamp', 'senderId', 'receiverId', 'senderBank', 'receiverBank', 'status'].includes(params.sortBy) ? params.sortBy : 'timestamp';
  const sortDir = params.sortDir === 'asc' ? 'asc' : 'desc';
  const pageSize = Math.max(10, Math.min(100, Number(params.pageSize) || 25));

  const enriched = [];
  let filteredValue = 0;
  let flaggedCount = 0;

  for (const t of state.dataset.transactions) {
    if (bank && t.senderBank !== bank && t.receiverBank !== bank) continue;
    if (minAmount !== null && Number.isFinite(minAmount) && t.amount < minAmount) continue;
    if (maxAmount !== null && Number.isFinite(maxAmount) && t.amount > maxAmount) continue;
    const sFlag = !!ctx.scores[t.senderId]?.flagged;
    const rFlag = !!ctx.scores[t.receiverId]?.flagged;
    const isFlagged = sFlag || rFlag;
    if (status === 'flagged' && !isFlagged) continue;
    if (status === 'clear' && isFlagged) continue;
    const row = enrichTx(t, ctx);
    if (tokens.length) {
      const hay = `${row.id} ${row.senderId} ${row.receiverId} ${row.senderName} ${row.receiverName} ${row.senderBank} ${row.receiverBank} ${row.senderBankName} ${row.receiverBankName} ${row.memo} ${row.channel}`.toLowerCase();
      if (!tokens.every((tok) => hay.includes(tok))) continue;
    }
    filteredValue += t.amount;
    if (isFlagged) flaggedCount++;
    enriched.push(row);
  }

  const dir = sortDir === 'asc' ? 1 : -1;
  enriched.sort((a, b) => {
    let av;
    let bv;
    switch (sortBy) {
      case 'amount':
        av = a.amount;
        bv = b.amount;
        break;
      case 'id':
        av = a.id;
        bv = b.id;
        break;
      case 'senderId':
        av = a.senderId;
        bv = b.senderId;
        break;
      case 'receiverId':
        av = a.receiverId;
        bv = b.receiverId;
        break;
      case 'senderBank':
        av = a.senderBank;
        bv = b.senderBank;
        break;
      case 'receiverBank':
        av = a.receiverBank;
        bv = b.receiverBank;
        break;
      case 'status':
        av = a.detectionStatus === 'flagged' ? 1 : 0;
        bv = b.detectionStatus === 'flagged' ? 1 : 0;
        break;
      case 'timestamp':
      default:
        av = a.timestamp;
        bv = b.timestamp;
        break;
    }
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return a.id.localeCompare(b.id) * dir;
  });

  const total = enriched.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Number(params.page) || 1));
  const start = (page - 1) * pageSize;
  return {
    items: enriched.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    sortBy,
    sortDir,
    summary: {
      filteredCount: total,
      filteredValue: Math.round(filteredValue * 100) / 100,
      flaggedCount,
      allCount: state.dataset.transactions.length,
    },
  };
}

export function exportTransactionsCsv(state) {
  const ctx = makeTxContext(state);
  const header = [
    'transaction_id',
    'sender_account',
    'sender_bank',
    'receiver_account',
    'receiver_bank',
    'amount_inr',
    'timestamp_utc',
    'channel',
    'sender_risk_score',
    'receiver_risk_score',
    'detection_status',
  ];
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header.join(',')];
  for (const t of state.dataset.transactions) {
    const s = ctx.scores[t.senderId];
    const r = ctx.scores[t.receiverId];
    lines.push(
      [
        t.id,
        t.senderId,
        t.senderBank,
        t.receiverId,
        t.receiverBank,
        t.amount.toFixed(2),
        t.timestamp,
        t.channel,
        s?.score ?? '',
        r?.score ?? '',
        s?.flagged || r?.flagged ? 'flagged' : 'clear',
      ]
        .map(esc)
        .join(','),
    );
  }
  return lines.join('\n');
}

// ── Accounts ────────────────────────────────────────────────────────────────

export function buildAccountSummary(state, acct) {
  const s = state.result.detection.accountScores[acct.id];
  return {
    ...acct,
    ...accountRiskSummary(state, acct.id),
    rationale: s.reasons.map((r) => `${r.code}:${r.points}`),
  };
}

export function queryAccounts(state, params) {
  const det = state.result.detection;
  const clusterById = new Map(det.clusters.map((c) => [c.id, c]));
  const q = (params.q || '').trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const bank = params.bank && params.bank !== 'ALL' ? String(params.bank).toUpperCase() : null;
  const band = ['low', 'medium', 'high'].includes(params.band) ? params.band : 'all';
  const status = ['flagged', 'clear'].includes(params.status) ? params.status : 'all';
  const clusterFilter = params.cluster && params.cluster !== 'ALL' ? String(params.cluster).toUpperCase() : null;
  const sortBy = ['score', 'id', 'bank', 'type', 'flagged', 'holder'].includes(params.sortBy) ? params.sortBy : 'score';
  const sortDir = params.sortDir === 'asc' ? 'asc' : 'desc';
  const pageSize = Math.max(10, Math.min(100, Number(params.pageSize) || 25));

  const rows = [];
  for (const acct of state.dataset.accounts) {
    const s = det.accountScores[acct.id];
    if (bank && acct.bankCode !== bank) continue;
    if (band !== 'all' && s.band !== band) continue;
    if (status === 'flagged' && !s.flagged) continue;
    if (status === 'clear' && s.flagged) continue;
    if (clusterFilter === 'NONE') {
      if (s.clusterId) continue;
    } else if (clusterFilter && s.clusterId !== clusterFilter) continue;
    const clusterName = s.clusterId ? clusterById.get(s.clusterId)?.name || null : null;
    const hay = `${acct.id} ${acct.holderName} ${acct.bankCode} ${acct.bankName} ${acct.segment} ${s.clusterId || ''} ${clusterName || ''}`.toLowerCase();
    if (tokens.length && !tokens.every((tok) => hay.includes(tok))) continue;
    rows.push({
      id: acct.id,
      holderName: acct.holderName,
      bankCode: acct.bankCode,
      bankName: acct.bankName,
      type: acct.type,
      segment: acct.segment,
      openedAt: acct.openedAt,
      riskScore: s.score,
      baseScore: s.baseScore,
      clusterBonus: s.clusterBonus,
      riskBand: s.band,
      flagged: s.flagged,
      clusterId: s.clusterId || null,
      clusterName,
      topReasons: reasonSummary(s.reasons.slice(0, 3)),
      primaryReason: s.reasons[0]?.code || null,
    });
  }

  const dir = sortDir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    let av;
    let bv;
    switch (sortBy) {
      case 'id':
        av = a.id;
        bv = b.id;
        break;
      case 'bank':
        av = a.bankCode;
        bv = b.bankCode;
        break;
      case 'type':
        av = a.type;
        bv = b.type;
        break;
      case 'flagged':
        av = a.flagged ? 1 : 0;
        bv = b.flagged ? 1 : 0;
        break;
      case 'holder':
        av = a.holderName;
        bv = b.holderName;
        break;
      case 'score':
      default:
        av = a.riskScore;
        bv = b.riskScore;
        break;
    }
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return a.id.localeCompare(b.id);
  });

  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Number(params.page) || 1));
  const start = (page - 1) * pageSize;
  return {
    items: rows.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
    sortBy,
    sortDir,
    summary: {
      filteredCount: total,
      flaggedInFilter: rows.filter((r) => r.flagged).length,
      allCount: state.dataset.accounts.length,
    },
  };
}

export function buildAccountDetail(state, accountId) {
  const acct = state.dataset.accounts.find((a) => a.id === accountId);
  if (!acct) return null;
  const det = state.result.detection;
  const s = det.accountScores[accountId];
  const cluster = s.clusterId ? det.clusters.find((c) => c.id === s.clusterId) : null;
  const ctx = makeTxContext(state);
  const fs = s.featureSummary;

  // Counterparty aggregation from raw ledger.
  const cp = new Map();
  const related = [];
  for (const t of state.dataset.transactions) {
    if (t.senderId !== accountId && t.receiverId !== accountId) continue;
    const isIn = t.receiverId === accountId;
    const otherId = isIn ? t.senderId : t.receiverId;
    const cur = cp.get(otherId) || { id: otherId, inflow: 0, outflow: 0, txCount: 0 };
    if (isIn) cur.inflow += t.amount;
    else cur.outflow += t.amount;
    cur.txCount++;
    cp.set(otherId, cur);
    related.push({ t, isIn });
  }

  const counterparties = [...cp.values()]
    .sort((a, b) => b.inflow + b.outflow - (a.inflow + a.outflow))
    .slice(0, 12)
    .map((c) => {
      const other = ctx.accountById.get(c.id);
      const os = ctx.scores[c.id];
      return {
        id: c.id,
        holderName: other?.holderName || '—',
        bankCode: other?.bankCode || '—',
        bankName: other?.bankName || '—',
        type: other?.type || 'unknown',
        riskScore: os?.score ?? 0,
        riskBand: os?.band ?? 'low',
        flagged: !!os?.flagged,
        clusterId: os?.clusterId || null,
        inflow: Math.round(c.inflow * 100) / 100,
        outflow: Math.round(c.outflow * 100) / 100,
        txCount: c.txCount,
      };
    });

  const transactions = related
    .sort((a, b) => Date.parse(b.t.timestamp) - Date.parse(a.t.timestamp) || b.t.id.localeCompare(a.t.id))
    .slice(0, 14)
    .map(({ t, isIn }) => ({
      ...enrichTx(t, ctx),
      direction: isIn ? 'in' : 'out',
    }));

  return {
    account: acct,
    risk: {
      score: s.score,
      baseScore: s.baseScore,
      clusterBonus: s.clusterBonus,
      band: s.band,
      flagged: s.flagged,
      reasons: s.reasons,
      clusterId: s.clusterId || null,
      clusterName: cluster?.name || null,
      clusterScore: cluster?.networkScore ?? null,
      clusterBand: cluster?.band || null,
      featureSummary: fs,
    },
    metrics: {
      inCountAll: related.filter((r) => r.isIn).length,
      outCountAll: related.filter((r) => !r.isIn).length,
      totalIn: fs.totalIn,
      totalOut: fs.totalOut,
      netFlow: Math.round((fs.totalIn - fs.totalOut) * 100) / 100,
      uniqueSenders: fs.uniqueSenders,
      uniqueReceivers: fs.uniqueReceivers,
      rapidForwarded: fs.rapidForwarded,
      rapidRatio: fs.rapidRatio,
      rapidRecipients: fs.rapidRecipients,
      structInCount: fs.structInCount,
      structInValue: fs.structInValue,
      chainDepth: fs.chainDepth,
      chainSpanMs: fs.chainSpanMs,
      maxCycleLength: fs.maxCycleLength,
      cycleSpanMs: fs.cycleSpanMs,
    },
    counterparties,
    transactions,
    cluster: cluster
      ? {
          id: cluster.id,
          name: cluster.name,
          networkScore: cluster.networkScore,
          band: cluster.band,
          classification: cluster.classification,
          flaggedAccountCount: cluster.flaggedAccountCount,
        }
      : null,
    thresholds: {
      medium: state.settings.mediumThreshold,
      flag: state.settings.flagThreshold,
      high: state.settings.highThreshold,
    },
    transactionCount: related.length,
  };
}

// ── Clusters ────────────────────────────────────────────────────────────────

export function buildClusterDetail(state, clusterId) {
  const cluster = state.result.detection.clusters.find((c) => c.id === clusterId);
  if (!cluster) return null;
  const ctx = makeTxContext(state);
  const accounts = cluster.memberAccountIds.map((id) => {
    const acct = ctx.accountById.get(id);
    const s = ctx.scores[id];
    return {
      id: acct.id,
      holderName: acct.holderName,
      bankCode: acct.bankCode,
      bankName: acct.bankName,
      type: acct.type,
      segment: acct.segment,
      openedAt: acct.openedAt,
      score: s.score,
      baseScore: s.baseScore,
      clusterBonus: s.clusterBonus,
      band: s.band,
      reasons: s.reasons,
      featureSummary: s.featureSummary,
    };
  });
  const memberSet = new Set(cluster.memberAccountIds);
  const transactions = [];
  for (const t of state.dataset.transactions) {
    const sIn = memberSet.has(t.senderId);
    const rIn = memberSet.has(t.receiverId);
    if (!sIn && !rIn) continue;
    const scope = sIn && rIn ? 'internal' : sIn ? 'outbound' : 'inbound';
    transactions.push({ ...enrichTx(t, ctx), scope, ts: Date.parse(t.timestamp) });
  }
  transactions.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const timeline = transactions.map(({ ts, ...rest }) => rest);

  return {
    cluster: {
      ...cluster,
      riskReasons: cluster.riskReasons,
      evidence: cluster.evidence,
      narrative: cluster.narrative,
    },
    accounts,
    transactions: timeline,
    thresholds: {
      medium: state.settings.mediumThreshold,
      flag: state.settings.flagThreshold,
      high: state.settings.highThreshold,
    },
    meta: {
      datasetId: state.dataset.datasetId,
      runId: state.result.runId,
    },
  };
}

// ── Performance ─────────────────────────────────────────────────────────────

export function buildPerformance(state) {
  const ev = state.result.evaluation;
  return {
    evaluation: ev,
    thresholds: {
      medium: state.settings.mediumThreshold,
      flag: state.settings.flagThreshold,
      high: state.settings.highThreshold,
    },
    settings: state.settings,
    dataset: {
      datasetId: state.dataset.datasetId,
      seed: state.dataset.seed,
      generatedAt: state.dataset.generatedAt,
      plantedAccountCount: state.dataset.groundTruth.plantedAccountCount,
      plantedClusterCount: state.dataset.groundTruth.clusters.length,
    },
    run: {
      runId: state.result.runId,
      runAt: state.result.runAt,
      modelVersion: state.result.modelVersion,
    },
    patternMeta: PATTERN_META,
    definitions: {
      tp: 'Planted suspicious account that the engine flagged.',
      fp: 'Legitimate account that the engine flagged.',
      fn: 'Planted suspicious account that the engine did not flag.',
      tn: 'Legitimate account that the engine left clear.',
      precision: 'TP / (TP + FP) — share of flagged accounts that are actually planted.',
      recall: 'TP / (TP + FN) — share of planted accounts that were flagged.',
      fpr: 'FP / (FP + TN) — share of legitimate accounts incorrectly flagged.',
      flagRule: `An account is flagged when its explainable risk score is at least ${state.settings.flagThreshold}.`,
    },
  };
}

// ── Settings / model ────────────────────────────────────────────────────────

export function buildSettingsPayload(state) {
  return {
    settings: state.settings,
    defaults: DEFAULT_SETTINGS,
    limits: SETTING_LIMITS,
    model: {
      version: MODEL_VERSION,
      rules: RULE_CATALOG,
      clusterParams: CLUSTER_PARAMS,
      scoreNote:
        'Scores are transparent rule-based prioritisation indicators on a 0–100 scale. They are not statistical probabilities of fraud.',
    },
    impact: {
      flaggedAccounts: state.result.detection.summary.flaggedAccounts,
      clusters: state.result.detection.summary.clusters,
      highRiskAccounts: state.result.detection.summary.highRiskAccounts,
      precision: state.result.evaluation.metrics.precision,
      recall: state.result.evaluation.metrics.recall,
      runId: state.result.runId,
      runAt: state.result.runAt,
    },
  };
}

// ── Search ──────────────────────────────────────────────────────────────────

export function globalSearch(state, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase();
  if (q.length < 2) return { query: rawQuery || '', accounts: [], clusters: [], transactions: [] };
  const ctx = makeTxContext(state);
  const det = state.result.detection;
  const clusterById = new Map(det.clusters.map((c) => [c.id, c]));

  const accounts = state.dataset.accounts
    .filter((a) => `${a.id} ${a.holderName} ${a.bankCode} ${a.bankName}`.toLowerCase().includes(q))
    .map((a) => ({ ...a, riskScore: ctx.scores[a.id].score, riskBand: ctx.scores[a.id].band, flagged: ctx.scores[a.id].flagged, clusterId: ctx.scores[a.id].clusterId || null }))
    .sort((a, b) => Number(b.flagged) - Number(a.flagged) || b.riskScore - a.riskScore)
    .slice(0, 5);

  const clusters = det.clusters
    .filter((c) => `${c.id} ${c.name} ${c.classification.label} ${c.banks.join(' ')}`.toLowerCase().includes(q))
    .slice(0, 4)
    .map((c) => ({ id: c.id, name: c.name, networkScore: c.networkScore, band: c.band, flaggedAccountCount: c.flaggedAccountCount, classification: c.classification }));

  const tokens = q.split(/\s+/).filter(Boolean);
  const transactions = [];
  if (transactions.length < 5) {
    for (const t of state.dataset.transactions) {
      const hay = `${t.id} ${t.senderId} ${t.receiverId} ${t.senderBank} ${t.receiverBank} ${t.memo}`.toLowerCase();
      if (!tokens.every((tok) => hay.includes(tok))) continue;
      const row = enrichTx(t, ctx);
      transactions.push({
        id: row.id,
        senderId: row.senderId,
        receiverId: row.receiverId,
        senderBank: row.senderBank,
        receiverBank: row.receiverBank,
        amount: row.amount,
        timestamp: row.timestamp,
        detectionStatus: row.detectionStatus,
        senderName: row.senderName,
        receiverName: row.receiverName,
      });
      if (transactions.length >= 5) break;
    }
  }

  return { query: rawQuery, accounts, clusters, transactions };
}
