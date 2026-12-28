/**
 * Geautomatiseerde test-suite voor Liturgie Assistent Pro.
 * Uitvoeren met: node tests/run-tests.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const liturgieImport = require(path.join(ROOT, 'js', 'liturgie-import.js'));
const liederenEngine = require(path.join(ROOT, 'js', 'liederen-engine.js'));
const preflightCheck = require(path.join(ROOT, 'js', 'preflight-check.js'));

let geslaagd = 0;
let gefaald = 0;

function test(naam, fn) {
    try {
        fn();
        geslaagd++;
        console.log(`  ✓ ${naam}`);
    } catch (err) {
        gefaald++;
        console.error(`  ✗ ${naam}`);
        console.error(`    ${err.stack || err.message}`);
    }
}

console.log('\n1. HTML & Script Structuurtests');

['index.html', 'import_tool.html', 'uitleg_video.html', 'over.html'].forEach(file => {
    const filePath = path.join(ROOT, file);
    test(`${file}: <div> tags in balans`, () => {
        const html = fs.readFileSync(filePath, 'utf8');
        const opens = (html.match(/<div\b/g) || []).length;
        const closes = (html.match(/<\/div>/g) || []).length;
        assert.strictEqual(opens, closes, `${file}: ${opens} <div vs ${closes} </div>`);
    });

    test(`${file}: inline <script> en JSON-LD syntaxis geldig`, () => {
        const html = fs.readFileSync(filePath, 'utf8');
        const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
        scripts.forEach((m, i) => {
            const attrs = m[1];
            if (/src=/.test(attrs)) return;
            if (/application\/ld\+json/.test(attrs)) {
                JSON.parse(m[2]);
            } else {
                new Function(m[2]);
            }
        });
    });
});

console.log('\n2. JS Modules & Service Worker');

test('Alle js/*.js bestanden en service-worker.js hebben geldige JS-syntaxis', () => {
    const jsDir = path.join(ROOT, 'js');
    const files = fs.readdirSync(jsDir).filter(f => f.endsWith('.js')).map(f => path.join(jsDir, f));
    files.push(path.join(ROOT, 'service-worker.js'));
    files.forEach(f => {
        const src = fs.readFileSync(f, 'utf8');
        new Function(src);
    });
});

test('Service Worker APP_SHELL bestanden bestaan allemaal op schijf', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
    const match = sw.match(/const\s+APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
    assert.ok(match, 'APP_SHELL niet gevonden in service-worker.js');
    const entries = [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    assert.ok(entries.length >= 5, 'APP_SHELL bevat te weinig entries');
    entries.forEach(entry => {
        if (entry === './') return;
        const target = path.join(ROOT, entry.replace(/^\.\//, ''));
        assert.ok(fs.existsSync(target), `APP_SHELL entry ontbreekt: ${entry}`);
    });
});

console.log('\n3. Unit-tests: js/liturgie-import.js');

test('Privacy Shield filtert pastorale regels maar behoudt liturgie', () => {
    const input = [
        'Aanvangslied: Psalm 84: 1, 3',
        'Voorbede voor zieke broeder Jansen in het ziekenhuis',
        'Schriftlezing: Romeinen 8:31-39',
        'Afkondigingen: jarigen deze week'
    ].join('\n');
    const res = liturgieImport.filterPastoraleGevoeligeGegevens(input);
    assert.strictEqual(res.gefilterdeAantal, 2);
    assert.ok(res.opgeschoondeTekst.includes('Psalm 84: 1, 3'));
    assert.ok(res.opgeschoondeTekst.includes('Romeinen 8:31-39'));
    assert.ok(!res.opgeschoondeTekst.includes('Jansen'));
    assert.ok(!res.opgeschoondeTekst.includes('jarigen'));
});

test('parseJsonArraySafe verwerkt JSON, codeblokken en omringende tekst', () => {
    assert.deepStrictEqual(liturgieImport.parseJsonArraySafe('[{"a":1}]'), [{ a: 1 }]);
    assert.deepStrictEqual(liturgieImport.parseJsonArraySafe('```json\n[{"type":"Zang"}]\n```'), [{ type: 'Zang' }]);
    assert.deepStrictEqual(liturgieImport.parseJsonArraySafe('Hier is het resultaat:\n[{"x":2}]\nVeel succes!'), [{ x: 2 }]);
    assert.strictEqual(liturgieImport.parseJsonArraySafe('geen json'), null);
});

test('parseLiturgieLokaal herkent psalmen, liederen en Bijbelteksten (ook afgekort)', () => {
    const tekst = [
        '1. Zingen: Psalm 84: 1, 3 en 5',
        'Mededelingen en collecte',
        'Schriftlezing: Rom. 8:31-39',
        'Zingen: Weerklank 123: 1-3',
        'Lezing: 1 Kor. 13:1-13',
        'Slotlied: Opwekking 710'
    ].join('\n');
    const items = liturgieImport.parseLiturgieLokaal(tekst);
    assert.strictEqual(items.length, 5);
    assert.strictEqual(items[0].type, 'Zang');
    assert.strictEqual(items[0].titel, 'Psalm 84');
    assert.strictEqual(items[1].type, 'Schriftlezing');
    assert.strictEqual(items[1].titel, 'Romeinen 8:31-39 (HSV)');
    assert.strictEqual(items[2].type, 'Zang');
    assert.strictEqual(items[2].titel, 'Weerklank 123');
    assert.strictEqual(items[3].type, 'Schriftlezing');
    assert.strictEqual(items[3].titel, '1 Korinthe 13:1-13 (HSV)');
    assert.strictEqual(items[4].type, 'Zang');
    assert.strictEqual(items[4].titel, 'Opwekking 710');
});

test('parseBulkLiederenTekst verwerkt liedbundelsonline-formaat, spaties en CRLF', () => {
    const raw = '260:1\r\nGod maakt ons dienstbaar\u00A0aan zijn werk.\r\n\r\n260 : 2.\r\nTweede couplet regel 1\r\nTweede couplet regel 2\r\n\r\nPsalm 102:1 Hoor, o HEERE\r\n\r\n12a:1\r\nLied 12a vers 1';
    const songs = liturgieImport.parseBulkLiederenTekst(raw);
    assert.deepStrictEqual(Object.keys(songs), ['102', '260', '12a']);
    assert.strictEqual(songs['260'].length, 2);
    assert.ok(songs['260'][0].startsWith('1.\nGod maakt ons dienstbaar'));
    assert.ok(songs['260'][1].startsWith('2.\nTweede couplet regel 1'));
    assert.ok(songs['102'][0].startsWith('1.\nHoor, o HEERE'));
    assert.strictEqual(songs['12a'].length, 1);
});

test('normaliseerLiedTekstKopjes trekt Psalm 102:1 en Vers 2 recht naar 1. / 2.', () => {
    const input = 'Psalm 102:1 Hoor, o HEERE, mijn gebed\nEn laat mijn hulpgeroep tot U komen.\nPsalm 102:2\nVerberg Uw aangezicht niet voor mij\n\nVers 3:\nWant mijn dagen zijn verdwenen';
    const expected = '1.\nHoor, o HEERE, mijn gebed\nEn laat mijn hulpgeroep tot U komen.\n\n2.\nVerberg Uw aangezicht niet voor mij\n\n3.\nWant mijn dagen zijn verdwenen';
    assert.strictEqual(liturgieImport.normaliseerLiedTekstKopjes(input), expected);
});

console.log('\n4. Regressietests: iPad/iPhone touch & Bulk Importer');

test('index.html bevat touch drag/resize voor tekstvak en QR-code + modulaire import', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('src="js/liturgie-import.js"'), 'js/liturgie-import.js script tag ontbreekt');
    assert.ok(html.includes('#slideTextBox.slide-box-active, #qrPreviewBox.slide-box-active'), 'touch-action: none CSS ontbreekt');
    assert.ok(html.includes('.resize-handle::after'), 'grotere touch hitbox ontbreekt');
    assert.ok(html.includes('window._toggleSlideTextBox'), '_toggleSlideTextBox koppeling ontbreekt');
    assert.ok(html.includes('touchcancel'), 'touchcancel cleanup ontbreekt');
    assert.ok(html.includes('id="slideAlignAllBtn"'), 'Alles-uitlijnen knop ontbreekt');
    assert.ok(html.includes('window.pasUitlijningToeOpAlles'), 'pasUitlijningToeOpAlles functie ontbreekt');
    assert.ok(html.includes('window.isHeleLiedOpWelkomstdia'), 'Hele lied welkomstdia helper ontbreekt');
    assert.ok(html.includes('id="schriftlezingKeuzeModal"'), 'Schriftlezing keuze modal ontbreekt');
    assert.ok(html.includes('window.toggleSchriftlezingWelkomstdia'), 'toggleSchriftlezingWelkomstdia ontbreekt');
    assert.ok(html.includes('function bouwHarmonieBannerSvg'), 'Modulaire SVG banner generator ontbreekt');
    assert.ok(html.includes('function maakThemaVanDesignSpec'), 'Design spec thema builder ontbreekt');
    assert.ok(html.includes('id="archiefStatusBox"'), 'PPTX upload voortgangs-pop-up ontbreekt');
    assert.ok(html.includes('src="js/liederen-engine.js"'), 'js/liederen-engine.js script tag ontbreekt');
    assert.ok(html.includes('id="bevestigModal"'), 'Moderne bevestigingsmodal ontbreekt');
    assert.ok(html.includes('window.vraagBevestiging'), 'window.vraagBevestiging helper ontbreekt');
    assert.ok(html.includes('window.sluitArchiefModal'), 'window.sluitArchiefModal ontbreekt');
    const confirmMatches = html.match(/\bconfirm\s*\(/g) || [];
    assert.strictEqual(confirmMatches.length, 1, `Verwachtte alleen de fallback confirm() in vraagBevestiging, vond er ${confirmMatches.length}`);
});

console.log('\n5. Unit-tests: js/liederen-engine.js');

test('isSysteemSleutel en getSchoneLiedSleutels filteren __-sleutels eruit', () => {
    const nepDb = {
        'Psalm 23': 'De HEER is mijn Herder',
        '__week_tikkie_bethel__': '{"url":"x"}',
        '_intern': 'skip',
        'Weerklank 100': 'Lof zij den Heer'
    };
    assert.strictEqual(liederenEngine.isSysteemSleutel('__week_tikkie_bethel__'), true);
    assert.strictEqual(liederenEngine.isSysteemSleutel('Psalm 23'), false);
    assert.deepStrictEqual(liederenEngine.getSchoneLiedSleutels(nepDb), ['Psalm 23', 'Weerklank 100']);
});

test('expandeerLiedAfkorting zet bundelafkortingen netjes om', () => {
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('wk 15'), 'Weerklank 15');
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('lw 446'), 'Weerklank Lied 446');
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('pw 12'), 'Weerklank Psalm 12');
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('oth 314'), 'Op Toonhoogte 314');
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('dnp 84'), 'DNP Psalm 84');
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('ps 23'), 'Psalm 23');
});

test('zoekLiedInDatabase vindt directe matches, multi-vers keys en normaliseert witregels', () => {
    const nepDb = {
        'Psalm 84 vers 1': 'Hoe lieflijk zijn Uw woningen\n\nO HEER der legerscharen!',
        'Psalm 84 vers 2': 'Mijn ziel verlangt en smacht',
        'Weerklank 446': 'Couplet 1\n\nCouplet 2',
        '__meelees_geschiedenis_bethel__': 'Psalm 84'
    };
    const rPs = liederenEngine.zoekLiedInDatabase('ps 84: 1, 2', nepDb);
    assert.strictEqual(rPs.inCloud, true);
    assert.deepStrictEqual(rPs.versNummers, [1, 2]);
    assert.strictEqual(rPs.basisTitel, 'Psalm 84');
    assert.ok(rPs.tekst.includes('Hoe lieflijk zijn Uw woningen\nO HEER der legerscharen!'));

    const rWk = liederenEngine.zoekLiedInDatabase('wk 446', nepDb);
    assert.strictEqual(rWk.inCloud, true);
    assert.strictEqual(rWk.basisTitel, 'Weerklank 446');

    const rSys = liederenEngine.zoekLiedInDatabase('__meelees_geschiedenis_bethel__', nepDb);
    assert.strictEqual(rSys.inCloud, false);
});

test('maakZangItem en injecteerLiedInLiturgie bouwen uniforme liturgie-items', () => {
    const nepVolgorde = [];
    const toegevoegd = liederenEngine.injecteerLiedInLiturgie({
        titel: 'Weerklank 100',
        tekst: 'Vers 1\n\nVers 2',
        doellijst: nepVolgorde,
        skipRender: true,
        skipUndo: true
    });
    assert.strictEqual(nepVolgorde.length, 1);
    assert.strictEqual(toegevoegd.type, 'Zang');
    assert.strictEqual(toegevoegd.basisTitel, 'Weerklank 100');
    assert.deepStrictEqual(toegevoegd.geselecteerdeVerzen, [1, 2]);
});

test('device-engine.js negeert interne drag-and-drop bij file drop overlay', () => {
    const js = fs.readFileSync(path.join(ROOT, 'js', 'device-engine.js'), 'utf8');
    assert.ok(js.includes('isBestandSleep'), 'isBestandSleep check ontbreekt');
    assert.ok(js.includes("includes('Files')"), 'Files dataTransfer check ontbreekt');
});

test('import_tool.html bevat timeout, retries, stop-knop en live parsePreview', () => {
    const html = fs.readFileSync(path.join(ROOT, 'import_tool.html'), 'utf8');
    assert.ok(html.includes('REQUEST_TIMEOUT_MS'), 'REQUEST_TIMEOUT_MS ontbreekt');
    assert.ok(html.includes('uploadMetRetry'), 'uploadMetRetry ontbreekt');
    assert.ok(html.includes('stopUpload'), 'stopUpload ontbreekt');
    assert.ok(html.includes('updateParsePreview'), 'updateParsePreview ontbreekt');
});

console.log('\n6. Unit-tests: js/preflight-check.js & Audit/Security Regressietests');

test('PreflightEngine detecteert lege liturgie, ontbrekende coupletten en HTML-entities', () => {
    const leegRapport = preflightCheck.evalueerLiturgieRapport([], '', '');
    assert.strictEqual(leegRapport.heeftFouten, true);
    assert.strictEqual(leegRapport.isGereed, false);
    assert.ok(leegRapport.foutenAantal >= 1);
    assert.ok(leegRapport.waarschuwingenAantal >= 2);

    const foutLiedRapport = preflightCheck.evalueerLiturgieRapport([
        { type: 'Zang', titel: 'Psalm 84', tekst: 'Hoe lieflijk &ndash; zijn Uw woningen', geselecteerdeVerzen: [] }
    ], '2026-11-29', 'Ds. J. de Vries');
    assert.strictEqual(foutLiedRapport.heeftFouten, true);
    assert.ok(foutLiedRapport.checks.some(c => c.categorie === 'liederen' && c.status === 'error'));
    assert.ok(foutLiedRapport.checks.some(c => c.categorie === 'typografie' && c.status === 'warning'));
});

test('PreflightEngine markeert een complete, schone liturgie als 100% gereed', () => {
    const schoonRapport = preflightCheck.evalueerLiturgieRapport([
        { type: 'Zang', titel: 'Psalm 84: 1, 2', tekst: '1.\nHoe lieflijk zijn Uw woningen\n\n2.\nMijn ziel verlangt en smacht', geselecteerdeVerzen: [1, 2] },
        { type: 'Schriftlezing', titel: 'Romeinen 8: 31-39', tekst: 'Wat zullen wij dan van deze dingen zeggen?' }
    ], '2026-11-29', 'Ds. J. de Vries');
    assert.strictEqual(schoonRapport.heeftFouten, false);
    assert.strictEqual(schoonRapport.waarschuwingenAantal, 0);
    assert.strictEqual(schoonRapport.isGereed, true);
    assert.strictEqual(schoonRapport.stats.totaalLiederen, 1);
    assert.strictEqual(schoonRapport.stats.totaalVerzen, 2);
    assert.strictEqual(schoonRapport.stats.totaalLezingen, 1);
});

test('Service Worker beschermt index.html tegen cache-overschrijving door subpagina\'s', () => {
    const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
    assert.ok(sw.includes("'./js/preflight-check.js'"), 'js/preflight-check.js ontbreekt in APP_SHELL');
    assert.ok(sw.includes('isAppRoot'), 'isAppRoot check ontbreekt in service-worker.js');
    assert.ok(sw.includes('res.status === 200'), 'HTTP 200 status-check ontbreekt bij navigatie-caching');
});

test('uitleg_video.html gebruikt publieke Tailwind CDN i.p.v. interne dev-URL', () => {
    const videoHtml = fs.readFileSync(path.join(ROOT, 'uitleg_video.html'), 'utf8');
    assert.ok(!videoHtml.includes('gstatic.com/antigravity/web/dev'), 'Interne dev Tailwind URL staat nog in uitleg_video.html');
    assert.ok(videoHtml.includes('https://cdn.tailwindcss.com'), 'Publieke Tailwind CDN ontbreekt in uitleg_video.html');
});

test('index.html bevat beveiliging (SVG sanitizer, HTTPS check, gehashte PIN), KerkDB-fallbacks en data-gemeente', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('src="js/preflight-check.js"'), 'js/preflight-check.js script-koppeling ontbreekt');
    assert.ok(html.includes('window.sanitizeBannerSvg'), 'SVG XSS-sanitizer ontbreekt');
    assert.ok(html.includes('window.isVeiligeHttpsUrl'), 'HTTPS URL-validator ontbreekt');
    assert.ok(html.includes('verifieerBeheerCode'), 'SHA-256 beheercode-verificatie ontbreekt');
    assert.ok(!html.includes('"14825"') && !html.includes("'14825'"), 'Plaintext onderhoudscode staat nog in de broncode');
    assert.ok(html.includes('window._adminGeautoriseerd'), 'Admin-autorisatie op publieke feedbacklijst ontbreekt');
    assert.ok(html.includes('window.bewaarLiederenCacheVeilig'), 'Veilige KerkDB liederenCache fallback ontbreekt');
    assert.ok(html.includes('liederenCacheVolledig'), 'IndexedDB sleutel liederenCacheVolledig ontbreekt');
    assert.ok(html.includes('data-gemeente='), 'Apostrof-veilige data-gemeente attribuut ontbreekt');
});

test('Welkomstdia bevat geïntegreerde Meelees-QR rechts in PowerPoint, previews en Beamer Live', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const obsJs = fs.readFileSync(path.join(ROOT, 'js', 'obs-regie.js'), 'utf8');
    assert.ok(html.includes('id="welkomToonMeeleesQrToggle"'), 'Welkomstdia Meelees-QR schakelaar ontbreekt');
    assert.ok(html.includes('window.getVoorbeeldOfActieveMeeleesUrl'), 'getVoorbeeldOfActieveMeeleesUrl helper ontbreekt');
    assert.ok(html.includes('Meekijken op telefoon'), 'Rechter Meelees-QR bijschrift ontbreekt in index.html');
    assert.ok(!html.includes('Leest u mee op uw telefoon'), 'Oude losse 2e Meelees-QR dia staat nog in PowerPoint export');
    assert.ok(obsJs.includes('Meekijken op telefoon'), 'Geïntegreerde Meelees-QR ontbreekt in Live Beamer (obs-regie.js)');
});

test('Eigen Dia Studio ondersteunt eigen tekst, foto-upload, live preview en lege zwarte dia', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const obsJs = fs.readFileSync(path.join(ROOT, 'js', 'obs-regie.js'), 'utf8');
    assert.ok(html.includes('id="eigenDiaModal"'), 'eigenDiaModal ontbreekt in index.html');
    assert.ok(html.includes('window.openEigenDiaModal'), 'window.openEigenDiaModal ontbreekt');
    assert.ok(html.includes('window.verwerkEigenDiaFoto'), 'Foto-upload handler voor Eigen Dia ontbreekt');
    assert.ok(html.includes('window.voegLegeDiaDirectUitModal'), '1-klik lege zwarte dia knop ontbreekt');
    assert.ok(obsJs.includes("item.type === 'Vrij'"), 'Live Beamer ondersteunt type Vrij nog niet');
});

test('Tekstvak blijft voor zowel Beamer als Online/Livestream altijd vrij van het kruis', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const obsJs = fs.readFileSync(path.join(ROOT, 'js', 'obs-regie.js'), 'utf8');
    assert.ok(html.includes('TEKST_KRUIS_MAX_RECHTS = 6.9'), 'Kruis-veilige rechtergrens (6.9") ontbreekt');
    assert.ok(html.includes('window.getVeiligTekstVak'), 'window.getVeiligTekstVak helper ontbreekt');
    assert.ok(obsJs.includes('Kruis-veilige coördinaten voor Beamer'), 'Beamer kruis-veilige begrenzing ontbreekt in obs-regie.js');
    assert.ok(obsJs.includes('Kruis-veilige coördinaten voor Online/Stream'), 'Stream kruis-veilige begrenzing ontbreekt in obs-regie.js');
    assert.ok(html.includes('Valt over het kruis!'), 'Live kruis-waarschuwing bij slepen ontbreekt');
});

test('Archief bewaart en herstelt welkomstdia, datum, Meelees-QR en Collecte-QR', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('payload.meeleesQr ='), 'Meelees-QR opslag in archief ontbreekt');
    assert.ok(html.includes('welkomstdia: {'), 'Welkomstdia-instellingen opslag in archief ontbreekt');
    assert.ok(html.includes('const welkomData = data.welkomstdia'), 'Welkomstdia herstel uit archief ontbreekt');
    assert.ok(html.includes('window.maakTikkieQRDataURL(qrLink, qrOms)'), 'Collecte-QR herstel uit archief ontbreekt');
});

test('PowerPoint & QR audit-fixes zijn aanwezig (margin 4, contain, archief-behoud, OBS QR-fix)', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const obsJs = fs.readFileSync(path.join(ROOT, 'js', 'obs-regie.js'), 'utf8');
    assert.ok(html.includes('_welkomstdiaHandmatigAangepast'), 'Behoud van aangepaste welkomstdia ontbreekt');
    assert.ok(html.includes('maakQRDataURL(gegenereerdeMeeleesUrl, 8, 4)'), 'Meelees-QR quiet zone margin=4 ontbreekt');
    assert.ok(html.includes("sizing: { type: 'contain', w: qrS, h: qrH }"), 'Collecte-QR aspect-ratio contain ontbreekt');
    assert.ok(html.includes('window._laatsteWelkomstdiaOpties'), 'Gemailde PPTX gebruikt welkomstdia-opties nog niet');
    assert.ok(obsJs.includes('qrImgData: isDataImg ? item.tekst'), 'Live Beamer QR data-URL fix ontbreekt in obs-regie.js');
});

test('Preflight controleert lege Eigen Dia (type Vrij) en accepteert foto-dia', () => {
    const leegRapport = preflightCheck.evalueerLiturgieRapport(
        [{ type: 'Vrij', titel: 'Mededelingen', tekst: '   ' }],
        '2026-12-20',
        'Ds. J. van der Linden'
    );
    assert.strictEqual(leegRapport.heeftFouten, true, 'Lege Vrij-dia zonder tekst of foto moet een fout geven');
    assert.ok(leegRapport.checks.some(c => c.categorie === 'vrij' && c.status === 'error'), 'Specifieke vrij-fout ontbreekt');

    const fotoRapport = preflightCheck.evalueerLiturgieRapport(
        [{ type: 'Vrij', titel: 'Kerstavond poster', tekst: '', foto: 'data:image/jpeg;base64,abc' }],
        '2026-12-20',
        'Ds. J. van der Linden'
    );
    assert.strictEqual(fotoRapport.checks.some(c => c.categorie === 'vrij' && c.status === 'error'), false, 'Vrij-dia met foto mag geen lege-dia fout geven');
});

test('Pro-beamer uitlijning: vaste bovenmarge (top), 36pt standaard en consistente Live Beamer/Online', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const obsJs = fs.readFileSync(path.join(ROOT, 'js', 'obs-regie.js'), 'utf8');
    assert.ok(html.includes('TEKST_DEF_Y = 1.05'), 'Vaste bovenmarge TEKST_DEF_Y = 1.05 ontbreekt');
    assert.ok(html.includes('<option value="36" selected>Grootte: 36 pt</option>'), '36pt standaard lettergrootte ontbreekt');
    assert.ok(html.includes("const tekstValign = (item.type === 'Vrij' && tekstAlign === 'center') ? 'middle' : 'top';"), 'PowerPoint top-uitlijning voor liederen/lezingen ontbreekt');
    assert.ok(obsJs.includes("const vAlign = (slide.type === 'Vrij' && align === 'center') ? 'center' : 'flex-start';"), 'Live Beamer/Online top-uitlijning ontbreekt');
});

test('Dominee-portaal (dominee.html) heeft geldige HTML/JS en koppeling in index.html', () => {
    const domHtml = fs.readFileSync(path.join(ROOT, 'dominee.html'), 'utf8');
    const openDivs = (domHtml.match(/<div\b/gi) || []).length;
    const closeDivs = (domHtml.match(/<\/div>/gi) || []).length;
    assert.strictEqual(openDivs, closeDivs, `dominee.html <div> niet in balans (${openDivs} vs ${closeDivs})`);

    const scriptMatch = domHtml.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch && scriptMatch[1], 'Inline script ontbreekt in dominee.html');
    new Function(scriptMatch[1]);

    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes('id="domineeInboxModal"'), 'domineeInboxModal ontbreekt in index.html');
    assert.ok(indexHtml.includes('window.laadDomineeLiturgieInApp'), 'laadDomineeLiturgieInApp ontbreekt in index.html');
    assert.ok(indexHtml.includes('id="slimmeVersExtractieBanner"'), 'slimmeVersExtractieBanner ontbreekt in index.html');
});

test('extractVersNummersUitTitel en filterVerzenUitVolledigLied halen exact dominee-verzen uit heel lied', () => {
    assert.deepStrictEqual(liederenEngine.extractVersNummersUitTitel('Weerklank Lied 214: 1, 3, 5'), [1, 3, 5]);
    assert.deepStrictEqual(liederenEngine.extractVersNummersUitTitel('Psalm 84 vers 1-3 en 6'), [1, 2, 3, 6]);
    assert.deepStrictEqual(liederenEngine.extractVersNummersUitTitel('Opwekking 710'), []);

    const heelLied = [
        '1. Eerste couplet regel een\nEerste couplet regel twee',
        '2. Tweede couplet regel een\nTweede couplet regel twee',
        '3. Derde couplet regel een\nDerde couplet regel twee',
        '4. Vierde couplet regel een\nVierde couplet regel twee',
        '5. Vijfde couplet regel een\nVijfde couplet regel twee'
    ].join('\n\n');

    const res = liederenEngine.filterVerzenUitVolledigLied(heelLied, [1, 3, 5]);
    assert.strictEqual(res.alleBlokken.length, 5);
    assert.deepStrictEqual(res.gevondenVerzen, [1, 3, 5]);
    assert.deepStrictEqual(res.ontbrekendeVerzen, []);
    assert.ok(res.gefilterdeTekst.includes('1.\nEerste couplet'));
    assert.ok(!res.gefilterdeTekst.includes('Tweede couplet'));
    assert.ok(res.gefilterdeTekst.includes('3.\nDerde couplet'));
    assert.ok(!res.gefilterdeTekst.includes('Vierde couplet'));
    assert.ok(res.gefilterdeTekst.includes('5.\nVijfde couplet'));
    assert.ok(res.opgeschoondeVolledigeTekst.includes('2.\nTweede couplet'), 'Volledige tekst voor database moet alle 5 coupletten bewaren');
});

test('BijbelRef valideert & normaliseert Nederlandse schrijfwijzen, 1-hoofdstuk boeken en hoofdstuk-overschrijding', () => {
    const bijbelRef = require(path.join(ROOT, 'js', 'bijbel-ref.js'));
    assert.strictEqual(bijbelRef.BIJBEL_BOEKEN_META.length, 66, 'Alle 66 Bijbelboeken moeten aanwezig zijn');

    const r1 = bijbelRef.parseBijbelReferentie('Matteus 5 vers 1 t/m 16');
    assert.strictEqual(r1.geldig, true);
    assert.strictEqual(r1.boekNr, 40);
    assert.strictEqual(r1.genormaliseerd, 'Mattheüs 5:1-16');

    const r2 = bijbelRef.parseBijbelReferentie('1 Korintiërs 13, 1-13');
    assert.strictEqual(r2.geldig, true);
    assert.strictEqual(r2.boekNr, 46);
    assert.strictEqual(r2.genormaliseerd, '1 Korinthe 13:1-13');

    const r3 = bijbelRef.parseBijbelReferentie('1 thes 5:16-18');
    assert.strictEqual(r3.geldig, true);
    assert.strictEqual(r3.boekNr, 52);
    assert.strictEqual(r3.genormaliseerd, '1 Thessalonicensen 5:16-18');

    const r4 = bijbelRef.parseBijbelReferentie('Genesis 1:26 - 2:3');
    assert.strictEqual(r4.geldig, true);
    assert.strictEqual(r4.segmenten.length, 2);
    assert.strictEqual(r4.genormaliseerd, 'Genesis 1:26-2:3');

    const r5 = bijbelRef.parseBijbelReferentie('Judas 1-5');
    assert.strictEqual(r5.geldig, true);
    assert.strictEqual(r5.hoofdstuk, 1);
    assert.strictEqual(r5.genormaliseerd, 'Judas 1:1-5');

    const rFout = bijbelRef.parseBijbelReferentie('Mattheüs 29:1');
    assert.strictEqual(rFout.geldig, false, 'Mattheüs 29 bestaat niet en moet afgekeurd worden');
});

test('AI-import Stap 2 laat gebruiker herkende liederen, typen en versnummers direct aanpassen', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('window.renderImportStap2Kaarten'), 'renderImportStap2Kaarten ontbreekt');
    assert.ok(html.includes('window.toggleImportItemBewerken'), 'toggleImportItemBewerken ontbreekt');
    assert.ok(html.includes('window.slaImportItemBewerkingOp'), 'slaImportItemBewerkingOp ontbreekt');
});

test('Liedbundels Online formaat (111:1 + witregel + de_aarde) wordt exact omgezet naar 1.\\n...', () => {
    const lboInput = '111:1\r\n\r\nNu daagt het in het oosten,\r\nhet licht schijnt overal:\r\n\r\n111:2\r\n\r\nDe duisternis gaat wijken\r\nen van de_aarde verheven.';
    const verwacht = '1.\nNu daagt het in het oosten,\nhet licht schijnt overal:\n\n2.\nDe duisternis gaat wijken\nen van de aarde verheven.';
    assert.strictEqual(liturgieImport.normaliseerLiedTekstKopjes(lboInput), verwacht);

    // Multi-lied plaksel met titel-hint pakt alleen het gezochte lied (111)
    const multiInput = '109:1\n\nHoe zal ik U ontvangen\n\n111:1\n\nNu daagt het in het oosten\n\n111:2\n\nDe duisternis gaat wijken\n\n426:1\n\nEeuwig Woord';
    const alleen111 = liturgieImport.normaliseerLiedTekstKopjes(multiInput, 'Weerklank Lied 111: 1, 2');
    assert.strictEqual(alleen111, '1.\nNu daagt het in het oosten\n\n2.\nDe duisternis gaat wijken');
});

test('Ontbrekende verzen (bijv. vers 5 mist bij vraag 4, 5) worden gedetecteerd en pop-up is aanwezig', () => {
    const lied4Verzen = '1.\nA\n\n2.\nB\n\n3.\nC\n\n4.\nD';
    const res = liederenEngine.filterVerzenUitVolledigLied(lied4Verzen, [4, 5]);
    assert.deepStrictEqual(res.gevondenVerzen, [4]);
    assert.deepStrictEqual(res.ontbrekendeVerzen, [5], 'Vers 5 moet als ontbrekend gemeld worden');

    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('id="ontbrekendeLiederenModal"'), 'ontbrekendeLiederenModal ontbreekt');
    assert.ok(html.includes('window.openOntbrekendeLiederenModalUitLiturgie'), 'openOntbrekendeLiederenModalUitLiturgie ontbreekt');
    assert.ok(html.includes('window.slaAlleOntbrekendeLiederenOp'), 'slaAlleOntbrekendeLiederenOp ontbreekt');
});

test('Foutgevoeligheden: bundelvarianten, 1 t/m 3 verzen, Preflight ontbrekendeVerzen en bibliotheek-logboek', () => {
    // 1. Weerklank Lied 111 <-> Weerklank 111
    const mockDb = { 'Weerklank 111': '1.\nNu daagt het in het oosten' };
    const found = liederenEngine.zoekLiedInDatabase('Weerklank Lied 111: 1', mockDb);
    assert.strictEqual(found.inCloud, true, 'Weerklank Lied 111 moet Weerklank 111 vinden');

    // 2. 1 t/m 3 en 5
    assert.deepStrictEqual(liederenEngine.extractVersNummersUitTitel('Psalm 84: 1 t/m 3 en 5'), [1, 2, 3, 5]);

    // 3. Preflight vangt gedeeltelijk ontbrekende verzen af
    const pf = preflightCheck.evalueerLiturgieRapport(
        [{ type: 'Zang', titel: 'Weerklank Lied 111: 4, 5', tekst: '4.\nDe zonne', geselecteerdeVerzen: [4], ontbrekendeVerzen: [5] }],
        '2026-12-20',
        'Ds. X'
    );
    assert.strictEqual(pf.heeftFouten, true, 'Preflight moet ontbrekende verzen als fout markeren');

    // 4. Bibliotheek-logboek zonder accounts aanwezig
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('window.getBeamerAfzenderLabel'), 'getBeamerAfzenderLabel ontbreekt');
    assert.ok(html.includes('window.logBibliotheekActiviteit'), 'logBibliotheekActiviteit ontbreekt');
    assert.ok(html.includes('window.toggleBibliotheekLogPaneel'), 'toggleBibliotheekLogPaneel ontbreekt');
});

test('Garantie: GEEN AI-generatie van liedteksten of Bijbelteksten in de hele app', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    // haalBijbelViaAI mag nooit fetchGeminiWithFallback aanroepen
    const bijbelFnStart = html.indexOf('async function haalBijbelViaAI(');
    const bijbelFnEnd = html.indexOf('// --- DATUMKIEZER ---', bijbelFnStart);
    assert.ok(bijbelFnStart > 0 && bijbelFnEnd > bijbelFnStart, 'haalBijbelViaAI functieblok niet gevonden');
    const bijbelFnBody = html.slice(bijbelFnStart, bijbelFnEnd);
    assert.strictEqual(bijbelFnBody.includes('fetchGeminiWithFallback'), false, 'haalBijbelViaAI mag GEEN AI-teksten genereren!');
    assert.strictEqual(bijbelFnBody.includes('generateContent'), false, 'haalBijbelViaAI mag GEEN Gemini API aanroepen!');

    // extractBasisTitel ondersteunt t/m en parseLiturgieLokaal herkent Lw + BijbelRef
    assert.strictEqual(liederenEngine.extractBasisTitel('Psalm 84: 1 t/m 3 en 5'), 'Psalm 84');
    const bijbelRefMod = require(path.join(ROOT, 'js', 'bijbel-ref.js'));
    const parsedLokaal = liturgieImport.parseLiturgieLokaal('Lied: Lw 111: 4, 5\nSchriftlezing: Matteus 5 vers 1 t/m 16', {
        expandeerLiedAfkorting: liederenEngine.expandeerLiedAfkorting,
        extractVersNummers: liederenEngine.extractVersNummersUitTitel,
        parseBijbelReferentie: bijbelRefMod.parseBijbelReferentie
    });
    assert.ok(parsedLokaal.some(x => x.type === 'Zang' && x.titel === 'Weerklank Lied 111'), 'Lw 111 moet herkend worden');
    assert.ok(parsedLokaal.some(x => x.type === 'Schriftlezing' && x.titel === 'Mattheüs 5:1-16 (HSV)'), 'Matteus 5 vers 1 t/m 16 moet herkend worden');
});

test('Mobiele meelees-weergave bevat druppel-pil (A-/A+ tot 200%), donkere modus, Wake Lock, sprong-pills en Preek-label', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('id="meeleesFloatingDock"'), 'meeleesFloatingDock druppel-pil ontbreekt');
    assert.ok(html.includes('window.klikMeeleesDruppel'), 'klikMeeleesDruppel handler ontbreekt');
    assert.ok(html.includes('window.toggleMeeleesDarkMode'), 'Donkere zaalmodus toggle ontbreekt');
    assert.ok(html.includes('window.toggleMeeleesWakeLock'), 'Wake Lock toggle ontbreekt');
    assert.ok(html.includes("'Vrij': '📝 Preek / Mededeling'"), 'Netjes Preek/Mededeling label ontbreekt');
    assert.ok(html.includes('Math.min(200, zoom + delta)'), 'Grootletterstand tot 200% ontbreekt');
    assert.ok(html.includes("id: 'morgenlicht'") && html.includes("if (t === 'morgenlicht')"), 'Morgenlicht banner-thema met kruis ontbreekt');
    assert.ok(html.includes('https://translate.donkeymobile.com/stations/02b12f38-3a98-49cb-b4c9-938ed477b0d5'), 'Live vertaling koppeling op meelees-pagina ontbreekt');
});

test('Dia-splitsing, tekstvak-grenzen en fit-indicator voorkomen overvolle dia\'s en titel-overlap', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('item.type === "Zang" && coupletRegels.length > 6'), 'Lange zang-coupletten (>6 regels) moeten in auto-modus altijd evenwichtig gesplitst worden');
    assert.ok(html.includes('const MIN_TY = 0.92;'), 'getVeiligTekstVak moet tekstvak altijd onder de dia-titel houden');
    assert.ok(html.includes('const MIN_TOP_PCT = (0.92 / SLIDE_H) * 100;'), 'Slepen/vergroten moet bovenkant onder de dia-titel begrenzen');
    assert.ok(html.includes('box.scrollHeight > box.clientHeight + 3'), 'Fit-indicator moet echte DOM-overflow detecteren');
    assert.ok(html.includes('const effectieveW = Math.max(2.0, w - 0.22);'), 'pptMeetHoogte moet rekening houden met interne tekstvak-marges');
});

test('Welkomstdia synchronisatie en versnummers op startdia blijven altijd kloppend', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('function vindVolledigeLiedTekstInDatabase(basisNaam)'), 'vindVolledigeLiedTekstInDatabase ontbreekt');
    assert.ok(html.includes('alleVerzen.every(v => geselecteerdSet.has(parseInt(v.nr, 10)))'), 'isHeleLiedOpWelkomstdia moet alleen verzen weglaten als ALLE verzen uit de volledige DB gezongen worden');
    assert.ok(html.includes('function berekenWelkomZangSignatuur()'), 'berekenWelkomZangSignatuur ontbreekt voor automatische sync bij liturgie-wijzigingen');
    assert.ok(html.includes('window.haalActueleWelkomZangLijst = haalActueleWelkomZangLijst;'), 'Dia 0 moet actuele welkomstdia zanglijst delen met Studio en export');
    assert.ok(html.includes(".replace(/\\bWeerklank\\s+(?=\\d)/i, \"Lw \")"), 'Weerklank zonder woord Lied moet ook netjes afgekort worden tot Lw');
});

test('Audit-fixes: vertaal-dia toggle, archief-zanglijst, gemeente-wissel en Welkomstdia Studio sync', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('if (vertalingToggle && typeof vertalingDiaAan === \'function\')'), 'openWelkomstdiaModal en updateGemeenteUI moeten welkomToonVertalingDiaToggle synchroniseren');
    assert.ok(html.includes("const welkomLiedLijst = (typeof window.haalActueleWelkomZangLijst === 'function')"), 'Auto-archief moet actuele welkomstdia zanglijst gebruiken');
    assert.ok(html.includes("if (welkomGemInput && (typeof _welkomstdiaHandmatigAangepast === 'undefined' || !_welkomstdiaHandmatigAangepast))"), 'Gemeente-wissel moet welkomGemeenteInput bijwerken');
    assert.ok(html.includes("onclick=\"_welkomstdiaHandmatigAangepast = true; document.getElementById('welkomTitelInput').value='';"), 'Wissen-knop bij welkomsttitel moet handmatige aanpassing markeren');
    assert.strictEqual(html.includes('document.getElementById(\'linesSelect\')?.value || "vers"'), false, 'Ongebruikte splitMethod fallback "vers" moet verwijderd zijn');
});

test('UX-verbeteringen: Reset tekstvak knop, live Dia 0, Vertaling-dia preview-kaartje en 2-koloms welkomstdia', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('id="slideResetBoxBtn"') && html.includes('window.resetHuidigeDiaTekstvak = function()'), 'Reset tekstvak knop en functie ontbreken');
    assert.ok(html.includes('window.selecteerVertalingDiaPreview = function()') && html.includes('Dia 0b'), 'Live Vertaling-dia preview-kaartje ontbreekt');
    assert.ok(html.includes('const isTweeKoloms = lijst.length >= 8;'), '2-koloms welkomstdia bij 8+ liederen ontbreekt');
    assert.ok(html.includes('if (liedOpmaak.isTweeKoloms)'), 'PPTX-export moet 2-koloms welkomstdia ondersteunen');
});

test('Google-account login, wachtscherm, rollen en Beheerder-dashboard (Meelees-QR blijft open)', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(html.includes('src="js/auth-admin.js'), 'js/auth-admin.js moet geladen worden in index.html');
    assert.ok(html.includes('id="authGateOverlay"') && html.includes('id="authGateWaitBox"'), 'Login- en wachtscherm overlay ontbreken');
    assert.ok(html.includes('id="adminDashboardModal"') && html.includes('id="adminDashboardBtnDesktop"'), 'Beheerder-dashboard modal/knop ontbreken');
    assert.ok(authJs.includes("Boolean(p.get('meelees') || p.get('obs'))"), 'Publieke ?meelees= en ?obs= modi moeten altijd open blijven zonder account');
    assert.ok(authJs.includes('firebase.auth.Auth.Persistence.LOCAL'), 'Permanente lokale sessie (1x inloggen) ontbreekt');
    assert.ok(authJs.includes('telActieveAdmins(_usersMap) <= 1'), 'Beveiliging tegen verwijderen laatste beheerder ontbreekt');
});

test('Vertrouwde kerk-apparaten (Device ID) in login-scherm en Beheerder-dashboard', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(html.includes('id="authGateDeviceIdCode"') && html.includes('id="adminTabBtn_apparaten"'), 'Apparaat-ID op inlogscherm en Apparaten-tabblad in dashboard ontbreken');
    assert.ok(authJs.includes('function getOfMaakApparaatId()') && authJs.includes('startVertrouwdApparaatListener'), 'Device ID generator en live vertrouwde-apparaten listener ontbreken');
    assert.ok(authJs.includes('voegVertrouwdApparaatToe') && authJs.includes('verwijderVertrouwdApparaat'), 'Beheerfuncties voor vertrouwde apparaten ontbreken');
});

test('Audit-fixes: offline auth-cache, lied-match met ondertitel " - ..." en popup-herstel', () => {
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(authJs.includes("const AUTH_CACHE_KEY = 'kerkapp_auth_cache';") && authJs.includes('function leesAuthCache()'), 'Offline auth-cache voor zondagochtend ontbreekt');
    assert.ok(authJs.includes('const wasAlInApp = Boolean(_actiefProfiel && _actiefProfiel.status === \'approved\');'), 'Popup-herstel voor vertrouwde kerk-pc ontbreekt');
    const res = liederenEngine.zoekLiedInDatabase('Psalm 130', { 'Psalm 130 - Uit diepten van ellenden': '1.\nUit diepten\n\n2.\nZo Gij' });
    assert.strictEqual(res.inCloud, true, 'zoekLiedInDatabase moet ook matchen op liederen met ondertitel " - ..."');
    // Garantie: geen door Firestore gereserveerde __...__ document-IDs in .doc(...)
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.strictEqual(/\.doc\(\s*['"]__[^'"]+__['"]\s*\)/.test(authJs), false, 'auth-admin.js mag geen gereserveerde Firestore __...__ doc-IDs gebruiken');
    assert.strictEqual(/\.doc\(\s*['"]__[^'"]+__['"]\s*\)/.test(html), false, 'index.html mag geen gereserveerde Firestore __...__ doc-IDs gebruiken');
    // 3-dubbele Device ID opslag (localStorage + IndexedDB + 10-jaar cookie) + SW network-first voor js/
    assert.ok(authJs.includes('function schrijfDeviceSpiegels(id') && authJs.includes('document.cookie') && authJs.includes('KerkDB.setItem'), '3-dubbele Device ID opslag ontbreekt');
    const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
    assert.ok(sw.includes("url.pathname.includes('/js/') && url.pathname.endsWith('.js')"), 'Service Worker moet network-first voor /js/*.js ondersteunen');
});

test('Beheerder-dashboard bevat topografische kaart, 7-dagen grafiek, plaatsen- en apparatenoverzicht', () => {
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(authJs.includes('function renderAdminKaart(pins)') && authJs.includes('adminGeoMapCanvas'), 'Topografische Leaflet-kaart ontbreekt in Beheerder-dashboard');
    assert.ok(authJs.includes('function haalGlobaleLocatieOp()') && authJs.includes('function detecteerApparaatInfo()'), 'Stad-geolocatie en apparaatdetectie ontbreken');
    assert.ok(authJs.includes('https://tile.openstreetmap.org/{z}/{x}/{y}.png'), 'Kaart moet gratis OpenStreetMap tiles zonder API-key gebruiken');
    assert.ok(authJs.includes('schrijfDeviceSpiegels(id, wasBestaand)') && authJs.includes('function veiligeFotoUrl(url)'), 'IndexedDB herstel-volgorde en veiligeFotoUrl ontbreken');
    assert.ok(authJs.includes('const controleerSessieBijFocus = () =>') && authJs.includes('_googleLoginBezig = true;'), 'Soepele Google-login race-beveiliging en focus-herstel ontbreken');
    assert.ok(authJs.includes('function stuurNieuweAanvraagEmail(profiel)') && authJs.includes('function werkAdminPendingMeldingenBij(usersObj)'), 'Beheerder-meldingen bij nieuwe Google toegangsaanvraag ontbreken');
    const idxHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(idxHtml.includes('id="adminPendingAlertBanner"'), 'Live actie-banner voor beheerder ontbreekt in index.html');
    const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
    assert.ok(sw.includes('caches.match(req, { ignoreSearch: true })'), 'Service Worker moet query-strings (?v=...) negeren bij offline JS fallback');
    assert.ok(authJs.includes('Bezoeken laatste 7 dagen') && authJs.includes('zoomKaartOpNederland'), '7-daagse bezoekersgrafiek of NL-zoomknop ontbreekt');
});

test('Bethelkerk praktijk-liturgieën (OB/DNP achteraan, haakjes-incipit, Schriftlezing | ... door een gemeentelid)', () => {
    const bijbelRefMod = require(path.join(ROOT, 'js', 'bijbel-ref.js'));
    const opts = {
        expandeerLiedAfkorting: liederenEngine.expandeerLiedAfkorting,
        extractVersNummers: liederenEngine.extractVersNummersUitTitel,
        parseBijbelReferentie: bijbelRefMod.parseBijbelReferentie
    };
    const middag = [
        'Zingen Psalm 24: 1 en 5 OB',
        'Zingen: Psalm 45: 1 en 4 DNP',
        'Schriftlezing Mattheüs 19:1-12',
        'Zingen: Psalm 93: 1 en 4 OB',
        'Zingen Weerklank 485: 1, 2, 3, 4 en 5',
        'Zingen Weerklank 468: 1, 2 en 3'
    ].join('\n');
    const r1 = liturgieImport.parseLiturgieLokaal(middag, opts);
    assert.strictEqual(r1.length, 6);
    assert.deepStrictEqual(r1[0].verzen, [1, 5], 'Psalm 24: 1 en 5 OB moet verzen [1,5] herkennen');
    assert.strictEqual(r1[1].titel, 'DNP Psalm 45', 'Psalm 45: 1 en 4 DNP moet DNP Psalm 45 worden');
    assert.deepStrictEqual(r1[1].verzen, [1, 4], 'Psalm 45 DNP moet verzen [1,4] herkennen');
    assert.strictEqual(r1[2].titel, 'Mattheüs 19:1-12 (HSV)');

    const ochtend = [
        'Zingen | DNP Psalm 72: 1, 2 en 7 (God, laat de koning goed regeren...)',
        'Zingen | OB Psalm 19: 4 en 5 (Des Heeren wet nochtans...)',
        'Schriftlezing | Matteüs 25: 1-13 door een gemeentelid',
        'Zingen | OB Psalm 130: 1 en 3 (Uit diepten van ellenden...)',
        'Zingen | Weerklank 591: 1, 2, 3 en 4 (Weet je wat de Heer nu van ons verwacht...)',
        'Zingen | Weerklank 256: 1, 2 en 3 (Ontwaak nu, wie slaapt, zo spreekt God...)'
    ].join('\n');
    const r2 = liturgieImport.parseLiturgieLokaal(ochtend, opts);
    assert.strictEqual(r2.length, 6);
    assert.deepStrictEqual(r2[0].verzen, [1, 2, 7]);
    assert.deepStrictEqual(r2[1].verzen, [4, 5]);
    assert.strictEqual(r2[2].type, 'Schriftlezing');
    assert.strictEqual(r2[2].titel, 'Mattheüs 25:1-13 (HSV)');
    assert.deepStrictEqual(r2[3].verzen, [1, 3]);
    assert.deepStrictEqual(r2[4].verzen, [1, 2, 3, 4]);
    assert.deepStrictEqual(r2[5].verzen, [1, 2, 3]);

    // Samengestelde multi-hoofdstuk Schriftlezing op één regel + Pw / Lw / DNP achteraan (22-11-2026)
    const dienst22 = [
        'Zingen Pw 139:14',
        'Schriftlezing Handelingen 3:1-10, 4:1-4 en 29-31',
        'Zingen Lw 205:1,2,3 (Stroom, o vloed van Gods genade)',
        'Zingen Psalm 36:2 DNP',
        'Zingen Lw 497 (Vader, vol van vrees en schaamte)'
    ].join('\n');
    const r3 = liturgieImport.parseLiturgieLokaal(dienst22, opts);
    assert.strictEqual(r3[0].titel, 'Weerklank Psalm 139');
    assert.deepStrictEqual(r3[0].verzen, [14]);
    assert.strictEqual(r3[1].titel, 'Handelingen 3:1-10 (HSV)');
    assert.strictEqual(r3[2].titel, 'Handelingen 4:1-4 (HSV)');
    assert.strictEqual(r3[3].titel, 'Handelingen 4:29-31 (HSV)');
    assert.strictEqual(r3[4].titel, 'Weerklank Lied 205');
    assert.deepStrictEqual(r3[4].verzen, [1, 2, 3]);
    assert.strictEqual(r3[5].titel, 'DNP Psalm 36');
    assert.deepStrictEqual(r3[5].verzen, [2]);
    assert.strictEqual(r3[6].titel, 'Weerklank Lied 497');
    assert.deepStrictEqual(r3[6].verzen, []);

    // Eerste Kerstdag praktijk-liturgie: "Schriftlezing 1: Mattheus" (zonder trema), twee Bijbelboeken met "&", en Lw/Ps
    const kerst = [
        'Ochtend – Eerste Kerstdag',
        'welkom en mededelingen van de kerkenraad door de ouderling van dienst',
        'Zingen Lw 129',
        'Stil gebed',
        'Votum en groet',
        'Zingen Lw 131:1,4',
        'Wet van de Heere en samenvatting',
        'Zingen Lw 75:1',
        'Gebed',
        'Schriftlezing 1: Mattheus 1:18-25',
        'Zingen Lw 458:1',
        'Schriftlezing 2: Johannes 3:16-17 & 1 Johannes 4:7-10',
        'Zingen Lw 564',
        "Verkondiging 'Kerst = Gods liefde'",
        'Zingen Lw 455:1,4',
        'Dankgebed',
        'Collecte',
        'Zingen Ps 116:1',
        'Zegen'
    ].join('\n');
    const rKerst = liturgieImport.parseLiturgieLokaal(kerst, opts);
    assert.strictEqual(rKerst.length, 11, `Verwacht 11 items (incl. Collecte QR) uit Kerst-liturgie, kreeg ${rKerst.length}`);
    assert.strictEqual(rKerst[0].titel, 'Weerklank Lied 129');
    assert.strictEqual(rKerst[1].titel, 'Weerklank Lied 131');
    assert.deepStrictEqual(rKerst[1].verzen, [1, 4]);
    assert.strictEqual(rKerst[2].titel, 'Weerklank Lied 75');
    assert.deepStrictEqual(rKerst[2].verzen, [1]);
    assert.strictEqual(rKerst[3].type, 'Schriftlezing');
    assert.strictEqual(rKerst[3].titel, 'Mattheüs 1:18-25 (HSV)');
    assert.strictEqual(rKerst[4].titel, 'Weerklank Lied 458');
    assert.strictEqual(rKerst[5].type, 'Schriftlezing');
    assert.strictEqual(rKerst[5].titel, 'Johannes 3:16-17 (HSV)');
    assert.strictEqual(rKerst[6].type, 'Schriftlezing');
    assert.strictEqual(rKerst[6].titel, '1 Johannes 4:7-10 (HSV)');
    assert.strictEqual(rKerst[7].titel, 'Weerklank Lied 564');
    assert.strictEqual(rKerst[8].titel, 'Weerklank Lied 455');
    assert.deepStrictEqual(rKerst[8].verzen, [1, 4]);
    assert.strictEqual(rKerst[9].type, 'QR');
    assert.strictEqual(rKerst[9].titel, 'Collecte');
    assert.strictEqual(rKerst[10].titel, 'Psalm 116');
    assert.deepStrictEqual(rKerst[10].verzen, [1]);

    // Zelfde Bijbelboek met "en" of "&" tussen twee hoofdstukken
    const rMultiEn = liturgieImport.parseLiturgieLokaal('Schriftlezing: Handelingen 3:1-10 en 4:1-4', opts);
    assert.strictEqual(rMultiEn.length, 2, 'Handelingen 3:1-10 en 4:1-4 moet splitsen in 2 lezingen');
    assert.strictEqual(rMultiEn[0].titel, 'Handelingen 3:1-10 (HSV)');
    assert.strictEqual(rMultiEn[1].titel, 'Handelingen 4:1-4 (HSV)');
});

test('Zelflerend Brein (js/leer-brein.js): leerregels, 👍/👎 feedback, Stap-2 correcties en 🧠 Brein tabblad', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const breinJs = fs.readFileSync(path.join(ROOT, 'js', 'leer-brein.js'), 'utf8');
    assert.ok(html.includes('<script src="js/leer-brein.js"></script>'), 'js/leer-brein.js moet geladen worden in index.html');
    assert.ok(html.includes('id="importBreinFeedbackBalk"') && html.includes('id="adminTabBtn_brein"'), 'Feedback-balk in Stap 2 en Brein-tabblad in Beheerder-dashboard ontbreken');
    assert.strictEqual(/\.doc\(\s*['"]__[^'"]+__['"]\s*\)/.test(breinJs), false, 'leer-brein.js mag geen gereserveerde Firestore __...__ doc-IDs gebruiken');
    const brein = require(path.join(ROOT, 'js', 'leer-brein.js'));
    brein.getData().regels = [
        { id: 't1', van: 'Lz Maria', naar: 'Lofzang van Maria' },
        { id: 't2', van: 'Psalm 45', naar: 'DNP Psalm 45' }
    ];
    assert.strictEqual(brein.pasLeerRegelsToe('Lz Maria', 'Zingen Lz Maria: 1, 3'), 'Lofzang van Maria');
    assert.strictEqual(brein.pasLeerRegelsToe('Psalm 45', 'Zingen Psalm 45: 1 en 4 OB'), 'Psalm 45', 'Expliciete OB-psalm mag nooit door een DNP-regel overschreven worden');
    brein.getData().regels.push({ id: 't3', van: 'Lw 12', naar: 'Weerklank Lied 12' });
    assert.strictEqual(brein.pasLeerRegelsToe('Weerklank Lied 129', 'Zingen Lw 129'), 'Weerklank Lied 129', 'Leerregel voor Lw 12 mag nooit op Lw 129 matchen (woordgrens)');
    assert.ok(brein.bouwAiPromptHints().includes('Lz Maria'), 'AI prompt hints moet geleerde regels bevatten');
    assert.ok(html.includes('id="adminTabBreinBadge"'), 'Brein-tabblad badge ontbreekt');
    assert.ok(breinJs.includes('📋 Geplakt:') && breinJs.includes('v.origineel'), 'Voorstel-kaartje in Brein moet de origineel geplakte regel tonen');
    assert.ok(html.includes('NOOIT "Weerklank Psalm <nr>"') && html.includes('gebruik dan ALTIJD "DNP Psalm <nr>"'), 'Gemini-prompt moet expliciet Weerklank Lied vs Psalm en DNP vs OB scheiden');
    assert.ok(html.includes('if (origIsDnp && !origIsOb && /^Psalm\\s+\\d/i.test(titel)'), 'Post-AI DNP-guard voor Psalm ... DNP/(N) achteraan ontbreekt');
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('Weerklank Lw 131'), 'Weerklank Lied 131');
    assert.strictEqual(liederenEngine.expandeerLiedAfkorting('Weerklank Pw 75'), 'Weerklank Psalm 75');
});

test('Archief-upgrade: stabiel Archief-ID (geen dubbele kladjes), ook zonder datum opslaan, opmaak/posities/Tikkie, zoekbalk, opruimen en automatische nieuwe QR op latere dag', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('id="archiefZoekInput"') && html.includes('window.filterArchiefLijst = function()'), 'Zoekbalk in archief-modal ontbreekt');
    assert.ok(html.includes('function maakDienstSleutel(datumStr, voorgangerStr)') && html.includes('window.startNieuweArchiefDienst = async function()'), 'Stabiel Archief-ID en Nieuwe dienst knop ontbreken');
    assert.strictEqual(html.includes('if (actiefArchiefDocId && (datumVeranderd || voorgangerVeranderd || hadDatumNuLeeg))'), false, 'slaLiturgieOp mag tijdens bewerken nooit zomaar een tweede Archief-ID aanmaken');
    assert.strictEqual(html.includes('if (stil && !datum && !voorganger)'), false, 'Liturgie zonder datum moet ook gewoon opgeslagen worden');
    assert.ok(html.includes('opmaak: opmaakInstellingen') && html.includes('window.slaLiturgieOp(true, { geexporteerd: true })'), 'Dienst-opmaak of geëxporteerd-markering ontbreekt');
    assert.ok(html.includes('const isVanEerdereDag = Boolean(opDagIso && opDagIso !== vandaagIso);') && html.includes('tikkieQrVernieuwd = true'), 'Automatische nieuwe Meelees-QR en Collecte-QR bij terughalen op latere dag ontbreken');
    assert.ok(html.includes('const naarLokaleDag = (dt)') && html.includes('updateSlideAlignKnoppenUI()'), 'Lokale kalenderdag en align-knop sync bij archief-herstel ontbreken');
    assert.ok(html.includes('window.ruimDubbeleArchiefDienstenOp = async function()') && html.includes('● Nu geopend'), 'Dubbele kladjes opruimen en actieve dienst badge ontbreken');
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(authJs.includes("gecached && gecached.uid === user.uid && gecached.status === 'approved'"), 'Offline Google-sessie moet behouden blijven bij Firestore-netwerkfout');
});

test('Seizoens-thema\'s Meelees-banner (js/seizoen-thema.js): Pasen-algoritme, feestdagen, 4 seizoenen en Auto-modus', () => {
    const seizoen = require(path.join(ROOT, 'js', 'seizoen-thema.js'));
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');

    // Exacte paasdatums (2026 = 5 april, 2027 = 28 maart) en 1e Advent (2026 = 29 nov)
    const pasen2026 = seizoen.berekenPasen(2026);
    assert.strictEqual(pasen2026.getMonth(), 3);
    assert.strictEqual(pasen2026.getDate(), 5);
    const pasen2027 = seizoen.berekenPasen(2027);
    assert.strictEqual(pasen2027.getMonth(), 2);
    assert.strictEqual(pasen2027.getDate(), 28);
    const adv2026 = seizoen.berekenEersteAdvent(2026);
    assert.strictEqual(adv2026.getMonth(), 10);
    assert.strictEqual(adv2026.getDate(), 29);

    // Kerkelijke feestdagen + 4 jaargetijden op basis van Nederlandse dienstdatums
    assert.strictEqual(seizoen.bepaalSeizoenThema('Zondag 20-12-2026').id, 'kerst');
    assert.strictEqual(seizoen.bepaalSeizoenThema('Ochtend – Eerste Kerstdag').id, 'kerst');
    assert.strictEqual(seizoen.bepaalSeizoenThema('Zondag 18-01-2026').id, 'winter');
    assert.strictEqual(seizoen.bepaalSeizoenThema('Zondag 01-03-2026').id, 'lijdenstijd');
    assert.strictEqual(seizoen.bepaalSeizoenThema('Zondag 05-04-2026').id, 'pasen');
    assert.strictEqual(seizoen.bepaalSeizoenThema('Zondag 26-04-2026').id, 'lente');
    assert.strictEqual(seizoen.bepaalSeizoenThema('14 mei 2026').id, 'hemelvaart');
    assert.strictEqual(seizoen.bepaalSeizoenThema('24 mei 2026').id, 'pinksteren');
    assert.strictEqual(seizoen.bepaalSeizoenThema('Zondag 19-07-2026').id, 'zomer');
    assert.strictEqual(seizoen.bepaalSeizoenThema('Zondag 18-10-2026').id, 'herfst');

    // UI-integratie in index.html + APP_SHELL in service-worker.js
    assert.ok(html.includes('<script src="js/seizoen-thema.js"></script>'), 'seizoen-thema.js moet geladen worden in index.html');
    assert.ok(sw.includes('./js/seizoen-thema.js'), 'seizoen-thema.js moet in service-worker APP_SHELL staan');
    ['lente', 'zomer', 'herfst', 'winter'].forEach(t => {
        assert.ok(html.includes(`if (t === '${t}')`), `SVG banner voor seizoen ${t} ontbreekt`);
    });
    assert.ok(html.includes('id = \'meeleesThemaAutoBtn\'') || html.includes("autoBtn.id = 'meeleesThemaAutoBtn'"), 'Automatisch (seizoen) knop ontbreekt');
});

test('PowerPoint OOXML-veiligheid: geen slide.background = { data } corruptie (hersteld-melding & witte dia 2)', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.strictEqual(/\.background\s*=\s*\{\s*data\s*:/.test(html), false, 'slide.background = { data } mag niet gebruikt worden (veroorzaakt PowerPoint "hersteld" melding)');
    assert.ok(html.includes('vertalingSlide.addImage({ data: vertalingData, x: 0, y: 0, w: SLIDE_W, h: SLIDE_H })'), 'Vertaling-dia moet via addImage geplaatst worden');
    assert.ok(html.includes("sizing: { type: 'contain', w: SLIDE_W, h: SLIDE_H }"), 'Foto-dia sizing moet expliciete w en h bevatten');
    assert.ok(html.includes('diaTitel = diaTitel.charAt(0).toUpperCase() + diaTitel.slice(1)'), 'Dia-titels moeten met een hoofdletter starten');
    const domHtml = fs.readFileSync(path.join(ROOT, 'dominee.html'), 'utf8');
    assert.ok(domHtml.includes('background-image: none !important;') && domHtml.includes('whitespace-nowrap shrink-0'), 'dominee.html select-pijltjes en mobiele teller-badge moeten schoon gestyled zijn');
    assert.ok(domHtml.includes('@keyframes domineeTabIn') && domHtml.includes('plak-accordion') && domHtml.includes('prefers-reduced-motion'), 'dominee.html mist vloeiende tab/accordion animaties of prefers-reduced-motion');
    assert.ok(html.includes('id="licentieMeldingModal" class="fixed inset-0 z-[210]') && html.includes('id="authGateOverlay" class="fixed inset-0 z-[280]'), 'Inlogscherm (z-280) moet altijd boven alle modals liggen');
    assert.ok(html.includes('--meelees-zoom') && html.includes("rootEl.style.setProperty('--meelees-zoom'"), 'Meelees A-/A+ zoom moet zonder DOM-heropbouw via CSS-variabele werken');
    const swSrc = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
    assert.ok(swSrc.includes("fetch(req, { cache: 'no-cache' })"), 'Service Worker moet no-cache gebruiken voor verse HTML/JS updates');
    assert.ok(html.includes('id="authGoogleRedirectBtn"') && html.includes('flex-wrap items-center justify-between gap-x-2 gap-y-1.5'), 'Inlog redirect-fallback en Orde van Dienst flex-wrap ontbreken');
    assert.ok(html.includes('fixed bottom-5 left-4 z-[400]') && html.includes('whitespace-nowrap shrink-0">Dia 0b</span>'), 'Meelees preview-knop linksonder en Dia 0b whitespace-nowrap ontbreken');
    const authSrc = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(authSrc.includes('function logInMetGoogleRedirect()') && authSrc.includes('_googlePopupTimer = setTimeout'), 'Google popup-timeout en redirect-fallback ontbreken in auth-admin.js');
    assert.ok(html.includes('id="kerstQrTipModal"') && html.includes('new Date(2026, 11, 27, 0, 0, 0, 0)'), 'Tijdelijke Kerst QR-tip pop-up met automatische verloopdatum (27 dec 2026) ontbreekt');
});

test('Beheerder-dashboard uitbreidingen (js/admin-tools.js): mededeling, statuscheck, meelezers, bibliotheek/top 10, Tikkie-planner en back-up', () => {
    const tools = require(path.join(ROOT, 'js', 'admin-tools.js'));
    const seizoen = require(path.join(ROOT, 'js', 'seizoen-thema.js'));
    global.SeizoenThema = seizoen;
    const toolsSrc = fs.readFileSync(path.join(ROOT, 'js', 'admin-tools.js'), 'utf8');
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');

    assert.strictEqual(/\.doc\(\s*['"]__[^'"]+__['"]\s*\)/.test(toolsSrc), false, 'admin-tools.js mag geen gereserveerde __...__ Firestore doc-IDs gebruiken');
    assert.ok(toolsSrc.includes('https://gemini-proxy.kerkapp.workers.dev/v1beta/models'), 'AI-proxy statuscheck moet /v1beta/models testen');
    assert.ok(html.includes('<script src="js/admin-tools.js"></script>') && html.includes('id="adminTabBtn_tools"') && html.includes('id="teamMededelingModal"'), 'Tools-tabblad en mededeling-modal ontbreken in index.html');
    assert.ok(sw.includes('./js/admin-tools.js'), 'admin-tools.js moet in service-worker APP_SHELL staan');

    // 1. Mededeling verloopdatum check
    assert.strictEqual(tools.isMededelingActief({ id: 'm1', titel: 'Test', bericht: 'Hallo', totDatumIso: '2026-12-26' }, '2026-12-25'), true);
    assert.strictEqual(tools.isMededelingActief({ id: 'm1', titel: 'Test', bericht: 'Hallo', totDatumIso: '2026-12-26' }, '2026-12-27'), false);

    // 2. Tikkie-planner per datum (bijv. 1e & 2e Kerstdag apart ingepland)
    tools.getState().geplandeTikkies = {
        bethel: [
            { id: 't1', datumIso: '2026-12-25', url: 'https://tikkie.me/pay/kerst1', omschrijving: 'Eerste Kerstdag' },
            { id: 't2', datumIso: '2026-12-26', url: 'https://tikkie.me/pay/kerst2', omschrijving: 'Tweede Kerstdag' }
        ]
    };
    const tk1 = tools.getGeplandeTikkieVoorDatum('bethel', 'Vrijdag 25-12-2026');
    const tk2 = tools.getGeplandeTikkieVoorDatum('bethel', 'Zaterdag 26-12-2026');
    assert.strictEqual(tk1 && tk1.url, 'https://tikkie.me/pay/kerst1');
    assert.strictEqual(tk2 && tk2.url, 'https://tikkie.me/pay/kerst2');

    // 3. Bibliotheek-stats & Top gezongen liederen
    const bStats = tools.berekenBibliotheekStats({
        'Psalm 23': '1.', 'Weerklank Lied 129': '1.', 'DNP Psalm 45': '1.', '__week_tikkie__': '{}'
    });
    assert.strictEqual(bStats.totaal, 3);
    assert.strictEqual(bStats.bundels['Psalmen (OB)'], 1);
    assert.strictEqual(bStats.bundels['Weerklank'], 1);
    assert.strictEqual(bStats.bundels['DNP Psalmen'], 1);

    const top = tools.berekenTopLiederen([
        { items: [{ type: 'Zang', titel: 'Psalm 116 : 1' }, { type: 'Zang', titel: 'Weerklank Lied 129' }] },
        { items: [{ type: 'Zang', titel: 'Psalm 116 vers 1, 2' }] }
    ]);
    assert.strictEqual(top[0].titel, 'Psalm 116');
    assert.strictEqual(top[0].aantal, 2);
    assert.ok(html.includes('id="adminTabHeaderTitel"') && html.includes('max-w-4xl') && html.includes('admin-dashboard-backdrop'), 'macOS sidebar dashboard UI en lichte backdrop ontbreken');
    assert.ok(html.includes('oninput="window.AuthAdmin?.filterAdminLogboekLijst()"'), 'Logboek zoekveld moet direct lokaal filteren zonder Firestore-spam');
    assert.ok(toolsSrc.includes('const [bijbelCheck, aiCheck, dienstCheck] = await Promise.all(['), 'Statuscheck moet netwerkchecks parallel uitvoeren');
    assert.strictEqual(html.includes('window.openVideoUitlegModal(false)'), false, 'Uitlegvideo mag niet automatisch bij opstarten openen');
});

test('Praktijk-liturgie: punt-verzen (1.2. / 2.4.), (O)/(N), WK + geheel, Inzameling van gaven, Verkondiging-filter en open zangregel', () => {
    const tekst = `Welkom
Zingen:              lied door jongeren opgegeven
Stil gebed
Votum en groet
Zingen:              Psalm 92: 1.2. (O) – Laat ons de rustdag / ’t Voegt ons
Verootmoediging
Zingen:              Psalm 32: 1. (O) – Welzalig hij
Gods wil voor ons leven
Zingen:              Psalm 32: 6. (O) – Rechtvaardig
Kinderen naar “het Kinderboek”

Gebed om de Heilige Geest
Lezing:               Lucas 2:8-20
Zingen:              WK 125 – Ik mag hier aan uw kribbe staan, geheel
Verkondiging over Lucas 2:17,
thema: “Van de stal naar de straat”
Zingen:              Psalm 145: 2.4. (N) – Ik zal getuigen / Zij roemen

Gebeden
Inzameling van gaven
Zingen:              WK 117 – Eer zij God in onze dagen, geheel
Zegen`;
    const bijbelRefMod = require(path.join(ROOT, 'js', 'bijbel-ref.js'));
    const items = liturgieImport.parseLiturgieLokaal(tekst, {
        expandeerLiedAfkorting: liederenEngine.expandeerLiedAfkorting,
        extractVersNummers: liederenEngine.extractVersNummersUitTitel,
        parseBijbelReferentie: bijbelRefMod.parseBijbelReferentie
    });
    assert.strictEqual(items.length, 9, `Verwachtte 9 items, kreeg ${items.length}: ${JSON.stringify(items)}`);
    assert.strictEqual(items[0].type, 'Zang');
    assert.strictEqual(items[0].titel, 'Lied door jongeren opgegeven');
    assert.strictEqual(items[1].titel, 'Psalm 92');
    assert.deepStrictEqual(items[1].verzen, [1, 2]);
    assert.strictEqual(items[2].titel, 'Psalm 32');
    assert.deepStrictEqual(items[2].verzen, [1]);
    assert.strictEqual(items[3].titel, 'Psalm 32');
    assert.deepStrictEqual(items[3].verzen, [6]);
    assert.strictEqual(items[4].type, 'Schriftlezing');
    assert.strictEqual(items[4].titel, 'Lukas 2:8-20 (HSV)');
    assert.strictEqual(items[5].titel, 'Weerklank 125');
    assert.deepStrictEqual(items[5].verzen, []);
    assert.strictEqual(items[6].titel, 'DNP Psalm 145');
    assert.deepStrictEqual(items[6].verzen, [2, 4]);
    assert.strictEqual(items[7].type, 'QR');
    assert.strictEqual(items[7].titel, 'Collecte');
    assert.strictEqual(items[8].titel, 'Weerklank 117');
    assert.deepStrictEqual(items[8].verzen, []);
});

test('OBS-livestream PowerPoint-verbeteringen: OBS-veilige QR (#0F2942), bredere/hogere welkomstdia, helderdere kopjes (TITEL_Y=0.48) en liedregel-weeswoordpreventie', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes("ctx.fillStyle = '#0F2942'"), 'Meelees-QR moet OBS-veilig donkerblauw (#0F2942 i.p.v. #000000) gebruiken tegen Luma-Key wegfilteren');
    assert.ok(html.includes('TITEL_Y = 0.48') && html.includes('color: "E5E5E5", fontSize: 20, bold: true'), 'Kopjes op Zang/Schriftlezing moeten vrij van Kerkdienstgemist-logo (0.48") en 20pt #E5E5E5 zijn');
    assert.ok(html.includes('voorkomLiedRegelWrap: true'), 'Zang-dia fitter moet losse omgebroken weeswoorden met 1-3pt micro-fit voorkomen');
    assert.ok(html.includes('const breedteFs = maxRegelLen > 0') && html.includes('const midTextW = 2.68'), 'Welkomstdia zanglijst moet automatisch op regelbreedte fitten om losse afgebroken verscijfers te voorkomen');
    assert.ok(html.includes('const diaTitel = "Collecte";'), 'Collecte-titel linksboven voor de beameraar moet behouden blijven');
});

test('Slimme liednummer-check (controleerLiedNummerMismatch): voorkomt dat lied 344 onder lied 555 wordt opgeslagen', () => {
    const mis = liturgieImport.controleerLiedNummerMismatch('344:1\nLooft de Heer\n\n344:2\nAlle volken', 'Weerklank Lied 555');
    assert.strictEqual(mis.status, 'mismatch');
    assert.strictEqual(mis.verwachtNr, '555');
    assert.strictEqual(mis.primairGevondenNr, '344');
    assert.strictEqual(mis.voorgesteldTitel, 'Weerklank Lied 344');

    const misKop = liturgieImport.controleerLiedNummerMismatch('Weerklank 344\n1.\nLooft de Heer', 'Weerklank Lied 555');
    assert.strictEqual(misKop.status, 'mismatch');
    assert.strictEqual(misKop.primairGevondenNr, '344');

    const okMatch = liturgieImport.controleerLiedNummerMismatch('555:1\nGoed lied\n\n555:2\nTweede vers', 'Weerklank Lied 555');
    assert.strictEqual(okMatch.status, 'ok');

    const multi = liturgieImport.controleerLiedNummerMismatch('344:1\nAnder lied\n\n555:1\nJuiste lied', 'Weerklank Lied 555');
    assert.strictEqual(multi.status, 'multi_filtered');

    const gewoon = liturgieImport.controleerLiedNummerMismatch('1.\nEerste couplet\n\n2.\nTweede couplet', 'Weerklank Lied 555');
    assert.strictEqual(gewoon.status, 'ok');

    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('window.slaInlineMismatchAlsJuisteLiedOp') && html.includes('window.verplaatsInlineTekstNaarItem'), 'Slimme mismatch-acties in Plak Liturgie Stap 2 ontbreken');
    assert.ok(html.includes('window.slaOntbrekendMismatchAlsJuisteLiedOp') && html.includes('window.verplaatsOntbrekendTekst'), 'Slimme mismatch-acties in Ontbrekende Liederen pop-up ontbreken');
});

test('Export-keuze pop-up (Download of Mail naar liturgie@cgkmaassluis.nl met opmerking, kopie maker en ondertekening uit dashboard)', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(html.includes('id="exportKeuzeModal"') && html.includes('onclick="openExportKeuzeModal()"'), 'Export-keuze pop-up ontbreekt op Exporteer-knop');
    assert.ok(html.includes('const KERK_LITURGIE_EMAIL = "liturgie@cgkmaassluis.nl";'), 'Standaard kerkadres liturgie@cgkmaassluis.nl ontbreekt');
    assert.ok(html.includes('id="exportMailOpmerkingInput"') && html.includes('id="exportMailAfzenderNaamInput"') && html.includes('id="exportMailKopieMakerCb"'), 'Opmerking, ondertekening en kopie-naar-maker opties ontbreken');
    assert.ok(html.includes('Met vriendelijke groet,\n${afzenderNaam}'), 'Mail moet eindigen met de naam van de maker');
    assert.ok(authJs.includes('async function zetGebruikerNaam(') && authJs.includes('getAfzenderNaam') && authJs.includes('✏️ Naam'), 'Optie om naam per teamlid in Beheerder-dashboard in te stellen ontbreekt');
});

test('Bibliotheek AI- & Kwaliteitsscanner in Beheer -> Tools (js/admin-tools.js)', () => {
    const tools = require(path.join(ROOT, 'js', 'admin-tools.js'));
    const scan = tools.scanBibliotheekOpAiLiederen({
        'Psalm 23': '1.\nDe Heer is mijn Herder!\n\'k Heb al wat mij lust;\nHij zal mij geleiden\nnaar grazige weiden.',
        'Weerklank Lied 999': '**Couplet 1:**\nHier is de tekst van het lied:\n[Chorus]\nHallelujah, licht in de duisternis, schijnt in de nacht.',
        'Opwekking 888': '1.\nKort',
        'Weerklank Lied 777': '1.\n[Refrein]\nHand in hand gaan wij door het leven',
        '__week_tikkie__': '{"url":"https://tikkie.me"}'
    }, ['Weerklank Lied 777']);

    assert.strictEqual(scan.totaalGescand, 4);
    assert.strictEqual(scan.bevindingen.some(b => b.titel === 'Psalm 23'), false, 'Echte schone psalm mag niet als verdacht gemarkeerd worden');
    assert.strictEqual(scan.bevindingen.some(b => b.titel === 'Weerklank Lied 777'), false, 'Geverifieerd lied moet overgeslagen worden');
    const aiHit = scan.bevindingen.find(b => b.titel === 'Weerklank Lied 999');
    assert.ok(aiHit && aiHit.ernst === 'hoog', 'AI-tekst met markdown, [Chorus] en disclaimer moet als hoog risico gedetecteerd worden');
    assert.ok(scan.bevindingen.some(b => b.titel === 'Opwekking 888'), 'Zeer korte/afgekapte tekst moet gedetecteerd worden');

    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');
    assert.ok(html.includes("window.logBibliotheekActiviteit(titel, 'verwijderd'") && html.includes("categorie: 'archief'"), 'Verwijder-acties (liederen + archief) moeten in het logboek worden vastgelegd');
    assert.ok(html.includes('id="adminLogFilter_verwijderd"') && authJs.includes('function zetLogboekFilter('), 'Filterknop voor verwijderingen in het Logboek ontbreekt');
});

test('Rustige ouderenvriendelijke Basis-rondleiding (5 stappen standaard + schakelaar naar alle 16 functies)', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(html.includes('const uitlegBasisScenes = [') && html.includes('window.zetUitlegModus = function(modus)'), 'Basis-rondleiding (5 stappen) en modusschakelaar ontbreken');
    assert.ok(html.includes('id="uitlegBasisStappenBalk"') && html.includes('id="uitlegModusBasisBtn"') && html.includes('id="uitlegModusAlleBtn"'), 'UI-knoppen voor Basis (5) vs Alles (16) ontbreken in uitlegModal');
    assert.ok(html.includes('liturgie@cgkmaassluis.nl') && html.includes('je kunt niets kapotmaken'), 'Geruststellende taal en up-to-date export-uitleg ontbreken in Basis-rondleiding');
});

test('Audit-fixes: AI-scanner apostrof-veilig, Preflight op mail, gemeente-archief reset, spatiebalk, customName & cloud-delete status', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const toolsJs = fs.readFileSync(path.join(ROOT, 'js', 'admin-tools.js'), 'utf8');
    const breinJs = fs.readFileSync(path.join(ROOT, 'js', 'leer-brein.js'), 'utf8');
    const authJs = fs.readFileSync(path.join(ROOT, 'js', 'auth-admin.js'), 'utf8');

    // 1. AI-scanner gebruikt numerieke index i.p.v. string-interpolatie met &#39;
    assert.ok(toolsJs.includes('markeerLiedAlsGeverifieerdOpIndex(${idx})') && toolsJs.includes('verwijderVerdachtLiedOpIndex(${idx})'), 'AI-scanner moet veilige numerieke index gebruiken bij apostrof-titels');
    assert.ok(!toolsJs.includes("replace(/'/g, '&#39;')\n") && !toolsJs.includes('const jsTitel'), 'Onveilige jsTitel met &#39; mag niet meer in admin-tools.js staan');

    // 2. Mail-export draait Preflight-controle (tenzij expliciet bevestigd vanuit Preflight-modal)
    assert.ok(html.includes('if (!_exportKeuzeNegeerPreflight && typeof window.voerPreflightControleUit'), 'Mail-export mist Preflight-controle');
    assert.ok(html.includes('openExportKeuzeModal({ negeerPreflight: true })'), 'Preflight-modal Mail-knop moet export-keuze pop-up openen');
    assert.ok(!html.includes("|| 'sempjons@gmail.com'"), 'Oude fallback sempjons@gmail.com moet vervangen zijn door KERK_LITURGIE_EMAIL');

    // 3. Gemeentewissel reset actiefArchiefDocId
    assert.ok(html.includes("if (gekozen !== vorige)") && html.includes("localStorage.removeItem('actiefArchiefDocId')"), 'Gemeentewissel moet actiefArchiefDocId resetten');

    // 4. Rondleiding spatiebalk gebruikt ' ' i.p.v. 'Space'
    assert.ok(!html.includes("e.key === 'Space'") && html.includes("e.key === ' ' && !isInteractief"), 'Rondleiding spatiebalk moet e.key === \" \" checken');

    // 5. customName consistent in AdminTools, LeerBrein, AuthAdmin en slaLiturgieOp
    assert.ok(toolsJs.includes('global.AuthAdmin.getAfzenderNaam()'), 'AdminTools.getAfzender mist customName/getAfzenderNaam');
    assert.ok(breinJs.includes('global.AuthAdmin.getAfzenderNaam()'), 'LeerBrein.getAfzender mist customName/getAfzenderNaam');
    assert.ok(authJs.includes('getGebruikerWeergaveNaam(profiel)'), 'AuthAdmin header/log mist getGebruikerWeergaveNaam');

    // 6. Handmatig hernoemen in Plak Liturgie Stap 2 wist oude _nummerMismatch
    assert.ok(html.includes("item.type = nieuwType;\n        item._nummerMismatch = null;"), 'slaImportItemBewerkingOp moet _nummerMismatch resetten');

    // 7. verwijderLiedUitCloud geeft cloudOk boolean terug
    assert.ok(html.includes('if (!res.ok) cloudOk = false;') && html.includes('return cloudOk;'), 'verwijderLiedUitCloud moet cloudOk status retourneren');
});

test('Diepe security- & DOM-audit fixes (v128): Liederenbeheer apostrof, Brein brontekst, Preflight-mail, Meelees XSS, OBS textContent & worker-data origin', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const preflightJs = fs.readFileSync(path.join(ROOT, 'js', 'preflight-check.js'), 'utf8');
    const obsJs = fs.readFileSync(path.join(ROOT, 'js', 'obs-regie.js'), 'utf8');
    const workerDataJs = fs.readFileSync(path.join(ROOT, 'worker-data', 'index.js'), 'utf8');

    // 1. Liederenbeheer knoppen gebruiken veilige numerieke index
    assert.ok(html.includes("window.liedBeheerActieOpIndex('toevoegen', ${idx})") && html.includes('window.liedBeheerActieOpIndex = function'), 'Liederenbeheer moet veilige numerieke index gebruiken bij apostrof-titels');

    // 2. Zelflerend Brein leest #importTekst (niet het niet-bestaande #importTekstArea)
    assert.ok(!html.includes("getElementById('importTekstArea')") && html.includes("getElementById('importTekst')?.value"), 'Brein-feedback moet #importTekst lezen');

    // 3. Geen oude sempjons@gmail.com fallback meer in Preflight of Info-modal
    assert.ok(!preflightJs.includes('sempjons@gmail.com') && preflightJs.includes('liturgie@cgkmaassluis.nl'), 'preflight-check.js mag geen sempjons@gmail.com meer bevatten');
    assert.ok(!html.includes('sempjons@gmail.com'), 'index.html mag geen hardcoded sempjons@gmail.com meer bevatten');

    // 4. Meelees-geschiedenis link is gevalideerd, geëscaped en heeft noopener noreferrer
    assert.ok(html.includes('window.kopieerMeeleesUrlUitGeschiedenis(${index})') && html.includes('isVeiligeHttpsUrl(item.url)') && html.includes('<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer"'), 'Meelees-geschiedenis mist XSS/protocol-bescherming');

    // 5. OBS Regie dialijst gebruikt textContent i.p.v. on-geëscapete innerHTML
    assert.ok(!obsJs.includes('${sIdx + 1}. ${s.subtitel || s.titel}</span>'), 'obs-regie.js mag geen on-geëscapete diatitel in innerHTML zetten');

    // 6. worker-data blokkeert Origin: null
    assert.ok(workerDataJs.includes('origin === "null") return false'), 'worker-data moet Origin: null blokkeren');
});

console.log(`\nResultaat: ${geslaagd} geslaagd, ${gefaald} gefaald\n`);
if (gefaald > 0) process.exit(1);
