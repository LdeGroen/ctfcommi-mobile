import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { maakChatApi } from 'ctf-ui/commi';

const extra = Constants.expoConfig?.extra || {};
export const API_URL = extra.apiUrl || 'https://backend.cafetheaterfestival.nl';
export const PUSHER_KEY = extra.pusherKey || '';
export const PUSHER_CLUSTER = extra.pusherCluster || 'eu';

const TOKEN_KEY = 'commi_auth_token';
let cachedToken = null;

export async function getToken() {
  if (cachedToken) return cachedToken;
  cachedToken = await SecureStore.getItemAsync(TOKEN_KEY);
  return cachedToken;
}
export async function setToken(t) { cachedToken = t; await SecureStore.setItemAsync(TOKEN_KEY, t); }
export async function clearToken() { cachedToken = null; await SecureStore.deleteItemAsync(TOKEN_KEY); }

// Wordt aangeroepen zodra de server ons token afwijst. App.js hangt hier het
// terugvallen naar het loginscherm aan; zonder dat merk je pas bij een
// herstart dat je sessie voorbij is.
let bijSessieEinde = null;
export function opSessieVerlopen(fn) { bijSessieEinde = fn; }

/**
 * Een formulier met bestanden gaat via XMLHttpRequest, niet via fetch.
 *
 * Sinds Expo SDK 58 (Commi 0.1.40) is de globale fetch die van Expo
 * (expo/fetch), en die kent een bestand als { uri, name, type } niet: hij gooit
 * "Unsupported FormDataPart implementation". Zo stuurde 0.1.40 en 0.1.41 geen
 * enkele foto of bijlage. XMLHttpRequest loopt nog via de netwerklaag van
 * React Native zelf, en die leest het bestand van de uri zoals altijd.
 */
function verstuurFormulier(url, { method = 'POST', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    Object.entries(headers).forEach(([k, v]) => xhr.setRequestHeader(k, v));
    xhr.onload = () => {
      const kop = {};
      (xhr.getAllResponseHeaders() || '').trim().split(/[\r\n]+/).forEach((regel) => {
        const i = regel.indexOf(':');
        if (i > 0) kop[regel.slice(0, i).trim().toLowerCase()] = regel.slice(i + 1).trim();
      });
      const tekst = xhr.responseText ?? '';
      resolve({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300,
        headers: { get: (n) => kop[String(n).toLowerCase()] ?? null },
        json: async () => JSON.parse(tekst),
        text: async () => tekst,
      });
    };
    xhr.onerror = () => reject(new Error('Geen verbinding met de server.'));
    xhr.ontimeout = () => reject(new Error('De server reageerde niet op tijd.'));
    xhr.send(body);
  });
}

export async function apiFetch(path, options = {}) {
  const token = await getToken();
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const isFormulier = options.body instanceof FormData;
  if (options.body && !isFormulier) headers['Content-Type'] = 'application/json';
  const res = isFormulier
    ? await verstuurFormulier(`${API_URL}${path}`, { ...options, headers })
    : await fetch(`${API_URL}${path}`, { ...options, headers });

  // Sanctum-tokens leven een maand. Verlopen of ingetrokken: opruimen en
  // meteen terug naar inloggen.
  if (res.status === 401 && token) {
    await clearToken();
    bijSessieEinde?.();
    const e = new Error('Je sessie is verlopen. Log opnieuw in.');
    e.status = 401;
    throw e;
  }

  if (res.status === 204) return null;
  const ct = res.headers.get('content-type') || '';
  const body = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const e = new Error(body?.message || `HTTP ${res.status}`);
    e.status = res.status; e.body = body; throw e;
  }
  return body;
}

// De eindpunten zelf staan in ctf-ui/commi, gedeeld met de webclient (audit
// COM-17, 23-11-2026). Een nieuw eindpunt hoort daar, niet hier. Een bestand
// gaat in React Native als { uri, name, type } in de FormData.
export const chat = maakChatApi(apiFetch, {
  bijlage: (f) => ({ uri: f.uri, name: f.name, type: f.type }),
});
