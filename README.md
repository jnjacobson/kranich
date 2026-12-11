# kranich

Ein lokales Dashboard für die offenen Pull Requests einer GitHub-Organisation: deine eigenen und die, bei denen ein Review von dir angefragt ist.

- Gruppiert nach Repository; aufeinander aufbauende PRs (Stacks) stehen zusammen.
- Jede Zeile zeigt Review-Status, CI, Größe und Alter.
- Größen zählen ohne Lockfiles, Snapshots und andere generierte Dateien (einstellbar über `GENERATED_FILES`); die Aufschlüsselung steht im Tooltip der Größe.
- Ein Suchfeld mit Filtersprache und Vorschlägen, daneben dieselben Filter als Checkboxen. Filter lassen sich als Tabs speichern.
- Einzelne PRs lassen sich ausblenden (Auge am Zeilenende) und über `hidden:yes` wieder einblenden.
- Drafts und Bot-PRs werden ausgelassen.

Der Server lädt im Intervall neu von GitHub, die offene Seite zieht den neuen Stand jede Minute nach. Der Knopf „Stand …“ oben rechts holt sofort neu. Die Oberfläche ist deutsch.

## Voraussetzungen

- Docker mit Compose, oder Node.js ab Version 24. Es gibt keine weiteren Abhängigkeiten und keinen Build-Schritt.
- Die [GitHub CLI](https://cli.github.com) (`gh`), angemeldet mit einem Konto, das die Pull Requests der Organisation lesen darf. Alternativ ein Token in `GH_TOKEN`.

## Starten

```sh
cp .env.example .env # ORG eintragen
npm run docker       # Container bauen und starten, Token aus gh
npm run docker:stop
npm start            # ohne Docker
```

Dann http://localhost:8787 öffnen.

## Konfiguration

`.env` (Vorlage: `.env.example`):

| Variable | Bedeutung |
|---|---|
| `ORG` | GitHub-Organisation, Pflicht |
| `SKIP_REPOS` | Repos, die ausgelassen werden, kommagetrennt |
| `REFRESH_MINUTES` | Intervall für das Neuladen von GitHub, Standard 5 |
| `PORT` | Port auf localhost, Standard 8787 |
| `LONG_LIVED_BRANCHES` | Branches, die nie Basis eines Stacks sind, kommagetrennt. Standard: `main,master,develop,dev,staging,production` |
| `GENERATED_FILES` | Dateimuster, die bei der Größe nicht mitzählen, kommagetrennt. Standard: die Liste in `.env.example` |
| `ALLOWED_HOSTS` | Weitere Hostnamen, unter denen der Server antwortet, neben `localhost`, `127.0.0.1` und `[::1]` |

Ein Muster ohne `/` meint eine Datei in jedem Verzeichnis (`composer.lock`, `*.snap`), eines mit `/` einen Pfad ab der Wurzel des Repos (`docs/api/**`). `*` bleibt innerhalb eines Verzeichnisses, `**` reicht über Verzeichnisse hinweg.

Der GitHub-Token kommt aus `GH_TOKEN`, lokal sonst aus `gh auth token`.

## Filter

| Filter | Bedeutung |
|---|---|
| `author:login`, `repo:name` | `@me` steht für dich; mehrere Werte mit Komma |
| `review:none` / `partial` / `changes` / `approved` | Review-Status |
| `ci:success` / `failure` / `pending` / `none` | CI-Status |
| `size:xs` … `size:xl` | Größenklasse |
| `lines:<100`, `files:<5`, `age:>14` | Zahlen mit `<`, `<=`, `>`, `>=` oder Bereich `10..50` |
| `hidden:yes` / `no` | nur ausgeblendete PRs; ohne diesen Filter fehlen sie, `hidden:yes,no` zeigt alle |
| `sort:oldest` / `newest` / `smallest` / `largest` | Sortierung |
| `-author:login` | ein vorangestelltes `-` schließt aus |
| alles andere | Text in Titel, Nummer, Autor, Repo oder Branch; mit Doppelpunkt in Anführungszeichen |

Die Tabs sind gespeicherte Filter: „Reviews“ (`-author:@me`) und „Meine PRs“ (`author:@me`) sind fest, eigene kommen über „Speichern“ dazu.

## Sicherheit und Daten

- **Kein Login:** Der Server hat keine Anmeldung und zeigt jedem, der ihn erreicht, die PR-Titel der Organisation. Er lauscht deshalb nur auf `127.0.0.1` und beantwortet nur Anfragen, deren `Host`-Header ein erlaubter Name ist; das hält Webseiten ab, die eine eigene Domain auf `127.0.0.1` zeigen lassen. Nicht ins Netz stellen.
- **Token:** Der Token steht in keiner Datei. `npm run docker` übergibt ihn beim Start als Umgebungsvariable; er ist danach über `docker inspect` lesbar und hat alle Rechte der `gh`-Anmeldung. Der Server nutzt ihn nur lesend.
- **Speicher:** Den Stand von GitHub hält der Server nur im Arbeitsspeicher. Gespeicherte Filter und ausgeblendete PRs liegen im `localStorage` des Browsers.
- **Schriften:** Die Seite lädt ihre Schriften von Google Fonts.

## Entwicklung

`public/` ist in den Container gemountet: Änderungen an Seite, Script und Stylesheet greifen nach einem Reload im Browser. Nur Änderungen an `server.mjs` und `lib/` brauchen `npm run docker`.

## Lizenz

MIT, siehe [LICENSE](LICENSE).
