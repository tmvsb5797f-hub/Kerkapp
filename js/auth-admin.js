// Google Account-login, rolbeheer (Beheerder / Beamerteam) en Beheerder-dashboard
// voor Liturgie Assistent Pro.
// Publieke modi (?meelees=... en ?obs=...) blijven 100% open zonder account.
(function (global) {
    'use strict';

    const USERS_DOC_ID = 'sys_app_users';
    const BIBLIOTHEEK_LOG_DOC_ID = 'sys_bibliotheek_log';
    const DEVICE_ID_STORAGE_KEY = 'kerkapp_device_uid';
    const AUTH_CACHE_KEY = 'kerkapp_auth_cache';
    const WEB3FORMS_ACCESS_KEY = 'da56e2ee-c688-47b5-81fd-dbdb65d92201';
    let _auth = null;

    function bewaarAuthCache(profiel) {
        try {
            if (profiel && profiel.status === 'approved') {
                localStorage.setItem(AUTH_CACHE_KEY, JSON.stringify({ ...profiel, cachedAt: Date.now() }));
            } else {
                localStorage.removeItem(AUTH_CACHE_KEY);
            }
        } catch (e) {}
    }

    function leesAuthCache() {
        try {
            const raw = localStorage.getItem(AUTH_CACHE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return (parsed && parsed.status === 'approved') ? parsed : null;
        } catch (e) {
            return null;
        }
    }
    let _db = null;
    let _usersUnsub = null;
    let _deviceWatchUnsub = null;
    let _usersMap = {};
    let _trustedDevicesMap = {};
    let _actiefProfiel = null;
    let _actieveAdminTab = 'team';
    let _laatsteLoginTouchUid = null;
    let _laatsteDeviceTouchId = null;
    let _googleLoginBezig = false;
    let _actieveUsersListenerUid = null;
    let _initResolve = null;
    let _adminLeafletMap = null;
    let _adminLogboekCache = null; // { entries: [], fetchedAt: number }
    let _adminLogboekFilter = 'alle'; // 'alle' | 'bewerkt' | 'verwijderd'
    let _adminStatsCache = null;   // { fetchedAt: number, rendered: boolean }
    let _adminStatsBezig = false;
    const ADMIN_CACHE_TTL_MS = 60 * 1000;
    let _eersteAdminSnapshotGehad = false;
    const _gezienePendingUids = new Set();
    const _weggeklikteBannerUids = new Set();

    function isTypendInElement(containerId) {
        const active = document.activeElement;
        if (!active) return false;
        const tag = (active.tagName || '').toUpperCase();
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return false;
        const box = document.getElementById(containerId);
        return Boolean(box && box.contains(active));
    }

    function stuurNieuweAanvraagEmail(profiel) {
        if (!profiel || typeof fetch !== 'function') return;
        const dev = detecteerApparaatInfo();
        const appUrl = (global.location && global.location.origin)
            ? (global.location.origin + (global.location.pathname || '/'))
            : 'https://tmvsb5797f-hub.github.io/Kerkapp/';
        fetch('https://api.web3forms.com/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({
                access_key: WEB3FORMS_ACCESS_KEY,
                subject: `🔔 Nieuwe toegangsaanvraag — ${profiel.displayName || profiel.email || 'Nieuwe gebruiker'} (Liturgie Assistent)`,
                from_name: 'Liturgie Assistent',
                message: [
                    'Er heeft iemand ingelogd met Google en wacht op goedkeuring:',
                    '',
                    `Naam: ${profiel.displayName || 'Onbekend'}`,
                    `E-mail: ${profiel.email || 'Onbekend'}`,
                    `Tijdstip: ${formatDatumTijd(profiel.createdAt || Date.now())}`,
                    `Apparaat: ${dev.platform} (${dev.browser})`,
                    '',
                    'Open de app en ga naar 👑 Beheer → 👥 Team om goed te keuren:',
                    appUrl
                ].join('\n')
            })
        }).catch(() => {});
    }

    function toonBrowserNotificatieVoorAanvraag(wachtendeGebruiker) {
        if (!wachtendeGebruiker || typeof global.Notification === 'undefined') return;
        if (global.Notification.permission !== 'granted') return;
        try {
            const n = new global.Notification('🔔 Nieuwe toegangsaanvraag — Liturgie Assistent', {
                body: `${wachtendeGebruiker.displayName || 'Nieuwe gebruiker'} (${wachtendeGebruiker.email || ''}) wacht op goedkeuring.`,
                tag: 'kerkapp-pending-' + (wachtendeGebruiker.uid || 'new')
            });
            n.onclick = () => {
                try { global.focus(); } catch (e) {}
                openAdminDashboard('team');
                n.close();
            };
        } catch (e) {}
    }

    async function vraagBrowserMeldingenAan() {
        if (typeof global.Notification === 'undefined') {
            if (typeof global.toonToast === 'function') {
                global.toonToast('Je browser ondersteunt geen systeemmeldingen; je ontvangt wel altijd e-mail + in-app meldingen.', 'info');
            }
            return;
        }
        try {
            const perm = await global.Notification.requestPermission();
            if (perm === 'granted') {
                if (typeof global.toonToast === 'function') {
                    global.toonToast('🔔 Browsermeldingen staan aan! Je krijgt nu direct een melding bij nieuwe aanvragen.', 'success');
                }
            } else {
                if (typeof global.toonToast === 'function') {
                    global.toonToast('Browsermeldingen zijn niet toegestaan. E-mail en in-app meldingen werken wel gewoon.', 'info');
                }
            }
            renderAdminTeamTab();
        } catch (e) {}
    }

    function sluitAdminPendingBanner() {
        Object.values(_usersMap || {}).forEach(u => {
            if (u && u.status === 'pending' && u.uid) _weggeklikteBannerUids.add(u.uid);
        });
        const banner = document.getElementById('adminPendingAlertBanner');
        if (banner) {
            banner.classList.add('hidden');
            banner.classList.remove('flex');
        }
    }

    function werkAdminPendingMeldingenBij(usersObj) {
        const banner = document.getElementById('adminPendingAlertBanner');
        if (!isHuidigeGebruikerAdmin()) {
            if (banner) {
                banner.classList.add('hidden');
                banner.classList.remove('flex');
            }
            return;
        }

        const wachtend = Object.values(usersObj || {})
            .filter(u => u && u.status === 'pending')
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

        const nieuweAanvragen = [];
        wachtend.forEach(u => {
            if (u.uid && !_gezienePendingUids.has(u.uid)) {
                _gezienePendingUids.add(u.uid);
                if (_eersteAdminSnapshotGehad) {
                    nieuweAanvragen.push(u);
                    _weggeklikteBannerUids.delete(u.uid);
                }
            }
        });
        _eersteAdminSnapshotGehad = true;

        if (nieuweAanvragen.length > 0) {
            const eersteNieuwe = nieuweAanvragen[0];
            if (typeof global.toonToast === 'function') {
                global.toonToast(`🔔 Nieuwe toegangsaanvraag van ${eersteNieuwe.displayName || eersteNieuwe.email || 'nieuwe gebruiker'}!`, 'info');
            }
            toonBrowserNotificatieVoorAanvraag(eersteNieuwe);
        }

        if (!banner) return;
        const zichtbare = wachtend.filter(u => !_weggeklikteBannerUids.has(u.uid));
        if (zichtbare.length === 0) {
            banner.classList.add('hidden');
            banner.classList.remove('flex');
            return;
        }

        const top = zichtbare[0];
        const titelEl = document.getElementById('adminPendingBannerTitel');
        const subEl = document.getElementById('adminPendingBannerSub');
        const approveBtn = document.getElementById('adminPendingBannerApproveBtn');
        if (titelEl) {
            titelEl.textContent = zichtbare.length === 1
                ? `🔔 ${top.displayName || 'Nieuwe gebruiker'} wil toegang`
                : `🔔 ${zichtbare.length} nieuwe toegangsaanvragen`;
        }
        if (subEl) {
            subEl.textContent = zichtbare.length === 1
                ? (top.email || 'Wacht op goedkeuring')
                : `O.a. ${top.displayName || top.email || 'gebruiker'} — klik om goed te keuren`;
        }
        if (approveBtn) {
            if (zichtbare.length === 1 && top.uid) {
                approveBtn.classList.remove('hidden');
                approveBtn.onclick = () => {
                    wijzigGebruikerStatusOfRol(top.uid, { status: 'approved', role: 'beamer' }, `✓ ${top.displayName || 'Teamlid'} goedgekeurd!`);
                };
            } else {
                approveBtn.classList.add('hidden');
            }
        }
        banner.classList.remove('hidden');
        banner.classList.add('flex');
    }

    function markeerAuthGereed() {
        if (typeof _initResolve === 'function') {
            const fn = _initResolve;
            _initResolve = null;
            fn(true);
        }
    }
    let _leafletLaadPromise = null;

    function detecteerApparaatInfo() {
        const ua = (global.navigator && global.navigator.userAgent) || '';
        const platform = /iPad/i.test(ua) ? 'iPad'
            : (/iPhone/i.test(ua) ? 'iPhone'
            : (/Android/i.test(ua) ? 'Android'
            : (/Macintosh|Mac OS/i.test(ua) ? 'Mac'
            : (/Windows/i.test(ua) ? 'Windows'
            : (/Linux/i.test(ua) ? 'Linux' : 'Apparaat')))));
        const browser = /Edg\//i.test(ua) ? 'Edge'
            : (/CriOS|Chrome\//i.test(ua) ? 'Chrome'
            : (/FxiOS|Firefox\//i.test(ua) ? 'Firefox'
            : (/Safari\//i.test(ua) ? 'Safari' : 'Browser')));
        return { platform, browser };
    }

    async function haalGlobaleLocatieOp() {
        try {
            const cached = sessionStorage.getItem('kerkapp_geo_sessie');
            if (cached) {
                const parsed = JSON.parse(cached);
                if (parsed && typeof parsed.lat === 'number' && typeof parsed.lng === 'number') return parsed;
            }
        } catch (e) {}

        const providers = [
            async () => {
                const r = await fetch('https://get.geojs.io/v1/ip/geo.json', { cache: 'no-store' });
                if (!r.ok) return null;
                const d = await r.json();
                const lat = parseFloat(d && d.latitude);
                const lng = parseFloat(d && d.longitude);
                if (!d || isNaN(lat) || isNaN(lng)) return null;
                return {
                    city: d.city || '',
                    region: d.region || '',
                    country: d.country || '',
                    countryCode: d.country_code || '',
                    lat: Number(lat.toFixed(3)),
                    lng: Number(lng.toFixed(3))
                };
            },
            async () => {
                const r = await fetch('https://ipwho.is/', { cache: 'no-store' });
                if (!r.ok) return null;
                const d = await r.json();
                if (!d || d.success === false || typeof d.latitude !== 'number' || typeof d.longitude !== 'number') return null;
                return {
                    city: d.city || '',
                    region: d.region || '',
                    country: d.country || '',
                    countryCode: d.country_code || '',
                    lat: Number(d.latitude.toFixed(3)),
                    lng: Number(d.longitude.toFixed(3))
                };
            }
        ];

        for (let i = 0; i < providers.length; i++) {
            try {
                const geo = await providers[i]();
                if (geo) {
                    try { sessionStorage.setItem('kerkapp_geo_sessie', JSON.stringify(geo)); } catch (e) {}
                    return geo;
                }
            } catch (e) {}
        }
        return null;
    }

    function veiligeFotoUrl(url) {
        const s = String(url || '').trim();
        return /^https:\/\//i.test(s) ? s : '';
    }

    function werkGebruikerLocatieOpAchtergrondBij(uid) {
        if (!_db || !uid) return;
        const deviceInfo = detecteerApparaatInfo();
        haalGlobaleLocatieOp().then((geo) => {
            if (_usersMap && !_usersMap[uid]) return;
            const patch = { lastDevice: deviceInfo };
            if (geo) patch.lastLocation = { ...geo, updatedAt: Date.now() };
            getUsersDocRef().set({
                users: { [uid]: patch }
            }, { merge: true }).catch(() => {});
        }).catch(() => {});
    }

    function werkApparaatLocatieOpAchtergrondBij(deviceId) {
        if (!_db || !deviceId) return;
        const deviceInfo = detecteerApparaatInfo();
        haalGlobaleLocatieOp().then((geo) => {
            if (!_trustedDevicesMap[deviceId] || _trustedDevicesMap[deviceId].actief === false) return;
            const patch = { lastDevice: deviceInfo };
            if (geo) patch.lastLocation = { ...geo, updatedAt: Date.now() };
            getUsersDocRef().set({
                trustedDevices: { [deviceId]: patch }
            }, { merge: true }).catch(() => {});
        }).catch(() => {});
    }

    function logMeeleesLocatieAnoniem() {
        if (!_db) return;
        try {
            if (sessionStorage.getItem('kerkapp_meelees_geo_gelogd')) return;
            sessionStorage.setItem('kerkapp_meelees_geo_gelogd', '1');
        } catch (e) {}
        haalGlobaleLocatieOp().then((geo) => {
            if (!geo || !geo.city) return;
            const key = `${geo.city}_${geo.countryCode || 'NL'}`.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 40);
            if (!key) return;
            getUsersDocRef().set({
                meeleesSteden: {
                    [key]: {
                        city: geo.city,
                        region: geo.region || '',
                        country: geo.country || '',
                        lat: geo.lat,
                        lng: geo.lng,
                        count: firebase.firestore.FieldValue.increment(1),
                        lastSeenAt: Date.now()
                    }
                }
            }, { merge: true }).catch(() => {});
        }).catch(() => {});
    }

    function laadLeafletBibliotheek() {
        if (global.L && typeof global.L.map === 'function') return Promise.resolve(global.L);
        if (_leafletLaadPromise) return _leafletLaadPromise;
        _leafletLaadPromise = new Promise((resolve) => {
            try {
                if (!document.getElementById('leafletCssCdn')) {
                    const link = document.createElement('link');
                    link.id = 'leafletCssCdn';
                    link.rel = 'stylesheet';
                    link.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.css';
                    document.head.appendChild(link);
                }
                const script = document.createElement('script');
                script.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.min.js';
                script.onload = () => resolve(global.L || null);
                script.onerror = () => resolve(null);
                document.head.appendChild(script);
            } catch (e) {
                resolve(null);
            }
        });
        return _leafletLaadPromise;
    }

    function genereerApparaatCode() {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        const rnd = (n) => {
            let out = '';
            if (global.crypto && global.crypto.getRandomValues) {
                const buf = new Uint8Array(n);
                global.crypto.getRandomValues(buf);
                for (let i = 0; i < n; i++) out += chars[buf[i] % chars.length];
            } else {
                for (let i = 0; i < n; i++) out += chars[Math.floor(Math.random() * chars.length)];
            }
            return out;
        };
        return `KERK-${rnd(4)}-${rnd(4)}`;
    }

    function leesDeviceCookie() {
        try {
            const m = String(document.cookie || '').match(/(?:^|;\s*)kerkapp_device_uid=(KERK-[A-Z0-9]{4}-[A-Z0-9]{4})(?:;|$)/i);
            return m ? m[1].toUpperCase() : '';
        } catch (e) {
            return '';
        }
    }

    function schrijfDeviceSpiegels(id, inclIndexedDB = true) {
        if (!/^KERK-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(id)) return;
        try { localStorage.setItem(DEVICE_ID_STORAGE_KEY, id); } catch (e) {}
        try {
            document.cookie = `${DEVICE_ID_STORAGE_KEY}=${id}; max-age=315360000; path=/; SameSite=Lax`;
        } catch (e) {}
        if (inclIndexedDB) {
            try {
                if (global.KerkDB && typeof global.KerkDB.setItem === 'function') {
                    global.KerkDB.setItem(DEVICE_ID_STORAGE_KEY, id).catch(() => {});
                }
            } catch (e) {}
        }
    }

    function getOfMaakApparaatId() {
        let id = '';
        let wasBestaand = true;
        try {
            id = (localStorage.getItem(DEVICE_ID_STORAGE_KEY) || '').trim().toUpperCase();
        } catch (e) {}
        if (!/^KERK-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(id)) {
            id = leesDeviceCookie();
        }
        if (!/^KERK-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(id)) {
            id = genereerApparaatCode();
            wasBestaand = false;
        }
        // Schrijf bij een vers gegenereerd ID nog NIET naar IndexedDB, zodat
        // herstelApparaatIdUitIndexedDB() eerst een eventueel eerder opgeslagen ID kan terugzetten!
        schrijfDeviceSpiegels(id, wasBestaand);
        return id;
    }

    async function herstelApparaatIdUitIndexedDB() {
        const huidig = getOfMaakApparaatId();
        try {
            if (global.KerkDB && typeof global.KerkDB.getItem === 'function') {
                const idbVal = await global.KerkDB.getItem(DEVICE_ID_STORAGE_KEY);
                const schoon = String(idbVal || '').trim().toUpperCase();
                if (/^KERK-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(schoon)) {
                    schrijfDeviceSpiegels(schoon, false);
                    const devCodeEl = document.getElementById('authGateDeviceIdCode');
                    if (devCodeEl) devCodeEl.textContent = schoon;
                    // Als IndexedDB een eerder (vertrouwd) ID terugvond, hercheck direct de vertrouwde lijst
                    if (schoon !== huidig && _auth && _auth.currentUser && _auth.currentUser.isAnonymous) {
                        startVertrouwdApparaatListener();
                    }
                    return schoon;
                }
                // IndexedDB was echt leeg: leg nu het huidige ID veilig vast in IndexedDB
                schrijfDeviceSpiegels(huidig, true);
            }
        } catch (e) {}
        return huidig;
    }

    function normaliseerApparaatId(raw) {
        return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9\-]/g, '');
    }

    function isPubliekeModus() {
        try {
            const p = new URLSearchParams(global.location.search);
            return Boolean(p.get('meelees') || p.get('obs'));
        } catch (e) {
            return false;
        }
    }

    function esc(str) {
        if (typeof global.escapeHtml === 'function') return global.escapeHtml(str);
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatDatumTijd(ts) {
        if (!ts) return '—';
        try {
            const d = new Date(ts);
            if (isNaN(d.getTime())) return '—';
            return d.toLocaleString('nl-NL', {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch (e) {
            return '—';
        }
    }

    function getUsersDocRef() {
        return _db.collection('liturgieen').doc(USERS_DOC_ID);
    }

    function telActieveAdmins(users) {
        return Object.values(users || {}).filter(u => u && u.role === 'admin' && u.status === 'approved').length;
    }

    function telWachtenden(users) {
        return Object.values(users || {}).filter(u => u && u.status === 'pending').length;
    }

    function toonGateStatus(mode, extra = {}) {
        const overlay = document.getElementById('authGateOverlay');
        if (!overlay) return;
        const loginBox = document.getElementById('authGateLoginBox');
        const waitBox = document.getElementById('authGateWaitBox');
        const revokedBox = document.getElementById('authGateRevokedBox');
        const loadingBox = document.getElementById('authGateLoadingBox');
        const errBox = document.getElementById('authGateError');

        if (mode === 'hidden') {
            overlay.classList.add('hidden');
            overlay.classList.remove('flex');
            return;
        }

        overlay.classList.remove('hidden');
        overlay.classList.add('flex');

        [loginBox, waitBox, revokedBox, loadingBox].forEach(el => {
            if (el) el.classList.add('hidden');
        });

        if (mode === 'loading' && loadingBox) loadingBox.classList.remove('hidden');
        if (mode === 'login' && loginBox) {
            loginBox.classList.remove('hidden');
            const devCodeEl = document.getElementById('authGateDeviceIdCode');
            if (devCodeEl) devCodeEl.textContent = getOfMaakApparaatId();
        }
        if (mode === 'pending' && waitBox) {
            waitBox.classList.remove('hidden');
            const nameEl = document.getElementById('authWaitUserName');
            const emailEl = document.getElementById('authWaitUserEmail');
            const avatarEl = document.getElementById('authWaitUserAvatar');
            if (nameEl) nameEl.textContent = extra.displayName || 'Nieuwe gebruiker';
            if (emailEl) emailEl.textContent = extra.email || '';
            if (avatarEl && extra.photoURL) {
                avatarEl.src = extra.photoURL;
                avatarEl.classList.remove('hidden');
            }
        }
        if (mode === 'revoked' && revokedBox) {
            revokedBox.classList.remove('hidden');
            const emailEl = document.getElementById('authRevokedUserEmail');
            if (emailEl) emailEl.textContent = extra.email || '';
        }

        if (errBox) {
            if (extra.error) {
                errBox.textContent = extra.error;
                errBox.classList.remove('hidden');
            } else {
                errBox.textContent = '';
                errBox.classList.add('hidden');
            }
        }
    }

    function werkAccountHeaderUIBij() {
        const profiel = _actiefProfiel;
        const isAdmin = Boolean(profiel && profiel.role === 'admin' && profiel.status === 'approved');
        const pendingCount = telWachtenden(_usersMap);

        // 1. Admin Dashboard knoppen (desktop + mobiel)
        ['adminDashboardBtnDesktop', 'adminDashboardBtnMobile'].forEach(id => {
            const btn = document.getElementById(id);
            if (!btn) return;
            btn.classList.toggle('hidden', !isAdmin);
            btn.classList.toggle('inline-flex', isAdmin);
        });

        ['adminPendingBadgeDesktop', 'adminPendingBadgeMobile'].forEach(id => {
            const badge = document.getElementById(id);
            if (!badge) return;
            if (isAdmin && pendingCount > 0) {
                badge.textContent = String(pendingCount);
                badge.classList.remove('hidden');
                badge.classList.add('inline-flex');
            } else {
                badge.classList.add('hidden');
                badge.classList.remove('inline-flex');
            }
        });

        // 2. Account pill (desktop + mobiel)
        const zichtbareNaam = profiel ? (getGebruikerWeergaveNaam(profiel) || profiel.displayName || profiel.email || 'Account') : '';
        const voornaam = zichtbareNaam ? zichtbareNaam.split(/\s+/)[0] : '';
        ['accountPillDesktop', 'accountPillMobile'].forEach(id => {
            const pill = document.getElementById(id);
            if (!pill) return;
            pill.classList.toggle('hidden', !profiel);
            pill.classList.toggle('inline-flex', Boolean(profiel));
        });

        const deskName = document.getElementById('accountPillNameDesktop');
        if (deskName) {
            deskName.textContent = profiel && profiel.isTrustedDevice
                ? ('🖥️ ' + (profiel.displayName || 'Kerk-pc'))
                : voornaam;
        }
        ['accountPillAvatarDesktop', 'accountPillAvatarMobile'].forEach(id => {
            const img = document.getElementById(id);
            if (!img) return;
            if (profiel && profiel.photoURL) {
                img.src = profiel.photoURL;
                img.classList.remove('hidden');
            } else {
                img.classList.add('hidden');
            }
        });
        const mobIcon = document.getElementById('accountPillFallbackMobile');
        if (mobIcon) {
            mobIcon.classList.toggle('hidden', Boolean(profiel && profiel.photoURL));
            mobIcon.textContent = profiel && profiel.isTrustedDevice ? '🖥️' : '👤';
        }

        // Synchroniseer accountnaam naar bibliotheek-logboek (gebruik ingestelde customName indien aanwezig)
        const logNaam = profiel ? (getGebruikerWeergaveNaam(profiel) || profiel.displayName || '') : '';
        if (logNaam) {
            try {
                localStorage.setItem('kerkapp_gebruiker_naam', logNaam);
            } catch (e) {}
        }
    }

    async function registreerOfUpdateGebruiker(user, huidigeUsers) {
        const users = { ...(huidigeUsers || {}) };
        const bestaand = users[user.uid];
        const nu = Date.now();
        const heeftAlAdmins = telActieveAdmins(users) > 0;

        if (!bestaand) {
            // Eerste Google-gebruiker ooit (als er nog 0 beheerders zijn) wordt automatisch Hoofdbeheerder
            const isEersteBeheerder = !heeftAlAdmins;
            const nieuwProfiel = {
                uid: user.uid,
                email: user.email || '',
                displayName: user.displayName || (user.email ? user.email.split('@')[0] : 'Gebruiker'),
                photoURL: user.photoURL || '',
                role: isEersteBeheerder ? 'admin' : 'beamer',
                status: isEersteBeheerder ? 'approved' : 'pending',
                notificatieVerstuurdOp: isEersteBeheerder ? null : nu,
                createdAt: nu,
                lastLoginAt: nu
            };
            await getUsersDocRef().set({
                bron: 'systeem_users',
                users: { [user.uid]: nieuwProfiel },
                bijgewerktOp: nu
            }, { merge: true });
            _laatsteLoginTouchUid = user.uid;
            werkGebruikerLocatieOpAchtergrondBij(user.uid);
            if (!isEersteBeheerder) {
                stuurNieuweAanvraagEmail(nieuwProfiel);
            }
            if (isEersteBeheerder && typeof global.toonToast === 'function') {
                global.toonToast('👑 Welkom! Je bent als Hoofdbeheerder ingesteld.', 'success');
            }
            return nieuwProfiel;
        }

        // Update alleen lastLoginAt / profielgegevens één keer per sessie
        if (_laatsteLoginTouchUid !== user.uid) {
            _laatsteLoginTouchUid = user.uid;
            const bijgewerkt = {
                ...bestaand,
                email: user.email || bestaand.email || '',
                displayName: user.displayName || bestaand.displayName || 'Gebruiker',
                photoURL: user.photoURL || bestaand.photoURL || '',
                lastDevice: detecteerApparaatInfo(),
                lastLoginAt: nu
            };
            getUsersDocRef().set({
                bron: 'systeem_users',
                users: { [user.uid]: bijgewerkt },
                bijgewerktOp: nu
            }, { merge: true }).catch(() => {});
            werkGebruikerLocatieOpAchtergrondBij(user.uid);
            return bijgewerkt;
        }

        return bestaand;
    }

    function startUsersListener(user, onReadyResolve) {
        if (typeof onReadyResolve === 'function' && !_initResolve) {
            _initResolve = onReadyResolve;
        }
        if (!user || !user.uid) return;
        if (_usersUnsub && _actieveUsersListenerUid === user.uid) {
            if (_actiefProfiel && _actiefProfiel.status === 'approved') {
                markeerAuthGereed();
            }
            return;
        }
        if (_usersUnsub) {
            try { _usersUnsub(); } catch (e) {}
            _usersUnsub = null;
        }
        _actieveUsersListenerUid = user.uid;

        _usersUnsub = getUsersDocRef().onSnapshot(async (snap) => {
            const data = snap.exists ? (snap.data() || {}) : {};
            const users = (data.users && typeof data.users === 'object') ? data.users : {};
            const devices = (data.trustedDevices && typeof data.trustedDevices === 'object') ? data.trustedDevices : {};
            _usersMap = users;
            _trustedDevicesMap = devices;

            try {
                const profiel = await registreerOfUpdateGebruiker(user, users);
                _usersMap[user.uid] = profiel;
                _actiefProfiel = profiel;
                global._actieveAccount = profiel;

                if (profiel.status === 'approved') {
                    bewaarAuthCache(profiel);
                    toonGateStatus('hidden');
                    werkAccountHeaderUIBij();
                    werkAdminPendingMeldingenBij(_usersMap);
                    if (typeof global.registreerBezoek === 'function') global.registreerBezoek();
                    markeerAuthGereed();
                } else if (profiel.status === 'revoked') {
                    bewaarAuthCache(null);
                    werkAccountHeaderUIBij();
                    toonGateStatus('revoked', profiel);
                } else {
                    bewaarAuthCache(null);
                    werkAccountHeaderUIBij();
                    toonGateStatus('pending', profiel);
                }

                // Als Beheerder-dashboard openstaat, ververs de actieve tab live (maar niet terwijl de gebruiker in een invoerveld typt)
                const dash = document.getElementById('adminDashboardModal');
                if (dash && !dash.classList.contains('hidden')) {
                    if (_actieveAdminTab === 'team' && !isTypendInElement('adminTabPanel_team')) renderAdminTeamTab();
                    else if (_actieveAdminTab === 'apparaten' && !isTypendInElement('adminTabPanel_apparaten')) renderAdminApparatenTab();
                }
            } catch (e) {
                console.error('Fout bij controleren accountstatus:', e);
                const gecached = leesAuthCache();
                if (gecached && gecached.uid === user.uid && gecached.status === 'approved') {
                    _actiefProfiel = gecached;
                    global._actieveAccount = gecached;
                    toonGateStatus('hidden');
                    werkAccountHeaderUIBij();
                    markeerAuthGereed();
                    return;
                }
                toonGateStatus('login', {
                    error: 'Kon accountstatus niet ophalen uit de cloud. Controleer je internetverbinding.'
                });
            }
        }, (err) => {
            console.error('Users listener fout:', err);
            const gecached = leesAuthCache();
            if (gecached && gecached.uid === user.uid && gecached.status === 'approved') {
                _actiefProfiel = gecached;
                global._actieveAccount = gecached;
                toonGateStatus('hidden');
                werkAccountHeaderUIBij();
                markeerAuthGereed();
                return;
            }
            toonGateStatus('login', {
                error: 'Geen verbinding met accountbeheer (' + (err.code || err.message) + ').'
            });
        });
    }

    function startVertrouwdApparaatListener(onReadyResolve) {
        if (_deviceWatchUnsub) {
            try { _deviceWatchUnsub(); } catch (e) {}
            _deviceWatchUnsub = null;
        }
        const mijnId = getOfMaakApparaatId();
        let opgelost = false;
        const resolveEenmalig = (val) => {
            if (!opgelost && typeof onReadyResolve === 'function') {
                opgelost = true;
                onReadyResolve(val);
            }
        };

        _deviceWatchUnsub = getUsersDocRef().onSnapshot((snap) => {
            const data = snap.exists ? (snap.data() || {}) : {};
            const devices = (data.trustedDevices && typeof data.trustedDevices === 'object') ? data.trustedDevices : {};
            _trustedDevicesMap = devices;
            const gevonden = devices[mijnId];

            if (gevonden && gevonden.actief !== false) {
                const profiel = {
                    uid: 'device:' + mijnId,
                    email: mijnId,
                    displayName: gevonden.label || 'Kerk-computer',
                    photoURL: '',
                    role: 'beamer',
                    status: 'approved',
                    isTrustedDevice: true
                };
                _actiefProfiel = profiel;
                global._actieveAccount = profiel;
                bewaarAuthCache(profiel);
                toonGateStatus('hidden');
                werkAccountHeaderUIBij();
                if (_laatsteDeviceTouchId !== mijnId) {
                    _laatsteDeviceTouchId = mijnId;
                    getUsersDocRef().set({
                        trustedDevices: {
                            [mijnId]: { ...gevonden, lastDevice: detecteerApparaatInfo(), lastSeenAt: Date.now() }
                        }
                    }, { merge: true }).catch(() => {});
                    werkApparaatLocatieOpAchtergrondBij(mijnId);
                }
                if (typeof global.registreerBezoek === 'function') global.registreerBezoek();
                markeerAuthGereed();
                resolveEenmalig(true);
            } else {
                if (_googleLoginBezig) return; // Laat lopende Google-login nooit overschrijven door anonieme check
                bewaarAuthCache(null);
                _actiefProfiel = null;
                global._actieveAccount = null;
                werkAccountHeaderUIBij();
                toonGateStatus('login');
            }
        }, () => {
            // Offline fallback: als dit apparaat eerder als vertrouwd gecached is, houd de app gewoon open
            const gecached = leesAuthCache();
            if (gecached && gecached.isTrustedDevice && gecached.uid === ('device:' + mijnId)) {
                _actiefProfiel = gecached;
                global._actieveAccount = gecached;
                toonGateStatus('hidden');
                werkAccountHeaderUIBij();
                resolveEenmalig(true);
            } else {
                toonGateStatus('login');
            }
        });
    }

    let _googlePopupTimer = null;

    function logInMetGoogleRedirect() {
        if (!_auth) return;
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        _auth.signInWithRedirect(provider).catch((err) => {
            toonGateStatus('login', { error: 'Inloggen via doorverwijzing mislukt (' + ((err && err.code) || 'onbekend') + ').' });
        });
    }

    function logInMetGoogle() {
        if (!_auth) return;
        const wasAlInApp = Boolean(_actiefProfiel && _actiefProfiel.status === 'approved');
        const btn = document.getElementById('authGoogleLoginBtn');
        const redirectBtn = document.getElementById('authGoogleRedirectBtn');
        const origHtml = btn ? btn.innerHTML : '';
        _googleLoginBezig = true;
        if (_googlePopupTimer) { clearTimeout(_googlePopupTimer); _googlePopupTimer = null; }
        if (redirectBtn) redirectBtn.classList.add('hidden');
        // Pauzeer anonieme apparaat-listener VÓÓR het openen van de popup (voorkomt race-condition)
        if (_deviceWatchUnsub) { try { _deviceWatchUnsub(); } catch (e) {} _deviceWatchUnsub = null; }
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<span>⏳</span><span>Google-venster openen...</span>';
        }
        if (!wasAlInApp) toonGateStatus('login', { error: '' });

        // Veiligheids-timeout: als een browser (bijv. in-app webview of geblokkeerde popup/passkey) de popup
        // stilzwijgend blokkeert, herstel de knop na 8s en toon de directe redirect-optie.
        _googlePopupTimer = setTimeout(() => {
            if (!_googleLoginBezig) return;
            _googleLoginBezig = false;
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
            if (redirectBtn) redirectBtn.classList.remove('hidden');
            if (!wasAlInApp) {
                toonGateStatus('login', { error: 'Het Google-venster opende niet automatisch. Probeer opnieuw of log in op deze pagina.' });
                if (_auth.currentUser && _auth.currentUser.isAnonymous) {
                    startVertrouwdApparaatListener();
                }
            }
        }, 8000);

        // BELANGRIJK voor Safari/iOS: roep signInWithPopup SYNCHROON aan binnen de klik
        // (geen await ervoor!), anders blokkeert Safari de popup stilzwijgend.
        const provider = new firebase.auth.GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });

        _auth.signInWithPopup(provider)
            .then((cred) => {
                if (_googlePopupTimer) { clearTimeout(_googlePopupTimer); _googlePopupTimer = null; }
                _googleLoginBezig = false;
                if (redirectBtn) redirectBtn.classList.add('hidden');
                const u = (cred && cred.user) || (_auth.currentUser && !_auth.currentUser.isAnonymous ? _auth.currentUser : null);
                if (u) {
                    if (!wasAlInApp) toonGateStatus('loading');
                    startUsersListener(u);
                }
            })
            .catch((err) => {
                if (_googlePopupTimer) { clearTimeout(_googlePopupTimer); _googlePopupTimer = null; }
                _googleLoginBezig = false;
                if (redirectBtn) redirectBtn.classList.remove('hidden');
                // Soms verliest Safari/Chrome de popup-koppeling (COOP) terwijl de login op de achtergrond WÉL is gelukt:
                if (_auth.currentUser && !_auth.currentUser.isAnonymous) {
                    if (!wasAlInApp) toonGateStatus('loading');
                    startUsersListener(_auth.currentUser);
                    return;
                }
                console.error('Google login fout:', err);
                const code = err && err.code ? err.code : '';
                if (code === 'auth/popup-blocked' || code === 'auth/web-storage-unsupported') {
                    _auth.signInWithRedirect(provider).catch((e2) => {
                        toonGateStatus('login', { error: 'Popup geblokkeerd door browser (' + (e2.code || code) + '). Sta popups toe voor deze site.' });
                    });
                    return;
                }

                let melding = 'Inloggen met Google is mislukt (' + (code || err.message || 'onbekend') + ').';
                if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
                    melding = 'Inlogvenster gesloten. Klik nogmaals op Inloggen met Google.';
                } else if (code === 'auth/operation-not-allowed') {
                    melding = 'Google-login staat nog uit in Firebase Console (Authentication → Sign-in method → Google aanzetten).';
                } else if (code === 'auth/unauthorized-domain') {
                    melding = 'Dit domein staat nog niet bij Authorized domains in Firebase Console (' + global.location.hostname + ').';
                }
                if (wasAlInApp) {
                    if (typeof global.toonToast === 'function') global.toonToast(melding, 'info');
                } else {
                    toonGateStatus('login', { error: melding });
                    // Hervat live apparaat-check zodat een kerk-pc ook na een weggeklikte popup op afstand kan openen
                    if (_auth.currentUser && _auth.currentUser.isAnonymous) {
                        startVertrouwdApparaatListener();
                    }
                }
            })
            .finally(() => {
                _googleLoginBezig = false;
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = origHtml;
                }
            });
    }

    async function logUitAccount() {
        if (!_auth) return;
        try {
            if (_usersUnsub) {
                _usersUnsub();
                _usersUnsub = null;
            }
            _actieveUsersListenerUid = null;
            bewaarAuthCache(null);
            _actiefProfiel = null;
            global._actieveAccount = null;
            _laatsteLoginTouchUid = null;
            sluitAdminDashboard();
            await _auth.signOut();
            werkAccountHeaderUIBij();
            toonGateStatus('login');
            if (typeof global.toonToast === 'function') {
                global.toonToast('Je bent uitgelogd.', 'info');
            }
        } catch (e) {
            console.error('Uitloggen mislukt:', e);
        }
    }

    // --- BEHEERDER-DASHBOARD ---
    function isHuidigeGebruikerAdmin() {
        return Boolean(_actiefProfiel && _actiefProfiel.role === 'admin' && _actiefProfiel.status === 'approved');
    }

    function openAdminDashboard(tab = 'team') {
        if (!isHuidigeGebruikerAdmin()) {
            if (typeof global.toonToast === 'function') {
                global.toonToast('Alleen beheerders hebben toegang tot dit dashboard.', 'error');
            }
            return;
        }
        const modal = document.getElementById('adminDashboardModal');
        if (!modal) return;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
        wisselAdminTab(tab || 'team');
    }

    function sluitAdminDashboard() {
        const modal = document.getElementById('adminDashboardModal');
        if (modal) {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        }
        if (_adminLeafletMap) {
            try { _adminLeafletMap.remove(); } catch (e) {}
            _adminLeafletMap = null;
        }
        if (_adminStatsCache) {
            _adminStatsCache.rendered = false;
        }
    }

    const ADMIN_TAB_META = {
        team: { titel: '👥 Teamleden', sub: 'Keur nieuwe Google-accounts goed en beheer rollen' },
        apparaten: { titel: '🖥️ Vertrouwde kerk-apparaten', sub: 'Kerk-computers die automatisch zonder Google-inlog mogen openen' },
        logboek: { titel: '📝 Activiteiten-logboek', sub: 'Overzicht van alle toegevoegde, aangepaste en verwijderde liederen & archief-items' },
        statistieken: { titel: '📊 Overzicht & Statistieken', sub: 'Live gebruikerskaart, 7-dagen grafiek, meelezers per dienst en top liederen' },
        brein: { titel: '🧠 Zelflerend Brein', sub: 'Goedgekeurde leerregels, correctievoorstellen van het team en feedback' },
        tools: { titel: '🛠️ Zondag & Beheertools', sub: 'Live systeemcheck, team-mededeling, Tikkie-planner en cloud back-up' }
    };

    function verversActieveAdminTab() {
        if (_actieveAdminTab === 'logboek') laadAdminLogboekTab(true);
        else if (_actieveAdminTab === 'statistieken') laadAdminStatistiekenTab(true);
        else if (_actieveAdminTab === 'tools' && global.AdminTools && typeof global.AdminTools.voerStatusCheckUit === 'function') {
            global.AdminTools.voerStatusCheckUit();
        }
    }

    function wisselAdminTab(tab) {
        _actieveAdminTab = tab;
        const meta = ADMIN_TAB_META[tab] || ADMIN_TAB_META.team;
        const headerTitel = document.getElementById('adminTabHeaderTitel');
        const headerSub = document.getElementById('adminTabHeaderSub');
        const refreshBtn = document.getElementById('adminTabRefreshBtn');
        const scrollEl = document.getElementById('adminContentScroll');
        if (headerTitel) headerTitel.textContent = meta.titel;
        if (headerSub) headerSub.textContent = meta.sub;
        if (refreshBtn) refreshBtn.classList.toggle('hidden', !['logboek', 'statistieken', 'tools'].includes(tab));
        if (scrollEl) scrollEl.scrollTop = 0;

        ['team', 'apparaten', 'logboek', 'statistieken', 'brein', 'tools'].forEach(t => {
            const btn = document.getElementById('adminTabBtn_' + t);
            const panel = document.getElementById('adminTabPanel_' + t);
            const actief = t === tab;
            if (btn) btn.dataset.active = actief ? 'true' : 'false';
            if (panel) {
                panel.classList.toggle('hidden', !actief);
                panel.classList.toggle('admin-panel-fade', actief);
            }
        });

        if (tab === 'team') renderAdminTeamTab();
        else if (tab === 'apparaten') renderAdminApparatenTab();
        else if (tab === 'logboek') laadAdminLogboekTab(false);
        else if (tab === 'statistieken') laadAdminStatistiekenTab(false);
        else if (tab === 'brein' && global.LeerBrein && typeof global.LeerBrein.renderAdminBreinTab === 'function') {
            global.LeerBrein.renderAdminBreinTab();
        } else if (tab === 'tools' && global.AdminTools && typeof global.AdminTools.renderAdminToolsTab === 'function') {
            global.AdminTools.renderAdminToolsTab();
        }
    }

    async function voegVertrouwdApparaatToe(deviceIdRaw, labelRaw) {
        if (!isHuidigeGebruikerAdmin()) return;
        const id = normaliseerApparaatId(deviceIdRaw);
        const label = String(labelRaw || '').trim() || 'Kerk-computer';
        if (!/^KERK-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(id)) {
            if (typeof global.toonToast === 'function') {
                global.toonToast('Ongeldige Apparaat-ID (gebruik het formaat KERK-XXXX-XXXX).', 'warning');
            }
            return;
        }
        const entry = {
            id,
            label,
            actief: true,
            addedBy: _actiefProfiel.displayName || _actiefProfiel.email || 'Beheerder',
            addedAt: Date.now(),
            lastSeenAt: null
        };
        try {
            await getUsersDocRef().set({
                bron: 'systeem_users',
                trustedDevices: { [id]: entry },
                bijgewerktOp: Date.now()
            }, { merge: true });
            _trustedDevicesMap[id] = entry;
            renderAdminApparatenTab();
            if (typeof global.toonToast === 'function') {
                global.toonToast(`🖥️ '${label}' (${id}) vertrouwd als kerk-apparaat!`, 'success');
            }
        } catch (e) {
            if (typeof global.toonToast === 'function') {
                global.toonToast('Opslaan mislukt: ' + (e.message || e), 'error');
            }
        }
    }

    async function verwijderVertrouwdApparaat(deviceId) {
        if (!isHuidigeGebruikerAdmin() || !deviceId) return;
        const oudLabel = (_trustedDevicesMap[deviceId] && _trustedDevicesMap[deviceId].label) || deviceId;
        try {
            await getUsersDocRef().set({
                trustedDevices: { [deviceId]: firebase.firestore.FieldValue.delete() },
                bijgewerktOp: Date.now()
            }, { merge: true });
            delete _trustedDevicesMap[deviceId];
            renderAdminApparatenTab();
            if (typeof global.logBibliotheekActiviteit === 'function') {
                global.logBibliotheekActiviteit(`Apparaat: ${oudLabel} (${deviceId})`, 'verwijderd', 0, {
                    categorie: 'beheer',
                    detail: 'kerk-apparaat ingetrokken'
                });
            }
            if (typeof global.toonToast === 'function') {
                global.toonToast(`Apparaat ${deviceId} ingetrokken.`, 'info');
            }
        } catch (e) {
            if (typeof global.toonToast === 'function') {
                global.toonToast('Kon apparaat niet verwijderen: ' + (e.message || e), 'error');
            }
        }
    }

    function vertrouwHuidigApparaat() {
        const mijnId = getOfMaakApparaatId();
        const inp = document.getElementById('adminDitApparaatLabel');
        const label = (inp && inp.value.trim()) || 'Beamerlaptop Kerk';
        voegVertrouwdApparaatToe(mijnId, label);
    }

    function voegApparaatViaFormulierToe() {
        const idInp = document.getElementById('adminNieuwApparaatId');
        const lblInp = document.getElementById('adminNieuwApparaatLabel');
        const id = idInp ? idInp.value : '';
        const lbl = lblInp ? lblInp.value : '';
        voegVertrouwdApparaatToe(id, lbl).then(() => {
            if (idInp) idInp.value = '';
            if (lblInp) lblInp.value = '';
        });
    }

    function kopieerApparaatId() {
        const id = getOfMaakApparaatId();
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(id).then(() => {
                if (typeof global.toonToast === 'function') global.toonToast(`Apparaat-ID ${id} gekopieerd!`, 'success');
            }).catch(() => {});
        }
    }

    function renderAdminApparatenTab() {
        const container = document.getElementById('adminApparatenLijst');
        if (!container) return;
        const mijnId = getOfMaakApparaatId();
        const lijst = Object.values(_trustedDevicesMap || {}).filter(d => d && d.actief !== false)
            .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
        const ditApparaatIsVertrouwd = Boolean(_trustedDevicesMap[mijnId] && _trustedDevicesMap[mijnId].actief !== false);

        let html = `
            <div class="p-3.5 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-800/40 space-y-2.5">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                        <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">🖥️ Dit apparaat</div>
                        <div class="text-[11px] text-gray-500 dark:text-gray-400">Apparaat-ID: <code class="font-mono font-bold text-[#007AFF]">${esc(mijnId)}</code></div>
                    </div>
                    ${ditApparaatIsVertrouwd
                        ? `<span class="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">✓ Al vertrouwd</span>`
                        : ''
                    }
                </div>
                ${!ditApparaatIsVertrouwd ? `
                <div class="flex items-center gap-2">
                    <input id="adminDitApparaatLabel" type="text" placeholder="Naam (bijv. Beamerlaptop Bethelkerk)" class="flex-1 bg-white dark:bg-[#2C2C2E] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                    <button type="button" onclick="window.AuthAdmin.vertrouwHuidigApparaat()" class="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#007AFF] hover:bg-blue-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer shrink-0">+ Vertrouwen</button>
                </div>` : ''}
            </div>

            <div class="p-3.5 rounded-2xl bg-gray-50 dark:bg-white/5 border border-gray-200/70 dark:border-white/10 space-y-2">
                <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">➕ Kerk-computer op afstand toevoegen</div>
                <p class="text-[11px] text-gray-500 dark:text-gray-400">Vraag het Apparaat-ID onderaan het inlogscherm van de kerk-pc op en plak het hier:</p>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input id="adminNieuwApparaatId" type="text" placeholder="KERK-XXXX-XXXX" class="bg-white dark:bg-[#2C2C2E] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs font-mono uppercase outline-none focus:border-[#007AFF]"/>
                    <input id="adminNieuwApparaatLabel" type="text" placeholder="Naam (bijv. iPad Regie)" class="bg-white dark:bg-[#2C2C2E] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                </div>
                <button type="button" onclick="window.AuthAdmin.voegApparaatViaFormulierToe()" class="px-4 py-2 rounded-xl text-xs font-bold bg-[#34C759] hover:bg-green-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer">✓ Toevoegen aan vertrouwde lijst</button>
            </div>

            <div class="space-y-2 pt-1">
                <h4 class="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">✅ Vertrouwde kerk-apparaten (${lijst.length})</h4>`;

        if (lijst.length === 0) {
            html += `<p class="text-xs text-gray-400 bg-gray-50 dark:bg-white/5 rounded-xl px-3.5 py-3 border border-gray-100 dark:border-white/10">Nog geen vertrouwde kerk-apparaten ingesteld.</p>`;
        } else {
            lijst.forEach(d => {
                const isDit = d.id === mijnId;
                html += `
                <div class="p-3 rounded-2xl bg-white dark:bg-[#2C2C2E] border border-gray-200/70 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <div class="min-w-0">
                        <div class="flex items-center gap-1.5 flex-wrap">
                            <span class="text-xs font-bold text-[#1D1D1F] dark:text-white">🖥️ ${esc(d.label || 'Kerk-computer')}</span>
                            ${isDit ? '<span class="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-blue-100 text-[#007AFF]">Dit apparaat</span>' : ''}
                        </div>
                        <div class="text-[11px] text-gray-500 dark:text-gray-400 font-mono">${esc(d.id)} · door ${esc(d.addedBy || 'Beheerder')}${d.lastSeenAt ? ' · laatst: ' + esc(formatDatumTijd(d.lastSeenAt)) : ''}</div>
                    </div>
                    <button type="button" onclick="window.AuthAdmin.verwijderVertrouwdApparaat('${esc(d.id)}')" class="px-2.5 py-1.5 rounded-lg text-[10px] font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 cursor-pointer shrink-0">Intrekken</button>
                </div>`;
            });
        }
        html += `</div>`;
        container.innerHTML = html;
    }

    async function wijzigGebruikerStatusOfRol(uid, updates, toastTekst) {
        if (!isHuidigeGebruikerAdmin() || !uid || !_usersMap[uid]) return;
        const huidig = _usersMap[uid];

        // Bescherming: laat nooit de allerlaatste beheerder zichzelf degraderen of intrekken
        const isZelfAdmin = huidig.role === 'admin' && huidig.status === 'approved';
        const wordtGeenAdminMeer = (updates.role && updates.role !== 'admin') || (updates.status && updates.status !== 'approved');
        if (isZelfAdmin && wordtGeenAdminMeer && telActieveAdmins(_usersMap) <= 1) {
            if (typeof global.toonToast === 'function') {
                global.toonToast('Er moet altijd minimaal één beheerder actief blijven.', 'warning');
            }
            return;
        }

        const nieuw = {
            ...huidig,
            ...updates,
            gewijzigdDoor: getGebruikerWeergaveNaam(_actiefProfiel) || _actiefProfiel.displayName || _actiefProfiel.email || 'Beheerder',
            gewijzigdOp: Date.now()
        };

        try {
            await getUsersDocRef().set({
                bron: 'systeem_users',
                users: { [uid]: nieuw },
                bijgewerktOp: Date.now()
            }, { merge: true });
            if (toastTekst && typeof global.toonToast === 'function') {
                global.toonToast(toastTekst, 'success');
            }
        } catch (e) {
            console.error('Kon gebruiker niet bijwerken:', e);
            if (typeof global.toonToast === 'function') {
                global.toonToast('Opslaan mislukt: ' + (e.message || e), 'error');
            }
        }
    }

    function getGebruikerWeergaveNaam(profiel) {
        if (!profiel) return '';
        const custom = String(profiel.customName || '').trim();
        if (custom) return custom;
        if (profiel.isTrustedDevice) return '';
        return String(profiel.displayName || '').trim();
    }

    function getAfzenderNaam() {
        return getGebruikerWeergaveNaam(_actiefProfiel);
    }

    function openNaamBewerken(uid) {
        const box = document.getElementById('adminTeamNaamBox_' + uid);
        if (!box) return;
        box.classList.toggle('hidden');
        if (!box.classList.contains('hidden')) {
            const inp = document.getElementById('adminTeamNaamInput_' + uid);
            if (inp) { inp.focus(); inp.select(); }
        }
    }

    async function zetGebruikerNaam(uid, nieuweNaamRaw) {
        if (!isHuidigeGebruikerAdmin() || !uid || !_usersMap[uid]) return;
        const customName = String(nieuweNaamRaw || '').trim().slice(0, 60);
        await wijzigGebruikerStatusOfRol(
            uid,
            { customName },
            customName ? `✏️ Naam ingesteld op "${customName}"` : 'Naam teruggezet naar Google-naam'
        );
        if (_actiefProfiel && _actiefProfiel.uid === uid) {
            _actiefProfiel = { ..._actiefProfiel, customName };
            global._actieveAccount = _actiefProfiel;
            bewaarAuthCache(_actiefProfiel);
        }
        renderAdminTeamTab();
    }

    function slaGebruikerNaamVanInput(uid) {
        const inp = document.getElementById('adminTeamNaamInput_' + uid);
        if (!inp) return;
        zetGebruikerNaam(uid, inp.value);
    }

    function renderAdminTeamTab() {
        const container = document.getElementById('adminTeamLijst');
        if (!container) return;

        const alle = Object.values(_usersMap || {}).filter(Boolean);
        const wachtend = alle.filter(u => u.status === 'pending').sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        const actief = alle.filter(u => u.status === 'approved').sort((a, b) => {
            if (a.role === 'admin' && b.role !== 'admin') return -1;
            if (b.role === 'admin' && a.role !== 'admin') return 1;
            return (a.displayName || '').localeCompare(b.displayName || '', 'nl');
        });
        const ingetrokken = alle.filter(u => u.status === 'revoked').sort((a, b) => (b.gewijzigdOp || 0) - (a.gewijzigdOp || 0));

        const tabBadge = document.getElementById('adminTabTeamBadge');
        if (tabBadge) {
            tabBadge.textContent = String(wachtend.length);
            tabBadge.classList.toggle('hidden', wachtend.length === 0);
        }

        let html = '';

        // 1. Openstaande aanvragen + Browsermeldingen knop
        const notifStatus = (typeof global.Notification !== 'undefined') ? global.Notification.permission : 'unsupported';
        const notifKnopHtml = notifStatus === 'granted'
            ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/40">🔔 Meldingen aan (e-mail + browser)</span>`
            : (notifStatus === 'unsupported'
                ? `<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-blue-50 dark:bg-blue-950/40 text-[#007AFF] border border-blue-200/60">📧 E-mail + in-app meldingen aan</span>`
                : `<button type="button" onclick="window.AuthAdmin?.vraagBrowserMeldingenAan()" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/50 text-[#007AFF] dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/50 hover:bg-blue-100 cursor-pointer active:scale-95 transition-all">🔔 Browsermeldingen aanzetten</button>`);

        html += `<div class="space-y-2">
            <div class="flex items-center justify-between gap-2 flex-wrap">
                <h4 class="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">⏳ Wachtend op goedkeuring (${wachtend.length})</h4>
                ${notifKnopHtml}
            </div>`;
        if (wachtend.length === 0) {
            html += `<p class="text-xs text-gray-400 bg-gray-50 dark:bg-white/5 rounded-xl px-3.5 py-2.5 border border-gray-100 dark:border-white/10">Geen openstaande toegangsaanvragen.</p>`;
        } else {
            wachtend.forEach(u => {
                html += `
                <div class="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/50 flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5 min-w-0">
                        ${veiligeFotoUrl(u.photoURL) ? `<img src="${esc(veiligeFotoUrl(u.photoURL))}" class="w-9 h-9 rounded-full border border-white shadow-xs shrink-0" alt=""/>` : `<div class="w-9 h-9 rounded-full bg-amber-200 text-amber-800 font-bold text-xs flex items-center justify-center shrink-0">${esc((u.displayName || '?').charAt(0).toUpperCase())}</div>`}
                        <div class="min-w-0">
                            <div class="text-xs font-bold text-[#1D1D1F] dark:text-white truncate">${esc(u.displayName || 'Onbekend')}</div>
                            <div class="text-[11px] text-gray-500 dark:text-gray-400 truncate">${esc(u.email || '')}</div>
                            <div class="text-[10px] text-amber-700/80 dark:text-amber-300/80">Aangevraagd: ${esc(formatDatumTijd(u.createdAt))}</div>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <button type="button" onclick="window.AuthAdmin.goedkeuren('${esc(u.uid)}', 'beamer')" class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-[#34C759] hover:bg-green-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer">✓ Beamerteam</button>
                        <button type="button" onclick="window.AuthAdmin.goedkeuren('${esc(u.uid)}', 'admin')" class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-[#007AFF] hover:bg-blue-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer">👑 Beheerder</button>
                        <button type="button" onclick="window.AuthAdmin.intrekken('${esc(u.uid)}')" class="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-white dark:bg-white/10 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/40 hover:bg-red-50 cursor-pointer">✕</button>
                    </div>
                </div>`;
            });
        }
        html += `</div>`;

        // 2. Actieve teamleden
        html += `<div class="space-y-2 pt-2">
            <h4 class="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">✅ Actieve teamleden (${actief.length})</h4>`;
        actief.forEach(u => {
            const isZelf = _actiefProfiel && u.uid === _actiefProfiel.uid;
            const isAdmin = u.role === 'admin';
            const weergaveNaam = (u.customName && u.customName.trim()) ? u.customName.trim() : (u.displayName || 'Onbekend');
            const heeftCustomNaam = Boolean(u.customName && u.customName.trim());
            const rolBadge = isAdmin
                ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-[#007AFF] dark:bg-blue-900/50 dark:text-blue-300">👑 Beheerder</span>`
                : `<span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">Beamerteam</span>`;
            html += `
            <div class="p-3 rounded-2xl bg-white dark:bg-[#2C2C2E] border border-gray-200/70 dark:border-white/10 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2.5">
                    <div class="flex items-center gap-2.5 min-w-0">
                        ${veiligeFotoUrl(u.photoURL) ? `<img src="${esc(veiligeFotoUrl(u.photoURL))}" class="w-8 h-8 rounded-full border border-gray-200 shrink-0" alt=""/>` : `<div class="w-8 h-8 rounded-full bg-gray-200 dark:bg-white/10 text-gray-700 dark:text-white font-bold text-xs flex items-center justify-center shrink-0">${esc(weergaveNaam.charAt(0).toUpperCase())}</div>`}
                        <div class="min-w-0">
                            <div class="flex items-center gap-1.5 flex-wrap">
                                <span class="text-xs font-bold text-[#1D1D1F] dark:text-white truncate">${esc(weergaveNaam)}${isZelf ? ' (jij)' : ''}</span>
                                ${rolBadge}
                                ${heeftCustomNaam ? `<span class="px-1.5 py-0.5 rounded-md text-[9px] font-semibold bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300" title="Aangepaste naam voor e-mail afsluiting">✉️ Mailnaam</span>` : ''}
                            </div>
                            <div class="text-[11px] text-gray-500 dark:text-gray-400 truncate">${esc(u.email || '')}${heeftCustomNaam && u.displayName && u.displayName !== weergaveNaam ? ` · Google: ${esc(u.displayName)}` : ''} · laatst: ${esc(formatDatumTijd(u.lastLoginAt))}</div>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <button type="button" onclick="window.AuthAdmin.openNaamBewerken('${esc(u.uid)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 hover:bg-purple-100 cursor-pointer" title="Stel de naam in waarmee e-mails van dit teamlid worden ondertekend">✏️ Naam</button>
                        ${isAdmin
                            ? `<button type="button" onclick="window.AuthAdmin.zetRol('${esc(u.uid)}', 'beamer')" class="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 hover:bg-gray-200 cursor-pointer" title="Omzetten naar Beamerteam">Naar Beamerteam</button>`
                            : `<button type="button" onclick="window.AuthAdmin.zetRol('${esc(u.uid)}', 'admin')" class="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-blue-50 dark:bg-blue-950/50 text-[#007AFF] dark:text-blue-300 hover:bg-blue-100 cursor-pointer" title="Maak Beheerder">Maak Beheerder</button>`
                        }
                        ${!isZelf ? `<button type="button" onclick="window.AuthAdmin.intrekken('${esc(u.uid)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 hover:bg-red-100 cursor-pointer">Intrekken</button>` : ''}
                    </div>
                </div>
                <div id="adminTeamNaamBox_${esc(u.uid)}" class="hidden pt-2 border-t border-gray-100 dark:border-white/10 flex items-center gap-2">
                    <input id="adminTeamNaamInput_${esc(u.uid)}" type="text" value="${esc(weergaveNaam)}" placeholder="Voor- of volledige naam (bijv. Sem)" onkeydown="if(event.key==='Enter'){event.preventDefault();window.AuthAdmin.slaGebruikerNaamVanInput('${esc(u.uid)}');}" class="flex-1 min-w-0 bg-[#F5F5F7] dark:bg-[#1C1C1E] dark:text-white border border-gray-200 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs outline-none focus:border-[#007AFF]"/>
                    <button type="button" onclick="window.AuthAdmin.slaGebruikerNaamVanInput('${esc(u.uid)}')" class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-[#007AFF] hover:bg-blue-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer shrink-0">Opslaan</button>
                </div>
            </div>`;
        });
        html += `</div>`;

        // 3. Ingetrokken
        if (ingetrokken.length > 0) {
            html += `<div class="space-y-2 pt-2">
                <h4 class="text-xs font-bold uppercase tracking-wider text-gray-400">🚫 Ingetrokken / afgewezen (${ingetrokken.length})</h4>`;
            ingetrokken.forEach(u => {
                html += `
                <div class="p-2.5 rounded-xl bg-gray-50 dark:bg-white/5 border border-gray-200/60 dark:border-white/10 flex items-center justify-between gap-2">
                    <div class="min-w-0">
                        <div class="text-xs font-semibold text-gray-600 dark:text-gray-300 truncate">${esc(u.displayName || 'Onbekend')}</div>
                        <div class="text-[10px] text-gray-400 truncate">${esc(u.email || '')}</div>
                    </div>
                    <button type="button" onclick="window.AuthAdmin.goedkeuren('${esc(u.uid)}', 'beamer')" class="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-white dark:bg-white/10 text-emerald-600 dark:text-emerald-400 border border-gray-200 dark:border-white/10 hover:bg-emerald-50 cursor-pointer shrink-0">Herstellen</button>
                </div>`;
            });
            html += `</div>`;
        }

        container.innerHTML = html;
    }

    function invalideerLogboekCache() {
        _adminLogboekCache = null;
    }

    function zetLogboekFilter(filter) {
        _adminLogboekFilter = filter || 'alle';
        ['alle', 'bewerkt', 'verwijderd'].forEach(f => {
            const btn = document.getElementById('adminLogFilter_' + f);
            if (!btn) return;
            const actief = f === _adminLogboekFilter;
            if (actief) {
                btn.className = f === 'verwijderd'
                    ? 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-red-600 text-white cursor-pointer'
                    : 'px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#007AFF] text-white cursor-pointer';
            } else {
                btn.className = f === 'verwijderd'
                    ? 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-[#242426] border border-gray-200 dark:border-white/10 text-red-600 dark:text-red-400 cursor-pointer'
                    : 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-[#242426] border border-gray-200 dark:border-white/10 text-gray-600 dark:text-gray-300 cursor-pointer';
            }
        });
        filterAdminLogboekLijst();
    }

    function filterAdminLogboekLijst() {
        const container = document.getElementById('adminLogboekLijst');
        if (!container) return;
        const entries = (_adminLogboekCache && Array.isArray(_adminLogboekCache.entries)) ? _adminLogboekCache.entries : [];
        const zoek = (document.getElementById('adminLogboekZoek')?.value || '').trim().toLowerCase();
        const gefilterd = entries.filter(e => {
            if (_adminLogboekFilter === 'verwijderd' && e.actie !== 'verwijderd') return false;
            if (_adminLogboekFilter === 'bewerkt' && e.actie === 'verwijderd') return false;
            if (!zoek) return true;
            return (e.titel || '').toLowerCase().includes(zoek) ||
                (e.afzender || '').toLowerCase().includes(zoek) ||
                (e.gemeente || '').toLowerCase().includes(zoek) ||
                (e.detail || '').toLowerCase().includes(zoek) ||
                (e.actie || '').toLowerCase().includes(zoek);
        });

        if (gefilterd.length === 0) {
            container.innerHTML = `<p class="text-xs text-gray-400 text-center py-6">${_adminLogboekFilter === 'verwijderd' ? 'Geen verwijderingen vastgelegd.' : 'Geen logboekregels gevonden.'}</p>`;
            return;
        }

        container.innerHTML = gefilterd.slice(0, 120).map(e => {
            const isVerw = e.actie === 'verwijderd';
            const badgeClass = isVerw
                ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                : (e.actie === 'bijgewerkt'
                    ? 'bg-blue-100 text-[#007AFF] dark:bg-blue-900/40 dark:text-blue-300'
                    : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300');
            const catIcon = e.categorie === 'archief' ? '📂' : (e.categorie === 'beheer' ? '🛡️' : '🎵');
            const telLabel = e.verzenAantal
                ? (e.categorie === 'archief' ? `(${esc(e.verzenAantal)} items)` : `(${esc(e.verzenAantal)} verzen)`)
                : '';
            return `
            <div class="p-2.5 rounded-xl ${isVerw ? 'bg-red-50/40 dark:bg-red-950/20 border-red-200/70 dark:border-red-900/40' : 'bg-white dark:bg-[#2C2C2E] border-gray-100 dark:border-white/10'} border flex flex-wrap items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold uppercase ${badgeClass}">${esc(e.actie || 'nieuw')}</span>
                        <span class="text-xs font-bold text-[#1D1D1F] dark:text-white truncate">${catIcon} ${esc(e.titel || '')}</span>
                        ${telLabel ? `<span class="text-[10px] text-gray-400">${telLabel}</span>` : ''}
                    </div>
                    <div class="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                        👤 <strong>${esc(e.afzender || 'Onbekend')}</strong>${e.detail ? ' · ' + esc(e.detail) : ''} · ⛪ ${esc(e.gemeente || '')}
                    </div>
                </div>
                <span class="text-[10px] text-gray-400 font-mono shrink-0">${esc(formatDatumTijd(e.tijdstip))}</span>
            </div>`;
        }).join('');
    }

    async function laadAdminLogboekTab(forceRefresh = false) {
        const container = document.getElementById('adminLogboekLijst');
        if (!container || !_db) return;

        // Direct uit cache tonen (0ms) zolang verser dan 60s
        if (!forceRefresh && _adminLogboekCache && (Date.now() - _adminLogboekCache.fetchedAt < ADMIN_CACHE_TTL_MS)) {
            filterAdminLogboekLijst();
            return;
        }

        if (!_adminLogboekCache) {
            container.innerHTML = '<p class="text-xs text-gray-400 text-center py-6">Logboek ophalen...</p>';
        }
        try {
            const snap = await _db.collection('liturgieen').doc(BIBLIOTHEEK_LOG_DOC_ID).get();
            const entries = (snap.exists && Array.isArray(snap.data()?.entries)) ? snap.data().entries : [];
            _adminLogboekCache = { entries, fetchedAt: Date.now() };
            filterAdminLogboekLijst();
        } catch (e) {
            if (!_adminLogboekCache) {
                container.innerHTML = '<p class="text-xs text-red-500 text-center py-6">Kon logboek niet ophalen.</p>';
            }
        }
    }

    async function laadAdminStatistiekenTab(forceRefresh = false) {
        const container = document.getElementById('adminStatsInhoud');
        if (!container || !_db) return;

        // Direct 0ms tonen als overzicht al gerenderd én verser dan 60s is
        if (!forceRefresh && _adminStatsCache && _adminStatsCache.rendered && (Date.now() - _adminStatsCache.fetchedAt < ADMIN_CACHE_TTL_MS)) {
            if (_adminLeafletMap) {
                requestAnimationFrame(() => {
                    try { _adminLeafletMap.invalidateSize(); } catch (e) {}
                });
            }
            return;
        }
        if (_adminStatsBezig && !forceRefresh) return;
        _adminStatsBezig = true;

        if (!container.innerHTML.trim() || forceRefresh) {
            container.innerHTML = '<p class="text-xs text-gray-400 text-center py-8">Statistieken &amp; kaart laden...</p>';
        }

        try {
            const [litSnap, usersSnap, bezoekenSnap] = await Promise.all([
                _db.collection('liturgieen').limit(150).get(),
                getUsersDocRef().get().catch(() => null),
                _db.collection('stats').doc('bezoeken').get().catch(() => null)
            ]);

            const usersDoc = (usersSnap && usersSnap.exists) ? (usersSnap.data() || {}) : {};
            const alleUsers = Object.values(usersDoc.users || _usersMap || {}).filter(Boolean);
            const alleDevices = Object.values(usersDoc.trustedDevices || _trustedDevicesMap || {}).filter(d => d && d.actief !== false);
            const meeleesSteden = Object.values(usersDoc.meeleesSteden || {}).filter(s => s && typeof s.lat === 'number' && typeof s.lng === 'number');

            const actiefTeam = alleUsers.filter(u => u.status === 'approved').length;
            const wachtendTeam = alleUsers.filter(u => u.status === 'pending').length;
            const liederenAantal = global.liederenDatabase
                ? Object.keys(global.liederenDatabase).filter(k => !k.startsWith('__')).length
                : 0;

            let archiefAantal = 0;
            let domineeAantal = 0;
            const archiefDocs = [];
            const perGemeente = {};
            litSnap.forEach(doc => {
                if (doc.id.startsWith('__') || doc.id.startsWith('sys_')) return;
                const d = doc.data() || {};
                if (String(d.bron || '').startsWith('systeem_')) return;
                if (d.bron === 'dominee') domineeAantal++;
                else {
                    archiefAantal++;
                    archiefDocs.push(d);
                }
                const gem = (d.gemeente || 'Onbekende gemeente').trim();
                perGemeente[gem] = (perGemeente[gem] || 0) + 1;
            });

            // Bezoeken laatste 7 dagen uit stats/bezoeken
            const bezoekenData = (bezoekenSnap && bezoekenSnap.exists) ? (bezoekenSnap.data() || {}) : {};
            const totaalBezoeken = bezoekenData.totaal || 0;
            const dagenMap = bezoekenData.dagen || {};
            const laatste7Dagen = [];
            for (let i = 6; i >= 0; i--) {
                const dt = new Date(Date.now() - i * 86400000);
                const iso = dt.toISOString().slice(0, 10);
                const label = dt.toLocaleDateString('nl-NL', { weekday: 'short' }).replace('.', '');
                laatste7Dagen.push({ iso, label, count: dagenMap[iso] || 0 });
            }
            const vandaagBezoeken = laatste7Dagen[6]?.count || 0;
            const maxDag = Math.max(1, ...laatste7Dagen.map(d => d.count));

            // Verzamel pins voor de topografische kaart + steden & apparaten telling
            const pins = [];
            const perStad = {};
            const perPlatform = {};

            alleUsers.forEach(u => {
                if (u.lastDevice && u.lastDevice.platform) {
                    perPlatform[u.lastDevice.platform] = (perPlatform[u.lastDevice.platform] || 0) + 1;
                }
                if (u.lastLocation && typeof u.lastLocation.lat === 'number' && typeof u.lastLocation.lng === 'number') {
                    const stadLabel = [u.lastLocation.city, u.lastLocation.countryCode].filter(Boolean).join(', ') || 'Onbekend';
                    perStad[stadLabel] = (perStad[stadLabel] || 0) + 1;
                    pins.push({
                        type: 'user',
                        lat: u.lastLocation.lat,
                        lng: u.lastLocation.lng,
                        titel: u.displayName || 'Teamlid',
                        sub: `${u.role === 'admin' ? '👑 Beheerder' : '🎛️ Beamerteam'} · ${stadLabel}`,
                        extra: `${u.lastDevice ? (u.lastDevice.platform + ' · ' + u.lastDevice.browser + ' · ') : ''}laatst: ${formatDatumTijd(u.lastLoginAt)}`
                    });
                }
            });

            alleDevices.forEach(d => {
                if (d.lastDevice && d.lastDevice.platform) {
                    perPlatform[d.lastDevice.platform] = (perPlatform[d.lastDevice.platform] || 0) + 1;
                }
                if (d.lastLocation && typeof d.lastLocation.lat === 'number' && typeof d.lastLocation.lng === 'number') {
                    const stadLabel = [d.lastLocation.city, d.lastLocation.countryCode].filter(Boolean).join(', ') || 'Onbekend';
                    perStad[stadLabel] = (perStad[stadLabel] || 0) + 1;
                    pins.push({
                        type: 'device',
                        lat: d.lastLocation.lat,
                        lng: d.lastLocation.lng,
                        titel: '🖥️ ' + (d.label || 'Kerk-computer'),
                        sub: `Vertrouwd apparaat · ${stadLabel}`,
                        extra: `${d.id}${d.lastSeenAt ? ' · laatst: ' + formatDatumTijd(d.lastSeenAt) : ''}`
                    });
                }
            });

            meeleesSteden.forEach(s => {
                const stadLabel = [s.city, s.country].filter(Boolean).join(', ');
                perStad[stadLabel] = (perStad[stadLabel] || 0) + (s.count || 1);
                pins.push({
                    type: 'meelees',
                    lat: s.lat,
                    lng: s.lng,
                    titel: '📱 Meelezers in ' + (s.city || 'Onbekend'),
                    sub: `${s.count || 1}× geopend via QR-code`,
                    extra: `Laatst actief: ${formatDatumTijd(s.lastSeenAt)}`
                });
            });

            const gemeenteRijen = Object.entries(perGemeente)
                .sort((a, b) => b[1] - a[1])
                .map(([gem, cnt]) => `
                    <div class="flex items-center justify-between py-1.5 border-b border-gray-100 dark:border-white/10 last:border-0 text-xs">
                        <span class="font-medium text-[#1D1D1F] dark:text-gray-200 truncate">⛪ ${esc(gem)}</span>
                        <span class="font-bold text-[#007AFF] bg-blue-50 dark:bg-blue-950/50 px-2 py-0.5 rounded-full text-[11px]">${cnt}</span>
                    </div>
                `).join('');

            const stadRijen = Object.entries(perStad)
                .sort((a, b) => b[1] - a[1])
                .slice(0, 8)
                .map(([stad, cnt]) => `
                    <div class="flex items-center justify-between py-1.5 border-b border-gray-100 dark:border-white/10 last:border-0 text-xs">
                        <span class="font-medium text-[#1D1D1F] dark:text-gray-200 truncate">📍 ${esc(stad)}</span>
                        <span class="font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded-full text-[11px]">${cnt}</span>
                    </div>
                `).join('');

            const platformBadges = Object.entries(perPlatform)
                .sort((a, b) => b[1] - a[1])
                .map(([plat, cnt]) => `<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200">${esc(plat)}: <strong>${cnt}</strong></span>`)
                .join('');

            const grafiekBalken = laatste7Dagen.map(d => {
                const pct = Math.max(8, Math.round((d.count / maxDag) * 100));
                return `
                    <div class="flex-1 flex flex-col items-center gap-1">
                        <span class="text-[10px] font-mono text-gray-500 dark:text-gray-400">${d.count}</span>
                        <div class="w-full h-16 bg-gray-100 dark:bg-white/10 rounded-lg flex items-end overflow-hidden p-0.5">
                            <div class="w-full rounded-md bg-gradient-to-t from-[#007AFF] to-sky-400 transition-all" style="height:${pct}%"></div>
                        </div>
                        <span class="text-[10px] font-semibold text-gray-500 dark:text-gray-400 capitalize">${esc(d.label)}</span>
                    </div>`;
            }).join('');

            container.innerHTML = `
                <!-- 1. Topografische Live-kaart -->
                <div class="rounded-2xl overflow-hidden border border-gray-200/80 dark:border-white/10 bg-white dark:bg-[#2C2C2E] shadow-xs">
                    <div class="px-3.5 py-2.5 border-b border-gray-100 dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">🗺️ Topografische gebruikerskaart</div>
                            <div class="text-[10px] text-gray-500 dark:text-gray-400">Globale stadslocatie van teamleden, kerk-pc's en meelezers (${pins.length} locaties)</div>
                        </div>
                        <div class="flex items-center gap-2 text-[10px] font-semibold">
                            <span class="inline-flex items-center gap-1 text-[#007AFF]"><span class="w-2 h-2 rounded-full bg-[#007AFF]"></span>Team</span>
                            <span class="inline-flex items-center gap-1 text-emerald-600"><span class="w-2 h-2 rounded-full bg-emerald-500"></span>Kerk-pc</span>
                            <span class="inline-flex items-center gap-1 text-amber-600"><span class="w-2 h-2 rounded-full bg-amber-500"></span>Meelezers</span>
                            <button type="button" onclick="window.AuthAdmin?.zoomKaartOpNederland()" class="ml-1 px-2 py-0.5 rounded-lg bg-gray-100 dark:bg-white/10 text-gray-700 dark:text-gray-200 hover:bg-gray-200 cursor-pointer">🇳🇱 NL</button>
                        </div>
                    </div>
                    <div id="adminGeoMapCanvas" class="w-full h-56 sm:h-64 bg-slate-100 dark:bg-slate-900 relative z-0"></div>
                </div>

                <!-- 2. KPI Kaarten (strak 3-koloms overzicht op desktop) -->
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mt-3">
                    <div class="p-3 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40">
                        <div class="text-[11px] font-semibold text-blue-700 dark:text-blue-300">👥 Teamleden</div>
                        <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${actiefTeam}</div>
                        <div class="text-[10px] text-gray-500 dark:text-gray-400">${wachtendTeam > 0 ? `${wachtendTeam} wachtend` : `${alleDevices.length} kerk-pc's`}</div>
                    </div>
                    <div class="p-3 rounded-2xl bg-sky-50/70 dark:bg-sky-950/30 border border-sky-100 dark:border-sky-900/40">
                        <div class="text-[11px] font-semibold text-sky-700 dark:text-sky-300">👀 Bezoeken</div>
                        <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${totaalBezoeken.toLocaleString('nl-NL')}</div>
                        <div class="text-[10px] text-gray-500 dark:text-gray-400">Vandaag: ${vandaagBezoeken}</div>
                    </div>
                    <div class="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40">
                        <div class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">🎵 Liederen</div>
                        <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${liederenAantal}</div>
                        <div class="text-[10px] text-gray-500 dark:text-gray-400">In bibliotheek</div>
                    </div>
                    <div class="p-3 rounded-2xl bg-purple-50/70 dark:bg-purple-950/30 border border-purple-100 dark:border-purple-900/40">
                        <div class="text-[11px] font-semibold text-purple-700 dark:text-purple-300">📂 Archief</div>
                        <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${archiefAantal}</div>
                        <div class="text-[10px] text-gray-500 dark:text-gray-400">Kerkdiensten</div>
                    </div>
                    <div class="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900/40">
                        <div class="text-[11px] font-semibold text-amber-700 dark:text-amber-300">📖 Dominee</div>
                        <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${domineeAantal}</div>
                        <div class="text-[10px] text-gray-500 dark:text-gray-400">Inzendingen</div>
                    </div>
                    <div class="p-3 rounded-2xl bg-teal-50/70 dark:bg-teal-950/30 border border-teal-100 dark:border-teal-900/40">
                        <div class="text-[11px] font-semibold text-teal-700 dark:text-teal-300">🖥️ Kerk-apparaten</div>
                        <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${alleDevices.length}</div>
                        <div class="text-[10px] text-gray-500 dark:text-gray-400">Vertrouwde ID's</div>
                    </div>
                </div>

                <!-- 3. 7-daagse bezoekersgrafiek -->
                <div class="mt-3 p-3.5 rounded-2xl bg-white dark:bg-[#2C2C2E] border border-gray-200/70 dark:border-white/10">
                    <div class="flex items-center justify-between mb-2">
                        <h4 class="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">📈 Bezoeken laatste 7 dagen</h4>
                        <span class="text-[10px] text-gray-400">App &amp; meelezers</span>
                    </div>
                    <div class="flex items-end gap-2">${grafiekBalken}</div>
                </div>

                <!-- 4. Steden, Apparaten & Gemeenten -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                    <div class="p-3.5 rounded-2xl bg-white dark:bg-[#2C2C2E] border border-gray-200/70 dark:border-white/10">
                        <h4 class="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">📍 Plaatsen (${Object.keys(perStad).length})</h4>
                        ${stadRijen || '<p class="text-xs text-gray-400">Nog geen locaties vastgelegd (verschijnt automatisch bij het volgende bezoek).</p>'}
                    </div>
                    <div class="p-3.5 rounded-2xl bg-white dark:bg-[#2C2C2E] border border-gray-200/70 dark:border-white/10 space-y-3">
                        <div>
                            <h4 class="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-2">⛪ Diensten per gemeente</h4>
                            ${gemeenteRijen || '<p class="text-xs text-gray-400">Nog geen diensten gevonden.</p>'}
                        </div>
                        ${platformBadges ? `<div class="pt-2 border-t border-gray-100 dark:border-white/10"><h4 class="text-xs font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-1.5">📱 Apparaten</h4><div class="flex flex-wrap gap-1.5">${platformBadges}</div></div>` : ''}
                    </div>
                </div>
                <!-- 5. Meelezers per dienst, Top gezongen liederen & Bibliotheek-overzicht -->
                <div id="adminOverzichtExtrasBox"></div>
            `;

            // Render interactieve topografische Leaflet-kaart + extra statistieken (zonder dubbele liturgieen-query!)
            _adminStatsCache = { fetchedAt: Date.now(), rendered: true };
            renderAdminKaart(pins);
            if (global.AdminTools && typeof global.AdminTools.laadOverzichtExtras === 'function') {
                global.AdminTools.laadOverzichtExtras(document.getElementById('adminOverzichtExtrasBox'), archiefDocs);
            }
        } catch (e) {
            console.error('Statistieken fout:', e);
            container.innerHTML = '<p class="text-xs text-red-500 text-center py-6">Kon statistieken niet laden.</p>';
        } finally {
            _adminStatsBezig = false;
        }
    }

    async function renderAdminKaart(pins) {
        const mapEl = document.getElementById('adminGeoMapCanvas');
        if (!mapEl) return;

        if (_adminLeafletMap) {
            try { _adminLeafletMap.remove(); } catch (e) {}
            _adminLeafletMap = null;
        }

        const L = await laadLeafletBibliotheek();
        if (!L) {
            mapEl.innerHTML = '<div class="w-full h-full flex items-center justify-center text-xs text-gray-400 p-4 text-center">Kaart niet beschikbaar (offline). Zie het plaatsenoverzicht hieronder.</div>';
            return;
        }

        const isDark = document.documentElement.classList.contains('dark');
        const map = L.map(mapEl, { zoomControl: true, attributionControl: false, preferCanvas: true }).setView([52.08, 5.12], 7);
        _adminLeafletMap = map;

        // OpenStreetMap standaard tiles (100% gratis, nooit een API-key nodig!)
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 18
        }).addTo(map);
        if (isDark) {
            const pane = map.getPane('tilePane');
            if (pane) pane.style.filter = 'invert(100%) hue-rotate(180deg) brightness(95%) contrast(90%)';
        }

        const coords = [];
        (pins || []).forEach(p => {
            const color = p.type === 'device' ? '#10B981' : (p.type === 'meelees' ? '#F59E0B' : '#007AFF');
            const radius = p.type === 'meelees' ? 9 : 8;
            const marker = L.circleMarker([p.lat, p.lng], {
                radius,
                color: '#FFFFFF',
                weight: 2,
                fillColor: color,
                fillOpacity: 0.92
            }).addTo(map);
            marker.bindPopup(
                `<div style="font-family:system-ui,-apple-system,sans-serif;min-width:150px;">
                    <div style="font-weight:700;font-size:12px;margin-bottom:2px;">${esc(p.titel)}</div>
                    <div style="font-size:11px;color:#4B5563;">${esc(p.sub)}</div>
                    <div style="font-size:10px;color:#9CA3AF;margin-top:2px;">${esc(p.extra)}</div>
                </div>`
            );
            coords.push([p.lat, p.lng]);
        });

        setTimeout(() => {
            try {
                map.invalidateSize();
                if (coords.length === 1) {
                    map.setView(coords[0], 11);
                } else if (coords.length > 1) {
                    map.fitBounds(L.latLngBounds(coords).pad(0.25), { maxZoom: 12 });
                }
            } catch (e) {}
        }, 120);
    }

    function zoomKaartOpNederland() {
        if (_adminLeafletMap) {
            try { _adminLeafletMap.setView([52.13, 5.29], 7); } catch (e) {}
        }
    }

    function openAccountMenu() {
        if (!_actiefProfiel) return;
        const modal = document.getElementById('accountMenuModal');
        if (!modal) return;
        const naamEl = document.getElementById('accountMenuNaam');
        const emailEl = document.getElementById('accountMenuEmail');
        const rolEl = document.getElementById('accountMenuRol');
        const avatarEl = document.getElementById('accountMenuAvatar');
        const adminBtn = document.getElementById('accountMenuAdminBtn');

        if (naamEl) naamEl.textContent = getGebruikerWeergaveNaam(_actiefProfiel) || _actiefProfiel.displayName || 'Gebruiker';
        if (emailEl) emailEl.textContent = _actiefProfiel.email || '';
        if (rolEl) {
            rolEl.textContent = _actiefProfiel.isTrustedDevice
                ? '🖥️ Vertrouwd kerk-apparaat (Beamerteam)'
                : (_actiefProfiel.role === 'admin' ? '👑 Beheerder' : '🎛️ Beamerteam');
        }
        const googleSwitchBtn = document.getElementById('accountMenuGoogleLoginBtn');
        const logoutBtn = document.getElementById('accountMenuLogoutBtn');
        if (googleSwitchBtn) googleSwitchBtn.classList.toggle('hidden', !_actiefProfiel.isTrustedDevice);
        if (logoutBtn) logoutBtn.classList.toggle('hidden', Boolean(_actiefProfiel.isTrustedDevice));
        if (avatarEl) {
            if (_actiefProfiel.photoURL) {
                avatarEl.src = _actiefProfiel.photoURL;
                avatarEl.classList.remove('hidden');
            } else {
                avatarEl.classList.add('hidden');
            }
        }
        if (adminBtn) {
            adminBtn.classList.toggle('hidden', !isHuidigeGebruikerAdmin());
        }
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    function sluitAccountMenu() {
        const modal = document.getElementById('accountMenuModal');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    function init(authInstance, dbInstance) {
        _auth = authInstance;
        _db = dbInstance;

        // 1. Publieke modus (?meelees=... of ?obs=...): 100% open zonder login-scherm!
        if (isPubliekeModus()) {
            toonGateStatus('hidden');
            return _auth.signInAnonymously()
                .then(() => {
                    if (typeof global.registreerBezoek === 'function') global.registreerBezoek();
                    try {
                        const p = new URLSearchParams(global.location.search);
                        if (p.get('meelees')) logMeeleesLocatieAnoniem();
                    } catch (e) {}
                    return true;
                })
                .catch((e) => {
                    console.warn('Anonieme meelees-auth overgeslagen:', e && e.code);
                    return false;
                });
        }

        // 2. Beamer-app: Google-account met permanente lokale sessie + rol-gate + offline-zekerheid
        const mijnApparaatId = getOfMaakApparaatId();
        herstelApparaatIdUitIndexedDB();
        const gecachedProfiel = leesAuthCache();
        if (gecachedProfiel) {
            // Direct openen vanuit lokale cache zodat offline op zondagochtend nooit blokkeert;
            // zodra internet terug is verifieert onSnapshot live op intrekkingen.
            _actiefProfiel = gecachedProfiel;
            global._actieveAccount = gecachedProfiel;
            toonGateStatus('hidden');
            werkAccountHeaderUIBij();
        } else {
            toonGateStatus('loading');
        }
        _auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL).catch(() => {});
        _auth.getRedirectResult().catch((err) => {
            if (err && err.code) {
                toonGateStatus('login', { error: 'Inloggen via Google mislukt (' + err.code + ').' });
            }
        });

        // Herstel-check bij terugkeer naar tabblad (als browser popup-koppeling verbrak maar sessie al binnen is)
        const controleerSessieBijFocus = () => {
            const overlay = document.getElementById('authGateOverlay');
            const gateZichtbaar = overlay && !overlay.classList.contains('hidden');
            if (!_googleLoginBezig && !gateZichtbaar) return;
            setTimeout(() => {
                if (_auth && _auth.currentUser && !_auth.currentUser.isAnonymous) {
                    _googleLoginBezig = false;
                    if (_deviceWatchUnsub) { try { _deviceWatchUnsub(); } catch (e) {} _deviceWatchUnsub = null; }
                    startUsersListener(_auth.currentUser);
                }
            }, 350);
        };
        if (typeof global.addEventListener === 'function') {
            global.addEventListener('focus', controleerSessieBijFocus);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') controleerSessieBijFocus();
            });
        }

        return new Promise((resolve) => {
            _initResolve = resolve;
            if (gecachedProfiel) markeerAuthGereed();
            _auth.onAuthStateChanged((user) => {
                if (!user) {
                    if (_usersUnsub) { try { _usersUnsub(); } catch (e) {} _usersUnsub = null; }
                    _actieveUsersListenerUid = null;
                    if (_googleLoginBezig) return;
                    // Log stil anoniem in om te controleren of dit apparaat op de vertrouwde kerk-lijst staat
                    _auth.signInAnonymously().catch(() => {
                        const c = leesAuthCache();
                        if (c && c.isTrustedDevice && c.uid === ('device:' + mijnApparaatId)) {
                            _actiefProfiel = c;
                            global._actieveAccount = c;
                            toonGateStatus('hidden');
                            werkAccountHeaderUIBij();
                            resolve(true);
                            return;
                        }
                        _actiefProfiel = null;
                        global._actieveAccount = null;
                        werkAccountHeaderUIBij();
                        toonGateStatus('login');
                    });
                    return;
                }
                if (user.isAnonymous) {
                    if (_usersUnsub) { try { _usersUnsub(); } catch (e) {} _usersUnsub = null; }
                    _actieveUsersListenerUid = null;
                    if (_googleLoginBezig) return;
                    startVertrouwdApparaatListener(resolve);
                    return;
                }
                _googleLoginBezig = false;
                if (_deviceWatchUnsub) { try { _deviceWatchUnsub(); } catch (e) {} _deviceWatchUnsub = null; }
                startUsersListener(user, resolve);
            });
        });
    }

    global.AuthAdmin = {
        init,
        isPubliekeModus,
        getApparaatId: getOfMaakApparaatId,
        kopieerApparaatId,
        logInMetGoogle,
        logInMetGoogleRedirect,
        logUitAccount,
        isAdmin: isHuidigeGebruikerAdmin,
        getActiefProfiel: () => _actiefProfiel,
        getAfzenderNaam,
        getGebruikerWeergaveNaam,
        openNaamBewerken,
        zetGebruikerNaam,
        slaGebruikerNaamVanInput,
        openAdminDashboard,
        sluitAdminDashboard,
        wisselAdminTab,
        verversActieveAdminTab,
        invalideerLogboekCache,
        zetLogboekFilter,
        filterAdminLogboekLijst,
        laadAdminLogboekTab,
        laadAdminStatistiekenTab,
        zoomKaartOpNederland,
        renderAdminApparatenTab,
        vertrouwHuidigApparaat,
        voegApparaatViaFormulierToe,
        voegVertrouwdApparaatToe,
        verwijderVertrouwdApparaat,
        openAccountMenu,
        sluitAccountMenu,
        vraagBrowserMeldingenAan,
        sluitAdminPendingBanner,
        goedkeuren: (uid, role) => wijzigGebruikerStatusOfRol(uid, { status: 'approved', role: role || 'beamer' }, '✓ Teamlid goedgekeurd!'),
        zetRol: (uid, role) => wijzigGebruikerStatusOfRol(uid, { role }, role === 'admin' ? '👑 Rol gewijzigd naar Beheerder' : 'Rol gewijzigd naar Beamerteam'),
        intrekken: (uid) => wijzigGebruikerStatusOfRol(uid, { status: 'revoked' }, 'Toegang ingetrokken.')
    };
})(window);
