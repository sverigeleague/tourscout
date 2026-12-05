import { useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { shareAnnouncement, sourceLabel } from './api';

const MAX_IMAGE_B64 = 5_000_000; // the model's per-image limit is 5 MB

// Lets a user paste a tour announcement (text or a screenshot) they saw on
// Instagram, Facebook, X... The server reads the dates out of it and adds them for everyone.
export default function AnnouncementPanel({ theme: t, artist, onResults }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [image, setImage] = useState(null); // { uri, mediaType, data }
  const [state, setState] = useState({ status: 'idle', message: null, events: null });

  async function pickImage() {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.7 });
    if (r.canceled || !r.assets?.length) return;
    const a = r.assets[0];
    let data = a.base64;
    let mediaType = a.mimeType;
    const m = /^data:([^;]+);base64,(.*)$/.exec(a.uri ?? ''); // web returns a data: URL
    if (m) { mediaType ??= m[1]; data ??= m[2]; }
    if (!data) return setState({ status: 'error', message: "Couldn't read that image." });
    if (data.length > MAX_IMAGE_B64) return setState({ status: 'error', message: 'That image is too large. Try a smaller screenshot.' });
    setImage({ uri: a.uri, mediaType: mediaType ?? 'image/jpeg', data });
  }

  async function submit() {
    if (!text.trim() && !image) return setState({ status: 'error', message: 'Paste the post text or add a screenshot.' });
    setState({ status: 'loading' });
    try {
      const r = await shareAnnouncement({
        text: text.trim() || undefined,
        image: image ? { mediaType: image.mediaType, data: image.data } : undefined,
        artist: artist?.name,
        spotifyId: artist?.spotifyId,
        sourceUrl: link.trim() || undefined,
      });
      setState({ status: 'done', events: r.events, added: r.added, artist: r.artist });
      setText(''); setLink(''); setImage(null);
      onResults?.(r.results, { name: r.artist, spotifyId: artist?.spotifyId, image: artist?.image });
    } catch (e) {
      setState({ status: 'error', message: e.message });
    }
  }

  if (!open) {
    return (
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" style={s.toggle}>
        <Text style={{ color: t.muted, fontSize: 13 }}>
          Saw a tour announcement on Instagram, Facebook or X?{' '}
          <Text style={{ color: t.accent, fontWeight: '700' }}>Share it</Text>
        </Text>
      </Pressable>
    );
  }

  const input = [s.input, { color: t.text, borderColor: t.border, backgroundColor: t.bg }, Platform.OS === 'web' && { outlineStyle: 'none' }];
  return (
    <View style={[s.panel, { backgroundColor: t.card, borderColor: t.border }]}>
      <View style={s.head}>
        <Text style={[s.title, { color: t.text }]}>Share a tour announcement</Text>
        <Pressable onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel="Close">
          <Text style={{ color: t.muted, fontSize: 18 }}>✕</Text>
        </Pressable>
      </View>
      <Text style={[s.help, { color: t.muted }]}>
        Paste the post's text or add a screenshot{artist ? ` of ${artist.name}'s announcement` : ''}. We'll find the dates and
        add them to Tourscout for everyone.
      </Text>

      <TextInput value={text} onChangeText={setText} placeholder="Paste the post text here" placeholderTextColor={t.muted}
        multiline style={[input, { minHeight: 90, textAlignVertical: 'top' }]} accessibilityLabel="Post text" />
      <TextInput value={link} onChangeText={setLink} placeholder="Link to the post (optional)" placeholderTextColor={t.muted}
        autoCapitalize="none" autoCorrect={false} keyboardType="url" style={input} accessibilityLabel="Link to the post" />

      <View style={s.actions}>
        {image ? (
          <View style={s.imageRow}>
            <Image source={{ uri: image.uri }} style={s.preview} />
            <Pressable onPress={() => setImage(null)} accessibilityRole="button">
              <Text style={{ color: t.muted, fontSize: 13 }}>Remove screenshot</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable onPress={pickImage} accessibilityRole="button" style={[s.secondary, { borderColor: t.border }]}>
            <Text style={{ color: t.text, fontWeight: '600' }}>Add screenshot</Text>
          </Pressable>
        )}
        <Pressable onPress={submit} disabled={state.status === 'loading'} accessibilityRole="button"
          style={[s.primary, { backgroundColor: t.accent }, state.status === 'loading' && { opacity: 0.6 }]}>
          {state.status === 'loading'
            ? <ActivityIndicator color={t.accentText} />
            : <Text style={{ color: t.accentText, fontWeight: '700' }}>Find dates</Text>}
        </Pressable>
      </View>

      {state.status === 'error' && <Text style={[s.result, { color: t.accent }]}>{state.message}</Text>}
      {state.status === 'done' && (
        <View style={s.resultBox}>
          <Text style={[s.result, { color: t.good, fontWeight: '700' }]}>
            Found {state.events.length} date{state.events.length === 1 ? '' : 's'} for {state.artist}
            {state.added < state.events.length ? ` (${state.events.length - state.added} already shared)` : ''}
          </Text>
          {state.events.map((e) => (
            <Text key={`${e.date}-${e.city}-${e.venue}`} style={[s.line, { color: t.text }]}>
              {formatDate(e.date)} · {[e.venue, e.city].filter(Boolean).join(', ') || 'Place TBA'}
              <Text style={{ color: t.muted }}>
                {e.alsoListedOn.length ? `  also on ${e.alsoListedOn.map(sourceLabel).join(', ')}` : '  new: not on any ticket site yet'}
              </Text>
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

function formatDate(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

const s = StyleSheet.create({
  toggle: { paddingVertical: 10 },
  panel: { borderWidth: 1, borderRadius: 16, padding: 14, marginTop: 12, gap: 10 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 16, fontWeight: '800' },
  help: { fontSize: 13, lineHeight: 18 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontSize: 15 },
  actions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  imageRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  preview: { width: 48, height: 48, borderRadius: 8 },
  secondary: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9 },
  primary: { borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10, minWidth: 110, alignItems: 'center' },
  resultBox: { gap: 4 },
  result: { fontSize: 14 },
  line: { fontSize: 13 },
});
