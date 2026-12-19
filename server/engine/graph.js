/**
 * Transaction graph engine.
 *
 * Builds a directed, time-aware multigraph from raw ledger entries and derives
 * the structural features consumed by the detection rules. It has no knowledge
 * of planted labels.
 */

const HOUR = 3_600_000;

// Amount preservation tolerances for temporal layering chains and cycles.
export const FLOW_AMOUNT_FLOOR = 0.6;
export const FLOW_AMOUNT_CEIL = 1.15;
const MAX_CYCLE_LENGTH = 6;
const MAX_CYCLE_EXPANSIONS_PER_EDGE = 180;

function round2(n) {
  return Math.round(n * 100) / 100;
}

function sortedByTime(list) {
  return list.slice().sort((a, b) => a.ts - b.ts || a.idx - b.idx);
}

/**
 * FIFO credit matching. Tracks how much of an account's incoming value is
 * forwarded out inside the rapid window, independent of later balances.
 */
function computeRapidFlow(incoming, outgoing, windowMs, minValue) {
  if (!incoming.length || !outgoing.length) {
    return { rapidForwarded: 0, rapidRatio: 0, rapidOutCount: 0, rapidRecipients: [] };
  }
  const credits = []; // { ts, remaining }
  let head = 0;
  let inPtr = 0;
  let rapidForwarded = 0;
  let rapidOutCount = 0;
  const recipients = new Map();

  for (const out of outgoing) {
    while (inPtr < incoming.length && incoming[inPtr].ts <= out.ts) {
      credits.push({ ts: incoming[inPtr].ts, remaining: incoming[inPtr].amount });
      inPtr++;
    }
    // Credits that have aged out of the window can never be rapid-forwarded.
    while (head < credits.length && out.ts - credits[head].ts > windowMs) {
      credits[head].remaining = 0;
      head++;
    }
    let need = out.amount;
    let consumed = 0;
    let idx = head;
    while (need > 1e-6 && idx < credits.length) {
      if (credits[idx].remaining > 1e-6) {
        const take = Math.min(credits[idx].remaining, need);
        credits[idx].remaining -= take;
        need -= take;
        consumed += take;
        rapidForwarded += take;
      }
      idx++;
    }
    // Keep `head` pointing at the oldest credit with value remaining.
    while (head < credits.length && credits[head].remaining <= 1e-6) head++;

    // An outflow counts as a rapid distribution leg when a meaningful share of
    // it is funded by in-window credits.
    if (consumed > 0 && consumed >= Math.min(minValue, out.amount * 0.35) * 0.5) {
      rapidOutCount++;
      recipients.set(out.receiverId, (recipients.get(out.receiverId) || 0) + consumed);
    }
  }

  const totalIn = incoming.reduce((s, t) => s + t.amount, 0);
  return {
    rapidForwarded: round2(rapidForwarded),
    rapidRatio: totalIn > 0 ? rapidForwarded / totalIn : 0,
    rapidOutCount,
    rapidRecipients: [...recipients.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id, value]) => ({ id, value: round2(value) })),
  };
}

/**
 * Temporal chain detection. Each transaction is a node in a DAG ordered by
 * time; an edge exists when a later transfer from the same account preserves
 * most of the value of an earlier incoming transfer inside the chain window.
 * The longest path gives the hop depth of each forwarding transaction.
 */
function computeTemporalChains(txs, inEdges, outEdges, chainWindowMs) {
  const depth = new Int16Array(txs.length).fill(1);
  const prev = new Int32Array(txs.length).fill(-1);
  const chainStartTs = new Float64Array(txs.length);

  for (let i = 0; i < txs.length; i++) {
    const t = txs[i];
    chainStartTs[i] = t.ts;
    let best = -1;
    let bestDepth = 0;
    for (const p of inEdges.get(t.senderId)) {
      if (p.idx >= i) continue; // incoming list is time-sorted; later entries are future credits
      const gap = t.ts - p.ts;
      if (gap < 0 || gap > chainWindowMs) continue;
      if (t.amount < p.amount * FLOW_AMOUNT_FLOOR || t.amount > p.amount * FLOW_AMOUNT_CEIL) continue;
      if (depth[p.idx] > bestDepth) {
        bestDepth = depth[p.idx];
        best = p.idx;
      }
    }
    if (best >= 0) {
      depth[i] = bestDepth + 1;
      prev[i] = best;
      chainStartTs[i] = chainStartTs[best];
    }
  }

  const byAccount = new Map();
  for (let i = 0; i < txs.length; i++) {
    if (depth[i] < 2) continue;
    const t = txs[i];
    const current = byAccount.get(t.senderId);
    const spanMs = t.ts - chainStartTs[i];
    if (!current || depth[i] > current.maxDepth) {
      byAccount.set(t.senderId, {
        maxDepth: depth[i],
        spanMs,
        lastTs: t.ts,
        txId: t.id,
        receiverId: t.receiverId,
        amount: t.amount,
      });
    }
  }
  return byAccount;
}

/**
 * Temporal circular-flow search. DFS follows outgoing transfers whose amount
 * is consistent with the previous hop and which all occur inside the cycle
 * window. Only simple loops of 3..6 accounts are retained.
 */
function computeCycles(txs, outEdges, cycleWindowMs) {
  const accountCycles = new Map(); // accountId -> { maxLength, best }
  const seenCycleKeys = new Set();
  const cycles = [];

  const recordMember = (accountId, cycle) => {
    const cur = accountCycles.get(accountId);
    if (!cur || cycle.length > cur.best.length) {
      accountCycles.set(accountId, { maxLength: cycle.length, best: cycle });
    }
  };

  for (const startEdge of txs) {
    const startNode = startEdge.senderId;
    const t0 = startEdge.ts;
    const maxEnd = t0 + cycleWindowMs;
    const path = [startEdge.idx];
    const visited = new Set([startNode, startEdge.receiverId]);
    let expansions = 0;

    const dfs = (current, lastTs, prevAmount) => {
      if (expansions++ > MAX_CYCLE_EXPANSIONS_PER_EDGE) return;
      if (path.length >= MAX_CYCLE_LENGTH) return;
      for (const next of outEdges.get(current)) {
        if (next.ts < lastTs || next.ts > maxEnd) continue;
        if (next.amount < prevAmount * FLOW_AMOUNT_FLOOR || next.amount > prevAmount * FLOW_AMOUNT_CEIL) continue;
        if (next.receiverId === startNode) {
          if (path.length + 1 < 3) continue; // ignore simple two-way reciprocals
          const edgeIdxs = [...path, next.idx];
          const key = edgeIdxs.slice().sort((a, b) => a - b).join(',');
          if (seenCycleKeys.has(key)) continue;
          seenCycleKeys.add(key);
          const edgeObjs = edgeIdxs.map((ix) => txs[ix]);
          const members = [...new Set(edgeObjs.map((e) => e.senderId))];
          const cycle = {
            id: `CYC-${String(cycles.length + 1).padStart(3, '0')}`,
            length: edgeObjs.length,
            accountIds: members,
            startTs: t0,
            endTs: next.ts,
            spanMs: next.ts - t0,
            txIds: edgeObjs.map((e) => e.id),
          };
          cycles.push(cycle);
          for (const m of members) recordMember(m, cycle);
          continue;
        }
        if (visited.has(next.receiverId)) continue;
        visited.add(next.receiverId);
        path.push(next.idx);
        dfs(next.receiverId, next.ts, next.amount);
        path.pop();
        visited.delete(next.receiverId);
      }
    };

    dfs(startEdge.receiverId, startEdge.ts, startEdge.amount);
  }

  return { cycles, accountCycles };
}

export function buildGraph(dataset, settings) {
  const txs = dataset.transactions
    .map((t, i) => ({ ...t, ts: Date.parse(t.timestamp), idx: i }))
    .sort((a, b) => a.ts - b.ts || a.idx - b.idx)
    // Re-index after the defensive sort so idx always matches array position.
    .map((t, i) => ({ ...t, idx: i }));

  const nodes = new Map();
  for (const a of dataset.accounts) {
    nodes.set(a.id, a);
  }

  const outEdges = new Map();
  const inEdges = new Map();
  const undirected = new Map();
  for (const a of dataset.accounts) {
    outEdges.set(a.id, []);
    inEdges.set(a.id, []);
    undirected.set(a.id, new Set());
  }
  for (const t of txs) {
    outEdges.get(t.senderId).push(t);
    inEdges.get(t.receiverId).push(t);
    undirected.get(t.senderId).add(t.receiverId);
    undirected.get(t.receiverId).add(t.senderId);
  }

  const rapidWindowMs = settings.rapidWindowMinutes * 60_000;
  const chainWindowMs = settings.chainWindowHours * HOUR;
  const cycleWindowMs = settings.cycleWindowHours * HOUR;

  const chains = computeTemporalChains(txs, inEdges, outEdges, chainWindowMs);
  const { cycles, accountCycles } = computeCycles(txs, outEdges, cycleWindowMs);

  // Connected components (weakly connected, direction ignored)
  const compOf = new Map();
  const components = [];
  const visited = new Set();
  for (const a of dataset.accounts) {
    if (visited.has(a.id)) continue;
    const stack = [a.id];
    const members = [];
    visited.add(a.id);
    while (stack.length) {
      const cur = stack.pop();
      members.push(cur);
      for (const nb of undirected.get(cur)) {
        if (!visited.has(nb)) {
          visited.add(nb);
          stack.push(nb);
        }
      }
    }
    const cid = components.length;
    for (const m of members) compOf.set(m, cid);
    components.push(members);
  }

  const accounts = {};
  const lowerBand = settings.structuringThreshold * settings.structuringBandRatio;
  const upperBand = settings.structuringThreshold;

  for (const a of dataset.accounts) {
    const incoming = inEdges.get(a.id);
    const outgoing = outEdges.get(a.id);
    const totalIn = round2(incoming.reduce((s, t) => s + t.amount, 0));
    const totalOut = round2(outgoing.reduce((s, t) => s + t.amount, 0));
    const senders = new Set(incoming.map((t) => t.senderId));
    const receivers = new Set(outgoing.map((t) => t.receiverId));

    const rapid = computeRapidFlow(incoming, outgoing, rapidWindowMs, settings.minRapidValue);

    // Structuring-band inflows: count and value of deposits sitting just below
    // the reporting threshold, from distinct senders.
    const bandIn = incoming.filter((t) => t.amount >= lowerBand && t.amount < upperBand);
    const bandSenderSet = new Set(bandIn.map((t) => t.senderId));
    const structInCount = bandIn.length;

    const chain = chains.get(a.id) || null;
    const cycle = accountCycles.get(a.id) || null;

    // Counterparty breakdown for investigation panels.
    const counterpartyMap = new Map();
    for (const t of incoming) {
      const c = counterpartyMap.get(t.senderId) || { id: t.senderId, inflow: 0, outflow: 0, count: 0 };
      c.inflow += t.amount;
      c.count++;
      counterpartyMap.set(t.senderId, c);
    }
    for (const t of outgoing) {
      const c = counterpartyMap.get(t.receiverId) || { id: t.receiverId, inflow: 0, outflow: 0, count: 0 };
      c.outflow += t.amount;
      c.count++;
      counterpartyMap.set(t.receiverId, c);
    }

    accounts[a.id] = {
      id: a.id,
      inCount: incoming.length,
      outCount: outgoing.length,
      totalIn,
      totalOut,
      netFlow: round2(totalIn - totalOut),
      uniqueSenders: senders.size,
      uniqueReceivers: receivers.size,
      counterparties: [...counterpartyMap.values()]
        .map((c) => ({ ...c, inflow: round2(c.inflow), outflow: round2(c.outflow) }))
        .sort((x, y) => y.inflow + y.outflow - (x.inflow + x.outflow)),
      rapidForwarded: rapid.rapidForwarded,
      rapidRatio: rapid.rapidRatio,
      rapidOutCount: rapid.rapidOutCount,
      rapidRecipients: rapid.rapidRecipients,
      structInCount,
      structInValue: round2(bandIn.reduce((s, t) => s + t.amount, 0)),
      structInSenders: bandSenderSet.size,
      chainDepth: chain ? chain.maxDepth : 0,
      chainSpanMs: chain ? chain.spanMs : 0,
      chainLastTs: chain ? chain.lastTs : null,
      chainLastTxId: chain ? chain.txId : null,
      chainLastReceiverId: chain ? chain.receiverId : null,
      chainLastAmount: chain ? chain.amount : null,
      cycleCount: cycle ? 1 : 0,
      maxCycleLength: cycle ? cycle.best.length : 0,
      cycle: cycle ? cycle.best : null,
      componentId: compOf.get(a.id),
    };
  }

  const crossBank = txs.filter((t) => t.senderBank !== t.receiverBank).length;
  const totalValue = round2(txs.reduce((s, t) => s + t.amount, 0));
  const largestComponent = components.reduce((m, c) => Math.max(m, c.length), 0);

  return {
    txs,
    nodes,
    outEdges,
    inEdges,
    undirected,
    components,
    compOf,
    accounts,
    cycles,
    stats: {
      nodeCount: nodes.size,
      edgeCount: txs.length,
      connectedComponents: components.length,
      largestComponent,
      largestComponentShare: nodes.size ? largestComponent / nodes.size : 0,
      crossBankTransactions: crossBank,
      crossBankShare: txs.length ? crossBank / txs.length : 0,
      totalValue,
      averageTransaction: txs.length ? round2(totalValue / txs.length) : 0,
      windowDays: 30,
    },
  };
}
