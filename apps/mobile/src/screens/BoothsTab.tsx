import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  FlatList,
  TextInput,
  Clipboard,
  ActivityIndicator,
  RefreshControl,
  Linking,
  Platform,
} from 'react-native';
import { ArrowRight, Check, Copy, MagnifyingGlass, MapPin, SealCheck } from 'phosphor-react-native';
import { createPublicClient, http, formatUnits } from 'viem';
import { polygonAmoy } from 'viem/chains';
import { BOOTH_REGISTRY_ABI } from '@repo/contracts-sdk';
import { WEB3_CONFIG } from '../config/env';
import { THEME } from '../config/theme';
import { formatUsd } from '../services/formatUsd';

export interface BoothInfo {
  id: string;
  name: string;
  location: string;
  coordinates?: string;
  address: string;
  collateralUsdc: number;
  description: string;
}

interface BoothsTabProps {
  onSelectBooth: (boothAddress: string) => void;
}

const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export default function BoothsTab({ onSelectBooth }: BoothsTabProps) {
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [booths, setBooths] = useState<BoothInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const loadBooths = async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const publicClient = createPublicClient({
        chain: polygonAmoy,
        transport: http(WEB3_CONFIG.PUBLIC_RPC_URL)
      });

      const addresses = await publicClient.readContract({
        address: WEB3_CONFIG.BOOTH_REGISTRY_ADDRESS as `0x${string}`,
        abi: BOOTH_REGISTRY_ABI,
        functionName: "getBoothAddresses"
      });

      const boothResults = await publicClient.multicall({
        contracts: addresses.map((addr) => ({
          address: WEB3_CONFIG.BOOTH_REGISTRY_ADDRESS as `0x${string}`,
          abi: BOOTH_REGISTRY_ABI,
          functionName: "booths" as const,
          args: [addr] as const
        }))
      });

      const fetchWithTimeout = async (url: string, timeoutMs = 6000) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          return await fetch(url, { signal: controller.signal });
        } finally {
          clearTimeout(timer);
        }
      };

      const fetchIpfsMeta = async (ipfsHash: string) => {
        const cid = ipfsHash.replace(/^ipfs:\/\//i, '').replace(/^\/?ipfs\//i, '').trim();
        if (!cid) return null;
        const customGateway = WEB3_CONFIG.PINATA_GATEWAY.replace(/\/$/, '').replace(/\/ipfs$/i, '');
        const gateways = [
          ...(customGateway ? [`${customGateway}/ipfs/${cid}`] : []),
          `https://gateway.pinata.cloud/ipfs/${cid}`,
          `https://ipfs.io/ipfs/${cid}`,
          `https://dweb.link/ipfs/${cid}`,
        ];
        try {
          return await Promise.any(
            gateways.map(async (url) => {
              const res = await fetchWithTimeout(url, 6000);
              if (!res.ok) throw new Error('IPFS fetch failed');
              return await res.json();
            })
          );
        } catch {
          return null;
        }
      };

      const fetchPublicBoothMap = async (): Promise<
        Record<string, { store_name?: string; physical_address?: string; coordinates?: string }>
      > => {
        if (!WEB3_CONFIG.API_URL) return {};
        try {
          const res = await fetchWithTimeout(`${WEB3_CONFIG.API_URL.replace(/\/$/, '')}/api/booths`, 5000);
          if (!res.ok) return {};
          const data = (await res.json()) as {
            booths?: Array<{
              wallet_address?: string;
              store_name?: string;
              physical_address?: string;
              coordinates?: string;
            }>;
          };
          const map: Record<string, { store_name?: string; physical_address?: string; coordinates?: string }> = {};
          for (const row of data.booths || []) {
            if (row.wallet_address) {
              map[row.wallet_address.toLowerCase()] = row;
            }
          }
          return map;
        } catch {
          return {};
        }
      };

      const [publicBoothMap] = await Promise.all([fetchPublicBoothMap()]);

      const approvedEntries = addresses
        .map((addr, idx) => ({ addr, res: boothResults[idx] }))
        .filter(
          (entry): entry is { addr: `0x${string}`; res: { status: "success"; result: readonly [string, bigint, number, bigint] } } =>
            entry.res?.status === "success" && entry.res.result[2] === 1
        );

      const settled = await Promise.allSettled(
        approvedEntries.map(async ({ addr, res }): Promise<BoothInfo> => {
          const [ipfsHash, collateralRaw] = res.result;
          const dbFallback = publicBoothMap[addr.toLowerCase()];
          let name = dbFallback?.store_name?.trim() || `Booth ${shortAddress(addr)}`;
          let location = dbFallback?.physical_address?.trim() || 'Location details unavailable';
          let coordinates = dbFallback?.coordinates?.trim() || '';
          let description = '';

          if (ipfsHash) {
            const meta = await fetchIpfsMeta(ipfsHash);
            if (meta) {
              name = meta.storeName || meta.name || meta.boothName || name;
              location = meta.address || meta.location || meta.physicalAddress || location;
              coordinates = (typeof meta.coordinates === 'string' && meta.coordinates.trim()) || coordinates;
              description = meta.description || '';
            }
          }

          return {
            id: addr,
            name,
            location,
            coordinates: coordinates || undefined,
            address: addr,
            collateralUsdc: Number(formatUnits(collateralRaw, 6)),
            description,
          };
        })
      );

      const list = settled
        .filter((r): r is PromiseFulfilledResult<BoothInfo> => r.status === "fulfilled")
        .map((r) => r.value);
      setBooths(list);
    } catch (e) {
      console.error("Failed to load booths from contract in mobile app", e);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBooths();
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadBooths();
    setRefreshing(false);
  };

  const query = search.trim().toLowerCase();
  const filteredBooths = booths.filter(
    (b) =>
      b.name.toLowerCase().includes(query) ||
      b.location.toLowerCase().includes(query)
  );

  const copyAddress = (address: string, id: string) => {
    Clipboard.setString(address);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const openInMaps = async (booth: BoothInfo) => {
    const query =
      booth.coordinates ||
      (booth.location && booth.location !== 'Location details unavailable' ? booth.location : '');
    if (!query) return;
    const encoded = encodeURIComponent(query);
    const nativeUrl = Platform.OS === 'ios' ? `maps://?q=${encoded}` : `geo:0,0?q=${encoded}`;
    const webUrl = `https://www.google.com/maps/search/?api=1&query=${encoded}`;
    try {
      const supported = await Linking.canOpenURL(nativeUrl);
      await Linking.openURL(supported ? nativeUrl : webUrl);
    } catch {
      Linking.openURL(webUrl).catch(() => {});
    }
  };

  const renderBooth = ({ item }: { item: BoothInfo }) => {
    const copied = copiedId === item.id;
    const hasMapTarget = Boolean(
      item.coordinates || (item.location && item.location !== 'Location details unavailable')
    );

    return (
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.name} numberOfLines={1}>{item.name}</Text>
          <TouchableOpacity
            style={styles.addressButton}
            onPress={() => copyAddress(item.address, item.id)}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={copied ? 'Booth address copied' : `Copy booth address ${item.address}`}
          >
            <Text style={styles.addressText}>{shortAddress(item.address)}</Text>
            {copied ? (
              <Check size={13} color={THEME.accentMint} />
            ) : (
              <Copy size={13} color={THEME.textMuted} />
            )}
          </TouchableOpacity>
        </View>
        <Text style={styles.location}>{item.location}</Text>
        {item.description ? (
          <Text style={styles.description} numberOfLines={2}>{item.description}</Text>
        ) : null}

        <View style={styles.trustRow}>
          <SealCheck size={16} color={THEME.textSecondary} />
          <Text style={styles.trustText}>Approved</Text>
          <Text style={styles.trustDivider}>·</Text>
          <Text style={styles.stakeText}>{formatUsd(item.collateralUsdc)} staked</Text>
        </View>

        <View style={styles.footer}>
          {hasMapTarget && (
            <TouchableOpacity
              style={styles.mapButton}
              onPress={() => openInMaps(item)}
              activeOpacity={0.75}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.name} in maps`}
            >
              <MapPin size={16} weight="duotone" color={THEME.textPrimary} />
              <Text style={styles.mapButtonText}>Map</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            style={[styles.selectButton, { flex: 1 }]}
            onPress={() => onSelectBooth(item.address)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={`Cash out at ${item.name}`}
          >
            <Text style={styles.selectButtonText}>Cash out here</Text>
            <ArrowRight size={15} weight="bold" color="#FFFFFF" />
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderEmpty = () => {
    if (loading && !refreshing) {
      return (
        <View style={styles.emptyContainer}>
          <ActivityIndicator size="small" color={THEME.textSecondary} />
        </View>
      );
    }
    if (loadError) {
      return (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyTitle}>Couldn't load booths</Text>
          <Text style={styles.emptyText}>Check your connection and try again</Text>
          <TouchableOpacity
            style={[styles.selectButton, styles.retryButton]}
            onPress={loadBooths}
            activeOpacity={0.7}
            accessibilityRole="button"
          >
            <Text style={styles.selectButtonText}>Retry</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyTitle}>{query ? 'No matching booths' : 'No approved booths yet'}</Text>
        <Text style={styles.emptyText}>
          {query ? 'Try a different name or area' : 'Pull down to check again'}
        </Text>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Cash-out booths</Text>
      <Text style={styles.subtitle}>Approved shops where your recipient collects cash</Text>

      <View style={styles.searchWrap}>
        <MagnifyingGlass size={16} color={THEME.textMuted} />
        <TextInput
          style={styles.searchInput}
          placeholder="Search booths"
          placeholderTextColor={THEME.textMuted}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
          accessibilityLabel="Search booths by name or address"
        />
      </View>

      {booths.length > 0 && (
        <Text style={styles.count}>
          {filteredBooths.length} {filteredBooths.length === 1 ? 'booth' : 'booths'}
        </Text>
      )}

      <FlatList
        data={filteredBooths}
        keyExtractor={(item) => item.id}
        renderItem={renderBooth}
        contentContainerStyle={styles.list}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={THEME.textSecondary}
            colors={[THEME.textSecondary]}
            progressBackgroundColor={THEME.bgElevated}
          />
        }
        ListEmptyComponent={renderEmpty}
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
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    marginTop: 16,
    paddingHorizontal: 12,
    backgroundColor: THEME.bgSurface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  searchInput: {
    flex: 1,
    height: 44,
    marginLeft: 8,
    color: THEME.textPrimary,
    fontFamily: THEME.fontSans,
    fontSize: 14,
  },
  count: {
    ...mono,
    color: THEME.textMuted,
    fontSize: 12,
    marginTop: 16,
    marginBottom: 8,
  },
  list: {
    flexGrow: 1,
    paddingTop: 8,
    paddingBottom: 24,
  },

  // Booth card
  card: {
    backgroundColor: THEME.bgSurface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    padding: 20,
    marginBottom: 12,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  name: {
    flex: 1,
    color: THEME.textPrimary,
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 17,
    lineHeight: 24,
  },
  location: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  description: {
    color: THEME.textMuted,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    lineHeight: 20,
    marginTop: 4,
  },
  trustRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 12,
  },
  trustText: {
    color: THEME.textSecondary,
    fontFamily: THEME.fontSans,
    fontSize: 13,
    marginLeft: 8,
  },
  trustDivider: {
    color: THEME.textMuted,
    fontSize: 13,
    marginHorizontal: 8,
  },
  stakeText: {
    ...mono,
    color: THEME.textSecondary,
    fontSize: 13,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: THEME.borderSubtle,
  },
  addressButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
    borderRadius: 8,
    paddingVertical: 4,
    paddingHorizontal: 8,
    gap: 5,
  },
  addressText: {
    ...mono,
    color: THEME.textSecondary,
    fontSize: 11,
  },
  mapButton: {
    height: 42,
    paddingHorizontal: 14,
    flexDirection: 'row',
    gap: 5,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: THEME.bgCanvas,
    borderWidth: 1,
    borderColor: THEME.borderSubtle,
  },
  mapButtonText: {
    color: THEME.textPrimary,
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 13,
  },
  selectButton: {
    height: 42,
    paddingHorizontal: 18,
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 10,
    backgroundColor: THEME.accentPrimary,
    borderWidth: 1,
    borderColor: THEME.accentPrimaryHover,
  },
  selectButtonText: {
    color: '#FFFFFF',
    fontFamily: THEME.fontSansSemiBold,
    fontSize: 14,
  },

  // Empty, loading and error states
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
    marginTop: 4,
  },
  retryButton: {
    marginTop: 16,
  },
});
