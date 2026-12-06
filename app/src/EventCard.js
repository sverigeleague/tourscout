import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { POST_SOURCES, sourceLabel } from './api';

const STATUS_TEXT = { onsale: 'On sale', presale: 'Presale', soldout: 'Sold out', cancelled: 'Cancelled', unknown: '' };

export default function EventCard({ event, theme: t }) {
  const d = new Date(`${event.date}T12:00:00`);
  const day = d.toLocaleDateString(undefined, { day: '2-digit' });
  const mon = d.toLocaleDateString(undefined, { month: 'short' }).toUpperCase();
  const wkd = d.toLocaleDateString(undefined, { weekday: 'short' });
  const place = [event.city, event.country].filter(Boolean).join(', ');

  return (
    <View style={[s.card, { backgroundColor: t.card, borderColor: t.border }]}>
      <View style={s.row}>
        <View style={[s.date, { backgroundColor: t.chip }]}>
          <Text style={[s.mon, { color: t.accent }]}>{mon}</Text>
          <Text style={[s.day, { color: t.text }]}>{day}</Text>
          <Text style={[s.wkd, { color: t.muted }]}>{wkd}</Text>
        </View>
        <View style={s.info}>
          <Text style={[s.venue, { color: t.text }]} numberOfLines={2}>{event.venue ?? 'Venue TBA'}</Text>
          <Text style={[s.place, { color: t.muted }]}>
            {place}{event.time ? ` · ${event.time}` : ''}
          </Text>
          {event.title && event.title !== event.artist ? (
            <Text style={[s.title, { color: t.muted }]} numberOfLines={1}>{event.title}</Text>
          ) : null}
          <Text style={[s.badge, { color: event.confidence === 'confirmed' ? t.good : t.warn }]}>
            {badgeText(event)}
          </Text>
        </View>
      </View>

      <View style={s.offers}>
        {event.offers.map((o, i) => {
          const disabled = !o.url || o.status === 'cancelled';
          // A social post isn't a place to buy tickets, so it never gets the buy styling.
          const isPost = POST_SOURCES.has(o.source);
          const primary = i === 0 && o.status !== 'soldout' && !disabled && !isPost;
          return (
            <Pressable
              key={`${o.source}-${i}`}
              disabled={disabled}
              onPress={() => Linking.openURL(o.url)}
              accessibilityRole="link"
              accessibilityLabel={isPost ? `View the post on ${sourceLabel(o.source)}` : `Buy on ${sourceLabel(o.source)}`}
              style={({ pressed }) => [
                s.offer,
                primary
                  ? { backgroundColor: t.accent, borderColor: t.accent }
                  : { backgroundColor: 'transparent', borderColor: t.border },
                (pressed || disabled) && { opacity: 0.55 },
              ]}
            >
              <Text style={[s.offerSrc, { color: primary ? t.accentText : t.text }]}>{sourceLabel(o.source)}</Text>
              <Text style={[s.offerMeta, { color: primary ? t.accentText : t.muted }]}>
                {[priceText(o), STATUS_TEXT[o.status]].filter(Boolean).join(' · ') || (isPost ? 'View post' : 'View')}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function badgeText(event) {
  if (event.confidence === 'confirmed') return `✓ Listed on ${event.sources.length} sources`;
  if (event.sources[0] === 'announcement') return 'From a shared post · not on a ticket site yet';
  if (POST_SOURCES.has(event.sources[0])) return `From the artist's ${sourceLabel(event.sources[0])} · not on a ticket site yet`;
  if (event.sources[0] === 'website') return "From the artist's website";
  return 'Only one source so far';
}

function priceText(o) {
  if (o.priceMin == null) return '';
  try {
    return `from ${new Intl.NumberFormat(undefined, {
      style: 'currency', currency: o.currency ?? 'USD', maximumFractionDigits: 0,
    }).format(o.priceMin)}`;
  } catch {
    return `from ${Math.round(o.priceMin)}`;
  }
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 12 },
  row: { flexDirection: 'row', gap: 14 },
  date: { width: 58, borderRadius: 12, alignItems: 'center', paddingVertical: 8 },
  mon: { fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  day: { fontSize: 24, fontWeight: '800', lineHeight: 28 },
  wkd: { fontSize: 12 },
  info: { flex: 1, justifyContent: 'center', gap: 2 },
  venue: { fontSize: 17, fontWeight: '700' },
  place: { fontSize: 14 },
  title: { fontSize: 13, fontStyle: 'italic' },
  badge: { fontSize: 12, fontWeight: '600', marginTop: 4 },
  offers: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  offer: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, minWidth: 110 },
  offerSrc: { fontSize: 14, fontWeight: '700' },
  offerMeta: { fontSize: 12, marginTop: 1 },
});
