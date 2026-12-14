/**
 * Centrale Bijbelreferentie-parser, normalisatie en validatie voor Liturgie Assistent Pro.
 * Werkt in browser (window.BijbelRef) en Node.js (module.exports).
 */
(function (root) {
    'use strict';

    // Alle 66 Bijbelboeken in exacte canonieke volgorde (nummer 1..66 = Bolls Life HSV17 book_id)
    const BIJBEL_BOEKEN_META = [
        // Oude Testament (1–39)
        { nr: 1, naam: 'Genesis', testament: 'OT', hoofdstukken: 50 },
        { nr: 2, naam: 'Exodus', testament: 'OT', hoofdstukken: 40 },
        { nr: 3, naam: 'Leviticus', testament: 'OT', hoofdstukken: 27 },
        { nr: 4, naam: 'Numeri', testament: 'OT', hoofdstukken: 36 },
        { nr: 5, naam: 'Deuteronomium', testament: 'OT', hoofdstukken: 34 },
        { nr: 6, naam: 'Jozua', testament: 'OT', hoofdstukken: 24 },
        { nr: 7, naam: 'Richteren', testament: 'OT', hoofdstukken: 21 },
        { nr: 8, naam: 'Ruth', testament: 'OT', hoofdstukken: 4 },
        { nr: 9, naam: '1 Samuël', testament: 'OT', hoofdstukken: 31 },
        { nr: 10, naam: '2 Samuël', testament: 'OT', hoofdstukken: 24 },
        { nr: 11, naam: '1 Koningen', testament: 'OT', hoofdstukken: 22 },
        { nr: 12, naam: '2 Koningen', testament: 'OT', hoofdstukken: 25 },
        { nr: 13, naam: '1 Kronieken', testament: 'OT', hoofdstukken: 29 },
        { nr: 14, naam: '2 Kronieken', testament: 'OT', hoofdstukken: 36 },
        { nr: 15, naam: 'Ezra', testament: 'OT', hoofdstukken: 10 },
        { nr: 16, naam: 'Nehemia', testament: 'OT', hoofdstukken: 13 },
        { nr: 17, naam: 'Esther', testament: 'OT', hoofdstukken: 10 },
        { nr: 18, naam: 'Job', testament: 'OT', hoofdstukken: 42 },
        { nr: 19, naam: 'Psalmen', testament: 'OT', hoofdstukken: 150 },
        { nr: 20, naam: 'Spreuken', testament: 'OT', hoofdstukken: 31 },
        { nr: 21, naam: 'Prediker', testament: 'OT', hoofdstukken: 12 },
        { nr: 22, naam: 'Hooglied', testament: 'OT', hoofdstukken: 8 },
        { nr: 23, naam: 'Jesaja', testament: 'OT', hoofdstukken: 66 },
        { nr: 24, naam: 'Jeremia', testament: 'OT', hoofdstukken: 52 },
        { nr: 25, naam: 'Klaagliederen', testament: 'OT', hoofdstukken: 5 },
        { nr: 26, naam: 'Ezechiël', testament: 'OT', hoofdstukken: 48 },
        { nr: 27, naam: 'Daniël', testament: 'OT', hoofdstukken: 12 },
        { nr: 28, naam: 'Hosea', testament: 'OT', hoofdstukken: 14 },
        { nr: 29, naam: 'Joël', testament: 'OT', hoofdstukken: 3 },
        { nr: 30, naam: 'Amos', testament: 'OT', hoofdstukken: 9 },
        { nr: 31, naam: 'Obadja', testament: 'OT', hoofdstukken: 1 },
        { nr: 32, naam: 'Jona', testament: 'OT', hoofdstukken: 4 },
        { nr: 33, naam: 'Micha', testament: 'OT', hoofdstukken: 7 },
        { nr: 34, naam: 'Nahum', testament: 'OT', hoofdstukken: 3 },
        { nr: 35, naam: 'Habakuk', testament: 'OT', hoofdstukken: 3 },
        { nr: 36, naam: 'Zefanja', testament: 'OT', hoofdstukken: 3 },
        { nr: 37, naam: 'Haggai', testament: 'OT', hoofdstukken: 2 },
        { nr: 38, naam: 'Zacharia', testament: 'OT', hoofdstukken: 14 },
        { nr: 39, naam: 'Maleachi', testament: 'OT', hoofdstukken: 4 },
        // Nieuwe Testament (40–66)
        { nr: 40, naam: 'Mattheüs', testament: 'NT', hoofdstukken: 28 },
        { nr: 41, naam: 'Markus', testament: 'NT', hoofdstukken: 16 },
        { nr: 42, naam: 'Lukas', testament: 'NT', hoofdstukken: 24 },
        { nr: 43, naam: 'Johannes', testament: 'NT', hoofdstukken: 21 },
        { nr: 44, naam: 'Handelingen', testament: 'NT', hoofdstukken: 28 },
        { nr: 45, naam: 'Romeinen', testament: 'NT', hoofdstukken: 16 },
        { nr: 46, naam: '1 Korinthe', testament: 'NT', hoofdstukken: 16 },
        { nr: 47, naam: '2 Korinthe', testament: 'NT', hoofdstukken: 13 },
        { nr: 48, naam: 'Galaten', testament: 'NT', hoofdstukken: 6 },
        { nr: 49, naam: 'Efeze', testament: 'NT', hoofdstukken: 6 },
        { nr: 50, naam: 'Filippenzen', testament: 'NT', hoofdstukken: 4 },
        { nr: 51, naam: 'Kolossensen', testament: 'NT', hoofdstukken: 4 },
        { nr: 52, naam: '1 Thessalonicensen', testament: 'NT', hoofdstukken: 5 },
        { nr: 53, naam: '2 Thessalonicensen', testament: 'NT', hoofdstukken: 3 },
        { nr: 54, naam: '1 Timotheüs', testament: 'NT', hoofdstukken: 6 },
        { nr: 55, naam: '2 Timotheüs', testament: 'NT', hoofdstukken: 4 },
        { nr: 56, naam: 'Titus', testament: 'NT', hoofdstukken: 3 },
        { nr: 57, naam: 'Filemon', testament: 'NT', hoofdstukken: 1 },
        { nr: 58, naam: 'Hebreeën', testament: 'NT', hoofdstukken: 13 },
        { nr: 59, naam: 'Jakobus', testament: 'NT', hoofdstukken: 5 },
        { nr: 60, naam: '1 Petrus', testament: 'NT', hoofdstukken: 5 },
        { nr: 61, naam: '2 Petrus', testament: 'NT', hoofdstukken: 3 },
        { nr: 62, naam: '1 Johannes', testament: 'NT', hoofdstukken: 5 },
        { nr: 63, naam: '2 Johannes', testament: 'NT', hoofdstukken: 1 },
        { nr: 64, naam: '3 Johannes', testament: 'NT', hoofdstukken: 1 },
        { nr: 65, naam: 'Judas', testament: 'NT', hoofdstukken: 1 },
        { nr: 66, naam: 'Openbaring', testament: 'NT', hoofdstukken: 22 }
    ];

    function stripDiacritics(str) {
        return String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/\.+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    // Spellingvarianten, NBV-namen en gebruikelijke afkortingen (allemaal diacriet-vrij en lowercase)
    const BOEK_ALIASSEN = {
        'gen': 1, 'ge': 1,
        'ex': 2, 'exod': 2,
        'lev': 3,
        'num': 4,
        'deut': 5, 'dt': 5,
        'joz': 6,
        'richt': 7, 'rechters': 7, 'recht': 7,
        'ru': 8,
        '1 sam': 9, '1sam': 9, '1 samuel': 9, '1samuel': 9,
        '2 sam': 10, '2sam': 10, '2 samuel': 10, '2samuel': 10,
        '1 kon': 11, '1kon': 11, '1 koningen': 11, '1koningen': 11,
        '2 kon': 12, '2kon': 12, '2 koningen': 12, '2koningen': 12,
        '1 kron': 13, '1kron': 13, '1 kronieken': 13, '1kronieken': 13,
        '2 kron': 14, '2kron': 14, '2 kronieken': 14, '2kronieken': 14,
        'ezr': 15,
        'neh': 16,
        'est': 17, 'ester': 17,
        'ps': 19, 'psalm': 19, 'psalmen': 19,
        'spr': 20,
        'pred': 21,
        'hoogl': 22, 'hl': 22,
        'jes': 23,
        'jer': 24,
        'klaagl': 25, 'kl': 25,
        'ez': 26, 'ezech': 26, 'ezechiel': 26,
        'dan': 27, 'daniel': 27,
        'hos': 28,
        'joel': 29,
        'am': 30,
        'ob': 31, 'obad': 31,
        'jon': 32,
        'mi': 33, 'mich': 33,
        'nah': 34,
        'hab': 35,
        'zef': 36, 'sefanja': 36,
        'hag': 37,
        'zach': 38,
        'mal': 39,
        'mat': 40, 'matt': 40, 'matth': 40, 'matteus': 40, 'mattheus': 40,
        'mar': 41, 'mark': 41, 'marc': 41, 'marcus': 41,
        'luk': 42, 'luc': 42, 'lucas': 42,
        'joh': 43,
        'hand': 44,
        'rom': 45,
        '1 kor': 46, '1kor': 46, '1 cor': 46, '1 korintiers': 46, '1 korinthiers': 46, '1 korinthe': 46, '1korinthe': 46,
        '2 kor': 47, '2kor': 47, '2 cor': 47, '2 korintiers': 47, '2 korinthiers': 47, '2 korinthe': 47, '2korinthe': 47,
        'gal': 48,
        'ef': 49, 'efe': 49, 'efez': 49, 'efeziers': 49, 'efesiers': 49,
        'fil': 50, 'filip': 50, 'filippensen': 50,
        'kol': 51, 'col': 51, 'kolossenzen': 51, 'colossenzen': 51,
        '1 thes': 52, '1thes': 52, '1 thess': 52, '1thess': 52, '1 thessalonicenzen': 52, '1 thessalonicensen': 52, '1 tessalonicenzen': 52, 'thes': 52, 'thess': 52,
        '2 thes': 53, '2thes': 53, '2 thess': 53, '2thess': 53, '2 thessalonicenzen': 53, '2 thessalonicensen': 53, '2 tessalonicenzen': 53,
        '1 tim': 54, '1tim': 54, '1 timoteus': 54, '1 timotheus': 54,
        '2 tim': 55, '2tim': 55, '2 timoteus': 55, '2 timotheus': 55,
        'tit': 56,
        'film': 57, 'filem': 57, 'philemon': 57,
        'heb': 58, 'hebr': 58, 'hebreeen': 58, 'hebreen': 58,
        'jak': 59, 'jac': 59, 'jacobus': 59,
        '1 pet': 60, '1 petr': 60, '1petr': 60, '1 petrus': 60,
        '2 pet': 61, '2 petr': 61, '2petr': 61, '2 petrus': 61,
        '1 joh': 62, '1joh': 62, '1 johannes': 62,
        '2 joh': 63, '2joh': 63, '2 johannes': 63,
        '3 joh': 64, '3joh': 64, '3 johannes': 64,
        'jud': 65,
        'op': 66, 'openb': 66, 'openbaringen': 66
    };

    function zoekBoekMeta(boekNaam) {
        if (!boekNaam || typeof boekNaam !== 'string') return null;
        let clean = stripDiacritics(boekNaam);
        // Normaliseer "1e Johannes" / "I Johannes" / "II Korinthe"
        clean = clean
            .replace(/^([123])(?:e|ste|de)\s+/, '$1 ')
            .replace(/^iii\s+/, '3 ')
            .replace(/^ii\s+/, '2 ')
            .replace(/^i\s+/, '1 ');

        if (BOEK_ALIASSEN[clean]) {
            return BIJBEL_BOEKEN_META[BOEK_ALIASSEN[clean] - 1] || null;
        }
        // Exacte match op diacriet-vrije officiële naam
        const exact = BIJBEL_BOEKEN_META.find(b => stripDiacritics(b.naam) === clean);
        if (exact) return exact;

        // Prefix match (alleen bij >= 3 tekens zodat "j" niet op Jozua matcht)
        if (clean.length >= 3) {
            const prefix = BIJBEL_BOEKEN_META.find(b => stripDiacritics(b.naam).startsWith(clean));
            if (prefix) return prefix;
        }
        return null;
    }

    function boekNaarNummer(boekNaam) {
        const meta = zoekBoekMeta(boekNaam);
        return meta ? meta.nr : null;
    }

    /**
     * Zet een versaanduiding ("1-16", "1 t/m 16", "1, 4 en 8", "vers 1-4") om in een Set + nette string.
     */
    function parseVersSpec(spec) {
        let s = String(spec || '').trim();
        if (!s) return { set: null, tekst: '' };
        // Normaliseer Nederlandse woorden naar standaard scheidingstekens
        s = s
            .replace(/^(?:vers(?:en)?|vs\.?)\s*/i, '')
            .replace(/\s*(?:t\/m|tot\s+en\s+met|tot)\s*/gi, '-')
            .replace(/\s*(?:\ben\b|&)\s*/gi, ', ')
            .replace(/[–—]/g, '-')
            .replace(/\s+/g, ' ')
            .trim();

        const verzen = new Set();
        const delen = [];
        s.split(',').forEach(deel => {
            const d = deel.trim();
            if (!d) return;
            const range = d.match(/^(\d+)\s*-\s*(\d+)$/);
            if (range) {
                let a = parseInt(range[1], 10);
                let b = parseInt(range[2], 10);
                if (a > b) [a, b] = [b, a];
                if (a > 0 && b - a <= 180) {
                    for (let v = a; v <= b; v++) verzen.add(v);
                    delen.push(`${a}-${b}`);
                }
            } else {
                const enkel = d.match(/^(\d+)/);
                if (enkel) {
                    const v = parseInt(enkel[1], 10);
                    if (v > 0 && v <= 200) {
                        verzen.add(v);
                        delen.push(String(v));
                    }
                }
            }
        });
        return {
            set: verzen.size > 0 ? verzen : null,
            tekst: delen.join(', ')
        };
    }

    /**
     * Parset en valideert elke Nederlandse Bijbelreferentie.
     * Ondersteunt o.a.:
     * - "Matteus 5 vers 1 t/m 16" -> Mattheüs 5:1-16
     * - "1 Korintiërs 13, 1-13"   -> 1 Korinthe 13:1-13
     * - "Psalm 23"                -> Psalmen 23 (heel hoofdstuk)
     * - "Judas 1-5"               -> Judas 1:1-5 (1-hoofdstuk boek)
     * - "Genesis 1:26 - 2:3"      -> hoofdstuk-overschrijdend (segmenten!)
     */
    function parseBijbelReferentie(invoer) {
        if (!invoer || typeof invoer !== 'string') {
            return { geldig: false, fout: 'Vul een Bijbelgedeelte in.' };
        }

        let ref = invoer
            .replace(/^\s*(?:(?:\d+e\s+)?(?:schriftlezing|bijbellezing|bijbeltekst|lezing(?:\s+(?:ot|nt))?))\s*[:\-]\s*/i, '')
            .replace(/\s*\((?:HSV|NBV21|NBV|SV|BGT|NBG51|Naardense)\)\s*/gi, ' ')
            .replace(/[–—]/g, '-')
            .replace(/\s+/g, ' ')
            .trim();

        if (!ref) return { geldig: false, fout: 'Vul een Bijbelgedeelte in.' };

        // 1. Check op hoofdstuk-overschrijdend: "Boek H1:V1 - H2:V2" (ook met "t/m" of "tot")
        const crossMatch = ref.match(/^(.+?)\s+(\d+)\s*[:.,]\s*(\d+)\s*(?:-|t\/m|tot(?:\s+en\s+met)?)\s*(\d+)\s*[:.,]\s*(\d+)$/i);
        if (crossMatch) {
            const boekMeta = zoekBoekMeta(crossMatch[1]);
            if (!boekMeta) {
                return { geldig: false, fout: `Onbekend Bijbelboek "${crossMatch[1].trim()}".` };
            }
            const h1 = parseInt(crossMatch[2], 10);
            const v1 = parseInt(crossMatch[3], 10);
            const h2 = parseInt(crossMatch[4], 10);
            const v2 = parseInt(crossMatch[5], 10);
            if (h1 < 1 || h1 > boekMeta.hoofdstukken || h2 < 1 || h2 > boekMeta.hoofdstukken) {
                return { geldig: false, fout: `${boekMeta.naam} heeft maar ${boekMeta.hoofdstukken} ${boekMeta.hoofdstukken === 1 ? 'hoofdstuk' : 'hoofdstukken'}.` };
            }
            if (h2 < h1 || (h2 - h1) > 5) {
                return { geldig: false, fout: 'Ongeldig hoofdstukbereik.' };
            }
            const segmenten = [];
            for (let h = h1; h <= h2; h++) {
                segmenten.push({
                    hoofdstuk: h,
                    vanVers: h === h1 ? v1 : 1,
                    totVers: h === h2 ? v2 : null
                });
            }
            const weergaveBoek = boekMeta.nr === 19 ? 'Psalm' : boekMeta.naam;
            return {
                geldig: true,
                boek: boekMeta.naam,
                boekNr: boekMeta.nr,
                hoofdstuk: h1,
                eindHoofdstuk: h2,
                verzenSet: null,
                segmenten,
                maxHoofdstukken: boekMeta.hoofdstukken,
                genormaliseerd: `${weergaveBoek} ${h1}:${v1}-${h2}:${v2}`
            };
        }

        // 1b. Speciale ondersteuning voor 1-hoofdstuk boeken met versbereik zonder "1:" (bijv. "Judas 1-5" of "Filemon 4 t/m 7")
        const enkelHoofdstukRangeMatch = ref.match(/^(.+?)\s+(\d+\s*(?:-|t\/m|tot(?:\s+en\s+met)?|,|\ben\b|&).+)$/i);
        if (enkelHoofdstukRangeMatch) {
            const meta1 = zoekBoekMeta(enkelHoofdstukRangeMatch[1]);
            if (meta1 && meta1.hoofdstukken === 1) {
                const vp = parseVersSpec(enkelHoofdstukRangeMatch[2]);
                if (vp.set) {
                    return {
                        geldig: true,
                        boek: meta1.naam,
                        boekNr: meta1.nr,
                        hoofdstuk: 1,
                        eindHoofdstuk: 1,
                        verzenSet: vp.set,
                        segmenten: [{ hoofdstuk: 1, verzenSet: vp.set }],
                        maxHoofdstukken: 1,
                        genormaliseerd: `${meta1.naam} 1:${vp.tekst}`
                    };
                }
            }
        }

        // 2. Standaard patroon: "Boek H" gevolgd door optioneel ": verzen", ". verzen", ", verzen" of "vers/vs. verzen"
        const stdMatch = ref.match(/^(.+?)\s+(\d+)(?:\s*(?::|\.|,|vers(?:en)?|vs\.?)\s*(.+))?$/i);
        if (!stdMatch) {
            // Misschien alleen een boeknaam zonder hoofdstuk?
            const enkelBoek = zoekBoekMeta(ref);
            if (enkelBoek) {
                if (enkelBoek.hoofdstukken === 1) {
                    return {
                        geldig: true,
                        boek: enkelBoek.naam,
                        boekNr: enkelBoek.nr,
                        hoofdstuk: 1,
                        eindHoofdstuk: 1,
                        verzenSet: null,
                        segmenten: [{ hoofdstuk: 1, verzenSet: null }],
                        maxHoofdstukken: 1,
                        genormaliseerd: `${enkelBoek.naam} 1`
                    };
                }
                return { geldig: false, fout: `Vul ook een hoofdstuk in voor ${enkelBoek.naam} (1–${enkelBoek.hoofdstukken}).` };
            }
            return { geldig: false, fout: 'Gebruik bijv. "Mattheüs 5:1-16" of kies uit de dropdown.' };
        }

        const boekMeta = zoekBoekMeta(stdMatch[1]);
        if (!boekMeta) {
            return { geldig: false, fout: `Onbekend Bijbelboek "${stdMatch[1].trim()}".` };
        }

        let hoofdstuk = parseInt(stdMatch[2], 10);
        let versRest = (stdMatch[3] || '').trim();

        // Speciale check voor 1-hoofdstuk boeken (bijv. "Judas 1-5" of "Filemon 4-7" zonder "1:")
        if (boekMeta.hoofdstukken === 1 && !versRest) {
            // Check of de ruwe invoer na het boek eigenlijk een versbereik was, bijv. "Judas 1-5"
            const enkelHRange = ref.match(/^.+?\s+(\d+\s*(?:-|t\/m|,|\ben\b).+)$/i);
            if (enkelHRange) {
                hoofdstuk = 1;
                versRest = enkelHRange[1];
            } else if (hoofdstuk > 1) {
                // "Judas 4" betekent vers 4 van hoofdstuk 1
                versRest = String(hoofdstuk);
                hoofdstuk = 1;
            }
        }

        if (hoofdstuk < 1 || hoofdstuk > boekMeta.hoofdstukken) {
            return {
                geldig: false,
                fout: `${boekMeta.naam} heeft maar ${boekMeta.hoofdstukken} ${boekMeta.hoofdstukken === 1 ? 'hoofdstuk' : 'hoofdstukken'} (niet ${hoofdstuk}).`
            };
        }

        const versParsed = parseVersSpec(versRest);
        if (versRest && !versParsed.set) {
            return { geldig: false, fout: `Kon de verzen "${versRest}" niet herkennen (gebruik bijv. 1-16 of 1, 4).` };
        }

        const weergaveBoek = boekMeta.nr === 19 ? 'Psalm' : boekMeta.naam;
        const genormaliseerd = versParsed.tekst
            ? `${weergaveBoek} ${hoofdstuk}:${versParsed.tekst}`
            : `${weergaveBoek} ${hoofdstuk}`;

        return {
            geldig: true,
            boek: boekMeta.naam,
            boekNr: boekMeta.nr,
            hoofdstuk,
            eindHoofdstuk: hoofdstuk,
            verzenSet: versParsed.set,
            segmenten: [{ hoofdstuk, verzenSet: versParsed.set }],
            maxHoofdstukken: boekMeta.hoofdstukken,
            genormaliseerd
        };
    }

    const api = {
        BIJBEL_BOEKEN_META,
        zoekBoekMeta,
        boekNaarNummer,
        parseVersSpec,
        parseBijbelReferentie
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.BijbelRef = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
