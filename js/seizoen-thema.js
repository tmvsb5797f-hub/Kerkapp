/**
 * Seizoens- & kerkelijk-jaar thema-berekening voor de Meelees-banner van Liturgie Assistent Pro.
 * Berekent exact Pasen (Meeus/Jones/Butcher), Advent, Lijdenstijd, Hemelvaart, Pinksteren
 * en de vier jaargetijden (Lente, Zomer, Herfst, Winter) op basis van de dienstdatum of vandaag.
 */
(function (root) {
    'use strict';

    const MAAND_NAMEN = {
        jan: 0, januari: 0,
        feb: 1, februari: 1,
        mrt: 2, maart: 2, mar: 2,
        apr: 3, april: 3,
        mei: 4,
        jun: 5, juni: 5,
        jul: 6, juli: 6,
        aug: 7, augustus: 7,
        sep: 8, sept: 8, september: 8,
        okt: 9, oktober: 9, oct: 9,
        nov: 10, november: 10,
        dec: 11, december: 11
    };

    function maakLokaleDatum(jaar, maand0, dag) {
        return new Date(jaar, maand0, dag, 12, 0, 0, 0);
    }

    function telDagenOp(datum, dagen) {
        return maakLokaleDatum(datum.getFullYear(), datum.getMonth(), datum.getDate() + dagen);
    }

    /**
     * Exacte datum van 1e Paasdag (Gregoriaanse kalender, Meeus/Jones/Butcher-algoritme).
     */
    function berekenPasen(jaar) {
        const y = parseInt(jaar, 10);
        const a = y % 19;
        const b = Math.floor(y / 100);
        const c = y % 100;
        const d = Math.floor(b / 4);
        const e = b % 4;
        const f = Math.floor((b + 8) / 25);
        const g = Math.floor((b - f + 1) / 3);
        const h = (19 * a + b - d - g + 15) % 30;
        const i = Math.floor(c / 4);
        const k = c % 4;
        const l = (32 + 2 * e + 2 * i - h - k) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const maand = Math.floor((h + l - 7 * m + 114) / 31); // 3 = maart, 4 = april
        const dag = ((h + l - 7 * m + 114) % 31) + 1;
        return maakLokaleDatum(y, maand - 1, dag);
    }

    /**
     * 1e Advent = 4e zondag vóór 25 december (valt altijd tussen 27 november en 3 december).
     */
    function berekenEersteAdvent(jaar) {
        const kerst = maakLokaleDatum(jaar, 11, 25);
        const dagVdWeek = kerst.getDay(); // 0 = zondag .. 6 = zaterdag
        const dagenTerugTot4eAdvent = dagVdWeek === 0 ? 7 : dagVdWeek;
        return telDagenOp(kerst, -(dagenTerugTot4eAdvent + 21));
    }

    /**
     * Probeert een Nederlandse dienstdatum (bijv. "Zondag 13-12-2026", "5 april 2026", "2026-04-05")
     * om te zetten in een Date-object (12:00 lokale tijd). Geeft null terug bij onbekend formaat.
     */
    function parseDienstDatum(input, referentieDatum) {
        if (input instanceof Date && !isNaN(input.getTime())) {
            return maakLokaleDatum(input.getFullYear(), input.getMonth(), input.getDate());
        }
        const s = String(input || '').trim();
        if (!s) return null;

        const ref = (referentieDatum instanceof Date && !isNaN(referentieDatum.getTime()))
            ? referentieDatum
            : new Date();
        const defaultJaar = ref.getFullYear();

        // ISO: YYYY-MM-DD
        let m = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
        if (m) {
            const yr = parseInt(m[1], 10);
            const mo = parseInt(m[2], 10) - 1;
            const da = parseInt(m[3], 10);
            if (mo >= 0 && mo <= 11 && da >= 1 && da <= 31) return maakLokaleDatum(yr, mo, da);
        }

        // NL numeriek: DD-MM-YYYY of DD/MM/YY of DD-MM
        m = s.match(/\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?\b/);
        if (m) {
            const da = parseInt(m[1], 10);
            const mo = parseInt(m[2], 10) - 1;
            let yr = m[3] ? parseInt(m[3], 10) : defaultJaar;
            if (yr < 100) yr += 2000;
            if (mo >= 0 && mo <= 11 && da >= 1 && da <= 31) return maakLokaleDatum(yr, mo, da);
        }

        // NL uitgeschreven: "5 april 2026", "25 dec", "zondag 13 december 2026"
        const lower = s.toLowerCase();
        m = lower.match(/\b(\d{1,2})\s+([a-z]+)\.?(?:\s+(20\d{2}))?\b/);
        if (m && Object.prototype.hasOwnProperty.call(MAAND_NAMEN, m[2])) {
            const da = parseInt(m[1], 10);
            const mo = MAAND_NAMEN[m[2]];
            const yr = m[3] ? parseInt(m[3], 10) : defaultJaar;
            if (da >= 1 && da <= 31) return maakLokaleDatum(yr, mo, da);
        }

        return null;
    }

    /**
     * Bepaalt het passende Meelees-thema voor een datum (Date, tekst of leeg = vandaag).
     * Retourneert { id, reden }.
     */
    function bepaalSeizoenThema(datumInput, referentieDatum) {
        const tekst = typeof datumInput === 'string' ? datumInput.trim() : '';
        const lower = tekst.toLowerCase();

        // Expliciete feestdagnaam in de dienstdatum krijgt direct voorrang
        if (tekst) {
            if (/\b(kerst|kerstnacht|kerstdag|advent)\b/i.test(lower)) {
                return { id: 'kerst', reden: 'Advent & Kersttijd' };
            }
            if (/\b(goede\s+vrijdag|stille\s+zaterdag|witte\s+donderdag|palmzondag|lijdenstijd|passietijd|aswoensdag)\b/i.test(lower)) {
                return { id: 'lijdenstijd', reden: 'Lijdenstijd' };
            }
            if (/\b(pasen|paasdag|paaszondag|paasmorgen)\b/i.test(lower)) {
                return { id: 'pasen', reden: 'Paastijd' };
            }
            if (/\b(hemelvaart|hemelvaartsdag)\b/i.test(lower)) {
                return { id: 'hemelvaart', reden: 'Hemelvaart' };
            }
            if (/\b(pinkster|pinksteren|pinksterdag)\b/i.test(lower)) {
                return { id: 'pinksteren', reden: 'Pinksteren' };
            }
        }

        const ref = (referentieDatum instanceof Date && !isNaN(referentieDatum.getTime()))
            ? maakLokaleDatum(referentieDatum.getFullYear(), referentieDatum.getMonth(), referentieDatum.getDate())
            : maakLokaleDatum(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());

        const d = parseDienstDatum(datumInput, ref) || ref;
        const jaar = d.getFullYear();
        const maand = d.getMonth(); // 0..11
        const dag = d.getDate();

        const eersteAdvent = berekenEersteAdvent(jaar);
        const pasen = berekenPasen(jaar);
        const aswoensdag = telDagenOp(pasen, -46);
        const stilleZaterdag = telDagenOp(pasen, -1);
        const paasEinde = telDagenOp(pasen, 8);
        const hemelvaart = telDagenOp(pasen, 39);
        const hemelvaartEinde = telDagenOp(pasen, 43);
        const pinksteren = telDagenOp(pasen, 49);
        const pinksterEinde = telDagenOp(pasen, 56);

        // 1. Kerkelijke feestdagen & seizoenen
        if (d >= eersteAdvent || (maand === 0 && dag <= 6)) {
            return { id: 'kerst', reden: 'Advent & Kersttijd' };
        }
        if (d >= aswoensdag && d <= stilleZaterdag) {
            return { id: 'lijdenstijd', reden: 'Lijdenstijd' };
        }
        if (d >= pasen && d <= paasEinde) {
            return { id: 'pasen', reden: 'Paastijd' };
        }
        if (d >= hemelvaart && d <= hemelvaartEinde) {
            return { id: 'hemelvaart', reden: 'Hemelvaart' };
        }
        if (d >= pinksteren && d <= pinksterEinde) {
            return { id: 'pinksteren', reden: 'Pinksteren' };
        }

        // 2. Vier jaargetijden buiten de feestdagen
        if ((maand === 2 && dag >= 21) || maand === 3 || maand === 4 || (maand === 5 && dag <= 20)) {
            return { id: 'lente', reden: 'Lente' };
        }
        if ((maand === 5 && dag >= 21) || maand === 6 || maand === 7 || (maand === 8 && dag <= 20)) {
            return { id: 'zomer', reden: 'Zomer' };
        }
        if ((maand === 8 && dag >= 21) || maand === 9 || maand === 10 || maand === 11) {
            return { id: 'herfst', reden: 'Herfst' };
        }
        return { id: 'winter', reden: 'Winter' };
    }

    const api = {
        berekenPasen,
        berekenEersteAdvent,
        parseDienstDatum,
        bepaalSeizoenThema
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.SeizoenThema = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
