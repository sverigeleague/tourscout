import { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Platform, Pressable, SafeAreaView, SectionList,
  StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import EventCard from './src/EventCard';
import { fetchTourDates, sourceLabel } from './src/api';
import { useTheme } from './src/theme';

export default function App() {
  const t = useTheme();
  const [query, setQuery] = useState('');
  const [state, setState] = useState({ status: 'idle', data: null, error: null });
  const abortRef = useRef(null);

  async function search() {
    const artist = query.trim();
    if (!artist) return;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setState({ status: 'loading', data: null, error: null });
    try {
      const data = await fetchTourDates(artist, { signal: ctrl.signal });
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

        <View style={[s.searchRow, { backgroundColor: t.card, borderColor: t.border }]}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={search}
            placeholder="Search an artist"
            placeholderTextColor={t.muted}
            returnKeyType="search"
            autoCorrect={false}
            style={[s.input, { color: t.text }, Platform.OS === 'web' && { outlineStyle: 'none' }]}
          />
          <Pressable onPress={search} style={[s.go, { backgroundColor: t.accent }]} accessibilityRole="button">
            <Text style={{ color: t.accentText, fontWeight: '700' }}>Search</Text>
          </Pressable>
        </View>

        {state.status === 'loading' && <ActivityIndicator style={{ marginTop: 32 }} color={t.accent} />}

        {state.status === 'error' && (
          <Text style={[s.message, { color: t.accent }]}>{state.error}</Text>
        )}

        {state.status === 'done' && (
          <>
            <Text style={[s.summary, { color: t.muted }]}>
              {state.data.events.length} date{state.data.events.length === 1 ? '' : 's'} for{' '}
              <Text style={{ color: t.text, fontWeight: '700' }}>{state.data.artist}</Text>
              {' · '}checked {state.data.providers.map(providerLabel).join(', ')}
            </Text>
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
  searchRow: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, padding: 6, gap: 6 },
  input: { flex: 1, fontSize: 16, paddingHorizontal: 10, paddingVertical: 8 },
  go: { borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  summary: { fontSize: 13, marginTop: 16, marginBottom: 4 },
  warn: { fontSize: 13, marginBottom: 4 },
  section: { fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1, paddingVertical: 10 },
  message: { fontSize: 15, marginTop: 32, textAlign: 'center' },
});
