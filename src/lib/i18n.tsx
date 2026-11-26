import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { detectBrowserLang, getSettings, saveSettings, type AppLang } from '../db/schema';

const LS_KEY = 'songster.lang';

function readInitialLang(): AppLang {
  try {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null;
    if (saved === 'pl' || saved === 'en') return saved;
  } catch {
    /* ignore */
  }
  return detectBrowserLang();
}

export interface EraPreset {
  label: string;
  from: string;
  to: string;
}

const EN = {
  // Navigation & shell
  'nav.play': 'Play',
  'nav.scan': 'Scan',
  'nav.decks': 'Decks',
  'nav.print': 'Print',
  'nav.settings': 'Settings',
  'nav.back': 'Back',
  'brand.tagline': 'Guess the year. Build your timeline.',

  // Onboarding / Play Launchpad
  'home.welcomeTitle': 'Ready to spin the hits?',
  'home.welcomeBody': 'Create your first deck from curated playlists or pick a starter pack below — zero API keys, instant 30s clips.',
  'home.ctaPlaylists': 'Search & merge playlists',
  'home.ctaStarter': 'Quick-build a starter pack',
  'home.ctaScan': 'Have printed cards? Scan QR',
  'home.mixDecks': 'Mix your decks',
  'home.selectAll': 'All',
  'home.selectClear': 'Clear',
  'home.playbackOpts': 'Game options',
  'home.clipLength': 'Clip length',
  'home.randomStart': 'Random start point',
  'home.randomStartHint': 'Jump into the middle of each preview',
  'home.yearRange': 'Year filter',
  'home.yearFrom': 'from',
  'home.yearTo': 'to',
  'home.startGame': 'Start game',
  'home.playableCount': '{n} playable songs',
  'home.noPlayable': 'No playable songs match your selected decks and year filter.',
  'home.createMore': 'New deck',

  // Active gameplay & PlayView
  'play.songOf': 'Song {cur} of {total}',
  'play.deckFinished': 'Deck finished',
  'play.noGame': 'No active game',
  'play.noGameHint': 'Pick one or more decks to deal a shuffled round.',
  'play.setupGame': 'Set up a game',
  'play.history': 'History',
  'play.historyTitle': 'Played songs ({n})',
  'play.historyEmpty': 'No songs played yet.',
  'play.tapReveal': 'Tap card to reveal',
  'play.playingNow': 'Listening…',
  'play.readyPlay': 'Press play',
  'play.loadingClip': 'Loading clip…',
  'play.reveal': 'Reveal',
  'play.hide': 'Hide',
  'play.lyricHint': 'Lyric hint',
  'play.noLyrics': 'No lyrics found on LRCLIB.',
  'play.streamingOpen': 'Listen full track',
  'play.streamingLoading': 'Finding links…',
  'play.streamingNone': 'No external links found.',
  'play.yearUncertain': 'year uncertain',
  'play.skipSong': 'Skip song',
  'play.nextSong': 'Next song',
  'play.allPlayedTitle': 'That was every song in the deck!',
  'play.allPlayedBody': 'Shuffle another round or mix in more decks.',
  'play.newGame': 'New game',
  'play.playViaYt': 'Playing via YouTube',
  'play.shortcutsHint': 'Space: Play · Enter: Flip · → Next',
  'play.playClipAria': 'Play clip',
  'play.stopClipAria': 'Stop clip',
  'play.revealAria': 'Reveal answer',
  'play.hideAria': 'Hide answer',

  // CardLink
  'card.title': 'Scanned card',
  'card.scanNext': 'Scan next',
  'card.invalid': "This QR code isn't a valid Songster card.",
  'card.backToScan': 'Back to scanner',

  // Decks (Categories)
  'decks.title': 'Decks',
  'decks.new': 'New deck',
  'decks.yours': 'Your decks',
  'decks.emptyTitle': 'No custom decks yet',
  'decks.emptyBody': 'Merge Deezer playlists into a balanced party mix or build a deck from any topic.',
  'decks.createTile': 'Search & merge playlists, or build by topic',
  'decks.importJson': 'Import shared deck (.json)',
  'decks.importOk': 'Imported “{name}”',
  'decks.importFail': 'Import failed: {err}',
  'decks.builtin': 'Starter packs',
  'decks.songs': '{n} songs',
  'decks.playlistsTag': 'playlists',
  'decks.readyBadge': 'Ready',
  'decks.tapBuild': 'Tap to build',
  'decks.quickPlay': 'Play deck',

  // Deck Detail (CategoryDetail)
  'detail.notFound': 'Not found',
  'detail.notFoundBody': 'This deck no longer exists.',
  'detail.play': 'Play',
  'detail.print': 'Print',
  'detail.more': 'More actions',
  'detail.statsKept': '{kept} kept of {total} candidates',
  'detail.uncertainCount': '{n} uncertain year',
  'detail.filterUncertain': 'Uncertain years ({n})',
  'detail.searchPlaceholder': 'Search artist, title, year…',
  'detail.sortDefault': 'Default order',
  'detail.sortYear': 'By year',
  'detail.ytReady': 'YouTube ready — tap the track badge again to play.',
  'detail.noMatches': 'No songs match your filter.',
  'detail.rebuild': 'Rebuild deck',
  'detail.buildAgain': 'Build again from “{q}”',
  'detail.reverify': 'Re-verify years & works',
  'detail.reverifying': 'Re-verifying years & works ({done}/{total})…',
  'detail.reverifyDone': 'Updated {years} year(s), detected {works} work(s)',
  'detail.reverifyNoChange': 'All tracks are already up to date',
  'detail.reverifyFailed': 'Re-verify failed: {err}',
  'detail.buildLogs': 'Build logs',
  'detail.exportJson': 'Export / share (.json)',
  'detail.exportedToast': 'Deck exported as JSON',
  'detail.delete': 'Delete deck',
  'detail.deleteTitle': 'Delete “{name}”?',
  'detail.deleteBody': 'This removes the deck from your library. You can always rebuild or re-import it later.',
  'detail.deletedToast': 'Deleted “{name}”',
  'detail.editArtist': 'Artist',
  'detail.editTitle': 'Title',
  'detail.editYear': 'Year',
  'detail.editYt': 'YouTube link (fallback audio)',
  'detail.findYt': 'Find',
  'detail.invalidYt': 'Not a valid YouTube link',
  'detail.metaSource': 'Year: {src}{unc} · Audio: {audio}',
  'detail.save': 'Save changes',
  'detail.savedToast': 'Track updated',
  'detail.remove': 'Remove',
  'detail.removedToast': 'Removed from deck',
  'detail.editWork': 'Game / movie / TV series (optional, underlined on card)',

  // Create Category (Playlist Search & Merge + Topic Builder)
  'create.title': 'New deck',
  'create.buildingTitle': 'Building “{name}”',
  'create.tabPlaylists': 'Playlists',
  'create.tabPlaylistsSub': 'Search, peek & merge popular Deezer playlists',
  'create.tabTopic': 'Topic search',
  'create.tabTopicSub': 'Build from Wikidata, Wikipedia & charts',
  'create.searchLabel': 'Search playlists or paste a Deezer link',
  'create.searchPlaceholder': 'e.g. Video game soundtracks, Anime openings, 90s kids…',
  'create.searchBtn': 'Search',
  'create.noResults': 'No playlists found for “{q}”. Try simpler keywords.',
  'create.resultsHeader': 'Results ({n}) — tap to add to mix',
  'create.resultsShown': '{shown} of {loaded} playlists',
  'create.resultsTotal': '({total} on Deezer)',
  'create.sortFans': 'Sort: Most liked (fans)',
  'create.sortTracks': 'Sort: Most tracks',
  'create.sortRelevance': 'Sort: Best title match',
  'create.hydrating': 'Loading likes & track previews ({done}/{total})… sorting by popularity live',
  'create.filterPlaceholder': 'Fuzzy filter by title or inside songs/games (e.g. Witcher, Diablo, Cyberpunk, NFS)…',
  'create.matchesLabel': 'Matches: {items}',
  'create.insideLabel': 'Inside: {items}',
  'create.peekTracks': 'Peek inside ({n} tracks)',
  'create.hideTracks': 'Hide tracks',
  'create.loadingTracks': 'Loading tracks…',
  'create.loadMoreTracks': 'Load more tracks (showing {shown} of {total})',
  'create.noPreviewTracks': 'No track preview returned by Deezer.',
  'create.noFilterMatches': 'No loaded playlists matched “{q}”. Clear the filter or load more playlists.',
  'create.loadMore': 'Load 50 more playlists ({loaded}/{total})',
  'create.loadingMore': 'Loading 50 more…',
  'create.added': 'Added',
  'create.add': 'Add',
  'create.tracksCount': '{n} tracks',
  'create.byUser': 'by {name}',
  'create.fansCount': '{n} fans',
  'create.mergeTray': 'Merge mix ({n})',
  'create.mergeTip': 'Add playlists from multiple genres to create a balanced crossover deck.',
  'create.configureBtn': 'Configure & Build',
  'create.emptyTrayHint': 'Pick 1 or more playlists to start mixing',
  'create.optionsTitle': 'Deck settings',
  'create.deckName': 'Deck name (optional)',
  'create.deckNamePh': 'e.g. 90s Party Mix',
  'create.maxSongs': 'Max songs',
  'create.allSongs': 'All songs',
  'create.allSongsCount': 'All (~{n})',
  'create.allSongsHint': 'Imports every playable song from the selected playlist(s) with no limit.',
  'create.onePerArtist': 'Max 1 song per artist',
  'create.onePerArtistHint': 'Keeps mixes varied so one artist never dominates',
  'create.origYears': 'Original release years (optional)',
  'create.mergeNote': 'Tracks are balanced across playlists, deduplicated, and verified against MusicBrainz so remasters never spoil the year.',
  'create.importOne': 'Import playlist & verify years',
  'create.mergeMany': 'Merge {n} playlists & verify years',
  'create.topicLabel': 'What should the deck be about?',
  'create.topicPlaceholder': 'e.g. Sci-fi movies, RPG PC games, 80s hits',
  'create.topicNote': 'Builds deterministically from Wikidata, Wikipedia, Billboard, Apple Top Charts, MusicBrainz and Deezer{extra}. Only playable songs are kept.',
  'create.buildTopic': 'Build deck',
  'create.phase.playlists': 'Fetching playlists',
  'create.phase.plan': 'Planning search',
  'create.phase.search': 'Discovering songs',
  'create.phase.popularity': 'Ranking popularity',
  'create.phase.validate': 'Checking audio previews',
  'create.phase.years': 'Verifying original years',
  'create.phase.save': 'Saving deck',
  'create.phase.done': 'Done',
  'create.buildingHeading': 'Crafting your deck…',
  'create.showLogs': 'Show technical log ({n})',
  'create.hideLogs': 'Hide technical log',
  'create.cancelBuild': 'Cancel build',
  'create.stopped': 'Build stopped: {err}',
  'create.cancelled': 'Cancelled',
  'create.backEditor': 'Back to editor',
  'create.tryAgain': 'Try again',
  'create.fullTrace': 'Full build trace',

  // Scan
  'scan.title': 'Scan card',
  'scan.hint': 'Point your camera at the QR code on a printed card.',
  'scan.error': 'Camera unavailable: {err}. HTTPS and camera permission are required. You can also scan with your phone camera app.',

  // Print
  'print.title': 'Print cards',
  'print.empty': 'Create or build a deck first to print cards.',
  'print.goDecks': 'Open decks',
  'print.deckLabel': 'Deck',
  'print.paper': 'Paper size',
  'print.cropMarks': 'Crop marks',
  'print.skipNoYear': 'Skip songs without a year',
  'print.qrAddress': 'App address in QR codes',
  'print.localWarning': "Local address detected — phones won't be able to open these QR codes. Use your deployed HTTPS URL.",
  'print.duplexNote': '6×6 cm cards, {perPage} per sheet. Odd pages are QR fronts, even pages are mirrored answer backs. Print double-sided, flip on long edge, at 100% scale.',
  'print.generate': 'Generate duplex PDF',
  'print.generating': 'Generating… {done}/{total} sheets',
  'print.download': 'Download PDF',
  'print.readyToast': 'PDF ready to print',

  // Settings
  'settings.title': 'Settings',
  'settings.languageSection': 'Language',
  'settings.languageLabel': 'App language',
  'settings.playbackSection': 'Playback defaults',
  'settings.advancedSection': 'Sources & advanced',
  'settings.advancedSub': 'Wikipedia language, SearXNG, YouTube API & offline index',
  'settings.wikiLang': 'Wikipedia language for extra pages',
  'settings.searxng': 'SearXNG instance URL (optional)',
  'settings.searxngHint': 'Must allow JSON output and CORS. Wikipedia and Wikidata are always used.',
  'settings.ytKey': 'YouTube Data API key (optional)',
  'settings.ytHint': "Finds YouTube audio for soundtracks missing from Deezer/iTunes. Stored locally on this device.",
  'settings.mbIndex': 'Local MusicBrainz database',
  'settings.mbChecking': 'Checking…',
  'settings.mbReady': 'Built {date}: {songs} songs, {st} soundtracks, {comp} composers. Local offline year verification active.',
  'settings.mbMissing': 'Not installed. Run `python -I scripts/build-mb-index.py` to build the local MusicBrainz database; live MusicBrainz API is used as fallback meanwhile.',
  'settings.storageSection': 'Storage & diagnostics',
  'settings.buildLogs': 'Build logs',
  'settings.buildLogsSub': 'Inspect steps, sources, inputs and outputs for every deck build',
  'settings.storageUsage': 'Using {used} of {quota} available',
  'settings.clearCache': 'Clear search cache',
  'settings.cacheCleared': 'Search cache cleared',
  'settings.offlineTitle': 'Offline & server-independent mode',
  'settings.offlineReady': 'Ready to work without server ({n} app files cached)',
  'settings.offlineReadySub': 'Once cached on this device, Songster launches and runs even if the hosting server goes down.',
  'settings.offlineChecking': 'Caching app files for offline use…',
  'settings.offlineDev': 'Running in development mode. Build and serve a production bundle over HTTPS or localhost so the app caches permanently.',
  'settings.offlineUnsupported': 'This browser does not support Service Workers, so the app cannot be cached for server-independent use.',
  'settings.offlineError': 'Offline caching could not be enabled ({err}). Make sure the app is served over trusted HTTPS or localhost.',
  'settings.storagePersisted': 'Persistent storage active — decks & app cache are protected from automatic cleanup.',
  'settings.storageBestEffort': 'Storage is not yet marked persistent. Installing to your Home Screen or granting persistence helps prevent eviction.',
  'settings.storageProtectBtn': 'Protect offline storage',
  'pwa.offlineReadyToast': 'App saved on this device — works even if the server goes offline',
  'settings.credits': 'Audio previews from Deezer & Apple. Metadata from Wikipedia, Wikidata, MusicBrainz & LRCLIB.',

  // Build Logs
  'logs.title': 'Build logs',
  'logs.titleCat': 'Deck build logs',
  'logs.empty': 'No builds recorded yet. Logs are saved automatically whenever you create a deck.',
  'logs.detailTitle': 'Build trace',
  'logs.notFound': 'This build log no longer exists.',
  'logs.exportJson': 'Export JSON',
  'logs.sourcesHeader': 'Data sources (tap to filter)',
  'logs.errorsOnly': 'Errors only',
  'logs.searchPlaceholder': 'Search steps, inputs and outputs…',
  'logs.stepsShown': '{shown} of {total} steps shown',
  'logs.openDeck': 'Open deck',

  // Shared dialog
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.close': 'Close',
} as const;

type Key = keyof typeof EN;

const PL: Record<Key, string> = {
  // Navigation & shell
  'nav.play': 'Graj',
  'nav.scan': 'Skanuj',
  'nav.decks': 'Talie',
  'nav.print': 'Drukuj',
  'nav.settings': 'Ustawienia',
  'nav.back': 'Wstecz',
  'brand.tagline': 'Zgadnij rok. Zbuduj oś czasu.',

  // Onboarding / Play Launchpad
  'home.welcomeTitle': 'Gotowi na muzyczną rundę?',
  'home.welcomeBody': 'Stwórz pierwszą talię z playlist Deezer lub wybierz gotowy pakiet startowy poniżej — bez kluczy API, od razu z 30-sekundowymi klipami.',
  'home.ctaPlaylists': 'Szukaj i łącz playlisty',
  'home.ctaStarter': 'Szybki pakiet startowy',
  'home.ctaScan': 'Masz wydrukowane karty? Skanuj QR',
  'home.mixDecks': 'Połącz talie',
  'home.selectAll': 'Wszystkie',
  'home.selectClear': 'Wyczyść',
  'home.playbackOpts': 'Opcje rozgrywki',
  'home.clipLength': 'Długość klipu',
  'home.randomStart': 'Losowy moment startu',
  'home.randomStartHint': 'Zaczyna odtwarzanie w losowym punkcie fragmentu',
  'home.yearRange': 'Zakres lat',
  'home.yearFrom': 'od',
  'home.yearTo': 'do',
  'home.startGame': 'Rozpocznij grę',
  'home.playableCount': '{n} utworów do gry',
  'home.noPlayable': 'Brak odtwarzalnych utworów dla wybranych talii i zakresu lat.',
  'home.createMore': 'Nowa talia',

  // Active gameplay & PlayView
  'play.songOf': 'Utwór {cur} z {total}',
  'play.deckFinished': 'Koniec talii',
  'play.noGame': 'Brak aktywnej gry',
  'play.noGameHint': 'Wybierz jedną lub więcej talii, aby wylosować kolejkę.',
  'play.setupGame': 'Ustaw grę',
  'play.history': 'Historia',
  'play.historyTitle': 'Zagrane utwory ({n})',
  'play.historyEmpty': 'Jeszcze nie zagrano żadnego utworu.',
  'play.tapReveal': 'Dotknij karty, aby odkryć',
  'play.playingNow': 'Odtwarzanie…',
  'play.readyPlay': 'Naciśnij play',
  'play.loadingClip': 'Ładowanie klipu…',
  'play.reveal': 'Odkryj',
  'play.hide': 'Ukryj',
  'play.lyricHint': 'Podpowiedź tekstu',
  'play.noLyrics': 'Nie znaleziono tekstu w LRCLIB.',
  'play.streamingOpen': 'Otwórz cały utwór',
  'play.streamingLoading': 'Szukanie linków…',
  'play.streamingNone': 'Brak linków zewnętrznych.',
  'play.yearUncertain': 'rok niepewny',
  'play.skipSong': 'Pomiń utwór',
  'play.nextSong': 'Następny utwór',
  'play.allPlayedTitle': 'To już wszystkie utwory w talii!',
  'play.allPlayedBody': 'Rozdaj nową rundę albo domieszaj inne talie.',
  'play.newGame': 'Nowa gra',
  'play.playViaYt': 'Odtwarzanie przez YouTube',
  'play.shortcutsHint': 'Spacja: Graj · Enter: Odkryj · → Dalej',
  'play.playClipAria': 'Odtwórz klip',
  'play.stopClipAria': 'Zatrzymaj klip',
  'play.revealAria': 'Odkryj odpowiedź',
  'play.hideAria': 'Ukryj odpowiedź',

  // CardLink
  'card.title': 'Zeskanowana karta',
  'card.scanNext': 'Skanuj kolejną',
  'card.invalid': 'Ten kod QR nie jest kartą Songster.',
  'card.backToScan': 'Wróć do skanera',

  // Decks (Categories)
  'decks.title': 'Talie',
  'decks.new': 'Nowa talia',
  'decks.yours': 'Twoje talie',
  'decks.emptyTitle': 'Brak własnych talii',
  'decks.emptyBody': 'Połącz playlisty Deezer w zbalansowany miks imprezowy albo wygeneruj talię z dowolnego tematu.',
  'decks.createTile': 'Szukaj i łącz playlisty lub buduj po temacie',
  'decks.importJson': 'Importuj udostępnioną talię (.json)',
  'decks.importOk': 'Zaimportowano „{name}”',
  'decks.importFail': 'Błąd importu: {err}',
  'decks.builtin': 'Pakiety startowe',
  'decks.songs': '{n} utworów',
  'decks.playlistsTag': 'playlisty',
  'decks.readyBadge': 'Gotowa',
  'decks.tapBuild': 'Dotknij, by zbudować',
  'decks.quickPlay': 'Graj talię',

  // Deck Detail
  'detail.notFound': 'Nie znaleziono',
  'detail.notFoundBody': 'Ta talia już nie istnieje.',
  'detail.play': 'Graj',
  'detail.print': 'Drukuj',
  'detail.more': 'Więcej opcji',
  'detail.statsKept': '{kept} wybranych z {total} kandydatów',
  'detail.uncertainCount': '{n} niepewny rok',
  'detail.filterUncertain': 'Niepewne lata ({n})',
  'detail.searchPlaceholder': 'Szukaj wykonawcy, tytułu, roku…',
  'detail.sortDefault': 'Domyślna kolejność',
  'detail.sortYear': 'Wg roku',
  'detail.ytReady': 'YouTube gotowy — dotknij ponownie kafelka roku, aby odtworzyć.',
  'detail.noMatches': 'Brak utworów pasujących do filtra.',
  'detail.rebuild': 'Zbuduj ponownie',
  'detail.buildAgain': 'Zbuduj ponownie z „{q}”',
  'detail.reverify': 'Zweryfikuj ponownie lata i dzieła',
  'detail.reverifying': 'Weryfikacja lat i dzieł ({done}/{total})…',
  'detail.reverifyDone': 'Zaktualizowano {years} rok/lat, wykryto {works} dzieł(o)',
  'detail.reverifyNoChange': 'Wszystkie utwory są już aktualne',
  'detail.reverifyFailed': 'Weryfikacja nie powiodła się: {err}',
  'detail.buildLogs': 'Logi budowania',
  'detail.exportJson': 'Eksportuj / udostępnij (.json)',
  'detail.exportedToast': 'Wyeksportowano talię do JSON',
  'detail.delete': 'Usuń talię',
  'detail.deleteTitle': 'Usunąć „{name}”?',
  'detail.deleteBody': 'Talia zniknie z Twojej biblioteki. Zawsze możesz ją później zbudować lub zaimportować ponownie.',
  'detail.deletedToast': 'Usunięto „{name}”',
  'detail.editArtist': 'Wykonawca',
  'detail.editTitle': 'Tytuł',
  'detail.editYear': 'Rok',
  'detail.editYt': 'Link YouTube (zapasowe audio)',
  'detail.findYt': 'Szukaj',
  'detail.invalidYt': 'Nieprawidłowy link YouTube',
  'detail.metaSource': 'Rok: {src}{unc} · Audio: {audio}',
  'detail.save': 'Zapisz zmiany',
  'detail.savedToast': 'Zaktualizowano utwór',
  'detail.remove': 'Usuń',
  'detail.removedToast': 'Usunięto z talii',
  'detail.editWork': 'Gra / film / serial (opcjonalnie, podkreślone na karcie)',

  // Create Category
  'create.title': 'Nowa talia',
  'create.buildingTitle': 'Budowanie „{name}”',
  'create.tabPlaylists': 'Playlisty',
  'create.tabPlaylistsSub': 'Szukaj, podejrzyj i łącz popularne playlisty Deezer',
  'create.tabTopic': 'Temat',
  'create.tabTopicSub': 'Buduj z Wikidanych, Wikipedii i list przebojów',
  'create.searchLabel': 'Szukaj playlist lub wklej link Deezer',
  'create.searchPlaceholder': 'np. Video game soundtracks, Polskie klasyki, Anime…',
  'create.searchBtn': 'Szukaj',
  'create.noResults': 'Brak playlist dla „{q}”. Spróbuj prostszych słów kluczowych.',
  'create.resultsHeader': 'Wyniki ({n}) — dotknij, aby dodać do miksu',
  'create.resultsShown': '{shown} z {loaded} playlist',
  'create.resultsTotal': '({total} na Deezer)',
  'create.sortFans': 'Sortuj: Najpopularniejsze',
  'create.sortTracks': 'Sortuj: Najwięcej utworów',
  'create.sortRelevance': 'Sortuj: Najtrafniejsze',
  'create.hydrating': 'Pobieranie polubień i podglądu utworów ({done}/{total})… sortowanie na żywo',
  'create.filterPlaceholder': 'Filtruj (fuzzy) po nazwie lub utworach w środku (np. Witcher, Diablo, Cyberpunk)…',
  'create.matchesLabel': 'Pasuje: {items}',
  'create.insideLabel': 'W środku: {items}',
  'create.peekTracks': 'Podgląd utworów ({n})',
  'create.hideTracks': 'Ukryj utwory',
  'create.loadingTracks': 'Ładowanie utworów…',
  'create.loadMoreTracks': 'Załaduj więcej utworów ({shown} z {total})',
  'create.noPreviewTracks': 'Deezer nie zwrócił podglądu utworów.',
  'create.noFilterMatches': 'Brak pasujących playlist dla „{q}”. Wyczyść filtr lub załaduj więcej.',
  'create.loadMore': 'Załaduj 50 kolejnych playlist ({loaded}/{total})',
  'create.loadingMore': 'Ładowanie 50 kolejnych…',
  'create.added': 'Dodano',
  'create.add': 'Dodaj',
  'create.tracksCount': '{n} utworów',
  'create.byUser': 'autor: {name}',
  'create.fansCount': '{n} fanów',
  'create.mergeTray': 'Miks ({n})',
  'create.mergeTip': 'Dodaj playlisty z różnych klimatów, aby stworzyć zbalansowany miks.',
  'create.configureBtn': 'Konfiguruj i buduj',
  'create.emptyTrayHint': 'Wybierz 1 lub więcej playlist, aby zacząć',
  'create.optionsTitle': 'Ustawienia talii',
  'create.deckName': 'Nazwa talii (opcjonalnie)',
  'create.deckNamePh': 'np. Imprezowy Miks 90s',
  'create.maxSongs': 'Maks. liczba utworów',
  'create.allSongs': 'Wszystkie',
  'create.allSongsCount': 'Wszystkie (~{n})',
  'create.allSongsHint': 'Importuje wszystkie odtwarzalne utwory z wybranych playlist bez limitu.',
  'create.onePerArtist': 'Maks. 1 utwór na wykonawcę',
  'create.onePerArtistHint': 'Zapobiega dominacji jednego artysty w talii',
  'create.origYears': 'Oryginalne lata wydania (opcjonalnie)',
  'create.mergeNote': 'Utwory są równoważone między playlistami, usuwane są duplikaty, a oryginalny rok wydania jest sprawdzany w MusicBrainz (remastery nie psują zagadki).',
  'create.importOne': 'Importuj playlistę i sprawdź lata',
  'create.mergeMany': 'Połącz {n} playlisty i sprawdź lata',
  'create.topicLabel': 'O czym ma być ta talia?',
  'create.topicPlaceholder': 'np. Filmy sci-fi, gry RPG, Polskie przeboje lat 90',
  'create.topicNote': 'Buduje deterministycznie z Wikidanych, Wikipedii, list Billboard, Apple Top Charts, MusicBrainz i Deezer{extra}. Zostają tylko utwory z działającym audio.',
  'create.buildTopic': 'Zbuduj talię',
  'create.phase.playlists': 'Pobieranie playlist',
  'create.phase.plan': 'Planowanie wyszukiwania',
  'create.phase.search': 'Wyszukiwanie utworów',
  'create.phase.popularity': 'Ocena popularności',
  'create.phase.validate': 'Sprawdzanie audio',
  'create.phase.years': 'Weryfikacja oryginalnych lat',
  'create.phase.save': 'Zapisywanie talii',
  'create.phase.done': 'Gotowe',
  'create.buildingHeading': 'Tworzymy Twoją talię…',
  'create.showLogs': 'Pokaż log techniczny ({n})',
  'create.hideLogs': 'Ukryj log techniczny',
  'create.cancelBuild': 'Anuluj budowanie',
  'create.stopped': 'Przerwano budowanie: {err}',
  'create.cancelled': 'Anulowano',
  'create.backEditor': 'Wróć do edytora',
  'create.tryAgain': 'Spróbuj ponownie',
  'create.fullTrace': 'Pełny ślad budowania',

  // Scan
  'scan.title': 'Skanuj kartę',
  'scan.hint': 'Skieruj aparat na kod QR na wydrukowanej karcie.',
  'scan.error': 'Aparat niedostępny: {err}. Wymagany jest HTTPS oraz zgoda na aparat. Karty można też skanować zwykłym aparatem w telefonie.',

  // Print
  'print.title': 'Drukuj karty',
  'print.empty': 'Najpierw utwórz lub zbuduj talię, aby wydrukować karty.',
  'print.goDecks': 'Przejdź do talii',
  'print.deckLabel': 'Talia',
  'print.paper': 'Format papieru',
  'print.cropMarks': 'Znaczniki cięcia',
  'print.skipNoYear': 'Pomiń utwory bez roku',
  'print.qrAddress': 'Adres aplikacji w kodach QR',
  'print.localWarning': 'Wykryto adres lokalny — telefony nie otworzą tych kodów QR. Podaj docelowy adres HTTPS.',
  'print.duplexNote': 'Karty 6×6 cm, {perPage} na arkusz. Strony nieparzyste to kody QR, parzyste to lustrzane odpowiedzi. Drukuj dwustronnie (obrót wzdłuż długiej krawędzi) w skali 100%.',
  'print.generate': 'Generuj PDF dwustronny',
  'print.generating': 'Generowanie… {done}/{total} arkuszy',
  'print.download': 'Pobierz PDF',
  'print.readyToast': 'Plik PDF gotowy do druku',

  // Settings
  'settings.title': 'Ustawienia',
  'settings.languageSection': 'Język',
  'settings.languageLabel': 'Język aplikacji',
  'settings.playbackSection': 'Domyślne odtwarzanie',
  'settings.advancedSection': 'Źródła i zaawansowane',
  'settings.advancedSub': 'Język Wikipedii, SearXNG, klucz YouTube API i indeks offline',
  'settings.wikiLang': 'Język Wikipedii dla dodatkowych stron',
  'settings.searxng': 'Adres instancji SearXNG (opcjonalnie)',
  'settings.searxngHint': 'Instancja musi udostępniać JSON oraz CORS. Wikipedia i Wikidane są używane zawsze.',
  'settings.ytKey': 'Klucz YouTube Data API (opcjonalnie)',
  'settings.ytHint': 'Wyszukuje audio z YouTube dla ścieżek niedostępnych na Deezer/iTunes. Przechowywany wyłącznie lokalnie.',
  'settings.mbIndex': 'Lokalna baza MusicBrainz',
  'settings.mbChecking': 'Sprawdzanie…',
  'settings.mbReady': 'Zbudowana {date}: {songs} utworów, {st} soundtracków, {comp} kompozytorów. Aktywna lokalna weryfikacja lat offline.',
  'settings.mbMissing': 'Nie zainstalowano. Uruchom `python -I scripts/build-mb-index.py`, aby zbudować lokalną bazę MusicBrainz; tymczasem jako zapasowe używane jest API MusicBrainz.',
  'settings.storageSection': 'Pamięć i diagnostyka',
  'settings.buildLogs': 'Logi budowania',
  'settings.buildLogsSub': 'Podgląd kroków, źródeł danych, wejść i wyników każdego budowania talii',
  'settings.storageUsage': 'Zajęto {used} z {quota}',
  'settings.clearCache': 'Wyczyść pamięć podręczną wyszukiwania',
  'settings.cacheCleared': 'Wyczyszczono pamięć podręczną',
  'settings.offlineTitle': 'Tryb offline (niezależny od serwera)',
  'settings.offlineReady': 'Gotowe do pracy bez serwera (zapisano {n} plików aplikacji)',
  'settings.offlineReadySub': 'Po zapisaniu na tym urządzeniu Songster uruchamia się i działa nawet wtedy, gdy serwer hostujący jest niedostępny.',
  'settings.offlineChecking': 'Zapisywanie plików aplikacji do użycia offline…',
  'settings.offlineDev': 'Tryb deweloperski. Zbuduj i uruchom wersję produkcyjną przez zaufane HTTPS lub localhost, aby aplikacja zapisała się na stałe.',
  'settings.offlineUnsupported': 'Ta przeglądarka nie obsługuje Service Workerów, więc aplikacja nie może działać bez serwera.',
  'settings.offlineError': 'Nie udało się włączyć pamięci offline ({err}). Upewnij się, że aplikacja działa przez zaufane HTTPS lub localhost.',
  'settings.storagePersisted': 'Trwała pamięć aktywna — talie i pliki aplikacji są chronione przed automatycznym czyszczeniem.',
  'settings.storageBestEffort': 'Pamięć nie jest jeszcze oznaczona jako trwała. Dodanie aplikacji do ekranu głównego chroni ją przed wyczyszczeniem.',
  'settings.storageProtectBtn': 'Chroń pamięć offline',
  'pwa.offlineReadyToast': 'Aplikacja zapisana na urządzeniu — zadziała nawet gdy serwer będzie offline',
  'settings.credits': 'Fragmenty audio z Deezer i Apple. Metadane z Wikipedii, Wikidanych, MusicBrainz i LRCLIB.',

  // Build Logs
  'logs.title': 'Logi budowania',
  'logs.titleCat': 'Logi budowania talii',
  'logs.empty': 'Nie zapisano jeszcze żadnego budowania. Logi tworzą się automatycznie przy każdym budowaniu talii.',
  'logs.detailTitle': 'Ślad budowania',
  'logs.notFound': 'Ten log budowania już nie istnieje.',
  'logs.exportJson': 'Eksportuj JSON',
  'logs.sourcesHeader': 'Źródła danych (dotknij, aby filtrować)',
  'logs.errorsOnly': 'Tylko błędy',
  'logs.searchPlaceholder': 'Szukaj kroków, danych wejściowych i wyników…',
  'logs.stepsShown': 'Pokazano {shown} z {total} kroków',
  'logs.openDeck': 'Otwórz talię',

  // Shared dialog
  'common.cancel': 'Anuluj',
  'common.confirm': 'Potwierdź',
  'common.close': 'Zamknij',
};

const BUILTIN_PL: Record<string, string> = {
  'builtin-60s': 'Hity lat 60.',
  'builtin-70s': 'Hity lat 70.',
  'builtin-80s': 'Hity lat 80.',
  'builtin-90s': 'Hity lat 90.',
  'builtin-00s': 'Hity lat 2000.',
  'builtin-10s': 'Hity lat 2010.',
  'builtin-mix': 'Miks wszech czasów',
  'builtin-pl': 'Polskie przeboje',
  'builtin-rock': 'Klasyki rocka',
  'builtin-movies': 'Muzyka filmowa',
  'builtin-games': 'Muzyka z gier',
  'builtin-tv': 'Motywy z seriali',
};

export const ERA_PRESETS_BY_LANG: Record<AppLang, EraPreset[]> = {
  en: [
    { label: 'All eras', from: '', to: '' },
    { label: '80s', from: '1980', to: '1989' },
    { label: '90s', from: '1990', to: '1999' },
    { label: '00s', from: '2000', to: '2009' },
    { label: '10s', from: '2010', to: '2019' },
    { label: "Born '95 (01–14)", from: '2001', to: '2014' },
  ],
  pl: [
    { label: 'Wszystkie', from: '', to: '' },
    { label: 'Lata 80.', from: '1980', to: '1989' },
    { label: 'Lata 90.', from: '1990', to: '1999' },
    { label: 'Lata 2000.', from: '2000', to: '2009' },
    { label: 'Lata 2010.', from: '2010', to: '2019' },
    { label: "Rocznik '95 (01–14)", from: '2001', to: '2014' },
  ],
};

export const PLAYLIST_CHIPS_BY_LANG: Record<AppLang, string[]> = {
  en: [
    'Anime openings',
    'Video game soundtracks',
    'Movie soundtracks',
    '90s kids nostalgia',
    '2000s hits',
    '80s hits',
    'Rock classics',
    'Polskie klasyki',
  ],
  pl: [
    'Polskie klasyki',
    'Polskie hity lat 90',
    'Hity 2000s',
    '80s hits',
    'Movie soundtracks',
    'Video game soundtracks',
    'Anime openings',
    'Rock classics',
  ],
};

export const TOPIC_EXAMPLES_BY_LANG: Record<AppLang, string[]> = {
  en: [
    'Sci-fi movies',
    'RPG PC games',
    'Anime',
    "80's songs",
    'Polskie przeboje lat 90',
    'Disney animated films',
  ],
  pl: [
    'Polskie przeboje lat 90',
    'Sci-fi movies',
    'RPG PC games',
    'Anime',
    "80's songs",
    'Disney animated films',
  ],
};

export type TranslationKey = Key;

interface I18nCtx {
  lang: AppLang;
  setLang: (next: AppLang) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
  builtinName: (id: string, fallback: string) => string;
  eraPresets: EraPreset[];
  playlistChips: string[];
  topicExamples: string[];
}

const Ctx = createContext<I18nCtx | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLang>(readInitialLang);

  useEffect(() => {
    let mounted = true;
    getSettings().then((s) => {
      if (!mounted) return;
      if (s.lang === 'pl' || s.lang === 'en') {
        setLangState(s.lang);
        try {
          localStorage.setItem(LS_KEY, s.lang);
        } catch {
          /* ignore */
        }
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((next: AppLang) => {
    setLangState(next);
    try {
      localStorage.setItem(LS_KEY, next);
    } catch {
      /* ignore */
    }
    void saveSettings({ lang: next });
  }, []);

  const t = useCallback(
    (key: TranslationKey, vars?: Record<string, string | number>) => {
      const dict = lang === 'pl' ? PL : EN;
      let str: string = dict[key] ?? EN[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          str = str.replaceAll(`{${k}}`, String(v));
        }
      }
      return str;
    },
    [lang],
  );

  const builtinName = useCallback(
    (id: string, fallback: string) => (lang === 'pl' ? BUILTIN_PL[id] ?? fallback : fallback),
    [lang],
  );

  const value = useMemo<I18nCtx>(
    () => ({
      lang,
      setLang,
      t,
      builtinName,
      eraPresets: ERA_PRESETS_BY_LANG[lang],
      playlistChips: PLAYLIST_CHIPS_BY_LANG[lang],
      topicExamples: TOPIC_EXAMPLES_BY_LANG[lang],
    }),
    [lang, setLang, t, builtinName],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
