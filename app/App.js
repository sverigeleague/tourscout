import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, SafeAreaView, SectionList, StyleSheet, Text, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import EventCard from './src/EventCard';
import ArtistSearch from './src/ArtistSearch';
import AnnouncementPanel from './src/AnnouncementPanel';
import FeaturedArtists from './src/FeaturedArtists';
import { fetchTourDates, sourceLabel } from './src/api';
import { useTheme } from './src/theme';

export default function App() {
  const t = useTheme();
  const [artist, setArtist] = useState(null); // { name, spotifyId?, image? }
  const [state, setState] = useState({ status: 'idle', data: null, error: null });
  const abortRef = useRef(null);

  async function search(next) {
    setArtist(next);
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setState({ status: 'loading', data: null, error: null });
    try {
      const data = await fetchTourDates(next, { signal: ctrl.signal });
      setState({ status: 'done', data, error: null });
    } catch (e) {
      if (e.name !== 'AbortError') setState({ status: 'error', data: null, error: e.message });
    }
  }

  const sections = useMemo(() => groupByMonth(state.data?.events ?? []), [state.data]);
  const failed = (state.data?.providers ?? []).filter((p) => !p.ok);

  return (
    <SafeAreaView style={[s.root, { backgroundColor: t.bg }]}>
      <StatusBar style="auto" />
      <View style={s.inner}>
        <Text style={[s.brand, { color: t.text }]}>Tourscout</Text>
        <Text style={[s.tagline, { color: t.muted }]}>Every tour date, every ticket seller, one list.</Text>

        <ArtistSearch theme={t} onSearch={search} />
        <AnnouncementPanel
          theme={t}
          artist={artist}
          onResults={(data, a) => {
            abortRef.current?.abort();
            setArtist(a);
            setState({ status: 'done', data, error: null });
          }}
        />

        {state.status === 'idle' && <FeaturedArtists theme={t} onPick={search} />}

        {state.status === 'loading' && <ActivityIndicator style={{ marginTop: 32 }} color={t.accent} />}

        {state.status === 'error' && (
          <Text style={[s.message, { color: t.accent }]}>{state.error}</Text>
        )}

        {state.status === 'done' && (
          <>
            <View style={s.summaryRow}>
              {artist?.image ? <Image source={{ uri: artist.image }} style={s.avatar} /> : null}
              <Text style={[s.summary, { color: t.muted, flex: 1 }]}>
              {state.data.events.length} date{state.data.events.length === 1 ? '' : 's'} for{' '}
              <Text style={{ color: t.text, fontWeight: '700' }}>{state.data.artist}</Text>
              {' · '}checked {state.data.providers.map(providerLabel).join(', ')}
              </Text>
            </View>
            {failed.length > 0 && (
              <Text style={[s.warn, { color: t.warn }]}>
                Couldn't reach {failed.map(providerLabel).join(', ')}. Results may be incomplete.
              </Text>
            )}
            <SectionList
              sections={sections}
              keyExtractor={(e) => e.id}
              renderItem={({ item }) => <EventCard event={item} theme={t} />}
              renderSectionHeader={({ section }) => (
                <Text style={[s.section, { color: t.text, backgroundColor: t.bg }]}>{section.title}</Text>
              )}
              ListEmptyComponent={
                <Text style={[s.message, { color: t.muted }]}>No upcoming dates found.</Text>
              }
              contentContainerStyle={{ paddingBottom: 40 }}
              stickySectionHeadersEnabled
            />
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

function providerLabel(p) {
  return p.label ?? sourceLabel(p.provider);
}

function groupByMonth(events) {
  const map = new Map();
  for (const e of events) {
    const key = e.date.slice(0, 7);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return [...map.entries()].map(([key, data]) => ({
    title: new Date(`${key}-15T12:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
    data,
  }));
}

const s = StyleSheet.create({
  root: { flex: 1 },
  inner: { flex: 1, width: '100%', maxWidth: 720, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 24 },
  brand: { fontSize: 30, fontWeight: '900', letterSpacing: -0.5 },
  tagline: { fontSize: 15, marginTop: 2, marginBottom: 16 },
  summaryRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8, marginBottom: 4 },
  avatar: { width: 32, height: 32, borderRadius: 16 },
  summary: { fontSize: 13 },
  warn: { fontSize: 13, marginBottom: 4 },
  section: { fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1, paddingVertical: 10 },
  message: { fontSize: 15, marginTop: 32, textAlign: 'center' },
});
