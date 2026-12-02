import React, { useCallback, useEffect, useState } from 'react';
import { Text, TouchableOpacity, Linking, AppState } from 'react-native';
import * as Notifications from 'expo-notifications';
import { Feather } from '@expo/vector-icons';
import { registerForPush } from './push';

/**
 * Staan meldingen voor Commi uit op dit toestel? Dan zeg je dat bovenaan de
 * lijst, met een knop.
 *
 * Zonder toestemming krijg je geen enkele melding, ook niet als iemand je
 * tagt -- en dat merkt alleen degene die het mist. Nog niet gevraagd: de knop
 * vraagt het. Eerder geweigerd: de app mag het niet nog eens vragen, dus de
 * knop opent de instellingen. Bij terugkomen kijken we opnieuw, en staat het
 * dan aan, dan melden we het toestel meteen aan bij de backend.
 */
export default function MeldingenUit() {
    const [stand, setStand] = useState(null); // null | 'granted' | 'denied' | 'undetermined'
    // Mag de app het nog vragen? Android 13+ zegt 'denied' ook als er nog
    // nooit gevraagd is; dan is canAskAgain waar.
    const [magVragen, setMagVragen] = useState(false);

    const kijk = useCallback(async () => {
        try {
            const { status, canAskAgain } = await Notifications.getPermissionsAsync();
            setMagVragen(!!canAskAgain);
            setStand((oud) => {
                if (status === 'granted' && oud && oud !== 'granted') registerForPush();
                return status;
            });
        } catch (e) { /* niet kunnen kijken: dan niets tonen */ }
    }, []);

    useEffect(() => {
        kijk();
        const sub = AppState.addEventListener('change', (st) => { if (st === 'active') kijk(); });
        return () => sub.remove();
    }, [kijk]);

    if (!stand || stand === 'granted') return null;

    const aanzetten = async () => {
        if (magVragen) {
            try {
                const { status, canAskAgain } = await Notifications.requestPermissionsAsync();
                if (status === 'granted') registerForPush();
                setMagVragen(!!canAskAgain);
                setStand(status);
            } catch (e) { kijk(); }
            return;
        }
        Linking.openSettings();
    };

    return (
        <TouchableOpacity
            onPress={aanzetten}
            style={{
                flexDirection: 'row', alignItems: 'center', gap: 10,
                backgroundColor: '#b45309', paddingHorizontal: 16, paddingVertical: 10,
            }}
        >
            <Feather name="bell-off" size={16} color="#fff" />
            <Text style={{ color: '#fff', flex: 1, fontSize: 13 }} numberOfLines={2}>
                Meldingen staan uit, dus je mist tags en berichten.
                {magVragen ? ' Tik om ze aan te zetten.' : ' Tik voor Instellingen.'}
            </Text>
            <Feather name="chevron-right" size={18} color="#fff" />
        </TouchableOpacity>
    );
}
