// Zelflerend Brein voor Liturgie Assistent Pro
// Slaat geleerde titel-/afkortingsregels, Stap-2 correcties en 👍/👎 feedback op in
// Firestore (liturgieen/sys_leerregels). Beheerders keuren voorstellen goed in 👑 Beheer → 🧠 Brein.
// Let op: leert UITSLUITEND liturgie-herkenning (titels/afkortingen) — genereert NOOIT lied- of Bijbelteksten.
(function (global) {
    'use strict';

    const BREIN_DOC_ID = 'sys_leerregels';
    let _db = null;
    let _unsub = null;
    let _data = {
        regels: [],      // [{ id, van, naar, door, op }]
        voorstellen: [], // [{ id, van, naar, origineel, door, op }]
        feedback: [],    // [{ id, positief, opmerking, fragment, door, op }]
        stats: { positief: 0, negatief: 0 }
    };

    function esc(str) {
        if (typeof global.escapeHtml === 'function') return global.escapeHtml(str);
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatTijd(ts) {
        if (!ts) return '';
        try {
            return new Date(ts).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        } catch (e) {
            return '';
        }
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
        if (typeof global.getBeamerAfzenderLabel === 'function') {
            return global.getBeamerAfzenderLabel();
        }
        return 'Beamerteam';
    }

    function isAdmin() {
        return Boolean(global.AuthAdmin && typeof global.AuthAdmin.isAdmin === 'function' && global.AuthAdmin.isAdmin());
    }

    function getDocRef() {
        return _db ? _db.collection('liturgieen').doc(BREIN_DOC_ID) : null;
    }

    function laadUitCache() {
        try {
            const raw = localStorage.getItem('kerkapp_leerbrein_cache');
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object') {
                    _data = {
                        regels: Array.isArray(parsed.regels) ? parsed.regels : [],
                        voorstellen: Array.isArray(parsed.voorstellen) ? parsed.voorstellen : [],
                        feedback: Array.isArray(parsed.feedback) ? parsed.feedback : [],
                        stats: parsed.stats || { positief: 0, negatief: 0 }
                    };
                }
            }
        } catch (e) {}
    }

    function bewaarInCache() {
        try {
            localStorage.setItem('kerkapp_leerbrein_cache', JSON.stringify(_data));
        } catch (e) {}
    }

    async function slaOpInFirestore() {
        bewaarInCache();
        const ref = getDocRef();
        if (!ref) return;
        try {
            await ref.set({
                bron: 'systeem_brein',
                regels: _data.regels.slice(0, 120),
                voorstellen: _data.voorstellen.slice(0, 60),
                feedback: _data.feedback.slice(0, 80),
                stats: _data.stats,
                bijgewerktOp: Date.now()
            }, { merge: true });
        } catch (e) {
            console.warn('LeerBrein opslaan mislukt:', e);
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
                _data = {
                    regels: Array.isArray(d.regels) ? d.regels : [],
                    voorstellen: Array.isArray(d.voorstellen) ? d.voorstellen : [],
                    feedback: Array.isArray(d.feedback) ? d.feedback : [],
                    stats: (d.stats && typeof d.stats === 'object') ? d.stats : { positief: 0, negatief: 0 }
                };
                bewaarInCache();
                werkBreinBadgeBij();
                const panel = document.getElementById('adminTabPanel_brein');
                const active = document.activeElement;
                const typendInBrein = Boolean(panel && active && panel.contains(active) && ['INPUT', 'TEXTAREA', 'SELECT'].includes((active.tagName || '').toUpperCase()));
                if (panel && !panel.classList.contains('hidden') && !typendInBrein) {
                    renderAdminBreinTab();
                }
            }, () => {});
        } catch (e) {}
    }

    function werkBreinBadgeBij() {
        const badge = document.getElementById('adminTabBreinBadge');
        if (!badge) return;
        const aantal = (_data.voorstellen ? _data.voorstellen.length : 0) + (_data.feedback ? _data.feedback.length : 0);
        badge.textContent = String(aantal);
        badge.classList.toggle('hidden', aantal === 0);
    }

    /**
     * Past alle goedgekeurde leerregels toe op een herkende liedtitel (of brontekst).
     * Beschermt expliciete berijmingen (OB vs DNP) tegen onbedoeld overschrijven.
     */
    function pasLeerRegelsToe(titel, origineel = '') {
        if (!titel || !Array.isArray(_data.regels) || _data.regels.length === 0) return titel;
        const cleanTitel = String(titel).trim();
        const lowerTitel = cleanTitel.toLowerCase();
        const origStr = String(origineel || '');
        const lowerOrig = origStr.toLowerCase();
        const explicietOB = /\bOB\b|\(\s*(?:O|OB|1773)\s*\)/i.test(origStr);
        const explicietDNP = /\bDNP\b|\(\s*(?:N|NB|DNP)\s*\)|\bNB\b/i.test(origStr);

        for (let i = 0; i < _data.regels.length; i++) {
            const r = _data.regels[i];
            if (!r || !r.van || !r.naar) continue;
            const vanLower = String(r.van).trim().toLowerCase();
            const naarStr = String(r.naar).trim();
            if (!vanLower || !naarStr) continue;
            // Respecteer altijd expliciete OB / DNP aanduiding in de brontekst
            if (explicietOB && /\bDNP\b/i.test(naarStr)) continue;
            if (explicietDNP && /^Psalm\s+\d/i.test(naarStr) && !/\bDNP\b/i.test(naarStr)) continue;

            if (lowerTitel === vanLower) {
                return naarStr;
            }
            if (vanLower.length >= 3 && origStr && !lowerTitel.includes(naarStr.toLowerCase())) {
                const escVan = vanLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const vanBoundaryRe = new RegExp(`(?:^|[^a-z0-9])${escVan}(?=$|[^a-z0-9])`, 'i');
                if (vanBoundaryRe.test(origStr)) {
                    return naarStr;
                }
            }
        }
        return cleanTitel;
    }

    /**
     * Bouwt een compact blokje met geleerde voorbeelden voor de Gemini liturgie-herkenningsprompt.
     */
    function bouwAiPromptHints() {
        const regels = (_data.regels || []).slice(0, 20);
        if (regels.length === 0) return '';
        const lijst = regels.map(r => `- "${r.van}" -> "${r.naar}"`).join('\n');
        return `\nGeleerde voorkeuren van deze kerk (pas deze schrijfwijzen altijd toe):\n${lijst}\n`;
    }

    /**
     * Wordt automatisch aangeroepen wanneer iemand in Stap 2 een herkende titel aanpast.
     * Beheerders leren direct; teamleden sturen een voorstel naar 👑 Beheer → 🧠 Brein.
     */
    async function registreerCorrectie(oudeTitel, nieuweTitel, origineel = '', isHandmatig = false) {
        const van = String(oudeTitel || '').trim();
        let naar = String(nieuweTitel || '').trim();
        if (naar && typeof global.expandeerLiedAfkorting === 'function') {
            naar = global.expandeerLiedAfkorting(naar);
        }
        if (!van || !naar || van.toLowerCase() === naar.toLowerCase()) return;

        // Voorkom dat een eenmalige liednummer-wissel (Psalm 24 -> Psalm 25) of
        // OB<->DNP wissel (Psalm 45 -> DNP Psalm 45) automatisch een vaste regel wordt.
        if (!isHandmatig) {
            const vanNr = (van.match(/\b(\d+)\b/) || [])[1];
            const naarNr = (naar.match(/\b(\d+)\b/) || [])[1];
            if (vanNr && naarNr && vanNr !== naarNr) return;
            const alleenDnpWissel = van.replace(/^DNP\s+/i, '').toLowerCase() === naar.replace(/^DNP\s+/i, '').toLowerCase();
            if (alleenDnpWissel) return;
        }

        const entry = {
            id: 'r_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
            van,
            naar,
            origineel: String(origineel || '').slice(0, 140),
            door: getAfzender(),
            op: Date.now()
        };

        if (isAdmin()) {
            const bestaat = _data.regels.some(r => r.van.toLowerCase() === van.toLowerCase());
            if (bestaat) {
                _data.regels = _data.regels.map(r => r.van.toLowerCase() === van.toLowerCase() ? { ...r, naar, door: entry.door, op: entry.op } : r);
            } else {
                _data.regels.unshift(entry);
            }
            await slaOpInFirestore();
            if (typeof global.toonToast === 'function') {
                global.toonToast(`🧠 Geleerd: "${van}" → "${naar}"`, 'info');
            }
        } else {
            const bestaatAl = _data.voorstellen.some(v => v.van.toLowerCase() === van.toLowerCase() && v.naar.toLowerCase() === naar.toLowerCase());
            if (!bestaatAl) {
                _data.voorstellen.unshift(entry);
                await slaOpInFirestore();
            }
        }
    }

    async function stuurFeedback(positief, opmerking = '', brontekst = '') {
        if (!_data.stats) _data.stats = { positief: 0, negatief: 0 };
        if (positief) {
            _data.stats.positief = (_data.stats.positief || 0) + 1;
        } else {
            _data.stats.negatief = (_data.stats.negatief || 0) + 1;
            const veiligFragment = (typeof global.filterPrivacyUitTekst === 'function' && brontekst)
                ? global.filterPrivacyUitTekst(brontekst).slice(0, 260)
                : String(brontekst || '').slice(0, 260);
            _data.feedback.unshift({
                id: 'fb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
                positief: false,
                opmerking: String(opmerking || '').trim().slice(0, 300) || 'Herkenning klopte niet',
                fragment: veiligFragment,
                door: getAfzender(),
                op: Date.now()
            });
        }
        await slaOpInFirestore();
    }

    async function keurVoorstelGoed(id) {
        if (!isAdmin()) return;
        const idx = _data.voorstellen.findIndex(v => v.id === id);
        if (idx === -1) return;
        const v = _data.voorstellen[idx];
        const schoonNaar = (typeof global.expandeerLiedAfkorting === 'function' && v.naar)
            ? global.expandeerLiedAfkorting(v.naar)
            : v.naar;
        _data.voorstellen.splice(idx, 1);
        _data.regels = _data.regels.filter(r => r.van.toLowerCase() !== v.van.toLowerCase());
        _data.regels.unshift({ ...v, naar: schoonNaar, goedgekeurdDoor: getAfzender(), op: Date.now() });
        await slaOpInFirestore();
        renderAdminBreinTab();
        if (typeof global.toonToast === 'function') {
            global.toonToast(`🧠 Regel geleerd: "${v.van}" → "${schoonNaar}"`, 'success');
        }
    }

    async function verwijderVoorstel(id) {
        if (!isAdmin()) return;
        _data.voorstellen = _data.voorstellen.filter(v => v.id !== id);
        await slaOpInFirestore();
        renderAdminBreinTab();
    }

    async function verwijderFeedback(id) {
        if (!isAdmin()) return;
        _data.feedback = _data.feedback.filter(f => f.id !== id);
        await slaOpInFirestore();
        renderAdminBreinTab();
    }

    async function voegRegelHandmatigToe() {
        if (!isAdmin()) return;
        const vanInp = document.getElementById('adminBreinVanInput');
        const naarInp = document.getElementById('adminBreinNaarInput');
        const van = (vanInp && vanInp.value || '').trim();
        const naar = (naarInp && naarInp.value || '').trim();
        if (!van || !naar) {
            if (typeof global.toonToast === 'function') global.toonToast('Vul zowel de oude als de juiste naam in.', 'warning');
            return;
        }
        await registreerCorrectie(van, naar, 'Handmatig toegevoegd', true);
        if (vanInp) vanInp.value = '';
        if (naarInp) naarInp.value = '';
        renderAdminBreinTab();
    }

    async function verwijderRegel(id) {
        if (!isAdmin()) return;
        _data.regels = _data.regels.filter(r => r.id !== id);
        await slaOpInFirestore();
        renderAdminBreinTab();
        if (typeof global.toonToast === 'function') global.toonToast('Leerregel verwijderd.', 'info');
    }

    function renderAdminBreinTab() {
        const container = document.getElementById('adminBreinInhoud');
        if (!container) return;

        werkBreinBadgeBij();
        const pos = (_data.stats && _data.stats.positief) || 0;
        const neg = (_data.stats && _data.stats.negatief) || 0;
        const tot = pos + neg;
        const pct = tot > 0 ? Math.round((pos / tot) * 100) : 100;

        let html = `
            <div class="grid grid-cols-3 gap-2.5">
                <div class="p-3 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/40">
                    <div class="text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">🎯 Kwaliteitsscore</div>
                    <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${tot > 0 ? pct + '%' : '—'}</div>
                    <div class="text-[10px] text-gray-500 dark:text-gray-400">${pos}👍 · ${neg}👎</div>
                </div>
                <div class="p-3 rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-100 dark:border-blue-900/40">
                    <div class="text-[10px] font-semibold text-blue-700 dark:text-blue-300">🧠 Geleerde regels</div>
                    <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${_data.regels.length}</div>
                    <div class="text-[10px] text-gray-500 dark:text-gray-400">Actief in parser &amp; AI</div>
                </div>
                <div class="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-100 dark:border-amber-900/40">
                    <div class="text-[10px] font-semibold text-amber-700 dark:text-amber-300">📥 Openstaand</div>
                    <div class="text-xl font-bold text-[#1D1D1F] dark:text-white mt-0.5">${_data.voorstellen.length + _data.feedback.length}</div>
                    <div class="text-[10px] text-gray-500 dark:text-gray-400">Voorstellen &amp; meldingen</div>
                </div>
            </div>

            <div class="mt-3 p-3.5 rounded-2xl bg-gray-50 dark:bg-white/5 border border-gray-200/70 dark:border-white/10 space-y-2">
                <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">➕ Nieuwe leerregel toevoegen</div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input id="adminBreinVanInput" type="text" placeholder="Als dit staat (bijv. Lz Maria)" class="bg-white dark:bg-[#2C2C2E] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                    <input id="adminBreinNaarInput" type="text" placeholder="Maak ervan (bijv. Lofzang van Maria)" class="bg-white dark:bg-[#2C2C2E] dark:text-white border border-gray-200 dark:border-white/10 rounded-xl px-3 py-2 text-xs outline-none focus:border-[#007AFF]"/>
                </div>
                <button type="button" onclick="window.LeerBrein?.voegRegelHandmatigToe()" class="px-4 py-2 rounded-xl text-xs font-bold bg-[#007AFF] hover:bg-blue-600 text-white shadow-xs active:scale-95 transition-all cursor-pointer">🧠 Regel opslaan</button>
            </div>`;

        // Voorstellen van teamleden
        if (_data.voorstellen.length > 0) {
            html += `<div class="mt-3 space-y-2">
                <h4 class="text-xs font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">💡 Voorgestelde correcties (${_data.voorstellen.length})</h4>`;
            _data.voorstellen.forEach(v => {
                const origTekst = (v.origineel || '').trim();
                html += `
                <div class="p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40 flex flex-wrap items-center justify-between gap-2">
                    <div class="min-w-0 flex-1">
                        <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">"${esc(v.van)}" → <span class="text-[#007AFF]">"${esc(v.naar)}"</span></div>
                        ${origTekst ? `<div class="text-[10px] text-amber-900/80 dark:text-amber-200/80 mt-0.5 truncate" title="${esc(origTekst)}">📋 Geplakt: <span class="font-mono bg-white/70 dark:bg-black/25 px-1.5 py-0.5 rounded">${esc(origTekst)}</span></div>` : ''}
                        <div class="text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">Door ${esc(v.door)} · ${esc(formatTijd(v.op))}</div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        <button type="button" onclick="window.LeerBrein?.keurVoorstelGoed('${esc(v.id)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-[#34C759] text-white hover:bg-green-600 cursor-pointer">✓ Leren</button>
                        <button type="button" onclick="window.LeerBrein?.verwijderVoorstel('${esc(v.id)}')" class="px-2 py-1 rounded-lg text-[10px] font-semibold bg-white dark:bg-white/10 text-gray-500 hover:text-red-500 cursor-pointer">✕</button>
                    </div>
                </div>`;
            });
            html += `</div>`;
        }

        // Inkomende 👎 feedback
        if (_data.feedback.length > 0) {
            html += `<div class="mt-3 space-y-2">
                <h4 class="text-xs font-bold uppercase tracking-wider text-red-500">👎 Feedbackmeldingen (${_data.feedback.length})</h4>`;
            _data.feedback.forEach(f => {
                html += `
                <div class="p-3 rounded-2xl bg-red-50/60 dark:bg-red-950/25 border border-red-200/60 dark:border-red-900/40 space-y-1">
                    <div class="flex items-start justify-between gap-2">
                        <div class="text-xs font-bold text-[#1D1D1F] dark:text-white">${esc(f.opmerking)}</div>
                        <button type="button" onclick="window.LeerBrein?.verwijderFeedback('${esc(f.id)}')" class="text-[10px] font-semibold text-gray-400 hover:text-red-500 cursor-pointer shrink-0">✕ Afgehandeld</button>
                    </div>
                    ${f.fragment ? `<pre class="text-[10px] text-gray-600 dark:text-gray-300 bg-white/70 dark:bg-black/20 rounded-lg p-2 overflow-x-auto whitespace-pre-wrap font-mono">${esc(f.fragment)}</pre>` : ''}
                    <div class="text-[10px] text-gray-400">Door ${esc(f.door)} · ${esc(formatTijd(f.op))}</div>
                </div>`;
            });
            html += `</div>`;
        }

        // Actieve leerregels
        html += `<div class="mt-3 space-y-2">
            <h4 class="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">✅ Actieve leerregels (${_data.regels.length})</h4>`;
        if (_data.regels.length === 0) {
            html += `<p class="text-xs text-gray-400 bg-gray-50 dark:bg-white/5 rounded-xl px-3.5 py-3 border border-gray-100 dark:border-white/10">Nog geen leerregels. Pas een titel aan in Stap 2 van Plak Liturgie of voeg er hierboven één toe.</p>`;
        } else {
            _data.regels.forEach(r => {
                html += `
                <div class="p-2.5 rounded-xl bg-white dark:bg-[#2C2C2E] border border-gray-200/70 dark:border-white/10 flex items-center justify-between gap-2">
                    <div class="min-w-0">
                        <div class="text-xs font-semibold text-[#1D1D1F] dark:text-white truncate">"${esc(r.van)}" → <span class="text-[#007AFF] font-bold">"${esc(r.naar)}"</span></div>
                        <div class="text-[10px] text-gray-400">Door ${esc(r.door || 'Beheerder')} · ${esc(formatTijd(r.op))}</div>
                    </div>
                    <button type="button" onclick="window.LeerBrein?.verwijderRegel('${esc(r.id)}')" class="px-2 py-1 rounded-lg text-[10px] font-semibold text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer shrink-0">✕</button>
                </div>`;
            });
        }
        html += `</div>`;

        container.innerHTML = html;
    }

    global.LeerBrein = {
        init,
        pasLeerRegelsToe,
        bouwAiPromptHints,
        registreerCorrectie,
        stuurFeedback,
        keurVoorstelGoed,
        verwijderVoorstel,
        verwijderFeedback,
        voegRegelHandmatigToe,
        verwijderRegel,
        renderAdminBreinTab,
        getData: () => _data
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = global.LeerBrein;
    }
})(typeof window !== 'undefined' ? window : globalThis);
