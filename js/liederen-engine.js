/**
 * Centrale Liederen- & Injectie-Engine voor Liturgie Assistent Pro.
 * Verantwoordelijk voor systeemsleutel-filtering, afkorting-expansie,
 * database-opzoeking, vers-extractie en uniforme Zang-injectie in liturgieVolgorde.
 */
(function (root) {
    'use strict';

    /**
     * Interne cloud/localStorage systeemsleutels (__week_tikkie__, __meelees_geschiedenis__, etc.)
     * mogen nooit als lied getoond, doorzocht of genormaliseerd worden.
     */
    function isSysteemSleutel(key) {
        return typeof key === 'string' && (key.startsWith('__') || key.startsWith('_'));
    }

    /**
     * Geeft alle lied-sleutels terug met uitsluiting van interne systeemsleutels.
     */
    function getSchoneLiedSleutels(db) {
        const bron = db || root.liederenDatabase || {};
        return Object.keys(bron).filter(k => !isSysteemSleutel(k));
    }

    /**
     * Expandeert bundel-afkortingen (wk, lw, pw, oth, opw, dnp, ps, gk, lb, hh, jdh, el).
     */
    function expandeerLiedAfkorting(titel) {
        if (!titel || typeof titel !== 'string') return '';
        let t = titel.trim();
        const prefixMatch = t.match(/^(voorzang|slotlied|aanvangslied|zingen|lied)\s*[:\-]\s*/i);
        let prefix = '';
        if (prefixMatch) {
            prefix = prefixMatch[0];
            t = t.substring(prefix.length).trim();
        }

        t = t.replace(/^Weerklank\s+(?:PW|Pw|pw)\s*([0-9]+[a-z]?)\b/i, 'Weerklank Psalm $1');
        t = t.replace(/^Weerklank\s+(?:LW|Lw|lw|WL|Wl|wl)\s*([0-9]+[a-z]?)\b/i, 'Weerklank Lied $1');
        t = t.replace(/^(?:PW|Pw|pw)\s*([0-9]+[a-z]?)\b/i, 'Weerklank Psalm $1');
        t = t.replace(/^(?:LW|Lw|lw|WL|Wl|wl)\s*([0-9]+[a-z]?)\b/i, 'Weerklank Lied $1');
        t = t.replace(/^(?:WK|Wk|wk)\s*([0-9]+[a-z]?)\b/i, 'Weerklank $1');
        t = t.replace(/^(?:OTH|Oth|oth)\s*([0-9]+[a-z]?)\b/i, 'Op Toonhoogte $1');
        t = t.replace(/^(?:OPW|Opw|opw)\s*([0-9]+[a-z]?)\b/i, 'Opwekking $1');
        t = t.replace(/^(?:DNP\s*Ps(?:alm)?|DNP|Dnp|dnp)\s*([0-9]+[a-z]?)\b/i, 'DNP Psalm $1');
        t = t.replace(/^(?:PS|Ps|ps)(?!\s*alm|\s*DNP)\s*([0-9]+[a-z]?)\b/i, 'Psalm $1');
        t = t.replace(/^(?:GK|Gk|gk)\s*([0-9]+[a-z]?)\b/i, 'Gereformeerd Kerkboek $1');
        t = t.replace(/^(?:LB|Lb|lb)\s*([0-9]+[a-z]?)\b/i, 'Liedboek $1');
        t = t.replace(/^(?:HH|Hh|hh)\s*([0-9]+[a-z]?)\b/i, 'Hemelhoog $1');
        t = t.replace(/^(?:JDH|Jdh|JdH|jdh)\s*([0-9]+[a-z]?)\b/i, 'Joh. de Heer $1');
        t = t.replace(/^(?:EL|El|el)\s*([0-9]+[a-z]?)\b/i, 'Evangelische Liedbundel $1');

        return prefix + t;
    }

    /**
     * Extraheert gevraagde versnummers uit een liedtitel.
     * Ondersteunt o.a.:
     * - "Psalm 84: 1, 3-5 en 7" -> [1, 3, 4, 5, 7]
     * - "Psalm 92: 1.2. (O) – Laat ons de rustdag / ’t Voegt ons" -> [1, 2]
     * - "Psalm 145: 2.4. (N) – Ik zal getuigen / Zij roemen" -> [2, 4]
     * - "WK 125 – Ik mag hier aan uw kribbe staan, geheel" -> []
     */
    function extractVersNummersUitTitel(titel) {
        if (!titel || typeof titel !== 'string') return [];
        // Strip incipit/ondertitel achter streepje ("– Laat ons...", " - Welzalig hij") zonder versbereiken ("1 - 3") te raken
        // én strip berijming/haakjes ("(O)", "(N)", "OB", "DNP") en ", geheel"
        const t = titel
            .replace(/\s+[–—-]\s+(?!\d+(?:\s*$|[\s.,)]|\s*(?:en|&)\b)).*$/i, '')
            .replace(/,?\s*\b(?:geheel|alle\s+verzen|allen)\b\.?\s*$/i, '')
            .replace(/\s*\([^)]*[A-Za-z][^)]*\)\s*$/g, '')
            .replace(/\s+(?:OB|DNP|NB|1773|LvdK|WK|LB)\b\.?\s*$/i, '')
            .replace(/\s*\([^)]*[A-Za-z][^)]*\)\s*$/g, '')
            .trim();
        let deel = '';
        const m1 = t.match(/(?:vers(?:en)?|vs\.?|couplet(?:ten)?)\s+([\d,.\s\-–—en&t/moot]+)$/i);
        if (m1) {
            deel = m1[1];
        } else {
            const m2 = t.match(/:\s*([\d,.\s\-–—en&t/moot]+)$/i);
            if (m2) deel = m2[1];
            else {
                const m3 = t.match(/\(([\d,.\s\-–—en&t/moot]+)\)$/);
                if (m3) deel = m3[1];
            }
        }
        if (!deel) return [];
        const schoon = deel
            .replace(/\s*(?:t\/m|tot\s+en\s+met|tot)\s*/gi, '-')
            .replace(/(\d+)\s*[\-–—]\s*(\d+)/g, '$1-$2')
            .replace(/\ben\b|&/gi, ',');
        const nummers = [];
        schoon.split(/[,.]+/).forEach(part => {
            const p = part.trim();
            if (!p) return;
            const range = p.match(/^(\d+)\s*[\-–—]\s*(\d+)$/);
            if (range) {
                const start = parseInt(range[1], 10);
                const eind = parseInt(range[2], 10);
                if (!isNaN(start) && !isNaN(eind) && eind >= start && (eind - start) <= 40) {
                    for (let n = start; n <= eind; n++) {
                        if (!nummers.includes(n)) nummers.push(n);
                    }
                }
            } else if (/^\d+$/.test(p)) {
                const n = parseInt(p, 10);
                if (!isNaN(n) && n > 0 && n < 200 && !nummers.includes(n)) {
                    nummers.push(n);
                }
            }
        });
        return nummers;
    }

    /**
     * Splitst een volledig geplakt lied in losse coupletten en filtert alleen de gevraagde versnummers eruit.
     * Ondersteunt zowel witregel-gescheiden coupletten als genummerde coupletten (1., Vers 2, Couplet 3, los nummer op regel).
     */
    function filterVerzenUitVolledigLied(volledigeTekst, gevraagdeVerzen) {
        if (!volledigeTekst || typeof volledigeTekst !== 'string') {
            return {
                opgeschoondeVolledigeTekst: '',
                gefilterdeTekst: '',
                alleBlokken: [],
                gevondenVerzen: [],
                ontbrekendeVerzen: Array.isArray(gevraagdeVerzen) ? [...gevraagdeVerzen] : []
            };
        }

        let schoon = volledigeTekst.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
        if (typeof root.normaliseerLiedTekstKopjes === 'function') {
            schoon = root.normaliseerLiedTekstKopjes(schoon);
        }
        // Zorg dat genummerde coupletten zonder dubbele witregel toch netjes gesplitst worden
        schoon = schoon.replace(/([^\n])\n(?=(?:vers|couplet|vs\.?)\s*\d+\b|\d+\s*[.):]\s|\d+\s*$)/gim, '$1\n\n');
        // Normaliseer kopjes zoals "Vers 1\nTekst" naar "1.\nTekst" of behoud losse blokken
        let blokken = schoon.split(/\n[ \t]*\n+/).map(b => b.trim()).filter(Boolean);

        // Als losse nummers als apart blok zijn geplakt ("1." gevolgd door de tekst in het volgende blok), voeg ze samen
        const samengevoegd = [];
        for (let i = 0; i < blokken.length; i++) {
            const cur = blokken[i];
            if (/^(?:(?:vers|couplet|vs\.?)\s*)?\d+\.?$/i.test(cur) && i + 1 < blokken.length) {
                samengevoegd.push(`${cur}\n${blokken[i + 1]}`);
                i++;
            } else {
                samengevoegd.push(cur);
            }
        }
        blokken = samengevoegd;

        const opgeschoondeVolledigeTekst = blokken.join('\n\n');
        const gewenst = Array.isArray(gevraagdeVerzen)
            ? gevraagdeVerzen.map(n => parseInt(n, 10)).filter(n => !isNaN(n) && n > 0)
            : [];

        if (gewenst.length === 0 || blokken.length === 0) {
            return {
                opgeschoondeVolledigeTekst,
                gefilterdeTekst: opgeschoondeVolledigeTekst,
                alleBlokken: blokken,
                gevondenVerzen: blokken.map((_, idx) => idx + 1),
                ontbrekendeVerzen: []
            };
        }

        const gekozenBlokken = [];
        const gevondenVerzen = [];
        const ontbrekendeVerzen = [];

        gewenst.forEach(vNr => {
            const matchBlok = blokken.find(b => {
                const firstL = b.split('\n')[0].trim();
                return new RegExp(`^(?:(?:vers|couplet|vs\\.?)\\s*)?${vNr}(?:\\s*[.):]|\\s|$)`, 'i').test(firstL);
            });
            if (matchBlok) {
                gekozenBlokken.push(matchBlok);
                gevondenVerzen.push(vNr);
            } else if (blokken[vNr - 1]) {
                gekozenBlokken.push(blokken[vNr - 1]);
                gevondenVerzen.push(vNr);
            } else {
                ontbrekendeVerzen.push(vNr);
            }
        });

        return {
            opgeschoondeVolledigeTekst,
            gefilterdeTekst: gekozenBlokken.length > 0 ? gekozenBlokken.join('\n\n') : opgeschoondeVolledigeTekst,
            alleBlokken: blokken,
            gevondenVerzen,
            ontbrekendeVerzen
        };
    }

    /**
     * Haalt een schone basistitel uit een titel met eventuele vers-aanduiding (incl. "t/m", "tot", "en").
     */
    function extractBasisTitel(titel) {
        return (titel || '')
            .replace(/\s+(?:vers(?:en)?|vs\.?|couplet(?:ten)?)\s+[\d,\s\-–—en&t/moot]+$/i, '')
            .replace(/:\s*[\d,\s\-–—en&t/moot]+$/i, '')
            .replace(/\s*\([\d,\s\-–—en&t/moot]+\)$/i, '')
            .trim();
    }

    /**
     * Zoekt een lied in de database (inclusief multi-vers keys "Psalm 84 vers 1" en afkortingen).
     */
    function zoekLiedInDatabase(titel, dbOverride) {
        const db = dbOverride || root.liederenDatabase;
        if (!db) return { inCloud: false, tekst: '', versNummers: [] };

        let genormaliseerd = expandeerLiedAfkorting((titel || '').trim());
        genormaliseerd = genormaliseerd.replace(/^ps\.?\s*(\d+)/i, 'Psalm $1');
        if (!genormaliseerd) return { inCloud: false, tekst: '', versNummers: [] };

        const baseTitel = genormaliseerd
            .replace(/\s+(vers(en)?|vs\.?|couplet(ten)?)\s+[\d,\s\-–—en&]+$/i, '')
            .replace(/:\s*[\d,\s\-–—en&]+$/, '')
            .trim();

        const alleKeys = getSchoneLiedSleutels(db);

        const zoekMultiVers = (zoekTerm) => {
            if (!zoekTerm) return null;
            const escaped = zoekTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const versRegex = new RegExp('^' + escaped + '\\s+vers\\s+(\\d+)$', 'i');
            const versKeys = alleKeys
                .filter(k => versRegex.test(k))
                .sort((a, b) => {
                    const nA = parseInt(a.match(/vers\s+(\d+)$/i)?.[1] || 0, 10);
                    const nB = parseInt(b.match(/vers\s+(\d+)$/i)?.[1] || 0, 10);
                    return nA - nB;
                });

            if (versKeys.length > 0) {
                const genormaliseerdeVerzen = versKeys.map(k => {
                    const raw = (db[k] || '').trim();
                    return raw.replace(/\n[ \t]*\n[ \t]*/g, '\n').trim();
                });
                const gecombineerdeTekst = genormaliseerdeVerzen.join('\n\n');
                const versNummers = versKeys.map(k => parseInt(k.match(/vers\s+(\d+)$/i)?.[1] || 0, 10));
                return { inCloud: true, tekst: gecombineerdeTekst, versNummers, basisTitel: zoekTerm };
            }
            return null;
        };

        const vindDirecteMatch = (zoekTerm) => {
            if (!zoekTerm) return null;
            let tekst = null;
            let gevondenKey = zoekTerm;
            if (!isSysteemSleutel(zoekTerm) && db[zoekTerm]) {
                tekst = db[zoekTerm];
            } else {
                const lowerTerm = zoekTerm.toLowerCase();
                const ciKey = alleKeys.find(k => k.toLowerCase() === lowerTerm)
                    || alleKeys.find(k => k.split(/\s+[-–—]\s+/)[0].trim().toLowerCase() === lowerTerm);
                if (ciKey && db[ciKey]) {
                    tekst = db[ciKey];
                    gevondenKey = ciKey;
                }
            }
            if (!tekst) return null;

            const lines = tekst.split('\n');
            const emptyLines = lines.filter(l => l.trim() === '').length;
            const textLines = lines.filter(l => l.trim() !== '').length;
            if (emptyLines >= textLines - 2 && textLines > 2) {
                tekst = lines.filter(l => l.trim() !== '').join('\n');
            }

            const verzen = tekst.split(/\n[ \t]*\n/).map(v => v.trim()).filter(Boolean);
            return { inCloud: true, tekst, versNummers: verzen.map((_, i) => i + 1), basisTitel: gevondenKey };
        };

        // Bouw automatische bundelvarianten (bijv. "Weerklank Lied 111" <-> "Weerklank 111", "Opwekking Lied 710" <-> "Opwekking 710")
        const kandidaten = [baseTitel];
        if (genormaliseerd && genormaliseerd !== baseTitel) kandidaten.push(genormaliseerd);

        const voegVariantToe = (v) => {
            if (v && !kandidaten.includes(v)) kandidaten.push(v);
        };
        if (/^Weerklank\s+Lied\s+(\d+[a-z]?)$/i.test(baseTitel)) {
            voegVariantToe(baseTitel.replace(/^Weerklank\s+Lied\s+/i, 'Weerklank '));
        } else if (/^Weerklank\s+(\d+[a-z]?)$/i.test(baseTitel)) {
            voegVariantToe(baseTitel.replace(/^Weerklank\s+/i, 'Weerklank Lied '));
        }
        if (/^Opwekking\s+Lied\s+(\d+[a-z]?)$/i.test(baseTitel)) {
            voegVariantToe(baseTitel.replace(/^Opwekking\s+Lied\s+/i, 'Opwekking '));
        } else if (/^Opwekking\s+(\d+[a-z]?)$/i.test(baseTitel)) {
            voegVariantToe(baseTitel.replace(/^Opwekking\s+/i, 'Opwekking Lied '));
        }
        if (/^Liedboek\s+(\d+[a-z]?)$/i.test(baseTitel)) {
            voegVariantToe(baseTitel.replace(/^Liedboek\s+/i, 'Lied '));
        } else if (/^Lied\s+(\d+[a-z]?)$/i.test(baseTitel)) {
            voegVariantToe(baseTitel.replace(/^Lied\s+/i, 'Liedboek '));
        }
        if (/^Op\s+Toonhoogte\s+(\d+[a-z]?)$/i.test(baseTitel)) {
            voegVariantToe(baseTitel.replace(/^Op\s+Toonhoogte\s+/i, 'OTH '));
        }

        let resultaat = null;
        for (const k of kandidaten) {
            resultaat = zoekMultiVers(k);
            if (resultaat) break;
        }
        if (!resultaat) {
            for (const k of kandidaten) {
                resultaat = vindDirecteMatch(k);
                if (resultaat) break;
            }
        }

        return resultaat || { inCloud: false, tekst: '', versNummers: [] };
    }

    /**
     * Haalt direct de volledige tekst van een lied uit de database op basis van (basis)titel.
     */
    function haalLiedTekstUitDatabase(basisTitel, dbOverride) {
        const res = zoekLiedInDatabase(basisTitel, dbOverride);
        return res && res.inCloud ? res.tekst : '';
    }

    /**
     * Haalt alle losse coupletten/verzen op uit bronTekst of uit de database.
     */
    function haalLiedVerzenOp(titel, bronTekst, dbOverride) {
        if (bronTekst && bronTekst.trim() && bronTekst.trim() !== ' ') {
            return bronTekst.split(/\n[ \t]*\n/).map(v => v.trim()).filter(Boolean);
        }
        const dbResult = zoekLiedInDatabase(titel, dbOverride);
        if (dbResult.inCloud && dbResult.tekst) {
            return dbResult.tekst.split(/\n[ \t]*\n/).map(v => v.trim()).filter(Boolean);
        }
        return [];
    }

    /**
     * Bouwt een genormaliseerd Zang-item voor liturgieVolgorde.
     */
    function maakZangItem(opts) {
        const o = opts || {};
        const schoneTitel = (o.titel || '').trim();
        const basisTitel = (o.basisTitel || extractBasisTitel(schoneTitel) || schoneTitel).trim();
        const tekst = (o.tekst !== undefined && o.tekst !== null && String(o.tekst).trim() !== '')
            ? String(o.tekst).trim()
            : ' ';

        let geselecteerdeVerzen;
        if (Array.isArray(o.geselecteerdeVerzen) && o.geselecteerdeVerzen.length > 0) {
            geselecteerdeVerzen = o.geselecteerdeVerzen
                .map(n => parseInt(n, 10))
                .filter(n => !isNaN(n));
        } else {
            const verzen = tekst.trim() ? tekst.split(/\n[ \t]*\n/).map(v => v.trim()).filter(Boolean) : [];
            geselecteerdeVerzen = verzen.map((_, i) => i + 1);
        }

        return {
            type: 'Zang',
            titel: schoneTitel,
            basisTitel,
            tekst,
            geselecteerdeVerzen
        };
    }

    /**
     * Injecteert een lied uniform in liturgieVolgorde (inclusief undo-snapshot en hertekenen).
     */
    function injecteerLiedInLiturgie(opts) {
        const o = opts || {};
        const item = maakZangItem(o);
        if (!item.titel) return null;

        const lijst = Array.isArray(o.doellijst)
            ? o.doellijst
            : (typeof root.getLiturgieVolgorde === 'function' ? root.getLiturgieVolgorde() : root.liturgieVolgorde);

        if (!Array.isArray(lijst)) return null;

        if (!o.skipUndo && typeof root.pushLiturgieUndoState === 'function') {
            root.pushLiturgieUndoState(o.undoLabel || `Lied toegevoegd: ${item.titel}`);
        }

        lijst.push(item);

        if (!o.skipRender) {
            if (typeof root.bewaarLiturgie === 'function') root.bewaarLiturgie();
            if (typeof root.tekenVolgorde === 'function') root.tekenVolgorde();
        }
        return item;
    }

    const api = {
        isSysteemSleutel,
        getSchoneLiedSleutels,
        expandeerLiedAfkorting,
        extractBasisTitel,
        extractVersNummersUitTitel,
        filterVerzenUitVolledigLied,
        zoekLiedInDatabase,
        haalLiedTekstUitDatabase,
        haalLiedVerzenOp,
        maakZangItem,
        injecteerLiedInLiturgie
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.LiederenEngine = api;
        Object.keys(api).forEach(k => {
            root[k] = api[k];
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
