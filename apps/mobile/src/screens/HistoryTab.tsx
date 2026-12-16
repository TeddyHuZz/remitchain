import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  SectionList,
  Linking,
  Clipboard,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowsSplit,
  ArrowSquareOut,
  CaretDown,
  CaretUp,
  Check,
  Copy,
  Lightning,
  Vault,
} from 'phosphor-react-native';
import { createPublicClient, http, parseAbiItem, formatUnits } from 'viem';
import { polygonAmoy } from 'viem/chains';
import { THEME } from '../config/theme';
import { WEB3_CONFIG } from '../config/env';
import { formatUsd } from '../services/formatUsd';
import {
  RawOnChainTransfer,
  TX_LABELS,
  classifyOnChainTxs,
  groupByDay,
  isOutgoing,
  shortHex,
  timeLabel,
  txTimeMs,
} from '../services/txHistory';

export interface TxItem {
  id: string;
  type: 'send' | 'receive' | 'faucet' | 'split' | 'yield_deposit' | 'yield_withdraw';
  amount: string;
  recipientOrSender: string;
  timestamp: string;
  status: 'success' | 'pending' | 'failed';
  hash: string;
  gasSaved?: string;
  timeMs?: number;
}

interface HistoryTabProps {
  customTxs: TxItem[];
  smartAccountAddress?: string;
  isSimulated?: boolean;
}

// shortcut: block times are fetched for the newest 30 blocks only, older on-chain rows show under "Earlier"; raise the cap or index times server-side if users need full dates.
const MAX_BLOCK_TIME_LOOKUPS = 30;

const ICON_SIZE = 18;

function TxIcon({ type }: { type: TxItem['type'] }) {
  const color = THEME.textSecondary;
  switch (type) {
    case 'send':
      return <ArrowUpRight size={ICON_SIZE} color={color} />;
    case 'split':
      return <ArrowsSplit size={ICON_SIZE} color={color} />;
    case 'faucet':
      return <Lightning size={ICON_SIZE} color={color} />;
    case 'yield_deposit':
    case 'yield_withdraw':
      return <Vault size={ICON_SIZE} color={color} />;
    default:
      return <ArrowDownLeft size={ICON_SIZE} color={color} />;
  }
}

const counterpartyLabel = (type: TxItem['type']) => {
  switch (type) {
    case 'send':
      return 'To';
    case 'split':
      return 'Split';
    case 'yield_deposit':
    case 'yield_withdraw':
      return 'Vault';
    default:
      return 'From';
  }
};

export default function HistoryTab({ customTxs, smartAccountAddress, isSimulated }: HistoryTabProps) {
  const [onChainTxs, setOnChainTxs] = useState<TxItem[]>([]);
  const [loadingOnChain, setLoadingOnChain] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedHashId, setCopiedHashId] = useState<string | null>(null);

  const loadOnChainHistory = async () => {
    if (!smartAccountAddress || isSimulated || WEB3_CONFIG.ZERODEV_PROJECT_ID.startsWith("00000000")) {
      return;
    }
    setLoadingOnChain(true);
    try {
      if (WEB3_CONFIG.API_URL) {
        const apiRes = await fetch(`${WEB3_CONFIG.API_URL.replace(/\/$/, '')}/api/history?address=${smartAccountAddress}`);
        if (apiRes.ok) {
          const data = await apiRes.json();
          if (data.configured && Array.isArray(data.transactions)) {
            const rawTransfers: RawOnChainTransfer[] = data.transactions.map((row: any) => {
              const createdMs = row.created_at ? Date.parse(String(row.created_at)) : NaN;
              return {
                id: String(row.id),
                hash: String(row.tx_hash ?? ''),
                from: String(row.from_address ?? ''),
                to: String(row.to_address ?? ''),
                amountUsdc: Number(row.amount_usdc ?? 0),
                timestamp: row.block_number ? `Block #${row.block_number}` : 'Indexed',
                timeMs: Number.isFinite(createdMs) ? createdMs : undefined,
              };
            });
            setOnChainTxs(
              classifyOnChainTxs(rawTransfers, {
                smartAccountAddress,
                yieldVaultAddress: WEB3_CONFIG.YIELD_VAULT_ADDRESS,
                escrowAddress: WEB3_CONFIG.REMITTANCE_ESCROW_ADDRESS,
              })
            );
            return;
          }
        }
      }

      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(WEB3_CONFIG.PUBLIC_RPC_URL),
      });
      const latestBlock = await publicClient.getBlockNumber();
      const totalWindow = 10000n;
      const chunkSize = 2000n;
      const startBlock = latestBlock > totalWindow ? latestBlock - totalWindow : 0n;
      const transferEvent = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

      const ranges: Array<{ from: bigint; to: bigint }> = [];
      for (let from = startBlock; from <= latestBlock; from += chunkSize + 1n) {
        const to = from + chunkSize > latestBlock ? latestBlock : from + chunkSize;
        ranges.push({ from, to });
      }

      const [inResults, outResults] = await Promise.all([
        Promise.allSettled(
          ranges.map(({ from, to }) =>
            publicClient.getLogs({
              address: WEB3_CONFIG.USDC_ADDRESS as `0x${string}`,
              event: transferEvent,
              args: { to: smartAccountAddress as `0x${string}` },
              fromBlock: from,
              toBlock: to,
            })
          )
        ),
        Promise.allSettled(
          ranges.map(({ from, to }) =>
            publicClient.getLogs({
              address: WEB3_CONFIG.USDC_ADDRESS as `0x${string}`,
              event: transferEvent,
              args: { from: smartAccountAddress as `0x${string}` },
              fromBlock: from,
              toBlock: to,
            })
          )
        ),
      ]);

      const incoming = inResults.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
      const outgoing = outResults.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));

      // Look up block times for the newest blocks so rows can be dated
      const blockNumbers = [...new Set([...incoming, ...outgoing].map((l) => l.blockNumber).filter((b): b is bigint => b != null))]
        .sort((a, b) => (a > b ? -1 : 1))
        .slice(0, MAX_BLOCK_TIME_LOOKUPS);
      const blockTimes = new Map<string, number>();
      const blocks = await Promise.allSettled(blockNumbers.map((n) => publicClient.getBlock({ blockNumber: n })));
      blocks.forEach((r, i) => {
        if (r.status === 'fulfilled') blockTimes.set(blockNumbers[i].toString(), Number(r.value.timestamp) * 1000);
      });

      const toRawTransfer = (log: (typeof incoming)[number], dir: 'in' | 'out'): RawOnChainTransfer => ({
        id: `${log.transactionHash}-${dir}-${log.logIndex}`,
        hash: log.transactionHash ?? '',
        from: log.args.from ?? 'Unknown',
        to: log.args.to ?? 'Unknown',
        amountUsdc: Number(formatUnits(log.args.value ?? 0n, 6)),
        timestamp: `Block #${log.blockNumber?.toString() ?? ''}`,
        timeMs: log.blockNumber != null ? blockTimes.get(log.blockNumber.toString()) : undefined,
      });

      setOnChainTxs(
        classifyOnChainTxs(
          [
            ...incoming.map((log) => toRawTransfer(log, 'in')),
            ...outgoing.map((log) => toRawTransfer(log, 'out')),
          ],
          {
            smartAccountAddress,
            yieldVaultAddress: WEB3_CONFIG.YIELD_VAULT_ADDRESS,
            escrowAddress: WEB3_CONFIG.REMITTANCE_ESCROW_ADDRESS,
          }
        )
      );
    } catch (e) {
      console.warn("Failed to fetch on-chain Transfer logs:", e);
    } finally {
      setLoadingOnChain(false);
    }
  };

  useEffect(() => {
    loadOnChainHistory();
  }, [smartAccountAddress, isSimulated]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadOnChainHistory();
    setRefreshing(false);
  };

  const knownHashes = new Set(customTxs.map((tx) => tx.hash.toLowerCase()));
  const uniqueOnChain = onChainTxs.filter((tx) => !knownHashes.has(tx.hash.toLowerCase()));
  const sections = groupByDay([...customTxs, ...uniqueOnChain], Date.now());

  const copyHash = (hash: string, id: string) => {
    Clipboard.setString(hash);
    setCopiedHashId(id);
    setTimeout(() => setCopiedHashId(null), 2000);
  };

  const renderTx = ({ item, index, section }: { item: TxItem; index: number; section: { data: TxItem[] } }) => {
    const outgoing = isOutgoing(item.type);
    const isExpanded = expandedId === item.id;
    const isFirst = index === 0;
    const isLast = index === section.data.length - 1;
    const ms = txTimeMs(item);
    const amountText = `${outgoing ? '-' : '+'}${formatUsd(item.amount)}`;
    const copied = copiedHashId === item.id;

    return (
      <View style={[styles.rowShell, isFirst && styles.rowFirst, isLast && styles.rowLast]}>
        {!isFirst && <View style={styles.hairline} />}
        <TouchableOpacity
          style={styles.summaryRow}
          onPress={() => setExpandedId(isExpanded ? null : item.id)}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityState={{ expanded: isExpanded }}
          accessibilityLabel={`${TX_LABELS[item.type]} ${amountText}`}
        >
          <View style={styles.iconBox}>
            <TxIcon type={item.type} />
          </View>

          <View style={styles.middleCol}>
            <Text style={styles.titleText}>{TX_LABELS[item.type]}</Text>
            <Text style={styles.metaText}>{ms !== undefined ? timeLabel(ms) : item.timestamp}</Text>
          </View>

          <View style={styles.rightCol}>
            <Text
              style={[
                styles.amountText,
                !outgoing && styles.amountIn,
                item.status === 'failed' && styles.amountFailed,
              ]}
            >
              {amountText}
            </Text>
            {item.status === 'pending' && <Text style={styles.statusPending}>Pending</Text>}
            {item.status === 'failed' && <Text style={styles.statusFailed}>Failed</Text>}
          </View>

          {isExpanded ? (
            <CaretUp size={16} color={THEME.textMuted} style={styles.caret} />
          ) : (
            <CaretDown size={16} color={THEME.textMuted} style={styles.caret} />
          )}
        </TouchableOpacity>

        {isExpanded && (
          <View style={styles.details}>
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{counterpartyLabel(item.type)}</Text>
              <Text
                style={item.recipientOrSender.startsWith('0x') ? styles.detailValueMono : styles.detailValue}
                numberOfLines={2}
              >
                {shortHex(item.recipientOrSender)}
              </Text>
            </View>

            <TouchableOpacity
              style={styles.detailRow}
              onPress={() => copyHash(item.hash, item.id)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={copied ? 'Transaction hash copied' : 'Copy transaction hash'}
            >
              <Text style={styles.detailLabel}>Transaction</Text>
              <View style={styles.inline}>
                <Text style={styles.detailValueMono}>{shortHex(item.hash)}</Text>
                {copied ? (
                  <Check size={16} color={THEME.accentMint} style={styles.inlineIcon} />
                ) : (
                  <Copy size={16} color={THEME.textMuted} style={styles.inlineIcon} />
                )}
              </View>
            </TouchableOpacity>

            {item.gasSaved ? (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Gas</Text>
                <Text style={styles.detailValue} numberOfLines={1}>
                  Sponsored, {item.gasSaved.replace(/\s*\(.*\)\s*$/, '')} saved
                </Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={styles.detailRow}
              onPress={() => Linking.openURL(`https://amoy.polygonscan.com/tx/${item.hash}`)}
              activeOpacity={0.7}
              accessibilityRole="link"
            >
              <Text style={styles.detailLink}>View on explorer</Text>
              <ArrowSquareOut size={16} color={THEME.textSecondary} />
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>History</Text>
      <Text style={styles.subtitle}>Money in and out of your wallet</Text>

      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        renderItem={renderTx}
        renderSectionHeader={({ section }) => <Text style={styles.sectionHeader}>{section.title}</Text>}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={THEME.textSecondary}
            colors={[THEME.textSecondary]}
            progressBackgroundColor={THEME.bgElevated}
          />
        }
        ListHeaderComponent={
          loadingOnChain && !refreshing && sections.length > 0 ? (
            <View style={styles.loadingInline}>
              <ActivityIndicator size="small" color={THEME.textMuted} />
              <Text style={styles.loadingText}>Loading on-chain history</Text>
            </View>
          ) : null
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            {loadingOnChain && !refreshing ? (
              <>
                <ActivityIndicator size="small" color={THEME.textSecondary} />
                <Text style={styles.emptyText}>Loading history</Text>
              </>
            ) : (
              <>
                <Text style={styles.emptyTitle}>No transactions yet</Text>
                <Text style={styles.emptyText}>Transfers and vault moves will appear here</Text>
              </>
            )}
          </View>
        }
      />
    </View>
  );
}

const mono = { fontFamily: THEME.fontMono, fontVariant: ['tabular-nums' as const] };

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  title: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 22,
    lineHeight: 28,
  },
  subtitle: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    lineHeight: 20,
    marginTop: 4,
  },
  list: {
    flexGrow: 1,
    paddingBottom: 24,
  },
  sectionHeader: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginTop: 24,
    marginBottom: 8,
  },

  // One statement card per day, built from row shells
  rowShell: {
    backgroundColor: THEME.bgSurface,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  rowFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
  },
  rowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
  },
  hairline: {
    height: 1,
    marginLeft: 64,
    backgroundColor: THEME.borderSubtle,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    paddingLeft: 16,
    paddingRight: 12,
    paddingVertical: 12,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: THEME.bgElevated,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  middleCol: {
    flex: 1,
  },
  titleText: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSans,
    fontSize: 15,
    lineHeight: 20,
  },
  metaText: {
    ...mono,
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  rightCol: {
    alignItems: 'flex-end',
    marginLeft: 12,
  },
  amountText: {
    ...mono,
    color: THEME.textPrimary,
    fontSize: 15,
    lineHeight: 20,
  },
  amountIn: {
    color: THEME.accentMint,
  },
  amountFailed: {
    color: THEME.textMuted,
    textDecorationLine: 'line-through',
  },
  statusPending: {
    color: THEME.accentWarning,
    fontFamily: THEME.fontSans,
    fontSize: 12,
    marginTop: 2,
  },
  statusFailed: {
    color: THEME.accentDanger,
    fontFamily: THEME.fontSans,
    fontSize: 12,
    marginTop: 2,
  },
  caret: {
    marginLeft: 8,
  },

  // Expanded details, same surface as the row
  details: {
    paddingLeft: 64,
    paddingRight: 16,
    paddingBottom: 12,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 36,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
  detailLabel: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginRight: 12,
  },
  detailValue: {
    flexShrink: 1,
    textAlign: 'right',
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
  },
  detailValueMono: {
    ...mono,
    flexShrink: 1,
    textAlign: 'right',
    color: THEME.textSecondary,
    fontSize: 13,
  },
  detailLink: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
  },
  inline: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  inlineIcon: {
    marginLeft: 8,
  },

  // Loading and empty states
  loadingInline: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 16,
  },
  loadingText: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 12,
    marginLeft: 8,
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 48,
  },
  emptyTitle: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 15,
  },
  emptyText: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginTop: 8,
  },
});
