import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, RefreshControl, useColorScheme, Alert, AppState } from 'react-native';
import Swipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useFocusEffect } from '@react-navigation/native';
import { Feather } from '@expo/vector-icons';
import * as Notifications from 'expo-notifications';
import { chat } from '../src/api';
import UpdateMelding from '../src/UpdateMelding';
import MeldingenUit from '../src/MeldingenUit';
import { getEcho } from '../src/echo';
import { bijHerverbinding } from '../src/herverbinding';
import Avatar from '../src/Avatar';
import GroepAvatar from '../src/GroepAvatar';
import { useOnline } from '../src/aanwezig';

export default function ConversationsScreen({ navigation, user, onLogout }) {
  const dark = useColorScheme() === 'dark';
  const c = theme(dark);
  const [items, setItems] = useState([]);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await chat.listConversations();
      const list = res.conversations || [];
      setItems(list);
      const total = list.reduce((s, x) => s + (x.unread_count || 0), 0);
      Notifications.setBadgeCountAsync(total).catch(() => {});
    } catch {}
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  // Terug uit de achtergrond: useFocusEffect vuurt dan niet, en wat er intussen
  // binnenkwam heeft de (door iOS gesloten) socket gemist (COM-09).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') load(); });
    return () => sub.remove();
  }, [load]);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Een geopend gesprek is gelezen: teller en app-badge meteen bijwerken,
  // zonder te wachten op de server.
  const markGeopend = useCallback((convId) => {
    setItems((prev) => {
      const next = prev.map((x) => (x.id === convId ? { ...x, unread_count: 0 } : x));
      Notifications.setBadgeCountAsync(next.reduce((s, x) => s + (x.unread_count || 0), 0)).catch(() => {});
      return next;
    });
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    let active = true; let sub = null;
    (async () => {
      const echo = await getEcho();
      if (!echo || !active) return;
      const ch = echo.private(`user.${user.id}`);
      const onCreated = (payload) => {
        const cid = payload.conversation_id;
        const msg = payload.message;
        // Onbekend gesprek (net toegevoegd/nieuwe DM) → lijst verversen. Buiten
        // de state-updater: daar horen geen verzoeken in.
        if (!itemsRef.current.some((x) => x.id === cid)) { load(); return; }
        setItems((prev) => {
          const idx = prev.findIndex((x) => x.id === cid);
          if (idx === -1) return prev;
          const isMine = msg.user_id === user.id;
          const updated = {
            ...prev[idx],
            last_message: { id: msg.id, body: msg.body, user_id: msg.user_id, user_name: msg.user?.name, created_at: msg.created_at },
            last_message_at: msg.created_at,
            // Een thread-antwoord telt niet mee, net als op de server; anders
            // sprong de teller bij het verversen weer terug.
            unread_count: isMine ? 0 : (prev[idx].unread_count || 0) + (msg.parent_id ? 0 : 1),
          };
          const next = [updated, ...prev.filter((_, i) => i !== idx)];
          Notifications.setBadgeCountAsync(next.reduce((s, x) => s + (x.unread_count || 0), 0)).catch(() => {});
          return next;
        });
      };
      // Cross-device: gelezen op een ander apparaat → hier de teller op 0.
      const onRead = (payload) => {
        setItems((prev) => {
          const next = prev.map((x) => (x.id === payload.conversation_id ? { ...x, unread_count: 0 } : x));
          Notifications.setBadgeCountAsync(next.reduce((s, x) => s + (x.unread_count || 0), 0)).catch(() => {});
          return next;
        });
      };
      ch.listen('.chat.message.created', onCreated);
      ch.listen('.chat.conversation.read', onRead);
      // Na een onderbroken verbinding lijst en tellers opnieuw ophalen (COM-09).
      const stopHerverbinding = bijHerverbinding(echo, () => load());
      sub = { ch, onCreated, onRead, stopHerverbinding };
    })();
    return () => {
      active = false;
      if (sub) {
        sub.stopHerverbinding();
        try { sub.ch.stopListening('.chat.message.created', sub.onCreated); } catch {}
        try { sub.ch.stopListening('.chat.conversation.read', sub.onRead); } catch {}
      }
    };
  }, [user?.id, load]);

  // Taken en Nieuw zitten nu in de tabbalk resp. onder Meer; in de kopbalk
  // blijft alleen zoeken, want dat hoort bij de gesprekkenlijst zelf.
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity onPress={() => navigation.navigate('Search')} style={{ paddingHorizontal: 4 }}>
          <Feather name="search" size={20} color="#fff" />
        </TouchableOpacity>
      ),
    });
  }, [navigation, onLogout]);

  const onRefresh = async () => { setRefreshing(true); await load(); setRefreshing(false); };

  // Eerst vragen: een swipe is zo gemaakt, en het zag eruit als weggooien.
  const hideConv = (id) => {
    const naam = items.find((x) => x.id === id)?.display_name || 'dit gesprek';
    Alert.alert(
      `${naam} verbergen?`,
      'Het gesprek blijft bestaan. Je haalt het terug via "Verborgen gesprekken" onderaan deze lijst.',
      [
        { text: 'Annuleren', style: 'cancel' },
        {
          text: 'Verbergen',
          style: 'destructive',
          onPress: () => {
            setItems((prev) => prev.filter((x) => x.id !== id));
            chat.hideConversation(id).catch(() => {});
          },
        },
      ]
    );
  };
  const toggleFav = (id) => {
    setItems((prev) => prev.map((x) => (x.id === id ? { ...x, is_favorite: !x.is_favorite } : x)));
    chat.favoriteConversation(id).catch(() => {});
  };

  const favorites = items.filter((x) => x.is_favorite);
  const channels = items.filter((x) => x.type === 'channel' && !x.is_favorite);
  const dms = items.filter((x) => x.type === 'dm' && !x.is_favorite);

  const data = [
    ...(favorites.length ? [{ _section: 'Favorieten' }, ...favorites] : []),
    { _section: 'Kanalen', _action: 'NewChannel' },
    ...channels,
    { _section: 'Directe berichten', _action: 'NewDm' },
    ...dms,
  ];

  const renderItem = ({ item }) => {
    if (item._section) {
      return (
        <View style={styles.sectionRow}>
          <Text style={[styles.section, { color: c.muted }]}>{item._section.toUpperCase()}</Text>
          {item._action && (
            <TouchableOpacity onPress={() => navigation.navigate(item._action)} hitSlop={10}>
              <Feather name="plus" size={18} color={c.muted} />
            </TouchableOpacity>
          )}
        </View>
      );
    }
    return <Row item={item} c={c} navigation={navigation} onHide={hideConv} onFav={toggleFav} onGeopend={markGeopend} />;
  };

  return (
    <FlatList
      style={{ backgroundColor: c.bg }}
      data={data}
      keyExtractor={(x, i) => (x._section ? `s-${x._section}` : String(x.id))}
      renderItem={renderItem}
      // De updatemelding bovenaan de lijst: hij is er zelden, en dan wil je
      // hem meteen zien zonder ergens heen te hoeven.
      ListHeaderComponent={<><MeldingenUit /><UpdateMelding c={c} /></>}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      ListEmptyComponent={<Text style={{ color: c.muted, textAlign: 'center', marginTop: 40 }}>Nog geen gesprekken.</Text>}
      ListFooterComponent={<VerborgenGesprekken c={c} onHersteld={load} />}
    />
  );
}

/**
 * Onderaan de lijst: wat je zelf hebt verborgen, met een knop om het terug te
 * halen. Verbergen gooit niets weg, maar zonder dit lijstje kwam een gesprek
 * alleen terug als iemand anders wat stuurde.
 */
function VerborgenGesprekken({ c, onHersteld }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null); // null = nog niet geladen

  const openen = async () => {
    const nu = !open;
    setOpen(nu);
    if (!nu) return;
    try { const res = await chat.hiddenConversations(); setItems(res.conversations || []); }
    catch { setItems([]); }
  };

  const herstel = (id) => {
    setItems((prev) => (prev || []).filter((x) => x.id !== id));
    chat.unhideConversation(id).catch(() => {}).then(() => onHersteld?.());
  };

  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
      <TouchableOpacity onPress={openen} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} hitSlop={8}>
        <Feather name="eye-off" size={14} color={c.muted} />
        <Text style={{ color: c.muted, fontSize: 13 }}>Verborgen gesprekken</Text>
        <Feather name={open ? 'chevron-up' : 'chevron-down'} size={14} color={c.muted} />
      </TouchableOpacity>
      {open && (
        <View style={{ marginTop: 8 }}>
          {items === null && <Text style={{ color: c.muted, fontSize: 13 }}>Laden…</Text>}
          {items?.length === 0 && <Text style={{ color: c.muted, fontSize: 13 }}>Je hebt niets verborgen.</Text>}
          {items?.map((x) => (
            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 10 }}>
              <Text style={{ color: c.text, flex: 1 }} numberOfLines={1}>{x.display_name || x.name || 'Gesprek'}</Text>
              <TouchableOpacity onPress={() => herstel(x.id)} hitSlop={10} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Feather name="rotate-ccw" size={14} color="#6366f1" />
                <Text style={{ color: '#6366f1', fontSize: 13 }}>Terugzetten</Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

// Eén gespreksrij met swipe-acties: rechts swipen = verbergen (alleen DM),
// links swipen = favoriet (DM + channel).
export function Row({ item, c, navigation, onHide, onFav, onGeopend }) {
  const online = useOnline();
  const ref = useRef(null);
  const unread = item.unread_count || 0;
  const name = item.display_name || item.name || 'Gesprek';
  const isChannel = item.type === 'channel';
  const isDm = item.type === 'dm';

  const close = () => { try { ref.current?.close(); } catch {} };

  // Links-side (zichtbaar bij naar rechts swipen) = Verbergen, alleen voor DM's.
  const renderLeft = isDm && !item.is_self ? () => (
    <View style={[styles.action, { backgroundColor: '#dc2626' }]}>
      <Feather name="eye-off" size={20} color="#fff" />
      <Text style={styles.actionText}>Verberg</Text>
    </View>
  ) : undefined;

  // Rechts-side (zichtbaar bij naar links swipen) = Favoriet.
  const renderRight = () => (
    <View style={[styles.action, { backgroundColor: '#f59e0b' }]}>
      <Feather name="star" size={20} color="#fff" />
      <Text style={styles.actionText}>{item.is_favorite ? 'Verwijder' : 'Favoriet'}</Text>
    </View>
  );

  // ReanimatedSwipeable (gesture-handler 3) geeft de RICHTING VAN DE SWIPE
  // door, niet de kant die opengaat zoals de oude Swipeable deed: 'right' =
  // naar rechts geveegd = de linkeractie (Verberg) staat open.
  const onOpen = (direction) => {
    if (direction === 'right' && renderLeft) { close(); onHide(item.id); }
    else if (direction === 'left') { close(); onFav(item.id); }
    else close();
  };

  return (
    <Swipeable ref={ref} renderLeftActions={renderLeft} renderRightActions={renderRight}
               onSwipeableOpen={onOpen} friction={2} leftThreshold={60} rightThreshold={60}>
      <TouchableOpacity style={[styles.row, { backgroundColor: c.bg, borderColor: c.border }]}
        onPress={() => {
          // Meteen op 0 zetten: wachten op de server maakt dat de teller nog
          // even blijft staan terwijl je het gesprek al open hebt.
          onGeopend(item.id);
          navigation.navigate('Chat', { id: item.id, title: name });
        }}>
        {isDm && <View style={{ marginRight: 10 }}>{item.peer_avatars?.length > 1
          ? <GroepAvatar leden={item.peer_avatars} anderen={(item.member_count || 1) - 1} size={38} />
          : <Avatar name={name} uri={item.peer_avatar} size={38} online={online.has(Number(item.peer_user_id))} />}</View>}
        <View style={{ flex: 1 }}>
          <Text style={[styles.name, {
            color: item.muted ? c.muted : c.text,
            fontWeight: unread ? '700' : '500',
          }]} numberOfLines={1}>
            {item.is_favorite ? <><Feather name="star" size={12} color="#f59e0b" /> </> : null}
            {isChannel && <><Feather name={item.is_private ? 'lock' : 'hash'} size={13} color={c.muted} /> </>}{name}
            {/* Gedimd alleen is te makkelijk over het hoofd te zien, en juist
                vergeten dat iets gedempt staat is waar het misgaat. */}
            {item.muted ? <><Text> </Text><Feather name="bell-off" size={12} color="#d97706" /></> : null}
            {item.peer_status ? (
              <Text style={{ color: c.muted, fontSize: 13, fontWeight: '400' }}>  {item.peer_status}</Text>
            ) : null}
          </Text>
          {item.last_message?.body ? (
            <Text style={[styles.preview, { color: c.muted }]} numberOfLines={1}>
              {item.last_message.user_name ? `${item.last_message.user_name}: ` : ''}{item.last_message.body}
            </Text>
          ) : null}
        </View>
        {unread > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text></View>}
      </TouchableOpacity>
    </Swipeable>
  );
}

const theme = (dark) => ({
  bg: dark ? '#0b1220' : '#fff',
  text: dark ? '#f3f4f6' : '#111827',
  muted: dark ? '#9ca3af' : '#6b7280',
  border: dark ? '#1f2937' : '#e5e7eb',
});

const styles = StyleSheet.create({
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 16, paddingTop: 18, paddingBottom: 6 },
  section: { fontSize: 12, fontWeight: '700', letterSpacing: 0.5, paddingHorizontal: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { fontSize: 16 },
  preview: { fontSize: 13, marginTop: 2 },
  badge: { backgroundColor: '#4f46e5', borderRadius: 12, minWidth: 22, paddingHorizontal: 6, height: 22, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  action: { width: 88, alignItems: 'center', justifyContent: 'center', gap: 3 },
  actionText: { color: '#fff', fontSize: 12, fontWeight: '600' },
});
