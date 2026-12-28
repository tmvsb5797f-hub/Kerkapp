/**
 * Modulaire liturgie-import & privacy-helper voor Liturgie Assistent Pro.
 * Werkt zowel in de browser (via window.*) als in Node.js (via module.exports voor tests).
 */
(function (root) {
    'use strict';

    const STANDAARD_BIJBELBOEKEN = [
        "Genesis", "Exodus", "Leviticus", "Numeri", "Deuteronomium", "Jozua", "Richteren", "Ruth",
        "1 Samuël", "2 Samuël", "1 Koningen", "2 Koningen", "1 Kronieken", "2 Kronieken", "Ezra",
        "Nehemia", "Esther", "Job", "Psalmen", "Spreuken", "Prediker", "Hooglied", "Jesaja",
        "Jeremia", "Klaagliederen", "Ezechiël", "Daniël", "Hosea", "Joël", "Amos", "Obadja",
        "Jona", "Micha", "Nahum", "Habakuk", "Zefanja", "Haggai", "Zacharia", "Maleachi",
        "Mattheüs", "Markus", "Lukas", "Johannes", "Handelingen", "Romeinen", "1 Korinthe",
        "2 Korinthe", "Galaten", "Efeze", "Filippenzen", "Kolossensen", "1 Thessalonicensen",
        "2 Thessalonicensen", "1 Timotheüs", "2 Timotheüs", "Titus", "Filemon", "Hebreeën",
        "Jakobus", "1 Petrus", "2 Petrus", "1 Johannes", "2 Johannes", "3 Johannes", "Judas", "Openbaring"
    ];

    /**
     * Lokaal Privacy Shield (AVG/GDPR): filtert pastorale/medische alinea's
     * voordat tekst naar een externe AI wordt verstuurd.
     */
    function filterPastoraleGevoeligeGegevens(ruweTekst) {
        if (!ruweTekst || typeof ruweTekst !== 'string') {
            return { opgeschoondeTekst: '', gefilterdeAantal: 0 };
        }

        const pastoraleRegex = /\b(voorbede[n]?|zieke[n]?|ziekenhuis|ziekenboeg|ziekenbezoek|overleden|overlijden|in\s+memoriam|rouw|rouwbeklag|begrafenis|crematie|pastoraat|pastorale|pastoraal|gedoopt|doopdienst|doopouder[s]?|huwelijk|trouwdienst|trouwbelofte|gebedspunten|gebedspunt|afkondiging(en)?|jarigen|mededeling(en)?)\b/i;
        const liturgieRegex = /\b(psalm|ps\b|lied|liederen|gezang|weerklank|op\s*toonhoogte|dnp|opwekking|schriftlezing|lezing|bijbelgedeelte|bijbellezing|hsv|nbv|nbg|slotlied|aanvangslied|intredelied)\b/i;

        const regels = ruweTekst.split(/\r?\n/);
        let gefilterdeAantal = 0;
        const behoudenRegels = [];

        regels.forEach(regel => {
            const getrimd = regel.trim();
            if (!getrimd) {
                behoudenRegels.push(regel);
                return;
            }

            const isPastoraal = pastoraleRegex.test(getrimd);
            const isLiturgie = liturgieRegex.test(getrimd);

            if (isPastoraal && !isLiturgie) {
                gefilterdeAantal++;
                behoudenRegels.push('[... pastorale alinea gefilterd door lokaal Privacy Shield ...]');
            } else {
                behoudenRegels.push(regel);
            }
        });

        return {
            opgeschoondeTekst: behoudenRegels.join('\n'),
            gefilterdeAantal
        };
    }

    /**
     * Extraheert veilig een JSON-array uit een AI-antwoord (ook bij markdown-blokken of extra tekst).
     */
    function parseJsonArraySafe(rawText) {
        if (!rawText || typeof rawText !== 'string') return null;
        const cleaned = rawText.replace(/^```json/i, '').replace(/^```/, '').replace(/```$/, '').trim();
        try {
            const parsed = JSON.parse(cleaned);
            if (Array.isArray(parsed)) return parsed;
        } catch (e) {}
        const start = cleaned.indexOf('[');
        const end = cleaned.lastIndexOf(']');
        if (start !== -1 && end > start) {
            try {
                const parsed = JSON.parse(cleaned.slice(start, end + 1));
                if (Array.isArray(parsed)) return parsed;
            } catch (e) {}
        }
        return null;
    }

    /**
     * Lokale fallback-parser voor kerkelijke liturgieën (Zang + Schriftlezing).
     */
    function parseLiturgieLokaal(tekst, options) {
        if (!tekst || !tekst.trim()) return [];
        const opts = options || {};
        const boekenLijst = Array.isArray(opts.bijbelBoeken)
            ? opts.bijbelBoeken
            : (typeof root.bijbelBoeken !== 'undefined' && Array.isArray(root.bijbelBoeken) ? root.bijbelBoeken : STANDAARD_BIJBELBOEKEN);
        const expandeer = typeof opts.expandeerLiedAfkorting === 'function'
            ? opts.expandeerLiedAfkorting
            : (typeof root.expandeerLiedAfkorting === 'function' ? root.expandeerLiedAfkorting : null);
        const extractVerzen = typeof opts.extractVersNummers === 'function'
            ? opts.extractVersNummers
            : (typeof root.extractVersNummers === 'function'
                ? root.extractVersNummers
                : (typeof root.extractVersNummersUitTitel === 'function' ? root.extractVersNummersUitTitel : null));

        const boekAliasMap = [
            [/\b(?:gen|ge)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Genesis'],
            [/\b(?:exod|ex)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Exodus'],
            [/\b(?:lev)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Leviticus'],
            [/\b(?:num)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Numeri'],
            [/\b(?:deut|dt)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Deuteronomium'],
            [/\b(?:joz)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Jozua'],
            [/\b(?:richt)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Richteren'],
            [/\b(1\s*sam|1\s*samu[eë]l)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Samuël'],
            [/\b(2\s*sam|2\s*samu[eë]l)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Samuël'],
            [/\b(1\s*kon)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Koningen'],
            [/\b(2\s*kon)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Koningen'],
            [/\b(1\s*kron)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Kronieken'],
            [/\b(2\s*kron)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Kronieken'],
            [/\b(?:neh)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Nehemia'],
            [/\b(?:est)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Esther'],
            [/\b(?:spr)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Spreuken'],
            [/\b(?:pred)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Prediker'],
            [/\b(?:jes)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Jesaja'],
            [/\b(?:jer)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Jeremia'],
            [/\b(?:ez|eze)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Ezechiël'],
            [/\b(?:dan)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Daniël'],
            [/\b(?:hos)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Hosea'],
            [/\b(?:mic)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Micha'],
            [/\b(?:hab)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Habakuk'],
            [/\b(?:zach)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Zacharia'],
            [/\b(?:mal)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Maleachi'],
            [/\b(?:matt?|mt)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Mattheüs'],
            [/\b(?:marc?|mark|mc|mk)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Markus'],
            [/\b(?:luk|luc|lc)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Lukas'],
            [/\b(?:joh|jh)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Johannes'],
            [/\b(?:hand)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Handelingen'],
            [/\b(?:rom)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Romeinen'],
            [/\b(1\s*kor)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Korinthe'],
            [/\b(2\s*kor)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Korinthe'],
            [/\b(?:gal)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Galaten'],
            [/\b(?:ef|efe)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Efeze'],
            [/\b(?:fil|filip)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Filippenzen'],
            [/\b(?:kol)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Kolossensen'],
            [/\b(1\s*thess?)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Thessalonicensen'],
            [/\b(2\s*thess?)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Thessalonicensen'],
            [/\b(1\s*tim)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Timotheüs'],
            [/\b(2\s*tim)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Timotheüs'],
            [/\b(?:tit)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Titus'],
            [/\b(?:filem|film)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Filemon'],
            [/\b(?:hebr?)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Hebreeën'],
            [/\b(?:jak)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Jakobus'],
            [/\b(1\s*petr?|1\s*pt)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Petrus'],
            [/\b(2\s*petr?|2\s*pt)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Petrus'],
            [/\b(1\s*joh|1\s*jh)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '1 Johannes'],
            [/\b(2\s*joh|2\s*jh)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '2 Johannes'],
            [/\b(3\s*joh|3\s*jh)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, '3 Johannes'],
            [/\b(?:openb|opb)\.?\s+(\d+\s*:\s*[\d,\-\sen]+)/i, 'Openbaring']
        ];

        const volleBoeken = boekenLijst.slice().sort((a, b) => b.length - a.length);
        const resultaten = [];
        const segmenten = tekst.split(/\r?\n|;/).map(s => s.trim()).filter(Boolean);

        for (const seg of segmenten) {
            let matched = false;
            const schoon = seg.replace(/^(?:[-•*]|\d+[.)])\s*/, '').trim();
            if (!schoon) continue;

            // 0. Herken expliciet collecte-moment (automatische Collecte QR-dia op de juiste plek!)
            const collecteMatch = schoon.length <= 85 && schoon.match(/^(?:(?:1e|2e|3e)?\s*collecte(?:n|moment)?|inzameling\s+(?:der|van(?:\s+de)?)\s+gaven|dankoffer)(?:\s*[:\-–—|]\s*(.+)|\s+voor\s+(.+))?$/i);
            if (collecteMatch) {
                const doel = (collecteMatch[1] || collecteMatch[2] || '').trim();
                resultaten.push({
                    type: 'QR',
                    titel: doel ? `Collecte: ${doel}` : 'Collecte',
                    doel,
                    origineel: schoon,
                    verzen: []
                });
                continue;
            }

            // 0b. Negeer verkondiging/preek/thema-regels (zodat "Verkondiging over Lucas 2:17" geen extra Schriftlezing wordt)
            if (/^(?:verkondiging|preek(?:tekst)?|overdenking|meditatie|thema)\b/i.test(schoon)) {
                continue;
            }

            // 1. Check eerst of het een lied is (tenzij expliciet gemarkeerd als Schriftlezing/Bijbellezing)
            const isExplicieteLezing = /^(?:(?:\d+e\s+)?(?:schrift)?lezing|bijbellezing|bijbeltekst)\b/i.test(schoon);
            const liedMatch = !isExplicieteLezing && schoon.match(/\b(DNP\s*(?:Psalm|Ps\.?)\s*\d+[a-z]?|Psalm(?:en)?\s*\d+[a-z]?|Ps\.?\s*\d+[a-z]?|Weerklank(?:\s+(?:Lied|Psalm))?\s*\d+[a-z]?|WK\s*\d+[a-z]?|LW\s*\d+[a-z]?|PW\s*\d+[a-z]?|WL\s*\d+[a-z]?|Op\s+Toonhoogte\s*\d+[a-z]?|OTH\s*\d+[a-z]?|Opwekking(?:\s+Lied)?\s*\d+[a-z]?|Opw\.?\s*\d+[a-z]?|Liedboek\s*\d+[a-z]?|LB\s*\d+[a-z]?|Lied\s*\d+[a-z]?|Gezang\s*\d+[a-z]?|Gez\.?\s*\d+[a-z]?|GK\s*\d+[a-z]?|ELB?\s*\d+[a-z]?|Joh\.?\s*de\s*Heer\s*\d+[a-z]?|JdH\s*\d+[a-z]?|Hemelhoog\s*\d+[a-z]?|HH\s*\d+[a-z]?|Sela\s+[^\d,;]+)\b/i);
            if (liedMatch) {
                let basis = liedMatch[1].replace(/\s+/g, ' ').trim();
                if (expandeer) {
                    basis = expandeer(basis);
                }
                const rest = schoon.slice(liedMatch.index + liedMatch[0].length);
                // Herken DNP / Nieuwe Berijming ook als het achter de versnummers staat (bijv. "Psalm 45: 1 en 4 DNP" of "Psalm 145: 2.4. (N)")
                const isNieuwDnp = /\bDNP\b|\(\s*(?:N|NB|DNP)\s*\)|\bNB\b/i.test(rest);
                const isOudOb = /\bOB\b|\(\s*(?:O|OB|1773)\s*\)/i.test(rest);
                if (/^Psalm\s+\d/i.test(basis) && !/^DNP\b/i.test(basis) && isNieuwDnp && !isOudOb) {
                    basis = 'DNP ' + basis;
                }
                const verzen = extractVerzen ? extractVerzen(rest || schoon) : [];
                resultaten.push({ type: 'Zang', titel: basis, origineel: schoon, verzen });
                continue;
            }

            // 1b. Open zang-placeholder zonder bundelnummer (bijv. "Zingen: lied door jongeren opgegeven") zodat niets vergeten wordt
            const openZangMatch = !isExplicieteLezing && schoon.match(/^(?:zingen|aanvangslied|slotlied|intredelied|voorzang|zang)\s*[:\-–—]\s*(.+)$/i);
            if (openZangMatch) {
                const omschrijving = openZangMatch[1].trim();
                if (omschrijving.length >= 3 && omschrijving.length <= 90) {
                    const titelNetjes = omschrijving.charAt(0).toUpperCase() + omschrijving.slice(1);
                    resultaten.push({ type: 'Zang', titel: titelNetjes, origineel: schoon, verzen: [] });
                    continue;
                }
            }

            // 2. Gebruik centrale BijbelRef-parser (indien beschikbaar) voor alle spellingvarianten, t/m, komma-notatie, enz.
            const bijbelParser = typeof opts.parseBijbelReferentie === 'function'
                ? opts.parseBijbelReferentie
                : (root.BijbelRef && typeof root.BijbelRef.parseBijbelReferentie === 'function' ? root.BijbelRef.parseBijbelReferentie : null);
            // Strip voorvoegsels ("Schriftlezing | ", "Schriftlezing 1:", "1e lezing:") en achtervoegsels ("door een gemeentelid", "(HSV)")
            const bijbelKandidaatVol = schoon
                .replace(/^(?:(?:\d+e\s+)?(?:schrift)?lezing|bijbellezing|bijbeltekst)(?:\s+\d+)?\s*(?:[|:–—\-]\s*|\s+)/i, '')
                .replace(/\s+door\s+.+$/i, '')
                .replace(/\s*\([^)]*\)\s*$/g, '')
                .trim();

            // Splits meerdere losse Bijbelboeken op één regel (bijv. "Johannes 3:16-17 & 1 Johannes 4:7-10")
            const losseBijbelDelen = (bijbelKandidaatVol || schoon)
                .split(/\s*(?:&|\+|\ben\b)\s*(?=(?:[1-3]\s*)?[A-Za-z\u00C0-\u017E]{2,}\.?\s+\d+\s*:)/i)
                .map(s => s.trim())
                .filter(Boolean);

            if (bijbelParser) {
                let bijbelGevonden = 0;
                for (const bijbelKandidaat of losseBijbelDelen) {
                    // Samengestelde meervoudige hoofdstuk-lezing op één regel (bijv. "Handelingen 3:1-10, 4:1-4 en 29-31" of "Handelingen 3:1-10 en 4:1-4")
                    const multiHoofdstukMatch = bijbelKandidaat.match(/^([1-3]?\s*[A-Za-z\u00C0-\u017E.\s]+?)\s+(\d+\s*:\s*.+(?:,\s*|\s+en\s+|\s*&\s*)\d+\s*:\s*.+)$/i);
                    if (multiHoofdstukMatch) {
                        const boekDeel = multiHoofdstukMatch[1].trim();
                        const restDeel = multiHoofdstukMatch[2].trim();
                        const hoofdstukDelen = restDeel.split(/(?:,\s*|\s+en\s+|\s*&\s*)(?=\d+\s*:)/i).map(s => s.trim()).filter(Boolean);
                        let toegevoegd = 0;
                        for (const hd of hoofdstukDelen) {
                            const hMatch = hd.match(/^(\d+)\s*:\s*(.+)$/);
                            if (!hMatch) continue;
                            const hNr = hMatch[1];
                            const versGroepen = hMatch[2].split(/(?:,\s*|\s+en\s+)/i).map(s => s.trim()).filter(Boolean);
                            for (const vg of versGroepen) {
                                const subRes = bijbelParser(`${boekDeel} ${hNr}:${vg}`);
                                if (subRes && subRes.geldig && subRes.genormaliseerd) {
                                    resultaten.push({ type: 'Schriftlezing', titel: `${subRes.genormaliseerd} (HSV)`, origineel: schoon, verzen: [] });
                                    toegevoegd++;
                                    bijbelGevonden++;
                                }
                            }
                        }
                        if (toegevoegd > 0) continue;
                    }

                    const bRes = bijbelParser(bijbelKandidaat);
                    if (bRes && bRes.geldig && bRes.genormaliseerd) {
                        resultaten.push({ type: 'Schriftlezing', titel: `${bRes.genormaliseerd} (HSV)`, origineel: schoon, verzen: [] });
                        bijbelGevonden++;
                    }
                }
                if (bijbelGevonden > 0) continue;
            }

            const stripAccenten = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            for (const deel of losseBijbelDelen) {
                const deelZonderAccenten = stripAccenten(deel);
                let deelMatched = false;
                for (const boek of volleBoeken) {
                    const esc = stripAccenten(boek).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const re = new RegExp(`\\b${esc}\\s+(\\d+\\s*:\\s*[\\d,\\-\\sen]+)`, 'i');
                    const m = deelZonderAccenten.match(re);
                    if (m) {
                        const ref = m[1].replace(/\s+/g, ' ').replace(/\s*:\s*/, ':').trim();
                        resultaten.push({ type: 'Schriftlezing', titel: `${boek} ${ref} (HSV)`, origineel: schoon, verzen: [] });
                        matched = true;
                        deelMatched = true;
                        break;
                    }
                }
                if (deelMatched) continue;

                for (const [re, boekNaam] of boekAliasMap) {
                    const m = deelZonderAccenten.match(re);
                    if (m) {
                        const refRaw = m[m.length - 1];
                        const ref = refRaw.replace(/\s+/g, ' ').replace(/\s*:\s*/, ':').trim();
                        resultaten.push({ type: 'Schriftlezing', titel: `${boekNaam} ${ref} (HSV)`, origineel: schoon, verzen: [] });
                        matched = true;
                        break;
                    }
                }
            }
            if (matched) continue;
        }
        return resultaten;
    }

    /**
     * Trekt foutieve coupletkopjes in een losse liedtekst automatisch recht naar "1.\n...", "2.\n...".
     * Herkent o.a. "Psalm 102:1", "Weerklank 260:1", "111:1\n\nTekst...", "Vers 1", "Couplet 2", "1:", "1)".
     * Optioneel: als er meerdere liederen tegelijk geplakt zijn (bijv. 109:1..7 en 111:1..5) en `optioneleTitel`
     * bevat een liednummer (bijv. "Weerklank Lied 111"), dan wordt automatisch alleen dat lied eruit gehaald.
     */
    function normaliseerLiedTekstKopjes(rawTekst, optioneleTitel) {
        if (!rawTekst || typeof rawTekst !== 'string') return '';
        let cleaned = rawTekst
            .replace(/\u00A0/g, ' ')
            .replace(/\r\n?/g, '\n')
            // Liedbundels Online gebruikt underscores voor zang-ligaturen (bijv. "de_aarde" -> "de aarde")
            .replace(/([A-Za-z\u00C0-\u017E])_([A-Za-z\u00C0-\u017E])/g, '$1 $2')
            .trim();
        if (!cleaned) return '';

        // Als iemand per ongeluk meerdere liederen in Liedbundels Online-formaat plakt (bijv. 109:1, 111:1, 426:1)
        // en we kennen het gezochte liednummer uit de titel, filter dan direct dat ene lied eruit.
        if (optioneleTitel && typeof optioneleTitel === 'string') {
            const titelNrMatch = optioneleTitel.match(/\b(\d+[a-zA-Z]?)\b/);
            if (titelNrMatch) {
                const gezochtNr = titelNrMatch[1].toLowerCase();
                const multiSongs = parseBulkLiederenTekst(cleaned);
                const songKeys = Object.keys(multiSongs);
                if (songKeys.length > 1) {
                    const matchKey = songKeys.find(k => k.toLowerCase() === gezochtNr);
                    if (matchKey && Array.isArray(multiSongs[matchKey]) && multiSongs[matchKey].length > 0) {
                        cleaned = multiSongs[matchKey].join('\n\n');
                    }
                }
            }
        }

        const regels = cleaned.split('\n');
        const out = [];
        let wachtOpEersteRegelNaKopje = false;

        const bundelPrefixRe = /^(?:(?:DNP\s*)?(?:Psalm(?:en)?|Ps\.?|Weerklank(?:\s+Lied)?|Op\s+Toonhoogte|OTH|Opwekking|Opw\.?|Liedboek|Lied|Gezang|Gez\.?|Hemelhoog|HH|ELB|JdH)\s+)?\d+[a-zA-Z]?\s*(?::|\b(?:vers|couplet|vs\.?)\s+)\s*(\d{1,2})\.?\.?(?:\s+(.*))?$/i;
        const versWoordRe = /^(?:Vers|Couplet|Strofe)\s+(\d{1,2})\s*[:.]?(?:\s+(.*))?$/i;
        const losNummerRe = /^(\d{1,2})\s*[:)]\s*(.*)$/;
        const inlinePuntRe = /^(\d{1,2})\.\s+(.+)$/;
        const enkelPuntKopjeRe = /^(\d{1,2})\.$/;

        for (let i = 0; i < regels.length; i++) {
            const trimmed = regels[i].trim();
            if (!trimmed) {
                // Sla lege regels direct na een coupletkopje ("111:1\n\nNu daagt...") over!
                if (wachtOpEersteRegelNaKopje) continue;
                if (out.length > 0 && out[out.length - 1] !== '') {
                    out.push('');
                }
                continue;
            }

            let versNr = null;
            let restTekst = '';

            let m = trimmed.match(bundelPrefixRe);
            if (m) {
                versNr = parseInt(m[1], 10);
                restTekst = (m[2] || '').trim();
            } else if ((m = trimmed.match(versWoordRe))) {
                versNr = parseInt(m[1], 10);
                restTekst = (m[2] || '').trim();
            } else if ((m = trimmed.match(losNummerRe))) {
                versNr = parseInt(m[1], 10);
                restTekst = (m[2] || '').trim();
            } else if ((m = trimmed.match(inlinePuntRe))) {
                versNr = parseInt(m[1], 10);
                restTekst = (m[2] || '').trim();
            } else if ((m = trimmed.match(enkelPuntKopjeRe))) {
                versNr = parseInt(m[1], 10);
                restTekst = '';
            }

            if (versNr !== null && versNr >= 1 && versNr <= 99) {
                if (out.length > 0 && out[out.length - 1] !== '') {
                    out.push('');
                }
                out.push(`${versNr}.`);
                if (restTekst) {
                    out.push(restTekst);
                    wachtOpEersteRegelNaKopje = false;
                } else {
                    wachtOpEersteRegelNaKopje = true;
                }
            } else {
                out.push(trimmed);
                wachtOpEersteRegelNaKopje = false;
            }
        }

        while (out.length > 0 && out[out.length - 1] === '') out.pop();
        return out.join('\n');
    }

    /**
     * Parser voor bulk-liederen in liedbundelsonline-formaat (bijv. "260:1" of "Psalm 102:1").
     */
    function parseBulkLiederenTekst(rawText) {
        if (!rawText || typeof rawText !== 'string') return {};
        const cleaned = rawText.replace(/\u00A0/g, ' ').replace(/\r\n?/g, '\n');
        const lines = cleaned.split('\n');
        const songs = {};
        let currentSong = null;
        let currentVerse = null;
        let currentText = [];

        function saveCurrent() {
            if (currentSong && currentVerse && currentText.length > 0) {
                if (!songs[currentSong]) songs[currentSong] = [];
                const joinedText = currentText.join('\n').trim();
                if (joinedText) {
                    songs[currentSong].push(currentVerse + '.\n' + joinedText);
                }
            }
        }

        const headerRe = /^(?:(?:DNP\s*)?(?:Psalm(?:en)?|Ps\.?|Weerklank(?:\s+Lied)?|Op\s+Toonhoogte|OTH|Opwekking|Opw\.?|Liedboek|Lied|Gezang|Gez\.?|Hemelhoog|HH|ELB|JdH)\s+)?([A-Za-z0-9]+)\s*:\s*(\d+)\.?(?:\s+(.*))?$/i;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            const match = line.match(headerRe);
            if (match && /\d/.test(match[1])) {
                saveCurrent();
                currentSong = match[1];
                currentVerse = match[2];
                currentText = [];
                if (match[3] && match[3].trim()) {
                    currentText.push(match[3].trim());
                }
            } else if (line === '') {
                if (currentText.length > 0 && currentText[currentText.length - 1] !== '') {
                    currentText.push(line);
                }
            } else {
                if (currentSong) currentText.push(line);
            }
        }
        saveCurrent();
        return songs;
    }

    /**
     * Controleert of een geplakte liedtekst (bijv. van Liedbundels Online: "344:1 ...")
     * overeenkomt met het doel-liednummer (bijv. "Weerklank Lied 555").
     * Voorkomt dat per ongeluk de tekst van lied 344 onder lied 555 wordt opgeslagen.
     */
    function controleerLiedNummerMismatch(ruweTekst, doelTitel) {
        const titel = String(doelTitel || '').trim();
        const tekst = String(ruweTekst || '').trim();
        const doelMatch = titel.match(/\b(\d+[a-zA-Z]?)\b/);
        const verwachtNr = doelMatch ? doelMatch[1] : null;
        if (!verwachtNr || !tekst) {
            return { status: 'ok', verwachtNr, gevondenNummers: [] };
        }

        const gevondenSet = new Set();
        // 1. Check Liedbundels Online / "344:1" headers via parseBulkLiederenTekst
        const bulkSongs = parseBulkLiederenTekst(tekst);
        Object.keys(bulkSongs).forEach(k => {
            if (/\d/.test(k)) gevondenSet.add(k.trim());
        });

        // 2. Check losse bundel-kopregels op het begin van een regel (bijv. "Weerklank 344", "Psalm 344", "Lied 344")
        const kopRe = /^(?:(?:DNP\s*)?(?:Psalm(?:en)?|Ps\.?|Weerklank(?:\s+(?:Lied|Psalm))?|WK|LW|PW|Op\s+Toonhoogte|OTH|Opwekking(?:\s+Lied)?|Opw\.?|Liedboek|LB|Lied|Gezang|Gez\.?|Hemelhoog|HH|ELB?|JdH)\s+)(\d+[a-zA-Z]?)(?:\b|\s*[:\-–—])/i;
        tekst.split(/\r?\n/).forEach(regel => {
            const m = regel.trim().match(kopRe);
            if (m && m[1]) gevondenSet.add(m[1].trim());
        });

        const gevondenNummers = Array.from(gevondenSet);
        if (gevondenNummers.length === 0) {
            return { status: 'ok', verwachtNr, gevondenNummers: [] };
        }

        const verwachtLower = verwachtNr.toLowerCase();
        const bevatVerwacht = gevondenNummers.some(n => n.toLowerCase() === verwachtLower);
        if (bevatVerwacht) {
            return {
                status: gevondenNummers.length > 1 ? 'multi_filtered' : 'ok',
                verwachtNr,
                gevondenNummers
            };
        }

        const primairGevondenNr = gevondenNummers[0];
        const voorgesteldTitel = titel.replace(new RegExp(`\\b${verwachtNr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), primairGevondenNr);
        return {
            status: 'mismatch',
            verwachtNr,
            gevondenNummers,
            primairGevondenNr,
            voorgesteldTitel
        };
    }

    const api = {
        filterPastoraleGevoeligeGegevens,
        parseJsonArraySafe,
        parseLiturgieLokaal,
        normaliseerLiedTekstKopjes,
        parseBulkLiederenTekst,
        controleerLiedNummerMismatch
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        Object.keys(api).forEach(k => {
            root[k] = api[k];
        });
    }
})(typeof window !== 'undefined' ? window : globalThis);
