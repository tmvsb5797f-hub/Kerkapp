// Beheerder-tools voor Liturgie Assistent Pro:
// 1. Team-mededeling / pop-up met verloopdatum
// 2. Zondagochtend-statuscheck (Cloud DB, HSV API, Gemini proxy, Tikkie, komende dienst)
// 3. Meelezers per dienst (overzicht)
// 4. Bibliotheek-overzicht per bundel + Top 10 meest gezongen liederen
// 5. Tikkie-planner per datum (bijv. Eerste & Tweede Kerstdag vooruit plannen)
// 6. 1-klik JSON Back-up van liederenbibliotheek, Brein & instellingen
(function (global) {
    'use strict';

    const TOOLS_DOC_ID = 'sys_beheer_tools';
    const CACHE_KEY = 'kerkapp_admin_tools_cache';
    let _db = null;
    let _unsub = null;
    let _state = {
        mededeling: null,       // { id, titel, bericht, totDatumIso, door, op }
        geplandeTikkies: {},    // { [gemeenteSlug]: [{ id, datumIso, url, omschrijving, door, op }] }
        goedgekeurdeLiederen: [] // Lijst van liedtitels (lowercase) die door beheer als echt/geverifieerd zijn gemarkeerd
    };
    let _statusResultaten = null;
    let _statusCheckBezig = false;
    let _aiScanResultaten = null;
    let _aiScanAlleenHoog = false;

    function isTypendInToolsPanel() {
        if (typeof document === 'undefined') return false;
        const active = document.activeElement;
        if (!active) return false;
        const tag = (active.tagName || '').toUpperCase();
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return false;
        const panel = document.getElementById('adminTabPanel_tools');
        return Boolean(panel && panel.contains(active));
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

    function naarLokaleIsoDag(dt) {
        const d = dt instanceof Date ? dt : new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function isAdmin() {
        return Boolean(global.AuthAdmin && typeof global.AuthAdmin.isAdmin === 'function' && global.AuthAdmin.isAdmin());
    }

    function getGemeenteSlug() {
        return (typeof global.getActieveGemeenteSlug === 'function') ? global.getActieveGemeenteSlug() : 'bethel';
    }

    function getAfzender() {
        if (global.AuthAdmin && typeof global.AuthAdmin.getAfzenderNaam === 'function') {
            const naam = global.AuthAdmin.getAfzenderNaam();
            if (naam) return naam;
        }
        if (global._actieveAccount) {
            const naam = (global._actieveAccount.customName || global._actieveAccount.displayName || '').trim();
            if (naam) return naam;
        }
        return 'Beheerder';
    }

    function getDocRef() {
        return _db ? _db.collection('liturgieen').doc(TOOLS_DOC_ID) : null;
    }

    function laadUitCache() {
        try {
            const raw = localStorage.getItem(CACHE_KEY);
            if (!raw) return;
            const p = JSON.parse(raw);
            if (p && typeof p === 'object') {
                _state = {
                    mededeling: p.mededeling || null,
                    geplandeTikkies: (p.geplandeTikkies && typeof p.geplandeTikkies === 'object') ? p.geplandeTikkies : {},
                    goedgekeurdeLiederen: Array.isArray(p.goedgekeurdeLiederen) ? p.goedgekeurdeLiederen : []
                };
            }
        } catch (e) {}
    }

    function bewaarInCache() {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(_state));
        } catch (e) {}
    }

    async function slaOpInFirestore() {
        bewaarInCache();
        const ref = getDocRef();
        if (!ref) return;
        try {
            await ref.set({
                bron: 'systeem_tools',
                mededeling: _state.mededeling || null,
                geplandeTikkies: _state.geplandeTikkies || {},
                goedgekeurdeLiederen: Array.isArray(_state.goedgekeurdeLiederen) ? _state.goedgekeurdeLiederen : [],
                bijgewerktOp: Date.now()
            }, { merge: true });
        } catch (e) {
            console.warn('AdminTools opslaan mislukt:', e);
        }
    }

    function init(dbInstance) {
        _db = dbInstance;
        laadUitCache();
        if (!_db) return;
        if (_unsub) {
            try { _unsub(); } catch (e) {}
            _unsub = null;
        }
        try {
            _unsub = getDocRef().onSnapshot((snap) => {
                if (!snap.exists) return;
                const d = snap.data() || {};
                _state = {
                    mededeling: d.mededeling || null,
                    geplandeTikkies: (d.geplandeTikkies && typeof d.geplandeTikkies === 'object') ? d.geplandeTikkies : {},
                    goedgekeurdeLiederen: Array.isArray(d.goedgekeurdeLiederen) ? d.goedgekeurdeLiederen : []
                };
                bewaarInCache();
                const panel = document.getElementById('adminTabPanel_tools');
                if (panel && !panel.classList.contains('hidden') && !isTypendInToolsPanel()) {
                    renderAdminToolsTab();
                }
                if (typeof global.updateTikkieKnopUI === 'function') global.updateTikkieKnopUI();
                controleerTeamMededelingPopup();
            }, () => {});
        } catch (e) {}
    }

    // =====================================================================
    // 1. TEAM-MEDEDELING / POP-UP MET VERLOOPDATUM
    // =====================================================================
    function isMededelingActief(med, vandaagIsoOverride) {
        if (!med || !med.id || (!med.titel && !med.bericht)) return false;
        const vandaagIso = vandaagIsoOverride || naarLokaleIsoDag(new Date());
        if (med.totDatumIso && vandaagIso > med.totDatumIso) return false;
        return true;
    }

    function controleerTeamMededelingPopup() {
        if (typeof document === 'undefined') return;
        const isPubliek = Boolean(global.AuthAdmin && typeof global.AuthAdmin.isPubliekeModus === 'function' && global.AuthAdmin.isPubliekeModus());
        if (isPubliek) return;
        const authGate = document.getElementById('authGateOverlay');
        if (authGate && !authGate.classList.contains('hidden')) return;

        const med = _state.mededeling;
        if (!isMededelingActief(med)) return;
        try {
            if (localStorage.getItem('kerkapp_mededeling_gezien_' + med.id)) return;
        } catch (e) {}

        const modal = document.getElementById('teamMededelingModal');
        if (!modal) return;
        const titelEl = document.getElementById('teamMededelingTitel');
        const tekstEl = document.getElementById('teamMededelingTekst');
        const metaEl = document.getElementById('teamMededelingMeta');
        if (titelEl) titelEl.textContent = med.titel || 'Mededeling van beheer';
        if (tekstEl) tekstEl.textContent = med.bericht || '';
        if (metaEl) {
            const eindStr = med.totDatumIso ? ` · Zichtbaar t/m ${med.totDatumIso}` : '';
            metaEl.textContent = `Door ${med.door || 'Beheerder'}${eindStr}`;
        }
        modal.dataset.medId = med.id;
        modal.classList.remove('hidden');
        modal.classList.add('flex');
    }

    function sluitTeamMededelingPopup(onthoud = true) {
        const modal = document.getElementById('teamMededelingModal');
        if (!modal) return;
        const medId = modal.dataset.medId || (_state.mededeling && _state.mededeling.id);
        if (onthoud && medId) {
            try { localStorage.setItem('kerkapp_mededeling_gezien_' + medId, '1'); } catch (e) {}
        }
        modal.classList.add('hidden');
        modal.classList.remove('flex');
    }

    async function slaMededelingOp() {
        if (!isAdmin()) return;
        const titel = (document.getElementById('adminMedTitelInput')?.value || '').trim();
        const bericht = (document.getElementById('adminMedBerichtInput')?.value || '').trim();
        const totDatumIso = (document.getElementById('adminMedTotDatumInput')?.value || '').trim();
        if (!titel && !bericht) {
            if (typeof global.toonToast === 'function') global.toonToast('Vul een titel of bericht in.', 'warning');
            return;
        }
        _state.mededeling = {
            id: 'med_' + Date.now(),
            titel: titel || 'Mededeling voor het beamerteam',
            bericht,
            totDatumIso: /^\d{4}-\d{2}-\d{2}$/.test(totDatumIso) ? totDatumIso : '',
            door: getAfzender(),
            op: Date.now()
        };
        await slaOpInFirestore();
        renderAdminToolsTab();
        if (typeof global.toonToast === 'function') global.toonToast('📢 Team-mededeling gepubliceerd!', 'success');
    }

    async function verwijderMededeling() {
        if (!isAdmin()) return;
        _state.mededeling = null;
        await slaOpInFirestore();
        renderAdminToolsTab();
        if (typeof global.toonToast === 'function') global.toonToast('Mededeling ingetrokken.', 'info');
    }

    // =====================================================================
    // 5. TIKKIE-PLANNER PER DATUM
    // =====================================================================
    function getGeplandeTikkieVoorDatum(slug, datumStr, referentieDatum) {
        const lijst = (_state.geplandeTikkies && Array.isArray(_state.geplandeTikkies[slug]))
            ? _state.geplandeTikkies[slug]
            : [];
        if (lijst.length === 0) return null;

        let doelIso = '';
        if (typeof datumStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(datumStr.trim())) {
            doelIso = datumStr.trim();
        } else if (datumStr && global.SeizoenThema && typeof global.SeizoenThema.parseDienstDatum === 'function') {
            const parsed = global.SeizoenThema.parseDienstDatum(datumStr, referentieDatum);
            if (parsed) doelIso = naarLokaleIsoDag(parsed);
        }
        if (!doelIso) {
            doelIso = naarLokaleIsoDag(referentieDatum || new Date());
        }

        const match = lijst.find(item => item && item.datumIso === doelIso && item.url);
        if (!match) return null;
        return {
            url: match.url,
            omschrijving: match.omschrijving || 'Kerk',
            geldigTot: match.datumIso,
            gepland: true,
            geplandDatum: match.datumIso
        };
    }

    async function voegGeplandeTikkieToe() {
        if (!isAdmin()) return;
        const datumIso = (document.getElementById('adminTikkieDatumInput')?.value || '').trim();
        const url = (document.getElementById('adminTikkieUrlInput')?.value || '').trim();
        const omschrijving = (document.getElementById('adminTikkieOmsInput')?.value || '').trim() || 'Kerk';

        if (!/^\d{4}-\d{2}-\d{2}$/.test(datumIso)) {
            if (typeof global.toonToast === 'function') global.toonToast('Kies eerst een datum.', 'warning');
            return;
        }
        if (!/^https:\/\/.+/i.test(url)) {
            if (typeof global.toonToast === 'function') global.toonToast('Plak een geldige https:// Tikkie- of betaallink.', 'warning');
            return;
        }

        const slug = getGemeenteSlug();
        if (!_state.geplandeTikkies || typeof _state.geplandeTikkies !== 'object') _state.geplandeTikkies = {};
        const bestaand = Array.isArray(_state.geplandeTikkies[slug]) ? _state.geplandeTikkies[slug] : [];
        const gefilterd = bestaand.filter(t => t && t.datumIso !== datumIso);
        gefilterd.push({
            id: 'pt_' + Date.now(),
            datumIso,
            url,
            omschrijving,
            door: getAfzender(),
            op: Date.now()
        });
        gefilterd.sort((a, b) => String(a.datumIso).localeCompare(String(b.datumIso)));
        _state.geplandeTikkies[slug] = gefilterd.slice(-24);

        await slaOpInFirestore();
        const urlInp = document.getElementById('adminTikkieUrlInput');
        const omsInp = document.getElementById('adminTikkieOmsInput');
        if (urlInp) urlInp.value = '';
        if (omsInp) omsInp.value = '';
        renderAdminToolsTab();
        if (typeof global.updateTikkieKnopUI === 'function') global.updateTikkieKnopUI();
        if (typeof global.toonToast === 'function') global.toonToast(`💳 Tikkie ingepland voor ${datumIso}!`, 'success');
    }

    async function verwijderGeplandeTikkie(id) {
        if (!isAdmin()) return;
        const slug = getGemeenteSlug();
        if (!_state.geplandeTikkies || !Array.isArray(_state.geplandeTikkies[slug])) return;
        _state.geplandeTikkies[slug] = _state.geplandeTikkies[slug].filter(t => t && t.id !== id);
        await slaOpInFirestore();
        renderAdminToolsTab();
        if (typeof global.updateTikkieKnopUI === 'function') global.updateTikkieKnopUI();
    }

    // =====================================================================
    // 2. ZONDAGOCHTEND-STATUSCHECK (volledig parallel via Promise.all)
    // =====================================================================
    async function voerStatusCheckUit() {
        if (_statusCheckBezig) return;
        _statusCheckBezig = true;
        const box = document.getElementById('adminStatusCheckBox');
        if (box) {
            box.innerHTML = '<div class="text-xs text-gray-400 py-3 text-center">🩺 Systemen testen...</div>';
        }

        try {
            const dbObj = global.liederenDatabase || {};
            const schoneLiederen = Object.keys(dbObj).filter(k => !k.startsWith('__') && !k.startsWith('_'));
            const dbCheck = {
                naam: 'Cloud Liederen-DB',
                ok: schoneLiederen.length > 0,
                detail: schoneLiederen.length > 0 ? `${schoneLiederen.length} liederen geladen` : 'Geen liederen in geheugen'
            };

            const tikkie = (typeof global.getActieveWeekTikkie === 'function') ? global.getActieveWeekTikkie() : null;
            const vandaagIso = naarLokaleIsoDag(new Date());
            let tikkieOk = Boolean(tikkie && (tikkie.url || tikkie.qrData));
            let tikkieDetail = 'Geen Tikkie ingesteld';
            let tikkieWaarschuwing = false;
            if (tikkieOk) {
                if (tikkie.gepland) {
                    tikkieDetail = `Gepland (${tikkie.geplandDatum}): ${tikkie.omschrijving || 'Kerk'}`;
                } else if (tikkie.geldigTot && tikkie.geldigTot < vandaagIso) {
                    tikkieWaarschuwing = true;
                    tikkieOk = false;
                    tikkieDetail = `Verlopen sinds ${tikkie.geldigTot}`;
                } else {
                    tikkieDetail = tikkie.geldigTot ? `Geldig t/m ${tikkie.geldigTot}` : `Actief (${tikkie.omschrijving || 'Kerk'})`;
                }
            }
            const tikkieCheck = { naam: 'Collecte / Tikkie QR', ok: tikkieOk, warn: tikkieWaarschuwing || !tikkieOk, detail: tikkieDetail };

            // Draai alle netwerkchecks tegelijk (i.p.v. achter elkaar)
            const [bijbelCheck, aiCheck, dienstCheck] = await Promise.all([
                (async () => {
                    try {
                        const ctrl = new AbortController();
                        const timer = setTimeout(() => ctrl.abort(), 4000);
                        const r = await fetch('https://bolls.life/get-verse/HSV17/43/3/16/', { signal: ctrl.signal });
                        clearTimeout(timer);
                        return { naam: 'HSV Bijbel-API', ok: r.ok, detail: r.ok ? 'HSV17 online & snel' : `HTTP ${r.status}` };
                    } catch (e) {
                        return { naam: 'HSV Bijbel-API', ok: false, detail: 'Offline / time-out' };
                    }
                })(),
                (async () => {
                    try {
                        const ctrl = new AbortController();
                        const timer = setTimeout(() => ctrl.abort(), 4500);
                        const r = await fetch('https://gemini-proxy.kerkapp.workers.dev/v1beta/models', { method: 'GET', signal: ctrl.signal });
                        clearTimeout(timer);
                        if (r.ok) {
                            let aantalModellen = 0;
                            try {
                                const j = await r.json();
                                if (j && Array.isArray(j.models)) aantalModellen = j.models.length;
                            } catch (e) {}
                            return { naam: 'Gemini AI-proxy', ok: true, detail: aantalModellen > 0 ? `Online (${aantalModellen} modellen)` : 'Online & bereikbaar' };
                        }
                        return { naam: 'Gemini AI-proxy', ok: false, detail: `HTTP ${r.status}` };
                    } catch (e) {
                        return { naam: 'Gemini AI-proxy', ok: false, detail: 'Offline / geblokkeerd' };
                    }
                })(),
                (async () => {
                    let dienstOk = false;
                    let dienstDetail = 'Nog geen recente dienst gevonden';
                    if (_db) {
                        try {
                            const snap = await _db.collection('liturgieen').orderBy('opgeslagenOp', 'desc').limit(25).get();
                            let domineeOpen = 0;
                            let laatsteArchief = null;
                            snap.forEach(doc => {
                                if (doc.id.startsWith('sys_') || doc.id.startsWith('__')) return;
                                const d = doc.data() || {};
                                if (d.bron === 'dominee' && !d.ingeladen) domineeOpen++;
                                else if (!laatsteArchief && d.bron !== 'dominee' && !String(d.bron || '').startsWith('systeem_')) {
                                    laatsteArchief = d;
                                }
                            });
                            if (domineeOpen > 0 || laatsteArchief) {
                                dienstOk = true;
                                const delen = [];
                                if (domineeOpen > 0) delen.push(`${domineeOpen} dominee-inzending(en) klaar`);
                                if (laatsteArchief) delen.push(`Archief: ${laatsteArchief.datum || 'Zonder datum'}`);
                                dienstDetail = delen.join(' · ');
                            }
                        } catch (e) {}
                    }
                    return { naam: 'Komende dienst', ok: dienstOk, warn: !dienstOk, detail: dienstDetail };
                })()
            ]);

            const checks = [dbCheck, bijbelCheck, aiCheck, tikkieCheck, dienstCheck];
            _statusResultaten = { checks, tijd: new Date().toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) };
            tekenStatusCheckUI();
        } finally {
            _statusCheckBezig = false;
        }
    }

    function tekenStatusCheckUI() {
        const box = document.getElementById('adminStatusCheckBox');
        if (!box) return;
        if (!_statusResultaten) {
            box.innerHTML = '<div class="text-xs text-gray-400 py-2">Klik op "Nu testen" voor een live controle.</div>';
            return;
        }
        box.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2">` +
            _statusResultaten.checks.map(c => {
                const kleur = c.ok
                    ? 'bg-emerald-50/80 dark:bg-emerald-950/30 border-emerald-200/70 dark:border-emerald-800/40 text-emerald-800 dark:text-emerald-300'
                    : (c.warn
                        ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200/70 dark:border-amber-800/40 text-amber-800 dark:text-amber-300'
                        : 'bg-red-50/80 dark:bg-red-950/30 border-red-200/70 dark:border-red-800/40 text-red-800 dark:text-red-300');
                const stip = c.ok ? '🟢' : (c.warn ? '🟠' : '🔴');
                return `
                    <div class="p-2.5 rounded-xl border ${kleur} flex items-start gap-2">
                        <span class="text-xs leading-tight mt-0.5">${stip}</span>
                        <div class="min-w-0">
                            <div class="text-[11px] font-bold leading-tight">${esc(c.naam)}</div>
                            <div class="text-[10px] opacity-85 truncate mt-0.5">${esc(c.detail)}</div>
                        </div>
                    </div>`;
            }).join('') +
            `</div><div class="text-[10px] text-gray-400 mt-1.5 text-right">Laatste check: ${esc(_statusResultaten.tijd)}</div>`;
    }

    // =====================================================================
    // 3 & 4. OVERZICHT EXTRAS: MEELEZERS PER DIENST + BIBLIOTHEEK & TOP 10
    // =====================================================================
    function berekenBibliotheekStats(dbObj) {
        const bron = dbObj || global.liederenDatabase || {};
        const sleutels = Object.keys(bron).filter(k => !k.startsWith('__') && !k.startsWith('_'));
        const bundels = {
            'Psalmen (OB)': 0,
            'Weerklank': 0,
            'DNP Psalmen': 0,
            'Opwekking': 0,
            'Op Toonhoogte': 0,
            'Liedboek': 0,
            'Overig': 0
        };
        sleutels.forEach(k => {
            const l = k.toLowerCase();
            if (/^dnp\b/.test(l)) bundels['DNP Psalmen']++;
            else if (/^weerklank\b|^lw\s*\d|^pw\s*\d|^wk\s*\d/.test(l)) bundels['Weerklank']++;
            else if (/^psalm\b|^ps\.?\s*\d/.test(l)) bundels['Psalmen (OB)']++;
            else if (/^opwekking\b|^opw\.?\s*\d/.test(l)) bundels['Opwekking']++;
            else if (/^op toonhoogte\b|^oth\s*\d/.test(l)) bundels['Op Toonhoogte']++;
            else if (/^liedboek\b|^lb\s*\d/.test(l)) bundels['Liedboek']++;
            else bundels['Overig']++;
        });
        return { totaal: sleutels.length, bundels };
    }

    function berekenTopLiederen(archiefDocs) {
        const teller = {};
        (archiefDocs || []).forEach(d => {
            (d.items || []).forEach(it => {
                if (!it || it.type !== 'Zang' || !it.titel) return;
                let basis = (it.basisTitel || it.titel || '')
                    .replace(/\s+(?:vers(?:en)?|vs\.?|couplet(?:ten)?)\s+[\d,\s\-–—en&t/moot]+$/i, '')
                    .replace(/:\s*[\d,\s\-–—en&t/moot]+$/i, '')
                    .replace(/\s+[-–—]\s+.+$/, '')
                    .trim();
                if (!basis) return;
                basis = basis.charAt(0).toUpperCase() + basis.slice(1);
                teller[basis] = (teller[basis] || 0) + 1;
            });
        });
        return Object.entries(teller)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([titel, aantal]) => ({ titel, aantal }));
    }

    async function laadOverzichtExtras(hostContainer, voorgeladenArchiefDocs) {
        const target = hostContainer || document.getElementById('adminOverzichtExtrasBox');
        if (!target || !_db) return;
        target.innerHTML = '<div class="text-xs text-gray-400 text-center py-3">Meelezers &amp; liederen-statistieken laden...</div>';

        try {
            const heeftArchief = Array.isArray(voorgeladenArchiefDocs);
            const [meeleesSnap, litSnap] = await Promise.all([
                _db.collection('meelees').orderBy('gemaaktOp', 'desc').limit(15).get().catch(() => null),
                heeftArchief
                    ? Promise.resolve(null)
                    : _db.collection('liturgieen').orderBy('opgeslagenOp', 'desc').limit(100).get().catch(() => null)
            ]);

            const meeleesLijst = [];
            if (meeleesSnap) {
                meeleesSnap.forEach(doc => {
                    const d = doc.data() || {};
                    meeleesLijst.push({
                        id: doc.id,
                        datum: d.datum || 'Zonder datum',
                        voorganger: d.voorganger || '',
                        gemeente: d.gemeente || '',
                        bezoekers: typeof d.bezoekers === 'number' ? d.bezoekers : 0
                    });
                });
            }

            const archiefDocs = heeftArchief ? voorgeladenArchiefDocs : [];
            if (!heeftArchief && litSnap) {
                litSnap.forEach(doc => {
                    if (doc.id.startsWith('sys_') || doc.id.startsWith('__')) return;
                    const d = doc.data() || {};
                    if (d.bron === 'dominee' || String(d.bron || '').startsWith('systeem_')) return;
                    archiefDocs.push(d);
                });
            }

            const bibStats = berekenBibliotheekStats();
            const topLiederen = berekenTopLiederen(archiefDocs);
            const totaalScans = meeleesLijst.reduce((acc, m) => acc + (m.bezoekers || 0), 0);

            const meeleesRijen = meeleesLijst.slice(0, 8).map(m => `
                <div class="flex items-center justify-between gap-2 py-1.5 border-b border-gray-100 dark:border-white/10 last:border-0 text-xs">
                    <div class="min-w-0">
                        <div class="font-semibold text-[#1D1D1F] dark:text-white truncate">${esc(m.datum)}</div>
                        <div class="text-[10px] text-gray-500 dark:text-gray-400 truncate">${esc(m.voorganger || m.gemeente || 'Dienst')}</div>
                    </div>
                    <span class="px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0 ${m.bezoekers > 0 ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-200' : 'bg-gray-100 text-gray-500 dark:bg-white/10 dark:text-gray-400'}">${m.bezoekers} ${m.bezoekers === 1 ? 'meelezer' : 'meelezers'}</span>
                </div>
            `).join('');

            const bundelBadges = Object.entries(bibStats.bundels)
                .filter(([, cnt]) => cnt > 0)
                .sort((a, b) => b[1] - a[1])
                .map(([naam, cnt]) => `<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white dark:bg-[#2C2C2E] border border-gray-200/80 dark:border-white/10 text-gray-700 dark:text-gray-200">${esc(naam)}: <strong>${cnt}</strong></span>`)
                .join('');

            const topRijen = topLiederen.map((l, idx) => `
                <div class="flex items-center justify-between gap-2 py-1.5 border-b border-gray-100 dark:border-white/10 last:border-0 text-xs">
                    <span class="truncate text-[#1D1D1F] dark:text-gray-200"><strong class="text-gray-400 mr-1.5">${idx + 1}.</strong>${esc(l.titel)}</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-50 dark:bg-blue-950/50 text-[#007AFF] dark:text-blue-300 shrink-0">${l.aantal}×</span>
                </div>
            `).join('');

            target.innerHTML = `
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                    <!-- Meelezers per dienst -->
                    <div class="p-3.5 rounded-2xl bg-gray-50 dark:bg-white/5 border border-gray-200/70 dark:border-white/10">
                        <div class="flex items-center justify-between gap-2 mb-2">
                            <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">📱 Meelezers per dienst</div>
                            <span class="text-[10px] font-semibold text-amber-700 dark:text-amber-300">${totaalScans} recent</span>
                        </div>
                        ${meeleesRijen || '<p class="text-xs text-gray-400">Nog geen meelees-diensten geregistreerd.</p>'}
                    </div>

                    <!-- Top gezongen liederen -->
                    <div class="p-3.5 rounded-2xl bg-gray-50 dark:bg-white/5 border border-gray-200/70 dark:border-white/10">
                        <div class="flex items-center justify-between gap-2 mb-2">
                            <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">🎵 Top gezongen liederen</div>
                            <span class="text-[10px] text-gray-400">${archiefDocs.length} diensten</span>
                        </div>
                        ${topRijen || '<p class="text-xs text-gray-400">Nog geen archief-diensten om te tellen.</p>'}
                    </div>
                </div>

                <!-- Bibliotheek-overzicht per bundel -->
                <div class="mt-3 p-3.5 rounded-2xl bg-gray-50 dark:bg-white/5 border border-gray-200/70 dark:border-white/10">
                    <div class="flex items-center justify-between gap-2 mb-2">
                        <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">📚 Bibliotheek-overzicht</div>
                        <span class="text-[11px] font-bold text-[#007AFF]">${bibStats.totaal} liederen totaal</span>
                    </div>
                    <div class="flex flex-wrap gap-1.5">${bundelBadges || '<span class="text-xs text-gray-400">Bibliotheek nog niet geladen</span>'}</div>
                </div>
            `;
        } catch (e) {
            target.innerHTML = '<div class="text-xs text-red-500 py-2">Kon extra statistieken niet laden.</div>';
        }
    }

    // =====================================================================
    // 6. 1-KLIK JSON BACK-UP
    // =====================================================================
    function downloadBackupJson() {
        if (!isAdmin()) return;
        const dbObj = global.liederenDatabase || {};
        const schoneLiederen = {};
        Object.keys(dbObj).sort().forEach(k => {
            if (!k.startsWith('__') && !k.startsWith('_')) {
                schoneLiederen[k] = dbObj[k];
            }
        });
        const backup = {
            app: 'Liturgie Assistent Pro',
            gemaaktOp: new Date().toISOString(),
            gemeente: (typeof global.getActieveGemeente === 'function') ? global.getActieveGemeente() : 'Bethelkerk Maassluis',
            aantalLiederen: Object.keys(schoneLiederen).length,
            liederenDatabase: schoneLiederen,
            leerBrein: (global.LeerBrein && typeof global.LeerBrein.getData === 'function') ? global.LeerBrein.getData() : null,
            beheerTools: _state
        };

        const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `Kerkapp_Backup_${naarLokaleIsoDag(new Date())}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        if (typeof global.toonToast === 'function') {
            global.toonToast(`💾 Back-up gedownload (${backup.aantalLiederen} liederen + Brein)!`, 'success');
        }
    }

    // =====================================================================
    // 7. BIBLIOTHEEK AI- & KWALITEITSSCANNER (ALLEEN IN 👑 BEHEER -> 🛠️ TOOLS)
    // =====================================================================
    function bouwBronZoekUrl(titel) {
        const t = String(titel || '').trim();
        const num = (t.match(/\b(\d+)\b/) || [])[1] || '';
        if (/\bdnp\b/i.test(t)) {
            return num ? `https://www.denieuwepsalmberijming.nl/de-psalmen/psalm-${num}` : 'https://www.denieuwepsalmberijming.nl/berijmingen';
        }
        if (/op\s+toonhoogte|\both\b/i.test(t)) {
            return `https://www.liedbundelsonline.nl/nl/lied-zoeken?bundles%5B0%5D=OTH${num ? '&query=' + encodeURIComponent(num) : ''}`;
        }
        if (/weerklank|\blw\b|\bpw\b|\bwk\b/i.test(t)) {
            return `https://www.liedbundelsonline.nl/nl/lied-zoeken?bundles%5B0%5D=WK${num ? '&query=' + encodeURIComponent(num) : ''}`;
        }
        return `https://www.liedbundelsonline.nl/nl/lied-zoeken?query=${encodeURIComponent(num || t)}`;
    }

    function scanBibliotheekOpAiLiederen(dbObj, goedgekeurdOverride) {
        const bron = dbObj || global.liederenDatabase || {};
        const goedgekeurdSet = new Set(
            (Array.isArray(goedgekeurdOverride) ? goedgekeurdOverride : (_state.goedgekeurdeLiederen || []))
                .map(s => String(s || '').trim().toLowerCase())
                .filter(Boolean)
        );

        const aiUitlegRe = /\b(hier is de tekst|hieronder vind je|ik kan de volledige|helaas kan ik|als ai\b|auteursrecht|copyright|gebaseerd op mijn|volgens mijn kennis|let op:\s*deze tekst|sorry,\s*ik kan)\b/i;
        const markdownRe = /\*\*[^*\n]+\*\*|^#{1,3}\s+\S|^---{2,}$/m;
        const engelsLabelRe = /\[(?:verse|chorus|bridge|outro|intro|pre-chorus)[^\]]*\]|^\s*(?:verse|chorus|bridge|pre-chorus)\s*\d*\s*:/im;
        const aiKopjeRe = /\[(?:refrein|couplet\s*\d*|vers\s*\d*)\]|\(herhaal[^)]*\)|^\s*(?:couplet|strofe)\s+\d+\s*:/im;
        const htmlRommelRe = /&(?:nbsp|amp|quot|lt|gt);|&#\d+;|<br\s*\/?>|<\/?p>|\uFFFD/i;
        const aiClicheLijst = [
            /licht in de duisternis/i,
            /schijnt in de nacht/i,
            /eeuwige liefde en genade/i,
            /hand in hand gaan wij/i,
            /hart vol van lof/i,
            /leid ons op uw pad/i,
            /samen zingen wij uw lof/i,
            /in uw armen zijn wij veilig/i,
            /een baken van licht/i,
            /onvoorwaardelijke liefde/i
        ];

        const sleutels = Object.keys(bron).filter(k => !k.startsWith('__') && !k.startsWith('_'));
        const bevindingen = [];

        sleutels.forEach(titel => {
            if (goedgekeurdSet.has(titel.toLowerCase())) return;
            const tekst = typeof bron[titel] === 'string' ? bron[titel].trim() : '';
            if (!tekst) return;

            let score = 0;
            const redenen = [];

            if (aiUitlegRe.test(tekst)) {
                score += 65;
                redenen.push('AI-uitleg/disclaimer');
            }
            if (markdownRe.test(tekst)) {
                score += 50;
                redenen.push('Markdown (** / ##)');
            }
            if (engelsLabelRe.test(tekst)) {
                score += 50;
                redenen.push('Engels AI-label ([Verse]/[Chorus])');
            }
            if (htmlRommelRe.test(tekst)) {
                score += 35;
                redenen.push('HTML-code of kapotte tekens');
            }
            if (aiKopjeRe.test(tekst)) {
                score += 25;
                redenen.push('Afwijkend kopje ([Refrein]/Couplet:)');
            }
            if (/\bhallelujah\b/i.test(tekst)) {
                score += 30;
                redenen.push('Engelse spelling "Hallelujah"');
            }

            const clicheHits = aiClicheLijst.filter(re => re.test(tekst)).length;
            if (clicheHits >= 2) {
                score += 45;
                redenen.push(`${clicheHits}× AI-clichézin`);
            } else if (clicheHits === 1) {
                score += 20;
                redenen.push('Mogelijke AI-clichézin');
            }

            const nietLegeRegels = tekst.split(/\r?\n/).map(r => r.trim()).filter(Boolean);
            const blokken = tekst.split(/\r?\n[ \t]*\r?\n/).map(b => b.trim()).filter(Boolean);

            if (tekst.length < 40 || nietLegeRegels.length <= 2) {
                score += 30;
                redenen.push('Zeer kort / mogelijk afgekapt');
            }

            // Detecteer exact herhaalde identieke coupletblokken (3x of vaker)
            if (blokken.length >= 3) {
                const teller = {};
                blokken.forEach(b => {
                    const norm = b.toLowerCase().replace(/\s+/g, ' ');
                    if (norm.length > 30) teller[norm] = (teller[norm] || 0) + 1;
                });
                const maxHerhaling = Math.max(0, ...Object.values(teller));
                if (maxHerhaling >= 3) {
                    score += 30;
                    redenen.push(`${maxHerhaling}× identiek blok herhaald`);
                }
            }

            if (score >= 25) {
                const snippet = nietLegeRegels.slice(0, 3).join(' / ').slice(0, 150);
                bevindingen.push({
                    titel,
                    score,
                    ernst: score >= 45 ? 'hoog' : 'middel',
                    redenen,
                    snippet,
                    volledigeTekst: tekst,
                    coupletAantal: blokken.length
                });
            }
        });

        bevindingen.sort((a, b) => (b.score - a.score) || a.titel.localeCompare(b.titel, 'nl'));
        return {
            totaalGescand: sleutels.length,
            totaalGoedgekeurd: goedgekeurdSet.size,
            bevindingen
        };
    }

    function startAiBibliotheekScan() {
        _aiScanResultaten = scanBibliotheekOpAiLiederen();
        tekenAiScannerUI();
    }

    function zetAiScanFilter(alleenHoog) {
        _aiScanAlleenHoog = Boolean(alleenHoog);
        tekenAiScannerUI();
    }

    function toggleAiScanTekst(idx) {
        const el = document.getElementById('aiScanPreview_' + idx);
        if (el) el.classList.toggle('hidden');
    }

    function toggleAiScanVervangBox(idx) {
        const el = document.getElementById('aiScanVervangBox_' + idx);
        if (!el) return;
        el.classList.toggle('hidden');
        if (!el.classList.contains('hidden')) {
            document.getElementById('aiScanVervangTa_' + idx)?.focus();
        }
    }

    async function markeerLiedAlsGeverifieerd(titel) {
        if (!isAdmin() || !titel) return;
        const clean = String(titel).trim().toLowerCase();
        if (!Array.isArray(_state.goedgekeurdeLiederen)) _state.goedgekeurdeLiederen = [];
        if (!_state.goedgekeurdeLiederen.includes(clean)) {
            _state.goedgekeurdeLiederen.push(clean);
            await slaOpInFirestore();
        }
        _aiScanResultaten = scanBibliotheekOpAiLiederen();
        tekenAiScannerUI();
        if (typeof global.toonToast === 'function') {
            global.toonToast(`✓ "${titel}" als geverifieerd gemarkeerd.`, 'success');
        }
    }

    async function slaVervangenLiedUitScannerOp(idx) {
        if (!isAdmin() || !_aiScanResultaten) return;
        const zichtbaar = _aiScanAlleenHoog
            ? _aiScanResultaten.bevindingen.filter(b => b.ernst === 'hoog')
            : _aiScanResultaten.bevindingen;
        const item = zichtbaar[idx];
        const ta = document.getElementById('aiScanVervangTa_' + idx);
        if (!item || !ta) return;
        const raw = (ta.value || '').trim();
        if (!raw) {
            if (typeof global.toonToast === 'function') global.toonToast('Plak eerst de juiste liedtekst.', 'warning');
            return;
        }
        if (typeof global.controleerLiedNummerMismatch === 'function') {
            const check = global.controleerLiedNummerMismatch(raw, item.titel);
            if (check.status === 'mismatch') {
                if (typeof global.toonToast === 'function') {
                    global.toonToast(`🚨 Let op: deze tekst lijkt van lied ${check.primairGevondenNr}, niet van "${item.titel}"!`, 'error');
                }
                return;
            }
        }
        if (typeof global.slaLiedOpInCloud === 'function') {
            await global.slaLiedOpInCloud(item.titel, raw, true);
        }
        await markeerLiedAlsGeverifieerd(item.titel);
        if (typeof global.bouwZoekLijst === 'function') global.bouwZoekLijst();
        if (typeof global.toonToast === 'function') {
            global.toonToast(`✅ "${item.titel}" vervangen in de cloud-bibliotheek!`, 'success');
        }
    }

    function haalZichtbareAiScanLijst() {
        if (!_aiScanResultaten || !Array.isArray(_aiScanResultaten.bevindingen)) return [];
        return _aiScanAlleenHoog
            ? _aiScanResultaten.bevindingen.filter(b => b.ernst === 'hoog')
            : _aiScanResultaten.bevindingen;
    }

    async function markeerLiedAlsGeverifieerdOpIndex(idx) {
        const item = haalZichtbareAiScanLijst()[idx];
        if (!item) return;
        await markeerLiedAlsGeverifieerd(item.titel);
    }

    async function verwijderVerdachtLiedOpIndex(idx) {
        const item = haalZichtbareAiScanLijst()[idx];
        if (!item) return;
        await verwijderVerdachtLiedUitScanner(item.titel);
    }

    async function verwijderVerdachtLiedUitScanner(titel) {
        if (!isAdmin() || !titel) return;
        if (typeof global.vraagBevestiging === 'function') {
            const ok = await global.vraagBevestiging({
                icoon: '🗑️',
                titel: `"${titel}" definitief verwijderen?`,
                tekst: 'Dit lied wordt verwijderd uit de centrale cloud-bibliotheek (D1). Bij een volgende dienst vraagt de app dan automatisch om de echte tekst.',
                okTekst: 'Verwijderen',
                destructief: true
            });
            if (!ok) return;
        }
        let cloudOk = true;
        if (typeof global.verwijderLiedUitCloud === 'function') {
            const res = await global.verwijderLiedUitCloud(titel, 'verwijderd via AI-scanner');
            if (res === false) cloudOk = false;
        }
        _aiScanResultaten = scanBibliotheekOpAiLiederen();
        tekenAiScannerUI();
        if (typeof global.toonToast === 'function') {
            global.toonToast(
                cloudOk
                    ? `🗑️ "${titel}" verwijderd uit de cloud-bibliotheek.`
                    : `⚠️ "${titel}" lokaal verwijderd, maar de cloud kon niet worden bereikt. Probeer later nog eens.`,
                cloudOk ? 'info' : 'warning'
            );
        }
    }

    function tekenAiScannerUI() {
        const box = document.getElementById('adminAiScannerBox');
        if (!box) return;
        if (!_aiScanResultaten) {
            box.innerHTML = `<div class="text-[11px] text-gray-500 dark:text-gray-400">Klik op <strong>Scan bibliotheek</strong> om alle liederen in de cloud te controleren op oude AI-teksten, vreemde labels, HTML-rommel of afgekapte coupletten.</div>`;
            return;
        }
        const alle = _aiScanResultaten.bevindingen || [];
        const hoogAantal = alle.filter(b => b.ernst === 'hoog').length;
        const lijst = _aiScanAlleenHoog ? alle.filter(b => b.ernst === 'hoog') : alle;

        const filterBalk = `
            <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-gray-100 dark:border-white/10">
                <div class="text-[11px] text-gray-600 dark:text-gray-300">
                    <strong>${alle.length}</strong> verdacht${alle.length === 1 ? '' : 'e'} uit <strong>${_aiScanResultaten.totaalGescand}</strong> liederen
                    ${hoogAantal > 0 ? `· <span class="text-red-600 dark:text-red-400 font-bold">${hoogAantal} hoog risico</span>` : ''}
                    ${_aiScanResultaten.totaalGoedgekeurd > 0 ? `· <span class="text-emerald-600 dark:text-emerald-400">${_aiScanResultaten.totaalGoedgekeurd} geverifieerd</span>` : ''}
                </div>
                <div class="flex items-center gap-1">
                    <button type="button" onclick="window.AdminTools?.zetAiScanFilter(false)" class="px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${!_aiScanAlleenHoog ? 'bg-[#007AFF] text-white' : 'bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300'}">Alle (${alle.length})</button>
                    <button type="button" onclick="window.AdminTools?.zetAiScanFilter(true)" class="px-2 py-1 rounded-lg text-[10px] font-bold cursor-pointer ${_aiScanAlleenHoog ? 'bg-red-600 text-white' : 'bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300'}">Hoog risico (${hoogAantal})</button>
                </div>
            </div>`;

        if (lijst.length === 0) {
            box.innerHTML = filterBalk + `
                <div class="mt-2.5 p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/40 text-xs text-emerald-800 dark:text-emerald-300 font-semibold">
                    ✅ Geen verdachte liederen gevonden${_aiScanAlleenHoog ? ' met hoog risico' : ''}! De bibliotheek oogt schoon.
                </div>`;
            return;
        }

        const kaarten = lijst.slice(0, 40).map((b, idx) => {
            const isHoog = b.ernst === 'hoog';
            const badge = isHoog
                ? `<span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-300">🔴 Hoog risico</span>`
                : `<span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300">🟠 Controleer</span>`;
            const redenTags = b.redenen.map(r => `<span class="px-1.5 py-0.5 rounded-md text-[9px] font-semibold bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300">${esc(r)}</span>`).join('');
            const bronUrl = bouwBronZoekUrl(b.titel);
            return `
                <div class="p-3 rounded-xl bg-[#F5F5F7] dark:bg-[#2C2C2E] border ${isHoog ? 'border-red-200/80 dark:border-red-900/50' : 'border-gray-200/80 dark:border-white/10'} space-y-2">
                    <div class="flex flex-wrap items-start justify-between gap-2">
                        <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-1.5 flex-wrap">
                                <span class="text-xs font-bold text-[#1D1D1F] dark:text-white">${esc(b.titel)}</span>
                                ${badge}
                                <span class="text-[10px] text-gray-400">(${b.coupletAantal} ${b.coupletAantal === 1 ? 'blok' : 'blokken'})</span>
                            </div>
                            <div class="flex flex-wrap gap-1 mt-1">${redenTags}</div>
                            <div class="text-[10px] text-gray-500 dark:text-gray-400 mt-1 line-clamp-2 italic">"${esc(b.snippet)}"</div>
                        </div>
                    </div>
                    <div class="flex flex-wrap items-center gap-1.5 pt-1">
                        <button type="button" onclick="window.AdminTools?.toggleAiScanTekst(${idx})" class="px-2 py-1 rounded-lg text-[10px] font-semibold bg-white dark:bg-white/10 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-white/10 hover:bg-gray-50 cursor-pointer">👁️ Bekijk tekst</button>
                        <a href="${esc(bronUrl)}" target="_blank" rel="noopener noreferrer" class="px-2 py-1 rounded-lg text-[10px] font-semibold bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200/60 dark:border-purple-800/40 hover:bg-purple-100">🔗 Bron zoeken ↗</a>
                        <button type="button" onclick="window.AdminTools?.toggleAiScanVervangBox(${idx})" class="px-2 py-1 rounded-lg text-[10px] font-bold bg-[#007AFF] hover:bg-blue-600 text-white cursor-pointer">✏️ Vervang</button>
                        <button type="button" onclick="window.AdminTools?.markeerLiedAlsGeverifieerdOpIndex(${idx})" class="px-2 py-1 rounded-lg text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/40 hover:bg-emerald-100 cursor-pointer">✓ Klopt</button>
                        <button type="button" onclick="window.AdminTools?.verwijderVerdachtLiedOpIndex(${idx})" class="px-2 py-1 rounded-lg text-[10px] font-semibold bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 border border-red-200/70 dark:border-red-900/40 hover:bg-red-100 cursor-pointer">🗑️ Verwijder</button>
                    </div>
                    <pre id="aiScanPreview_${idx}" class="hidden p-2.5 rounded-lg bg-white dark:bg-[#1C1C1E] border border-gray-200 dark:border-white/10 text-[11px] text-gray-700 dark:text-gray-200 whitespace-pre-wrap font-sans max-h-48 overflow-y-auto">${esc(b.volledigeTekst)}</pre>
                    <div id="aiScanVervangBox_${idx}" class="hidden space-y-2 pt-1">
                        <textarea id="aiScanVervangTa_${idx}" rows="4" placeholder="Plak hier de echte tekst vanaf Liedbundels Online of DNP (wordt automatisch genormaliseerd en gecontroleerd op liednummer)..." class="w-full bg-white dark:bg-[#1C1C1E] dark:text-white border border-blue-200 dark:border-blue-800/60 rounded-xl p-2.5 text-xs outline-none focus:border-[#007AFF] resize-y"></textarea>
                        <div class="flex justify-end gap-1.5">
                            <button type="button" onclick="window.AdminTools?.toggleAiScanVervangBox(${idx})" class="px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-white dark:bg-white/10 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-white/10 cursor-pointer">Annuleren</button>
                            <button type="button" onclick="window.AdminTools?.slaVervangenLiedUitScannerOp(${idx})" class="px-3 py-1 rounded-lg text-[10px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer">💾 Opslaan &amp; verifiëren</button>
                        </div>
                    </div>
                </div>`;
        }).join('');

        const meerInfo = lijst.length > 40 ? `<div class="text-[10px] text-gray-400 text-center pt-1">Eerste 40 van ${lijst.length} getoond — werk er een paar weg en scan opnieuw.</div>` : '';
        box.innerHTML = filterBalk + `<div class="mt-2.5 space-y-2 max-h-96 overflow-y-auto pr-0.5">${kaarten}</div>` + meerInfo;
    }

    // =====================================================================
    // RENDER: TABBLAD 🛠️ TOOLS IN BEHEERDER-DASHBOARD
    // =====================================================================
    function renderAdminToolsTab() {
        const container = document.getElementById('adminToolsInhoud');
        if (!container) return;

        const med = _state.mededeling;
        const medActief = isMededelingActief(med);
        const slug = getGemeenteSlug();
        const geplandLijst = (_state.geplandeTikkies && Array.isArray(_state.geplandeTikkies[slug])) ? _state.geplandeTikkies[slug] : [];
        const bibStats = berekenBibliotheekStats();
        const vandaagIso = naarLokaleIsoDag(new Date());

        const tikkieRijen = geplandLijst.map(t => {
            const isVerlopen = t.datumIso < vandaagIso;
            return `
            <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-white dark:bg-[#2C2C2E] border border-gray-200/70 dark:border-white/10 text-xs ${isVerlopen ? 'opacity-60' : ''}">
                <div class="min-w-0">
                    <div class="font-bold text-[#1D1D1F] dark:text-white flex items-center gap-1.5">
                        <span>📅 ${esc(t.datumIso)}</span>
                        <span class="font-semibold text-emerald-700 dark:text-emerald-300 truncate">${esc(t.omschrijving || 'Kerk')}</span>
                    </div>
                    <div class="text-[10px] text-gray-400 truncate">${esc(t.url)}</div>
                </div>
                <button type="button" onclick="window.AdminTools?.verwijderGeplandeTikkie('${esc(t.id)}')" class="px-2 py-1 rounded-lg text-[10px] font-semibold text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0">✕</button>
            </div>`;
        }).join('');

        container.innerHTML = `
            <!-- 1. Zondagochtend-statuscheck -->
            <div class="p-4 rounded-2xl bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/10 shadow-2xs space-y-3">
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <div class="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-300 flex items-center justify-center text-sm shrink-0">🩺</div>
                        <div class="min-w-0">
                            <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">Zondagochtend-statuscheck</div>
                            <div class="text-[10px] text-gray-500 dark:text-gray-400">Live controle van liederen, Bijbel-API, AI, Tikkie en komende dienst</div>
                        </div>
                    </div>
                    <button type="button" onclick="window.AdminTools?.voerStatusCheckUit()" class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-[#007AFF] hover:bg-blue-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer shrink-0">🔄 Nu testen</button>
                </div>
                <div id="adminStatusCheckBox"></div>
            </div>

            <!-- 2 & 3. Mededeling + Tikkie-planner naast elkaar op desktop -->
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-3.5 mt-3.5">
                <!-- Team-mededeling / Pop-up -->
                <div class="p-4 rounded-2xl bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/10 shadow-2xs flex flex-col gap-2.5">
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <div class="w-8 h-8 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-[#007AFF] flex items-center justify-center text-sm shrink-0">📢</div>
                            <div class="min-w-0">
                                <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">Team-mededeling</div>
                                <div class="text-[10px] text-gray-500 dark:text-gray-400">1× pop-up na inloggen (nooit voor meelezers)</div>
                            </div>
                        </div>
                        ${medActief ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300 shrink-0">● Actief</span>` : ''}
                    </div>
                    ${medActief ? `
                    <div class="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40 flex items-start justify-between gap-2">
                        <div class="min-w-0 text-xs">
                            <div class="font-bold text-[#1D1D1F] dark:text-white">${esc(med.titel)}</div>
                            <div class="text-[11px] text-gray-600 dark:text-gray-300 whitespace-pre-line mt-0.5">${esc(med.bericht)}</div>
                            <div class="text-[10px] text-gray-400 mt-1">${med.totDatumIso ? `Verloopt na ${esc(med.totDatumIso)}` : 'Geen einddatum'}</div>
                        </div>
                        <button type="button" onclick="window.AdminTools?.verwijderMededeling()" class="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-white dark:bg-white/10 text-red-600 hover:bg-red-50 border border-red-200/60 cursor-pointer shrink-0">Intrekken</button>
                    </div>` : ''}
                    <input id="adminMedTitelInput" type="text" placeholder="Titel (bijv. Let op: zondag extra collecte)" value="${medActief ? esc(med.titel) : ''}" class="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] dark:text-white border border-gray-200/80 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                    <textarea id="adminMedBerichtInput" rows="2" placeholder="Korte uitleg voor het beamerteam..." class="w-full bg-[#F5F5F7] dark:bg-[#2C2C2E] dark:text-white border border-gray-200/80 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]">${medActief ? esc(med.bericht) : ''}</textarea>
                    <div class="flex items-center gap-2 mt-auto pt-1">
                        <input id="adminMedTotDatumInput" type="date" value="${medActief && med.totDatumIso ? esc(med.totDatumIso) : ''}" title="Optionele einddatum (t/m)" class="flex-1 bg-[#F5F5F7] dark:bg-[#2C2C2E] dark:text-white border border-gray-200/80 dark:border-white/10 rounded-xl px-2.5 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                        <button type="button" onclick="window.AdminTools?.slaMededelingOp()" class="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#007AFF] hover:bg-blue-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer shrink-0">Publiceren</button>
                    </div>
                </div>

                <!-- Tikkie-planner per datum -->
                <div class="p-4 rounded-2xl bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/10 shadow-2xs flex flex-col gap-2.5">
                    <div class="flex items-center gap-2.5">
                        <div class="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-300 flex items-center justify-center text-sm shrink-0">💳</div>
                        <div class="min-w-0">
                            <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">Tikkie-planner per datum</div>
                            <div class="text-[10px] text-gray-500 dark:text-gray-400">Automatisch de juiste QR bij de gekozen dienstdatum</div>
                        </div>
                    </div>
                    <div class="grid grid-cols-2 gap-2">
                        <input id="adminTikkieDatumInput" type="date" value="${esc(vandaagIso)}" class="bg-[#F5F5F7] dark:bg-[#2C2C2E] dark:text-white border border-gray-200/80 dark:border-white/10 rounded-xl px-2.5 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                        <input id="adminTikkieOmsInput" type="text" placeholder="Doel (bijv. Diaconie)" class="bg-[#F5F5F7] dark:bg-[#2C2C2E] dark:text-white border border-gray-200/80 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                    </div>
                    <div class="flex items-center gap-2">
                        <input id="adminTikkieUrlInput" type="url" placeholder="https://tikkie.me/pay/..." class="flex-1 min-w-0 bg-[#F5F5F7] dark:bg-[#2C2C2E] dark:text-white border border-gray-200/80 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                        <button type="button" onclick="window.AdminTools?.voegGeplandeTikkieToe()" class="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs active:scale-95 transition-all cursor-pointer shrink-0">+ Inplannen</button>
                    </div>
                    <div class="space-y-1.5 max-h-36 overflow-y-auto">${tikkieRijen || '<p class="text-[11px] text-gray-400">Nog geen Tikkies vooruit ingepland (standaard Week-Tikkie is actief).</p>'}</div>
                </div>
            </div>

            <!-- 4. Bibliotheek AI- & Kwaliteitsscanner (alleen voor beheerders in Tools) -->
            <div class="mt-3.5 p-4 rounded-2xl bg-white dark:bg-[#242426] border border-black/[0.06] dark:border-white/10 shadow-2xs space-y-3">
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <div class="w-8 h-8 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-300 flex items-center justify-center text-sm shrink-0">🕵️</div>
                        <div class="min-w-0">
                            <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">Bibliotheek AI- &amp; Kwaliteitsscanner</div>
                            <div class="text-[10px] text-gray-500 dark:text-gray-400">Spoor oude AI-liederen, vreemde labels of afgekapte teksten op en vervang/verwijder in 1 klik</div>
                        </div>
                    </div>
                    <button type="button" onclick="window.AdminTools?.startAiBibliotheekScan()" class="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer shrink-0">🔍 Scan bibliotheek</button>
                </div>
                <div id="adminAiScannerBox"></div>
            </div>

            <!-- 5. 1-klik Cloud Back-up -->
            <div class="mt-3.5 p-4 rounded-2xl bg-gradient-to-r from-blue-50/80 to-indigo-50/70 dark:from-blue-950/30 dark:to-indigo-950/30 border border-blue-200/60 dark:border-blue-800/40 flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center gap-2.5 min-w-0">
                    <div class="w-8 h-8 rounded-xl bg-white dark:bg-white/10 text-[#007AFF] flex items-center justify-center text-sm shadow-2xs shrink-0">💾</div>
                    <div class="min-w-0">
                        <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">Reservekopie (Back-up)</div>
                        <div class="text-[10px] text-gray-600 dark:text-gray-400">Download alle ${bibStats.totaal} liederen, geleerde Brein-regels en Tikkie-planning als één JSON-bestand.</div>
                    </div>
                </div>
                <button type="button" onclick="window.AdminTools?.downloadBackupJson()" class="px-4 py-2 rounded-xl text-xs font-bold bg-[#007AFF] hover:bg-blue-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer shrink-0">💾 Download back-up (.json)</button>
            </div>
        `;

        if (!_statusResultaten) {
            const box = document.getElementById('adminStatusCheckBox');
            if (box) box.innerHTML = '<div class="text-xs text-gray-400 py-3 text-center">🩺 Systemen testen...</div>';
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => voerStatusCheckUit());
            } else {
                voerStatusCheckUit();
            }
        } else {
            tekenStatusCheckUI();
        }
        tekenAiScannerUI();
    }

    const api = {
        init,
        isMededelingActief,
        controleerTeamMededelingPopup,
        sluitTeamMededelingPopup,
        slaMededelingOp,
        verwijderMededeling,
        getGeplandeTikkieVoorDatum,
        voegGeplandeTikkieToe,
        verwijderGeplandeTikkie,
        voerStatusCheckUit,
        berekenBibliotheekStats,
        berekenTopLiederen,
        laadOverzichtExtras,
        downloadBackupJson,
        scanBibliotheekOpAiLiederen,
        startAiBibliotheekScan,
        zetAiScanFilter,
        toggleAiScanTekst,
        toggleAiScanVervangBox,
        markeerLiedAlsGeverifieerd,
        markeerLiedAlsGeverifieerdOpIndex,
        slaVervangenLiedUitScannerOp,
        verwijderVerdachtLiedUitScanner,
        verwijderVerdachtLiedOpIndex,
        renderAdminToolsTab,
        getState: () => _state
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (global) {
        global.AdminTools = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
