import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Linking, StyleSheet, Pressable, Modal, Image } from 'react-native';
import { Feather } from '@expo/vector-icons';
import Markdown from 'react-native-markdown-display';
import Avatar from './Avatar';
import LinkPreview from './LinkPreview';
import { PollKaart } from './Poll';

const URL_RE = /\bhttps?:\/\/[^\s<>()]+[^\s<>().,!?'"]/gi;
function extractUrls(text) {
  if (!text) return [];
  return Array.from(new Set(text.match(URL_RE) || []));
}
function isPdf(a) {
  return a.mime === 'application/pdf' || /\.pdf(\?.*)?$/i.test(a.filename || a.url || '');
}
const isFoto = (a) => (a.mime || '').startsWith('image/') || /\.(jpe?g|png|gif|webp|heic)(\?.*)?$/i.test(a.filename || '');
// "Spreadsheet · 1,2 MB" onder een bestandskaart (17-11-2026).
function bestandLabel(a) {
  const ext = ((a.filename || '').match(/\.([a-z0-9]{1,5})$/i) || [])[1] || '';
  const soort = /^(docx?|odt|rtf|pages)$/i.test(ext) ? 'Document'
    : /^(xlsx?|ods|csv|numbers)$/i.test(ext) ? 'Spreadsheet'
    : /^(pptx?|odp|key)$/i.test(ext) ? 'Presentatie'
    : /^audio\//.test(a.mime || '') ? 'Geluid'
    : ext ? ext.toUpperCase() : 'Bestand';
  if (!a.size) return soort;
  const mb = a.size / 1048576;
  return `${soort} · ${mb >= 1 ? `${mb.toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(a.size / 1024))} KB`}`;
}
const isVideo = (a) => (a.mime || '').startsWith('video/') || /\.(mp4|mov|m4v|webm)(\?.*)?$/i.test(a.filename || '');

const QUICK = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '🔥'];

// Gedeeld kleurschema (licht/donker) — gebruikt door Chat- en ThreadScreen.
export const theme = (dark) => ({
  bg: dark ? '#0b1220' : '#fff',
  text: dark ? '#f3f4f6' : '#111827',
  muted: dark ? '#9ca3af' : '#6b7280',
  border: dark ? '#1f2937' : '#e5e7eb',
  noteBg: dark ? 'rgba(120,53,15,0.18)' : '#fffbeb',
  noteBorder: dark ? 'rgba(146,64,14,0.5)' : '#fde68a',
});

function fmt(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('nl-NL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function fmtDue(iso) {
  if (!iso) return '';
  return new Date(iso + 'T00:00:00').toLocaleDateString('nl-NL', { day: '2-digit', month: 'short' });
}
function isOverdue(iso) {
  if (!iso) return false;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return new Date(iso + 'T00:00:00') <= t;
}

// Eén bericht. Lang indrukken → emoji-reactie kiezen. Geef onOpenThread mee om
// de thread-knop te tonen, en onReact om reageren mogelijk te maken.
// Gememoizeerd (zie export onderaan) zodat alleen gewijzigde berichten opnieuw
// renderen — scheelt veel werk bij lange gesprekken.
/**
 * Een link aangetikt.
 *
 * false teruggeven betekent "wij hebben het afgehandeld"; true laat de app de
 * link normaal openen. Zo blijven gewone http-links gewoon werken.
 *
 * Alleen http(s), mailto en tel gaan door naar het systeem. Een commi://-,
 * exp://- of intent:-link in een bericht zou anders een deeplink van een
 * app afvuren (ook van deze app zelf) met wat de plaatser er maar in zette.
 */
function tikOpLink(url, onOpenChannel, onOpenProfile) {
  const k = /^commi-channel:(\d+)$/.exec(url || '');
  if (k && onOpenChannel) {
    onOpenChannel(Number(k[1]));
    return false;
  }
  // @channel: alleen een opmaak, er valt niets te openen.
  if (url === 'commi-iedereen:') return false;
  const p = /^commi-mention:(\d+)$/.exec(url || '');
  if (p && onOpenProfile) {
    onOpenProfile(Number(p[1]));
    return false;
  }
  return /^(https?|mailto|tel):/i.test(url || '');
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// @channel, @kanaal en @iedereen taggen iedereen in het gesprek (dezelfde regex
// als ChatMessageController in de backend). Ze krijgen een eigen link, zodat ze
// er net zo uitzien als een getagde naam: dan zie je dat de tag werkt.
const IEDEREEN_RE = /(^|\s)@(channel|kanaal|iedereen)\b/giu;
function metIedereenLink(tekst) {
  if (!tekst || !tekst.includes('@')) return tekst;
  return tekst.replace(IEDEREEN_RE, (heel, voor, woord) => `${voor}[@${woord}](commi-iedereen:)`);
}

/**
 * Zet @<naam> van getagde leden om naar een aantikbare link.
 *
 * Welke mensen getagd zijn staat in het bericht zelf (mention_user_ids), dus
 * daar hoeven we niet naar te raden — anders dan bij kanalen.
 */
function metPersoonLinks(tekst, leden, getagd) {
  if (!tekst || !leden?.length || !getagd?.length || !tekst.includes('@')) return tekst;
  let uit = tekst;
  leden
    .filter((m) => m.name && getagd.includes(m.user_id ?? m.id))
    .sort((a, b) => b.name.length - a.name.length)
    .forEach((m) => {
      const re = new RegExp(`@${escapeRe(m.name)}`, 'g');
      uit = uit.replace(re, `[@${m.name}](commi-mention:${m.user_id ?? m.id})`);
    });
  return uit;
}

/**
 * Zet #<kanaalnaam> om naar een link waar je op kunt tikken.
 *
 * Dezelfde regels als op web: alleen kanalen die je zelf hebt, langste naam
 * eerst, en geen treffer midden in een woord. De link krijgt het schema
 * commi-channel:, dat we in onLinkPress onderscheppen.
 */
function metKanaalLinks(tekst, kanalen) {
  if (!tekst || !kanalen?.length || !tekst.includes('#')) return tekst;
  let uit = tekst;
  [...kanalen]
    .filter((k) => k.name)
    .sort((a, b) => b.name.length - a.name.length)
    .forEach((k) => {
      const re = new RegExp(`(^|[^\\w])#${escapeRe(k.name)}(?![\\w-])`, 'g');
      uit = uit.replace(re, (heel, voor) => `${voor}[#${k.name}](commi-channel:${k.id})`);
    });
  return uit;
}

// Waar iets vandaan kwam: "#techniek" of "een direct gesprek" (17-11-2026).
function herkomst(g) {
  return g.conversation_type === 'channel' ? `#${g.conversation_name || 'kanaal'}` : 'een direct gesprek';
}

function MessageView({ item, c, onOpenThread, onReact, me, onEdit, onDelete, onOpenNote, onToggleTodo, onRemind, onSave, onShowReads, onOpenProfile, channels = [], onOpenChannel, members = [], onShare, onOpenGedeeld, kanOpenen }) {
  // Eerst de personen, dan de kanalen: ze bijten elkaar niet, maar zo staat de
  // volgorde vast en is het resultaat voorspelbaar.
  const opgemaakt = (tekst) => metIedereenLink(metKanaalLinks(
    metPersoonLinks(tekst, members, item.mention_user_ids || []),
    channels,
  ));
  const [picker, setPicker] = useState(false);
  // Welke reactie wordt uitgelegd? null = geen. Een aanraakscherm kent geen
  // aanwijzen, dus hier opent een lange druk de namenlijst; een gewone tik
  // blijft je eigen reactie aan- of uitzetten.
  const [wieReageerde, setWieReageerde] = useState(null);

  // De server stuurt de namen mee bij elke reactie. Komt een bericht nog uit een
  // oudere cache zonder `users`, dan valt hij terug op de ledenlijst -- en
  // anders op "Onbekend", want iemand die het kanaal verliet staat daar niet
  // meer in. Jezelf staat bovenaan en heet "Jij".
  const wieReageerdeNamen = (() => {
    if (!wieReageerde) return [];
    const ruw = (wieReageerde.users && wieReageerde.users.length)
      ? wieReageerde.users.map((u) => ({ id: u.id, naam: u.name }))
      : (wieReageerde.user_ids || []).map((id) => ({
          id,
          naam: members.find((m) => (m.user_id ?? m.id) === id)?.name || 'Onbekend',
        }));

    return ruw
      .sort((a, b) => (a.id === me?.id ? -1 : b.id === me?.id ? 1 : 0))
      .map((n) => ({ ...n, naam: n.id === me?.id ? 'Jij' : n.naam }));
  })();

  if (item.deleted_at) {
    return <Text style={[s.deleted, { color: c.muted }]}>bericht verwijderd</Text>;
  }

  // Gedeelde notitie: kaart in de stroom, tik om te openen/bewerken.
  if (item.kind === 'note') {
    const isTodo = item.note_type === 'todo';
    const todos = item.todos || [];
    return (
      <TouchableOpacity activeOpacity={0.7} onPress={() => onOpenNote && onOpenNote(item)}
                        style={[s.noteCard, { borderColor: c.noteBorder, backgroundColor: c.noteBg }]}>
        <View style={s.noteHead}>
          <Feather name={isTodo ? 'check-square' : 'file-text'} size={14} color="#f59e0b" />
          <Text style={[s.noteTitle, { color: c.text }]} numberOfLines={1}>{item.title || (isTodo ? 'To-do' : 'Notitie')}</Text>
          {item.pinned_at ? <Feather name="bookmark" size={13} color="#f59e0b" /> : null}
        </View>

        {isTodo ? (
          todos.length ? todos.filter((t) => !t.parent_id).sort((a, b) => a.position - b.position).flatMap((top) => [
            top,
            ...todos.filter((t) => t.parent_id === top.id).sort((a, b) => a.position - b.position),
          ]).map((t) => (
            <View key={t.id} style={[s.todoRow, t.parent_id && s.todoChild]}>
              <TouchableOpacity onPress={() => onToggleTodo && onToggleTodo(item, t)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                <Feather name={t.done ? 'check-square' : 'square'} size={17} color={t.done ? '#f59e0b' : c.muted} />
              </TouchableOpacity>
              <Text style={[s.todoText, { color: t.done ? c.muted : c.text }, t.done && s.todoDone]}>
                {t.text}
                {t.done && t.done_by_name ? <Text style={s.todoBy}>  ✓ {t.done_by_name}</Text> : null}
              </Text>
              {t.due_on ? (
                <Text style={[s.dueBadge, !t.done && isOverdue(t.due_on) ? s.dueOverdue : s.dueNormal]}>{fmtDue(t.due_on)}</Text>
              ) : null}
              {(t.assignees || []).length > 0 && (
                <View style={s.avatarRow}>
                  {t.assignees.slice(0, 3).map((a) => (
                    <View key={a.id} style={s.avatarWrap}><Avatar name={a.name} uri={a.avatar} size={20} /></View>
                  ))}
                </View>
              )}
            </View>
          )) : <Text style={{ color: c.muted, fontStyle: 'italic', fontSize: 13 }}>Nog geen items — tik om toe te voegen</Text>
        ) : (
          item.body?.trim()
            ? <Markdown style={{ body: { color: c.text, fontSize: 14 }, link: { color: '#6366f1' } }} onLinkPress={(url) => tikOpLink(url, onOpenChannel, onOpenProfile)}>{opgemaakt(item.body.length > 400 ? item.body.slice(0, 400) + '…' : item.body)}</Markdown>
            : <Text style={{ color: c.muted, fontStyle: 'italic', fontSize: 13 }}>Leeg — tik om te schrijven</Text>
        )}

        <Text style={[s.noteMeta, { color: c.muted }]}>{item.edited_at ? 'bewerkt ' : ''}{fmt(item.edited_at || item.created_at)}{item.user?.name ? ` · ${item.user.name}` : ''}</Text>
        {item.gedeeld ? (
          <Text style={[s.noteMeta, { color: c.muted, marginTop: 1 }]}>
            ↪ Kopie uit {herkomst(item.gedeeld)}{item.gedeeld.user?.name ? `, van ${item.gedeeld.user.name}` : ''}
          </Text>
        ) : null}
        {/* Ook onder een notitie of lijstje kun je een thread beginnen. In de
            thread zelf staat de notitie bovenaan en ontbreekt deze link. */}
        {onOpenThread && (
          <TouchableOpacity onPress={() => onOpenThread(item)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
            <Text style={{ color: '#6366f1', marginTop: 6, fontSize: 13 }}>
              <Feather name="message-square" size={13} color="#6366f1" />{' '}
              {item.reply_count > 0 ? `${item.reply_count} ${item.reply_count === 1 ? 'antwoord' : 'antwoorden'}` : 'Reageren in thread'}
            </Text>
          </TouchableOpacity>
        )}
      </TouchableOpacity>
    );
  }

  const mine = me && item.user_id === me.id;
  const react = (emoji) => { setPicker(false); onReact && onReact(item, emoji); };
  const hasSheet = !!onReact || !!onRemind || !!onSave || !!onShare || (mine && (onEdit || onDelete));

  return (
    <Pressable onLongPress={() => hasSheet && setPicker(true)} delayLongPress={250} style={s.msg}>
      {/* Avatar en naam openen het profiel: wie is dit, en hoe bereik ik ze. */}
      <Pressable onPress={() => onOpenProfile?.(item.user?.id)}>
        <Avatar name={item.user?.name} uri={item.user?.avatar} size={36} />
      </Pressable>
      <View style={s.content}>
      <Text style={[s.author, { color: c.text }]} onPress={() => onOpenProfile?.(item.user?.id)}>
        {item.user?.name || 'Onbekend'}
        {item.user?.status ? <Text style={[s.time, { color: c.muted }]}> {item.user.status}</Text> : null}
        <Text style={[s.time, { color: c.muted }]}> {fmt(item.created_at)}{item.edited_at ? ' (bewerkt)' : ''}</Text>
        {item.is_saved ? <Text> <Feather name="bookmark" size={12} color="#f59e0b" /></Text> : null}
      </Text>

      {item.is_announcement && (
        <View style={s.annBadge}>
          <Feather name="volume-2" size={12} color="#b45309" />
          <Text style={s.annText}>Aankondiging</Text>
        </View>
      )}

      {item.kind === 'poll'
        ? <PollKaart item={item} c={c} />
        : !!item.body && <Markdown style={{ body: { color: c.text, fontSize: 15 }, link: { color: '#6366f1' } }} onLinkPress={(url) => tikOpLink(url, onOpenChannel, onOpenProfile)}>{opgemaakt(item.body)}</Markdown>}

      {/* Doorgestuurd bericht (17-11-2026): het origineel zoals het was. */}
      {item.gedeeld && item.kind !== 'poll' ? (
        <View style={[s.citaat, { borderLeftColor: '#a5b4fc', backgroundColor: c.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Avatar name={item.gedeeld.user?.name} uri={item.gedeeld.user?.avatar} size={18} />
            <Text style={{ color: c.text, fontWeight: '600', fontSize: 13 }}>{item.gedeeld.user?.name || 'Onbekend'}</Text>
            <Text style={{ color: c.muted, fontSize: 11 }}>{fmt(item.gedeeld.created_at)}</Text>
          </View>
          {item.gedeeld.title ? <Text style={{ color: c.text, fontWeight: '600', marginTop: 2 }}>{item.gedeeld.title}</Text> : null}
          {item.gedeeld.body ? (
            <Markdown style={{ body: { color: c.text, fontSize: 14 }, link: { color: '#6366f1' } }} onLinkPress={(url) => tikOpLink(url, onOpenChannel, onOpenProfile)}>{opgemaakt(item.gedeeld.body)}</Markdown>
          ) : null}
          <Text style={{ color: c.muted, fontSize: 11, marginTop: 2 }}>
            Gedeeld uit {herkomst(item.gedeeld)}{item.gedeeld.parent_id ? ' (thread)' : ''}
            {kanOpenen?.(item.gedeeld.conversation_id) ? (
              <Text style={{ color: '#6366f1', fontWeight: '600' }} onPress={() => onOpenGedeeld?.(item.gedeeld)}>   Bekijk origineel</Text>
            ) : null}
          </Text>
        </View>
      ) : null}

      {item.attachments?.map((a) => (
        a.source === 'drive' ? (
          <TouchableOpacity key={a.id} onPress={() => a.url && Linking.openURL(a.url)}
                            style={[s.driveCard, { borderColor: c.border, backgroundColor: c.bg }]}>
            <Feather name="hard-drive" size={15} color="#6366f1" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: c.text, fontSize: 14 }}>{a.filename}</Text>
              <Text style={{ color: c.muted, fontSize: 11 }}>Google Drive</Text>
            </View>
          </TouchableOpacity>
        ) : isFoto(a) ? (
          <TouchableOpacity key={a.id} onPress={() => a.url && Linking.openURL(a.url)} activeOpacity={0.85} style={{ marginTop: 4 }}>
            <Image source={{ uri: a.url }} style={[s.foto, { borderColor: c.border }]} resizeMode="cover" accessibilityLabel={a.filename} />
          </TouchableOpacity>
        ) : isVideo(a) ? (
          <TouchableOpacity key={a.id} onPress={() => a.url && Linking.openURL(a.url)}
                            style={[s.driveCard, { borderColor: c.border, backgroundColor: c.bg }]}>
            <Feather name="play-circle" size={18} color="#6366f1" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: c.text, fontSize: 14 }}>{a.filename}</Text>
              <Text style={{ color: c.muted, fontSize: 11 }}>Video — tik om af te spelen</Text>
            </View>
          </TouchableOpacity>
        ) : isPdf(a) ? (
          <TouchableOpacity key={a.id} onPress={() => a.url && Linking.openURL(a.url)}
                            style={[s.driveCard, { borderColor: c.border, backgroundColor: c.bg }]}>
            <Feather name="file-text" size={15} color="#dc2626" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: c.text, fontSize: 14 }}>{a.filename}</Text>
              <Text style={{ color: c.muted, fontSize: 11 }}>PDF — tik om te openen</Text>
            </View>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity key={a.id} onPress={() => a.url && Linking.openURL(a.url)}
                            style={[s.driveCard, { borderColor: c.border, backgroundColor: c.bg }]}>
            <Feather name={/^audio\//.test(a.mime || '') ? 'music' : 'file'} size={15} color="#6366f1" />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: c.text, fontSize: 14 }}>{a.filename}</Text>
              <Text style={{ color: c.muted, fontSize: 11 }}>{bestandLabel(a)} — tik om te openen</Text>
            </View>
          </TouchableOpacity>
        )
      ))}

      {!!item.body && item.kind !== 'poll' && extractUrls(item.body).slice(0, 2).map((u) => <LinkPreview key={u} url={u} c={c} />)}

      {item.reactions?.length > 0 && (
        <View style={s.reactionRow}>
          {item.reactions.map((r) => (
            <TouchableOpacity
              key={r.emoji}
              onPress={() => onReact && onReact(item, r.emoji)}
              onLongPress={() => setWieReageerde(r)}
              delayLongPress={350}
              style={[s.chip, { borderColor: c.border }]}
            >
              <Text style={{ color: c.text, fontSize: 13 }}>{r.emoji} {r.count}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}

      {item.is_announcement && item.reads && (
        <TouchableOpacity onPress={() => onShowReads && onShowReads(item)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
          <Text style={{ color: c.muted, fontSize: 12, marginTop: 3 }}>
            <Feather name="check-circle" size={12} color={c.muted} /> Gezien door {item.reads.count}/{item.reads.total}
          </Text>
        </TouchableOpacity>
      )}

      {onOpenThread && (
        <TouchableOpacity onPress={() => onOpenThread(item)}>
          <Text style={{ color: '#6366f1', marginTop: 4, fontSize: 13 }}>
            <Feather name="message-square" size={13} color="#6366f1" />{' '}
            {item.reply_count > 0 ? `${item.reply_count} ${item.reply_count === 1 ? 'antwoord' : 'antwoorden'}` : 'Reageren in thread'}
          </Text>
        </TouchableOpacity>
      )}

      </View>

      <Modal visible={!!wieReageerde} transparent animationType="fade" onRequestClose={() => setWieReageerde(null)}>
        <Pressable style={s.backdrop} onPress={() => setWieReageerde(null)}>
          <View style={[s.sheet, { backgroundColor: c.bg, borderColor: c.border }]}>
            <Text style={{ fontSize: 34, textAlign: 'center', marginBottom: 6 }}>{wieReageerde?.emoji}</Text>
            {wieReageerdeNamen.map((n) => (
              <Text key={n.id} style={{ color: c.text, fontSize: 15, paddingVertical: 4, textAlign: 'center' }}>
                {n.naam}
              </Text>
            ))}
            <Text style={{ color: c.muted, fontSize: 12, textAlign: 'center', marginTop: 6 }}>
              {wieReageerdeNamen.length === 1 ? 'reageerde' : 'reageerden'} met {wieReageerde?.emoji}
            </Text>
          </View>
        </Pressable>
      </Modal>

      <Modal visible={picker} transparent animationType="fade" onRequestClose={() => setPicker(false)}>
        <Pressable style={s.backdrop} onPress={() => setPicker(false)}>
          <View style={[s.sheet, { backgroundColor: c.bg, borderColor: c.border }]}>
            {!!onReact && (
              <View style={s.emojiRow}>
                {QUICK.map((e) => (
                  <TouchableOpacity key={e} onPress={() => react(e)} style={s.emojiBtn}>
                    <Text style={{ fontSize: 30 }}>{e}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            {(onRemind || onSave || onShare || (mine && (onEdit || onDelete))) && (
              <View style={[s.actions, { borderColor: c.border }]}>
                {onShare && (
                  <TouchableOpacity style={s.actionBtn} onPress={() => { setPicker(false); onShare(item); }}>
                    <Feather name="corner-up-right" size={16} color={c.text} />
                    <Text style={[s.actionText, { color: c.text }]}>Delen in ander gesprek</Text>
                  </TouchableOpacity>
                )}
                {onRemind && (
                  <TouchableOpacity style={s.actionBtn} onPress={() => { setPicker(false); onRemind(item); }}>
                    <Feather name="clock" size={16} color={c.text} />
                    <Text style={[s.actionText, { color: c.text }]}>Herinner me</Text>
                  </TouchableOpacity>
                )}
                {onSave && (
                  <TouchableOpacity style={s.actionBtn} onPress={() => { setPicker(false); onSave(item); }}>
                    <Feather name="bookmark" size={16} color={item.is_saved ? '#f59e0b' : c.text} />
                    <Text style={[s.actionText, { color: item.is_saved ? '#f59e0b' : c.text }]}>
                      {item.is_saved ? 'Niet meer bewaren' : 'Bewaren voor later'}
                    </Text>
                  </TouchableOpacity>
                )}
                {mine && onEdit && item.kind !== 'poll' && (
                  <TouchableOpacity style={s.actionBtn} onPress={() => { setPicker(false); onEdit(item); }}>
                    <Feather name="edit-2" size={16} color={c.text} />
                    <Text style={[s.actionText, { color: c.text }]}>Bewerken</Text>
                  </TouchableOpacity>
                )}
                {mine && onDelete && (
                  <TouchableOpacity style={s.actionBtn} onPress={() => { setPicker(false); onDelete(item); }}>
                    <Feather name="trash-2" size={16} color="#dc2626" />
                    <Text style={[s.actionText, { color: '#dc2626' }]}>Verwijderen</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
          </View>
        </Pressable>
      </Modal>
    </Pressable>
  );
}

const s = StyleSheet.create({
  msg: { marginBottom: 12, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  content: { flex: 1, minWidth: 0 },
  author: { fontSize: 14, fontWeight: '600' },
  time: { fontSize: 11, fontWeight: '400' },
  deleted: { fontStyle: 'italic', marginBottom: 12, fontSize: 13 },
  noteCard: { marginBottom: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  noteHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 2 },
  noteTitle: { flex: 1, fontSize: 14, fontWeight: '700' },
  noteMeta: { fontSize: 11, marginTop: 4 },
  citaat: { marginTop: 4, borderLeftWidth: 3, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
  todoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 3 },
  todoChild: { marginLeft: 22 },
  todoText: { flex: 1, fontSize: 14 },
  dueBadge: { fontSize: 11, fontWeight: '600', paddingHorizontal: 6, paddingVertical: 1, borderRadius: 8, overflow: 'hidden' },
  dueNormal: { backgroundColor: '#fef3c7', color: '#b45309' },
  dueOverdue: { backgroundColor: '#fee2e2', color: '#b91c1c' },
  avatarRow: { flexDirection: 'row' },
  avatarWrap: { marginLeft: -6, borderRadius: 10, borderWidth: 1.5, borderColor: '#fffbeb' },
  todoDone: { textDecorationLine: 'line-through' },
  todoBy: { fontSize: 11, color: '#b45309', textDecorationLine: 'none' },
  driveCard: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, marginTop: 4 },
  foto: { width: 240, maxWidth: '100%', aspectRatio: 4 / 3, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth },
  annBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', backgroundColor: '#fef3c7', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginTop: 2, marginBottom: 2 },
  annText: { color: '#b45309', fontSize: 11, fontWeight: '700' },
  reactionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 },
  chip: { borderWidth: 1, borderRadius: 14, paddingHorizontal: 8, paddingVertical: 2 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center' },
  sheet: { padding: 16, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, maxWidth: 320 },
  emojiRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 },
  emojiBtn: { padding: 8 },
  actions: { marginTop: 8, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth },
  actionBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, paddingHorizontal: 8 },
  actionText: { fontSize: 15, fontWeight: '500' },
});

export default React.memo(MessageView);
