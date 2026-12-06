import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { fetchFeatured } from './api';

// Home screen: artists the server already has dates for. Tapping one loads
// instantly, because the server answers from stored results.
export default function FeaturedArtists({ theme: t, onPick }) {
  const [artists, setArtists] = useState([]);
  useEffect(() => {
    const ctrl = new AbortController();
    fetchFeatured({ signal: ctrl.signal }).then((d) => setArtists(d.artists ?? [])).catch(() => {});
    return () => ctrl.abort();
  }, []);
  if (!artists.length) return null;

  return (
    <ScrollView style={s.wrap} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={[s.heading, { color: t.text }]}>On tour</Text>
      <View style={s.grid}>
        {artists.map((a) => (
          <Pressable
            key={a.spotifyId ?? a.name}
            onPress={() => onPick({ name: a.name, spotifyId: a.spotifyId ?? undefined, image: a.image ?? undefined })}
            accessibilityRole="button"
            accessibilityLabel={`${a.name}, ${a.count} upcoming date${a.count === 1 ? '' : 's'}`}
            style={({ pressed }) => [s.card, { backgroundColor: t.card, borderColor: t.border, opacity: pressed ? 0.7 : 1 }]}
          >
            {a.image
              ? <Image source={{ uri: a.image }} style={s.photo} />
              : <View style={[s.photo, s.initial, { backgroundColor: t.border }]}><Text style={{ color: t.muted, fontWeight: '800' }}>{a.name[0]}</Text></View>}
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={[s.name, { color: t.text }]}>{a.name}</Text>
              <Text numberOfLines={1} style={[s.meta, { color: t.muted }]}>
                {a.count} date{a.count === 1 ? '' : 's'}{a.next?.city ? ` · next: ${a.next.city}` : ''}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 16 },
  heading: { fontSize: 13, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: { flexBasis: '48%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, borderWidth: 1 },
  photo: { width: 40, height: 40, borderRadius: 20 },
  initial: { alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '700' },
  meta: { fontSize: 12, marginTop: 2 },
});
