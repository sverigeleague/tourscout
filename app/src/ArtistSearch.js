import { useEffect, useRef, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { searchArtists } from './api';

// Search box with artist suggestions (from Spotify via the backend).
// Picking a suggestion searches that exact artist; pressing Search uses the typed name.
export default function ArtistSearch({ theme: t, onSearch }) {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const picked = useRef(null); // the suggestion the current text came from

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2 || picked.current?.name === query) { setSuggestions([]); return undefined; }
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      searchArtists(q, { signal: ctrl.signal })
        .then((r) => { setSuggestions(r.artists ?? []); setOpen(true); })
        .catch(() => setSuggestions([]));
    }, 250);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [query]);

  function choose(a) {
    picked.current = a;
    setQuery(a.name);
    setOpen(false);
    onSearch({ name: a.name, spotifyId: a.spotifyId, image: a.image });
  }

  function submit() {
    const name = query.trim();
    if (!name) return;
    setOpen(false);
    const p = picked.current;
    onSearch(p && p.name === name ? { name, spotifyId: p.spotifyId, image: p.image } : { name });
  }

  return (
    <View style={{ zIndex: 10 }}>
      <View style={[s.row, { backgroundColor: t.card, borderColor: t.border }]}>
        <TextInput
          value={query}
          onChangeText={(v) => { setQuery(v); if (picked.current?.name !== v) picked.current = null; }}
          onSubmitEditing={submit}
          onFocus={() => suggestions.length && setOpen(true)}
          placeholder="Search an artist"
          placeholderTextColor={t.muted}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel="Artist"
          style={[s.input, { color: t.text }, Platform.OS === 'web' && { outlineStyle: 'none' }]}
        />
        <Pressable onPress={submit} style={[s.go, { backgroundColor: t.accent }]} accessibilityRole="button">
          <Text style={{ color: t.accentText, fontWeight: '700' }}>Search</Text>
        </Pressable>
      </View>

      {open && suggestions.length > 0 && (
        <View style={[s.menu, { backgroundColor: t.card, borderColor: t.border }]} accessibilityRole="menu">
          {suggestions.map((a) => (
            <Pressable
              key={a.spotifyId}
              onPress={() => choose(a)}
              accessibilityRole="menuitem"
              style={({ pressed, hovered }) => [s.item, (pressed || hovered) && { backgroundColor: t.chip }]}
            >
              {a.image
                ? <Image source={{ uri: a.image }} style={s.thumb} accessibilityIgnoresInvertColors />
                : <View style={[s.thumb, { backgroundColor: t.chip, alignItems: 'center', justifyContent: 'center' }]}>
                    <Text style={{ color: t.muted, fontWeight: '800' }}>{a.name.charAt(0)}</Text>
                  </View>}
              <View style={{ flex: 1 }}>
                <Text style={[s.name, { color: t.text }]} numberOfLines={1}>{a.name}</Text>
                <Text style={[s.meta, { color: t.muted }]} numberOfLines={1}>
                  {[a.genres?.slice(0, 2).join(', '), followersText(a.followers)].filter(Boolean).join(' · ')}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

function followersText(n) {
  if (n == null) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M followers`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K followers`;
  return `${n} followers`;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, padding: 6, gap: 6 },
  input: { flex: 1, fontSize: 16, paddingHorizontal: 10, paddingVertical: 8 },
  go: { borderRadius: 10, paddingHorizontal: 16, paddingVertical: 10 },
  menu: { position: 'absolute', top: 58, left: 0, right: 0, borderWidth: 1, borderRadius: 14, paddingVertical: 6,
    shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 8 },
  thumb: { width: 40, height: 40, borderRadius: 20 },
  name: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, marginTop: 1 },
});
