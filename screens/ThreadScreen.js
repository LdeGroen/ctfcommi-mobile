import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, FlatList, TextInput, TouchableOpacity, Text, StyleSheet, useColorScheme, Alert, ActivityIndicator } from 'react-native';
import { useHeaderHeight } from '@react-navigation/elements';
import { Feather } from '@expo/vector-icons';
import { chat } from '../src/api';
import { getEcho } from '../src/echo';
import { bijHerverbinding } from '../src/herverbinding';
import { shareFromDrive } from '../src/drive';
import { convertEmoticons } from '../src/emoticons';
import { useIk } from '../src/ik';
import MessageView, { theme } from '../src/MessageView';
import { useBottomBarInset } from '../src/useBottomBarInset';
import KeyboardScreen from '../src/KeyboardScreen';
import { useMediaBijlagen, BijlagenRij, PlusKnop, PlusMenu, naMenu } from '../src/Bijlagen';

export default function ThreadScreen({ route, navigation }) {
  const { convId, parentId } = route.params;
  // De leden van het gesprek: voor de @-suggesties, om getagde mensen mee te
  // sturen (anders krijgen ze geen melding) en om namen in de thread blauw te
  // maken. Tot 3-11-2026 kende dit scherm ze niet. Het chatscherm geeft ze mee;
  // komt de thread van elders (Activiteit, Zoeken, Bewaard), dan halen we ze op.
  const [members, setMembers] = useState(route.params.members || []);
  const [mentionItems, setMentionItems] = useState([]);
  // Je eigen antwoorden bewerken en verwijderen, net als in het gesprek zelf.
  // Kon tot 4-11-2026 alleen bij een bericht, niet bij een antwoord in een
  // thread: dit scherm wist niet wie jij was en gaf de knoppen niet mee.
  const me = useIk();
  const [editingId, setEditingId] = useState(null);
  const bottomInset = useBottomBarInset();
  const dark = useColorScheme() === 'dark';
  const c = useMemo(() => theme(dark), [dark]);
  const headerHeight = useHeaderHeight();
  const [parent, setParent] = useState(null);
  const [replies, setReplies] = useState([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const subRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await chat.listReplies(parentId);
        if (cancelled) return;
        setParent(res.parent);
        setReplies(res.replies || []);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [parentId]);

  useEffect(() => {
    let cancelled = false;
    chat.getConversation(convId)
      .then((det) => { if (!cancelled && det?.members) setMembers(det.members); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [convId]);

  // Zelfde regels als in het chatscherm: na @ een naam van één woord, en
  // "channel" voor iedereen.
  const onChangeText = (raw) => {
    const t = convertEmoticons(raw);
    setText(t);
    const m = t.match(/(?:^|\s)@([\w-]*)$/);
    if (!m) { setMentionItems([]); return; }
    const q = m[1].toLowerCase();
    const list = members.filter((mm) => (mm.name || '').toLowerCase().includes(q)).slice(0, 6);
    if ('channel'.includes(q) || 'iedereen'.includes(q)) list.unshift({ name: 'channel', _channel: true });
    setMentionItems(list);
  };

  const pickMention = (item) => {
    setText((prev) => prev.replace(/(^|\s)@([\w-]*)$/, (full, pre) => `${pre}@${item.name} `));
    setMentionItems([]);
  };

  const startEdit = useCallback((msg) => {
    setEditingId(msg.id);
    setText(msg.body || '');
    setMentionItems([]);
  }, []);

  const cancelEdit = () => { setEditingId(null); setText(''); };

  const saveEdit = async () => {
    const body = text.trim();
    if (!editingId || !body) return;
    setSending(true);
    try {
      const updated = await chat.editMessage(editingId, body, resolveMentionIds(body));
      if (editingId === parentId) setParent(updated);
      else setReplies((prev) => prev.map((x) => (x.id === editingId ? updated : x)));
      setEditingId(null);
      setText('');
      setMentionItems([]);
    } catch (e) {
      Alert.alert('Niet opgeslagen', e?.message || 'Probeer het nog eens.');
    } finally { setSending(false); }
  };

  const handleDelete = useCallback((msg) => {
    Alert.alert('Bericht verwijderen', 'Weet je zeker dat je dit bericht wilt verwijderen?', [
      { text: 'Annuleren', style: 'cancel' },
      { text: 'Verwijderen', style: 'destructive', onPress: async () => {
        try {
          await chat.deleteMessage(msg.id);
          const weg = (x) => (x.id === msg.id ? { ...x, deleted_at: new Date().toISOString() } : x);
          if (msg.id === parentId) setParent(weg);
          else setReplies((prev) => prev.map(weg));
        } catch {}
      } },
    ]);
  }, [parentId]);

  const resolveMentionIds = (body) =>
    members.filter((mm) => mm.name && body.includes(`@${mm.name}`)).map((mm) => mm.user_id ?? mm.id);

  useEffect(() => {
    let active = true;
    (async () => {
      const echo = await getEcho();
      if (!echo || !active) return;
      const channel = echo.private(`conversation.${convId}`);
      const onCreated = (p) => {
        const m = p.message;
        if (m.parent_id !== parentId) return;
        setReplies((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        // Afgekapt door de server (te groot voor Pusher): volledig ophalen.
        if (m.body_truncated) {
          chat.getMessage(m.id)
            .then((vol) => setReplies((prev) => prev.map((x) => (x.id === vol.id ? { ...vol, is_saved: x.is_saved } : x))))
            .catch(() => {});
        }
      };
      const onUpdated = (p) => { const m = p.message; if (m.id === parentId) { setParent(m); return; } if (m.parent_id !== parentId) return; setReplies((prev) => prev.map((x) => (x.id === m.id ? { ...m, is_saved: x.is_saved } : x))); };
      const onDeleted = (p) => setReplies((prev) => prev.map((x) => (x.id === p.message.id ? { ...x, deleted_at: new Date().toISOString() } : x)));
      channel.listen('.chat.message.created', onCreated);
      channel.listen('.chat.message.updated', onUpdated);
      channel.listen('.chat.message.deleted', onDeleted);
      // Na een onderbroken verbinding de thread opnieuw ophalen (COM-09).
      const stopHerverbinding = bijHerverbinding(echo, () => {
        chat.listReplies(parentId).then((res) => {
          setParent(res.parent);
          setReplies(res.replies || []);
        }).catch(() => {});
      });
      subRef.current = { channel, onCreated, onUpdated, onDeleted, stopHerverbinding };
    })();
    // Let op: GEEN echo.leave hier — dat zou de luisteraar van het chatscherm slopen.
    return () => {
      active = false;
      const r = subRef.current;
      if (r) {
        r.stopHerverbinding();
        try {
          r.channel.stopListening('.chat.message.created', r.onCreated);
          r.channel.stopListening('.chat.message.updated', r.onUpdated);
          r.channel.stopListening('.chat.message.deleted', r.onDeleted);
        } catch {}
      }
    };
  }, [convId, parentId]);

  const handleReact = useCallback(async (msg, emoji) => {
    try {
      const updated = await chat.toggleReaction(msg.id, emoji);
      if (msg.id === parentId) setParent(updated);
      else setReplies((prev) => prev.map((x) => (x.id === msg.id ? updated : x)));
    } catch {}
  }, [parentId]);

  // Bewaren kon in een thread nog niet op de telefoon, terwijl juist daar de
  // dingen staan die je later terug wilt zoeken.
  const deel = useCallback((msg) => navigation.navigate('Delen', { bericht: msg }), [navigation]);
  // Staat er een notitie of lijstje bovenaan (thread onder een notitie, sinds
  // 0.1.42), dan open je hem hier net als in het gesprek en vink je hier af.
  const openNote = useCallback((item) => navigation.navigate('NoteEditor', { note: item, convId, members }), [navigation, convId, members]);
  const toggleTodo = useCallback(async (note, todoItem) => {
    try { setParent(await chat.toggleTodo(note.id, todoItem.id)); } catch {}
  }, []);
  // Terug uit de notitie-editor: de notitie bovenaan opnieuw ophalen.
  useEffect(() => navigation.addListener('focus', async () => {
    try { const res = await chat.listReplies(parentId); setParent(res.parent); } catch {}
  }), [navigation, parentId]);
  const saveForLater = useCallback(async (msg) => {
    try {
      const r = await chat.toggleSave(msg.id);
      if (msg.id === parentId) setParent((prev) => (prev ? { ...prev, is_saved: r.saved } : prev));
      else setReplies((prev) => prev.map((x) => (x.id === msg.id ? { ...x, is_saved: r.saved } : x)));
      Alert.alert(r.saved ? 'Bewaard' : 'Verwijderd', r.saved ? 'Terug te vinden onder "Bewaren voor later".' : 'Uit je bewaarlijst gehaald.');
    } catch (e) { Alert.alert('Mislukt', e.message || ''); }
  }, [parentId]);

  const renderReply = useCallback(({ item }) => (
    <MessageView item={item} c={c} me={me} onReact={handleReact} onSave={saveForLater} onEdit={startEdit} onDelete={handleDelete} members={members} onShare={deel} />
  ), [c, me, handleReact, saveForLater, startEdit, handleDelete, members, deel]);

  // Het plusmenu (22-10-2026). In een thread alleen wat bij een antwoord past:
  // foto's, video's en Drive. Notities, polls en later versturen horen bij het
  // gesprek zelf.
  const [menuOpen, setMenuOpen] = useState(false);
  const { bijlagen, setBijlagen, kiesUitBibliotheek, maakMetCamera } = useMediaBijlagen();

  const send = async () => {
    const body = text.trim();
    if (!body && !bijlagen.length) return;
    setSending(true);
    try {
      const sent = await chat.sendMessage(convId, { body, parentId, files: bijlagen, mentionUserIds: resolveMentionIds(body) });
      setReplies((prev) => (prev.some((x) => x.id === sent.id) ? prev : [...prev, sent]));
      setText('');
      setMentionItems([]);
      setBijlagen([]);
    } catch (e) {
      Alert.alert('Niet verstuurd', e?.status === 413
        ? 'Dat is te groot om in één keer te versturen. Stuur minder of kortere video\'s tegelijk.'
        : (e?.message || 'Probeer het nog eens.'));
    } finally { setSending(false); }
  };

  const [driveBusy, setDriveBusy] = useState(false);
  const shareDrive = async () => {
    if (driveBusy) return;
    setDriveBusy(true);
    try {
      const result = await shareFromDrive({ conversationId: convId, parentId });
      if (result === 'shared') {
        try { const res = await chat.listReplies(parentId); setParent(res.parent); setReplies(res.replies || []); } catch {}
      }
    } catch {} finally { setDriveBusy(false); }
  };

  const Header = () => (
    <View>
      {parent && <MessageView item={parent} c={c} me={me} onReact={handleReact} onSave={saveForLater} onEdit={startEdit} onDelete={handleDelete} members={members} onShare={deel} onOpenNote={openNote} onToggleTodo={toggleTodo} />}
      <Text style={[styles.divider, { color: c.muted, borderColor: c.border }]}>
        {replies.length} {replies.length === 1 ? 'antwoord' : 'antwoorden'}
      </Text>
    </View>
  );

  // Zie ChatScreen: edge-to-edge (targetSdk 36) → zelf omhoog schuiven.
  return (
    <KeyboardScreen style={{ flex: 1, backgroundColor: c.bg }}>
      <FlatList
        data={replies}
        keyExtractor={(x) => String(x.id)}
        renderItem={renderReply}
        ListHeaderComponent={Header}
        contentContainerStyle={{ padding: 12 }}
        initialNumToRender={15}
        maxToRenderPerBatch={12}
        windowSize={11}
        removeClippedSubviews
      />
      <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border, backgroundColor: c.bg }}>
      {mentionItems.length > 0 && (
        <View style={[styles.mentionBox, { backgroundColor: c.bg, borderColor: c.border }]}>
          {mentionItems.map((item) => (
            <TouchableOpacity key={item._channel ? 'channel' : 'u' + (item.user_id ?? item.id)} style={styles.mentionRow} onPress={() => pickMention(item)}>
              <View style={styles.mentionAvatar}><Text style={styles.mentionAvatarText}>{item._channel ? '#' : (item.name || '?').charAt(0).toUpperCase()}</Text></View>
              <Text style={[styles.mentionName, { color: c.text }]} numberOfLines={1}>@{item.name}</Text>
              {item._channel && <Text style={[styles.mentionHint, { color: c.muted }]}>iedereen</Text>}
            </TouchableOpacity>
          ))}
        </View>
      )}
      {editingId && (
        <View style={[styles.editBar, { borderColor: c.border }]}>
          <Feather name="edit-2" size={14} color={c.muted} />
          <Text style={{ color: c.muted, fontSize: 13, flex: 1 }} numberOfLines={1}>Bericht bewerken…</Text>
          <TouchableOpacity onPress={cancelEdit}><Text style={{ color: '#6366f1', fontSize: 13, fontWeight: '600' }}>Annuleren</Text></TouchableOpacity>
        </View>
      )}
      {!editingId && <BijlagenRij bijlagen={bijlagen} setBijlagen={setBijlagen} c={c} dark={dark} />}
      <View style={[styles.composer, { borderTopWidth: 0, backgroundColor: c.bg, paddingBottom: 8 + bottomInset }]}>
        {!editingId && <PlusKnop onPress={() => setMenuOpen(true)} c={c} />}
        <TextInput style={[styles.input, { color: c.text, borderColor: c.border }]} value={text} onChangeText={onChangeText}
          placeholder={editingId ? 'Bewerk je bericht…' : 'Antwoord in thread…'} placeholderTextColor={c.muted} multiline />
        {(() => {
          const leeg = editingId ? !text.trim() : (!text.trim() && !bijlagen.length);
          return (
            <TouchableOpacity style={[styles.send, (sending || leeg) && { opacity: 0.4 }]} onPress={() => (editingId ? saveEdit() : send())}
                              disabled={sending || leeg}>
              {sending && bijlagen.length && !editingId
                ? <ActivityIndicator size="small" color="#fff" />
                : <Feather name={editingId ? 'check' : 'send'} size={18} color="#fff" />}
            </TouchableOpacity>
          );
        })()}
      </View>
      </View>
      <PlusMenu open={menuOpen} onSluit={() => setMenuOpen(false)} c={c} bottomInset={bottomInset} regels={[
        { icoon: 'image', label: "Foto's en video's", doe: () => naMenu(() => setMenuOpen(false), kiesUitBibliotheek) },
        { icoon: 'camera', label: 'Camera', doe: () => naMenu(() => setMenuOpen(false), maakMetCamera) },
        { icoon: 'hard-drive', label: 'Google Drive', doe: () => naMenu(() => setMenuOpen(false), shareDrive), uit: driveBusy },
      ]} />
    </KeyboardScreen>
  );
}

const styles = StyleSheet.create({
  divider: { fontSize: 12, paddingBottom: 6, marginBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  composer: { flexDirection: 'row', alignItems: 'flex-end', padding: 8, borderTopWidth: StyleSheet.hairlineWidth, gap: 8 },
  // Zelfde ruimere maat als in het chatscherm.
  input: { flex: 1, borderWidth: 1, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10, minHeight: 44, maxHeight: 180, fontSize: 16, lineHeight: 21 },
  drive: { paddingHorizontal: 4, paddingVertical: 10, justifyContent: 'center' },
  send: { backgroundColor: '#4f46e5', borderRadius: 18, paddingHorizontal: 18, paddingVertical: 10 },
  // Zelfde als in het chatscherm.
  editBar: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  mentionBox: { borderBottomWidth: StyleSheet.hairlineWidth, maxHeight: 220 },
  mentionRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, gap: 10 },
  mentionAvatar: { width: 28, height: 28, borderRadius: 6, backgroundColor: '#c7d2fe', alignItems: 'center', justifyContent: 'center' },
  mentionAvatarText: { color: '#3730a3', fontWeight: '700', fontSize: 13 },
  mentionName: { fontSize: 15, flex: 1 },
  mentionHint: { fontSize: 12 },
});
