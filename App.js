import 'react-native-gesture-handler';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, initialWindowMetrics } from 'react-native-safe-area-context';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { NavigationContainer, StackActions } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Feather } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import * as Linking from 'expo-linking';
import { chat, getToken, setToken, opSessieVerlopen } from './src/api';
import { disconnectEcho } from './src/echo';
import { wisselInlogcodeIn } from './src/auth';
import { registerForPush } from './src/push';
import { vergeetIk } from './src/ik';
import LoginScreen from './screens/LoginScreen';
import ConversationsScreen from './screens/ConversationsScreen';
import ChatScreen from './screens/ChatScreen';
import ThreadScreen from './screens/ThreadScreen';
import ActivityScreen from './screens/ActivityScreen';
import SearchScreen from './screens/SearchScreen';
import NewChannelScreen from './screens/NewChannelScreen';
import NewDmScreen from './screens/NewDmScreen';
import NieuwScreen from './screens/NieuwScreen';
import SharedFilesScreen from './screens/SharedFilesScreen';
import NoteEditorScreen from './screens/NoteEditorScreen';
import DeelScherm from './screens/DeelScherm';
import PollMakenScreen from './screens/PollMakenScreen';
import MijnTakenScreen from './screens/MijnTakenScreen';
import LayoutTestScreen from './screens/LayoutTestScreen';
import GebarenTestScreen from './screens/GebarenTestScreen';
import { TESTSCHERMEN } from './src/testschermen';
import ActiviteitScreen from './screens/ActiviteitScreen';
import SavedScreen from './screens/SavedScreen';
import ThreadsScreen from './screens/ThreadsScreen';
import MeerScreen from './screens/MeerScreen';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

/**
 * Onderin een tabbalk, zoals in Slack. Voorheen liep alles via de
 * gesprekkenlijst: overzicht, activiteit en taken stonden als rijen bovenaan
 * die lijst of achter een icoon in de kopbalk, en waren daardoor lastig te
 * vinden. De schermen zelf zijn ongewijzigd — alleen de weg ernaartoe.
 */
function HoofdTabs({ user, onLogout }) {
  const iconen = {
    Chats: 'message-square',
    Threads: 'message-circle',
    Activiteit: 'activity',
    Taken: 'check-square',
    Meer: 'more-horizontal',
  };

  return (
    <Tabs.Navigator
      screenOptions={({ route }) => ({
        // Elke tab houdt zijn eigen kopbalk, in dezelfde kleur als de rest.
        headerStyle: { backgroundColor: '#396971' },
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '700' },
        tabBarActiveTintColor: '#4f46e5',
        tabBarIcon: ({ color, size }) => <Feather name={iconen[route.name]} size={size} color={color} />,
      })}
    >
      <Tabs.Screen name="Chats" options={{ title: 'CTF Commi' }}>
        {(props) => <ConversationsScreen {...props} user={user} onLogout={onLogout} />}
      </Tabs.Screen>
      <Tabs.Screen name="Threads" component={ThreadsScreen} />
      <Tabs.Screen name="Activiteit" component={ActiviteitScreen} />
      <Tabs.Screen name="Taken" component={MijnTakenScreen} options={{ title: 'Mijn taken' }} />
      <Tabs.Screen name="Meer">
        {(props) => <MeerScreen {...props} user={user} onLogout={onLogout} />}
      </Tabs.Screen>
    </Tabs.Navigator>
  );
}

export default function App() {
  const [user, setUser] = useState(null);

  // Wijst de server ons token af, dan meteen terug naar het loginscherm.
  // Ook de realtime-verbinding weg: die houdt het oude token in zijn
  // auth-header, en na opnieuw inloggen faalde realtime dan tot de app opnieuw
  // startte (COM-09).
  useEffect(() => { opSessieVerlopen(() => { disconnectEcho(); setUser(null); }); }, []);
  const [loading, setLoading] = useState(true);
  const [navReady, setNavReady] = useState(false);
  const navRef = useRef(null);
  const pendingNavRef = useRef(null);
  const userRef = useRef(null);
  userRef.current = user;

  const loadUser = async () => {
    const t = await getToken();
    if (!t) { setUser(null); setLoading(false); return; }
    try { const me = await chat.me(); setUser(me); registerForPush(); }
    catch { setUser(null); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadUser(); }, []);

  // Vang de inlogcode op uit de deeplink (commi://auth?code=...), ook als de
  // in-app browser op Android sluit met 'dismiss' i.p.v. het resultaat terug te geven.
  //
  // Alleen op het auth-pad en alleen als er nog niemand is ingelogd. Anders
  // kon elke commi://-link met een token of code erin (bijvoorbeeld in een
  // bericht) je stil in het account van een ander laten werken. Een ?token=
  // nemen we helemaal niet meer aan: de backend stuurt sinds H-02b alleen
  // nog een code.
  useEffect(() => {
    const handleUrl = async (url) => {
      if (!url || userRef.current) return;
      if (url.split('?')[0] !== Linking.createURL('auth')) return;
      const { queryParams } = Linking.parse(url);
      const pick = (v) => (Array.isArray(v) ? v[0] : v);

      const code = pick(queryParams?.code);
      if (code) {
        const ingewisseld = await wisselInlogcodeIn(code);
        if (ingewisseld) { vergeetIk(); await setToken(ingewisseld); loadUser(); }
      }
    };
    const sub = Linking.addEventListener('url', (e) => handleUrl(e.url));
    Linking.getInitialURL().then(handleUrl).catch(() => {});
    return () => sub.remove();
  }, []);

  // Tik op een notificatie → open het juiste gesprek. Robuust: navigeer pas als
  // de navigator klaar is én de gebruiker is ingelogd; bewaar anders als pending.
  const navReadyRef = useRef(false);
  navReadyRef.current = navReady;
  // Een doel is een rij schermen: Chat, en bij een thread daarna Thread.
  // Eerst terug naar de lijst, dan het doel erop (9-11-2026). Anders stapelt
  // elke tik op een melding een nieuw gesprek op de vorige, en bleven al die
  // gesprekken onder elkaar openstaan en meeluisteren.
  const gaNaar = (stappen) => {
    const nav = navRef.current;
    if (nav.canGoBack()) nav.dispatch(StackActions.popToTop());
    stappen.forEach((s) => nav.navigate(s.scherm, s.params));
  };
  const openFromNotification = (data) => {
    try {
      // De samenvatting ("je hebt 7 nieuwe berichten") gaat niet over één
      // gesprek, dus die opent het overzicht Nieuw. Een antwoord in een thread
      // opent het gesprek met de thread erbovenop (6-11-2026; daarvoor alleen
      // het gesprek, en moest je de thread zelf zoeken). Terug brengt je dan
      // in het gesprek.
      let doel = null;
      if (data && data.type === 'chat_samenvatting') {
        doel = [{ scherm: 'Nieuw', params: undefined }];
      } else if (data && data.conversation_id) {
        const convId = Number(data.conversation_id);
        doel = [{ scherm: 'Chat', params: { id: convId, title: data.title || 'Gesprek' } }];
        if (data.parent_id) {
          doel.push({ scherm: 'Thread', params: { convId, parentId: Number(data.parent_id), title: 'Thread' } });
        }
      }
      if (!doel) return;

      if (navRef.current && navReadyRef.current && userRef.current) {
        gaNaar(doel);
      } else {
        pendingNavRef.current = doel; // later afhandelen (zie onReady/login-effect)
      }
    } catch (e) { /* nooit de app laten crashen op een notificatie-tik */ }
  };

  // Komt de samenvatting binnen, haal dan de losse berichtmeldingen weg: die
  // gaan over dezelfde berichten en samen zijn het er alleen maar meer. De
  // samenvatting zelf blijft staan.
  //
  // Dit lukt alleen als de app draait of op de achtergrond staat. Is hij
  // afgesloten, dan blijven de eerste drie meldingen staan naast de
  // samenvatting -- hinderlijk noch eindeloos, want de server stuurt er daarna
  // geen meer bij.
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener(async (melding) => {
      try {
        if (melding?.request?.content?.data?.type !== 'chat_samenvatting') return;
        const staande = await Notifications.getPresentedNotificationsAsync();
        await Promise.all(staande
          // Een persoonlijke melding (privébericht of tag) blijft staan: die
          // telt niet mee in de samenvatting en mag niet verdwijnen.
          .filter((n) => n?.request?.content?.data?.type !== 'chat_samenvatting'
            && !n?.request?.content?.data?.persoonlijk)
          .map((n) => Notifications.dismissNotificationAsync(n.request.identifier)));
      } catch (e) { /* opruimen mag nooit een melding in de weg zitten */ }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((resp) => {
      openFromNotification(resp?.notification?.request?.content?.data || {});
    });
    // App geopend vanuit gesloten staat door op een notificatie te tikken:
    Notifications.getLastNotificationResponseAsync()
      .then((resp) => { if (resp) openFromNotification(resp.notification.request.content.data || {}); })
      .catch(() => {});
    return () => sub.remove();
  }, []);

  // Pending navigatie afhandelen zodra navigator klaar is én user ingelogd.
  useEffect(() => {
    if (navReady && user && pendingNavRef.current && navRef.current) {
      const doel = pendingNavRef.current;
      pendingNavRef.current = null;
      try { gaNaar(doel); } catch (e) {}
    }
  }, [navReady, user]);

  if (loading) {
    return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}><ActivityIndicator size="large" color="#396971" /></View>;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
    {/* Leest de echte toetsenbord-inset uit Android/iOS zelf; nodig sinds
        edge-to-edge (targetSdk 36), waar de standaard KeyboardAvoidingView
        er per toestel naast zit. */}
    <KeyboardProvider>
    <NavigationContainer ref={navRef} onReady={() => setNavReady(true)}>
      <StatusBar style="light" />
      <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: '#396971' }, headerTintColor: '#fff', headerTitleStyle: { fontWeight: '700' } }}>
        {!user ? (
          <>
            <Stack.Screen name="Login" options={{ headerShown: false }}>
              {(props) => <LoginScreen {...props} onLoggedIn={loadUser} />}
            </Stack.Screen>
            {/* Verborgen: lang drukken op het logo. Zelfde opbouw als een
                chatscherm (header + lijst + composer) om het toetsenbord-gedrag
                te kunnen testen zonder in te loggen. Alleen in een
                ontwikkelbuild (audit COM-24). */}
            {__DEV__ && <Stack.Screen name="LayoutTest" component={LayoutTestScreen} options={{ title: 'Layout-test' }} />}
            {TESTSCHERMEN && <Stack.Screen name="GebarenTest" component={GebarenTestScreen} options={{ title: 'Gebaren-test' }} />}
          </>
        ) : (
          <>
            <Stack.Screen name="Conversations" options={{ headerShown: false }}>
              {(props) => <HoofdTabs {...props} user={user} onLogout={() => setUser(null)} />}
            </Stack.Screen>
            <Stack.Screen name="Chat" component={ChatScreen} options={({ route }) => ({ title: route.params?.title || 'Gesprek' })} />
            <Stack.Screen name="Thread" component={ThreadScreen} options={{ title: 'Thread' }} />
            <Stack.Screen name="Activity" component={ActivityScreen} options={{ title: 'Overzicht' }} />
            <Stack.Screen name="Search" component={SearchScreen} options={{ title: 'Zoeken' }} />
            <Stack.Screen name="NewChannel" component={NewChannelScreen} options={{ title: 'Nieuw kanaal' }} />
            <Stack.Screen name="NewDm" component={NewDmScreen} options={{ title: 'Nieuw gesprek' }} />
            <Stack.Screen name="Nieuw" options={{ title: 'Nieuw' }}>
              {(props) => <NieuwScreen {...props} user={user} />}
            </Stack.Screen>
            <Stack.Screen name="SharedFiles" component={SharedFilesScreen} options={{ title: 'Gedeelde bestanden' }} />
            <Stack.Screen name="NoteEditor" component={NoteEditorScreen} options={{ title: 'Notitie' }} />
            <Stack.Screen name="Delen" component={DeelScherm} options={{ title: 'Delen' }} />
            <Stack.Screen name="PollMaken" component={PollMakenScreen} options={{ title: 'Poll maken' }} />
            <Stack.Screen name="MijnTaken" component={MijnTakenScreen} options={{ title: 'Mijn taken' }} />
            <Stack.Screen name="Activiteit" component={ActiviteitScreen} options={{ title: 'Activiteit' }} />
            <Stack.Screen name="Saved" component={SavedScreen} options={{ title: 'Bewaren voor later' }} />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
    </KeyboardProvider>
    </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
