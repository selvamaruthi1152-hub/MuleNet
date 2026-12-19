export type RiskBand = 'low' | 'medium' | 'high';

export interface RiskReason {
  code: string;
  label: string;
  points: number;
  detail?: string;
}

export interface Thresholds {
  medium: number;
  flag: number;
  high: number;
}

export interface Account {
  id: string;
  bankCode: string;
  bankName: string;
  type: 'customer' | 'merchant' | 'business' | string;
  segment: string;
  holderName: string;
  openedAt: string;
}

export interface ClusterStats {
  accountCount: number;
  highRiskCount: number;
  maxScore: number;
  avgScore: number;
  minScore: number;
  internalTxCount: number;
  internalValue: number;
  externalInCount: number;
  externalInValue: number;
  externalOutCount: number;
  externalOutValue: number;
  externalSenders: number;
  externalRecipients: number;
  banks: string[];
  bankCount: number;
  firstActivity: string;
  lastActivity: string;
  activeSpanMs: number;
  maxChainDepth: number;
  maxCycleLength: number;
  structMemberCount: number;
  maxRapidForwarded: number;
  distinctPatterns: number;
  codeCounts: Record<string, number>;
}

export interface ClusterFlags {
  circular: boolean;
  layering: boolean;
  structuring: boolean;
}

export interface ClusterSummary {
  id: string;
  name: string;
  classification: { key: string; label: string };
  networkScore: number;
  band: RiskBand;
  flaggedAccountCount: number;
  highRiskCount: number;
  maxAccountScore: number;
  averageAccountScore: number;
  memberAccountIds: string[];
  banks: string[];
  stats: ClusterStats;
  flags: ClusterFlags;
  evidenceCount?: number;
  narrative?: string;
}

export interface ClusterFull extends ClusterSummary {
  rawNetworkScore?: number;
  riskReasons: RiskReason[];
  evidence: string[];
  narrative: string;
}

export interface DatasetMeta {
  datasetId: string;
  seed: number;
  generatedAt: string;
  generatorVersion: string;
  window: { start: string; end: string; label: string };
  config: { seed: number; accountCount: number; clusterCount: number; merchantCount: number };
  bankCount: number;
  accountCount: number;
  transactionCount: number;
  accountsByType: Record<string, number>;
  accountsByBank: Record<string, number>;
  firstTransaction: string;
  lastTransaction: string;
  runId: string;
  runAt: string;
  modelVersion: string;
  totalDurationMs: number;
  thresholds: Thresholds;
}

export interface PipelineStep {
  key: string;
  label: string;
  status: 'complete' | 'cached';
  durationMs: number;
  detail: string;
}

export interface BankActivity {
  code: string;
  name: string;
  short: string;
  accountCount: number;
  flaggedAccounts: number;
  txCount: number;
  sentValue: number;
  receivedValue: number;
  totalValue: number;
  share: number;
}

export interface TopAccount {
  id: string;
  holderName: string;
  bankCode: string;
  bankName: string;
  type: string;
  segment: string;
  riskScore: number;
  riskBand: RiskBand;
  flagged: boolean;
  clusterId: string | null;
  clusterName: string | null;
  topReasons: RiskReason[];
  primaryPattern: string | null;
}

export interface Overview {
  dataset: DatasetMeta;
  kpis: {
    accountsAnalysed: number;
    transactionsProcessed: number;
    totalValue: number;
    crossBankShare: number;
    suspiciousAccounts: number;
    clusters: number;
    highRiskAccounts: number;
    mediumRiskAccounts: number;
    lowRiskAccounts: number;
    flaggedHighRisk: number;
    flaggedMediumRisk: number;
    clusteredAccounts: number;
    plantedAccounts: number;
    precision: number;
    recall: number;
    fpr: number;
    f1: number;
  };
  riskDistribution: { band: RiskBand; label: string; range: string; count: number; flaggedCount: number }[];
  clusters: (ClusterSummary & { narrative: string })[];
  topAccounts: TopAccount[];
  banks: BankActivity[];
  graphStats: {
    nodeCount: number;
    edgeCount: number;
    connectedComponents: number;
    largestComponent: number;
    largestComponentShare: number;
    crossBankTransactions: number;
    crossBankShare: number;
    totalValue: number;
    averageTransaction: number;
    cycleCount: number;
    flaggedNonClustered: number;
  };
  pipeline: PipelineStep[];
  evaluation: {
    counts: { totalAccounts: number; positivePredictions: number; actualPlanted: number; actualLegitimate: number; tp: number; fp: number; fn: number; tn: number };
    metrics: { precision: number; recall: number; fpr: number; specificity: number; accuracy: number; f1: number };
    clusterComparison: ClusterComparison[];
  };
  settings: DetectionSettings;
}

export interface DetectionSettings {
  rapidWindowMinutes: number;
  chainWindowHours: number;
  cycleWindowHours: number;
  passThroughRatio: number;
  minRapidValue: number;
  structuringThreshold: number;
  structuringBandRatio: number;
  mediumThreshold: number;
  flagThreshold: number;
  highThreshold: number;
}

export interface GraphNode {
  id: string;
  holderName: string;
  bankCode: string;
  bankName: string;
  type: string;
  segment: string;
  riskScore: number;
  riskBand: RiskBand;
  flagged: boolean;
  clusterId: string | null;
  totalIn: number;
  totalOut: number;
  uniqueSenders: number;
  uniqueReceivers: number;
  chainDepth: number;
  maxCycleLength: number;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  amount: number;
  timestamp: string;
  sourceBank: string;
  targetBank: string;
  channel: string;
  memo: string;
  senderFlagged: boolean;
  receiverFlagged: boolean;
  edgeClass: 'internal' | 'exposed' | 'commercial' | 'normal';
  internalClusterId: string | null;
}

export interface GraphPayload {
  runId: string;
  datasetId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  clusters: ClusterSummary[];
  thresholds: Thresholds;
}

export interface TxRiskMini {
  score: number;
  band: RiskBand;
  flagged: boolean;
  clusterId: string | null;
}

export interface TransactionRow {
  id: string;
  senderId: string;
  receiverId: string;
  senderBank: string;
  receiverBank: string;
  amount: number;
  timestamp: string;
  channel: string;
  memo: string;
  senderName: string;
  receiverName: string;
  senderType: string;
  receiverType: string;
  senderBankName: string;
  receiverBankName: string;
  senderRisk: TxRiskMini;
  receiverRisk: TxRiskMini;
  detectionStatus: 'flagged' | 'clear';
  statusDetail: string;
  sameBank: boolean;
  direction?: 'in' | 'out';
  scope?: 'internal' | 'inbound' | 'outbound';
}

export interface TransactionResponse {
  items: TransactionRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  summary: { filteredCount: number; filteredValue: number; flaggedCount: number; allCount: number };
}

export interface AccountListRow extends Account {
  riskScore: number;
  baseScore: number;
  clusterBonus: number;
  riskBand: RiskBand;
  flagged: boolean;
  clusterId: string | null;
  clusterName: string | null;
  topReasons: RiskReason[];
  primaryReason: string | null;
}

export interface AccountListResponse {
  items: AccountListRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  sortBy: string;
  sortDir: 'asc' | 'desc';
  summary: { filteredCount: number; flaggedInFilter: number; allCount: number };
}

export interface Counterparty {
  id: string;
  holderName: string;
  bankCode: string;
  bankName: string;
  type: string;
  riskScore: number;
  riskBand: RiskBand;
  flagged: boolean;
  clusterId: string | null;
  inflow: number;
  outflow: number;
  txCount: number;
}

export interface AccountDetail {
  account: Account;
  risk: {
    score: number;
    baseScore: number;
    clusterBonus: number;
    band: RiskBand;
    flagged: boolean;
    reasons: RiskReason[];
    clusterId: string | null;
    clusterName: string | null;
    clusterScore: number | null;
    clusterBand: RiskBand | null;
    featureSummary: {
      totalIn: number;
      totalOut: number;
      uniqueSenders: number;
      uniqueReceivers: number;
      rapidForwarded: number;
      rapidRatio: number;
      rapidRecipients: number;
      rapidRecipientIds: string[];
      structInCount: number;
      structInValue: number;
      structInSenders: number;
      chainDepth: number;
      chainSpanMs: number;
      maxCycleLength: number;
      cycleSpanMs: number;
      componentId: number;
    };
  };
  metrics: {
    inCountAll: number;
    outCountAll: number;
    totalIn: number;
    totalOut: number;
    netFlow: number;
    uniqueSenders: number;
    uniqueReceivers: number;
    rapidForwarded: number;
    rapidRatio: number;
    rapidRecipients: number;
    structInCount: number;
    structInValue: number;
    chainDepth: number;
    chainSpanMs: number;
    maxCycleLength: number;
    cycleSpanMs: number;
  };
  counterparties: Counterparty[];
  transactions: TransactionRow[];
  cluster: { id: string; name: string; networkScore: number; band: RiskBand; classification: { key: string; label: string }; flaggedAccountCount: number } | null;
  thresholds: Thresholds;
  transactionCount: number;
}

export interface ClusterAccount {
  id: string;
  holderName: string;
  bankCode: string;
  bankName: string;
  type: string;
  segment: string;
  openedAt: string;
  score: number;
  baseScore: number;
  clusterBonus: number;
  band: RiskBand;
  reasons: RiskReason[];
  featureSummary: AccountDetail['risk']['featureSummary'];
}

export interface ClusterDetail {
  cluster: ClusterFull;
  accounts: ClusterAccount[];
  transactions: TransactionRow[];
  thresholds: Thresholds;
  meta: { datasetId: string; runId: string };
}

export interface ClusterComparison {
  plantedClusterId: string;
  plantedLabel: string;
  patternType: string;
  plantedAccounts: number;
  flaggedAccounts: number;
  matchedDetectedClusterId: string | null;
  overlapWithDetected: number;
  status: 'full' | 'partial' | 'missed';
  burstStart: string;
}

export interface FalsePositiveRow {
  accountId: string;
  holderName: string;
  type: string;
  segment: string;
  bankCode: string;
  score: number;
  band: RiskBand;
  reasons: string[];
}

export interface FalseNegativeRow {
  accountId: string;
  holderName: string;
  bankCode: string;
  score: number;
  band: RiskBand;
  plantedPattern: string;
  plantedClusterId: string;
  reasons: string[];
}

export interface PerformancePayload {
  evaluation: {
    generatedAt: string;
    counts: Overview['evaluation']['counts'];
    metrics: Overview['evaluation']['metrics'];
    scoreDistribution: { bins: number[]; legitimate: number[]; planted: number[] };
    errors: { falsePositives: FalsePositiveRow[]; falseNegatives: FalseNegativeRow[] };
    clusterComparison: ClusterComparison[];
    byPattern: {
      patternType: string;
      label: string;
      plantedClusters: number;
      plantedAccounts: number;
      flaggedAccounts: number;
      accountRecall: number;
      fullyDetectedClusters: number;
    }[];
  };
  thresholds: Thresholds;
  settings: DetectionSettings;
  dataset: { datasetId: string; seed: number; generatedAt: string; plantedAccountCount: number; plantedClusterCount: number };
  run: { runId: string; runAt: string; modelVersion: string };
  patternMeta: Record<string, { label: string; short: string; description: string }>;
  definitions: Record<string, string>;
}

export interface RuleCatalogEntry {
  code: string;
  label: string;
  maxPoints: number;
  description: string;
}

export interface SettingLimit {
  min: number;
  max: number;
  step: number;
  label: string;
  unit: string;
}

export interface SettingsPayload {
  settings: DetectionSettings;
  defaults: DetectionSettings;
  limits: Record<keyof DetectionSettings, SettingLimit>;
  model: { version: string; rules: RuleCatalogEntry[]; clusterParams: { anchorScore: number; eligibleScore: number; minSize: number }; scoreNote: string };
  impact: {
    flaggedAccounts: number;
    clusters: number;
    highRiskAccounts: number;
    precision: number;
    recall: number;
    runId: string;
    runAt: string;
  };
}

export interface SearchResults {
  query: string;
  accounts: (Account & { riskScore: number; riskBand: RiskBand; flagged: boolean; clusterId: string | null })[];
  clusters: { id: string; name: string; networkScore: number; band: RiskBand; flaggedAccountCount: number; classification: { key: string; label: string } }[];
  transactions: { id: string; senderId: string; receiverId: string; senderBank: string; receiverBank: string; amount: number; timestamp: string; detectionStatus: string; senderName: string; receiverName: string }[];
}

export interface GenerateResponse {
  ok: true;
  dataset: DatasetMeta;
  summary: { accounts: number; transactions: number; flaggedAccounts: number; clusters: number; precision: number; recall: number; fpr: number; durationMs: number };
}
