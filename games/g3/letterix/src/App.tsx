import React, { useEffect, useState } from 'react';
import { normalizeWithMappings } from '@wordaholic/normalize';
import { languageMessages, localizedMessage } from '@wordaholic/messages';
import { languageGlobal } from '../../../../app/i18n/language-config.js';
import { languageHooks, spellInPlace } from '@wordaholic/languages';
import { getPreferredLanguageCodes, pickActiveLanguage, setLastLanguage } from '@wordaholic/i18n-prefs';
import { initFavorites } from '../../../../app/i18n-prefs/favorites.js';
import { loadWordLists } from '../../shared/wordset.ts';
import { Game } from './Game';
import { buildLexicon, type Lexicon } from './lexicon.ts';
import { openingSize, PARAMS } from './params.ts';
import { loadPrefs } from './storage.ts';

export type LetterixLanguage = {
  code: string;
  name: string;
  flag: string;
  dir: string;
  wordDir: string;
};

type CatalogLanguage = {
  code?: string;
  menu?: string;
  flag?: string;
  games?: string[];
  letterixDir?: string;
  wordDir?: string;
};

const ENGLISH: LetterixLanguage = {
  code: 'en',
  name: 'English',
  flag: '🇺🇸',
  dir: 'English',
  wordDir: 'English',
};

function publishLanguageUrl(lang: string, langs: string[]) {
  const params = new URLSearchParams(window.location.search);
  params.set('lang', lang);
  params.set('langs', langs.join(','));
  const next = `${window.location.pathname}?${params.toString()}`;
  if (`${window.location.pathname}${window.location.search}` !== next) {
    window.history.replaceState(null, '', next);
  }
}

async function loadPlayableLanguages(): Promise<LetterixLanguage[]> {
  const res = await fetch('/data/languages.json');
  if (!res.ok) return [ENGLISH];
  const catalog = (await res.json()) as CatalogLanguage[];
  const playable = catalog
    .filter((lang) => lang.code && lang.letterixDir && (lang.games || []).includes('letterix'))
    .map((lang) => ({
      code: String(lang.code),
      name: lang.menu || String(lang.code),
      flag: lang.flag || '',
      dir: String(lang.letterixDir),
      wordDir: String(lang.wordDir || ''),
    }));
  return playable.length ? playable : [ENGLISH];
}

const ENGLISH_END = { title: 'Game Over', eyebrow: "That's that", completed: 'Completed', duration: 'Duration' };

async function loadLexicon(lang: Pick<LetterixLanguage, 'code' | 'dir' | 'wordDir'>): Promise<{
  lex: Lexicon;
  endTitle: string;
  endEyebrow: string;
  completedWord: string;
  durationWord: string;
}> {
  const [{ words, extraWords }, langRes] = await Promise.all([
    loadWordLists(lang.dir),
    fetch(`/word-data/${lang.wordDir}/language.json`),
  ]);
  const config = langRes.ok ? await langRes.json() : {};
  const global = languageGlobal(config);
  const mappings = global.normalization && typeof global.normalization === 'object' ? global.normalization : {};
  const messages = languageMessages(config, 'letterix');
  const hooks = languageHooks(lang.code);
  return {
    lex: buildLexicon(words, (word) => normalizeWithMappings(word, mappings), {
      baseLetter: hooks.baseLetter,
      spell: (word) => spellInPlace(word, hooks),
      rtl: global.rtl === true,
      extraWords,
    }),
    endTitle: localizedMessage(messages, 'overTitle', ENGLISH_END.title),
    endEyebrow: localizedMessage(messages, 'overEyebrow', ENGLISH_END.eyebrow),
    completedWord: localizedMessage(messages, 'completed', ENGLISH_END.completed),
    durationWord: localizedMessage(messages, 'duration', ENGLISH_END.duration),
  };
}

export const App: React.FC = () => {
  const [lex, setLex] = useState<Lexicon | null>(null);
  const [endTitle, setEndTitle] = useState(ENGLISH_END.title);
  const [endEyebrow, setEndEyebrow] = useState(ENGLISH_END.eyebrow);
  const [completedWord, setCompletedWord] = useState(ENGLISH_END.completed);
  const [durationWord, setDurationWord] = useState(ENGLISH_END.duration);
  const [size, setSize] = useState<{ W: number; H: number } | null>(null);
  const [languages, setLanguages] = useState<LetterixLanguage[]>([ENGLISH]);
  const [favorites, setFavorites] = useState<string[]>(['en']);
  const [language, setLanguage] = useState('en');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancel = false;
    void (async () => {
      try {
        await initFavorites();
        const playable = await loadPlayableLanguages();
        const preferred = getPreferredLanguageCodes();
        const active = pickActiveLanguage(preferred, playable.map((lang) => lang.code));
        const chosen = playable.find((lang) => lang.code === active) || playable[0];
        const favoriteCodes = preferred;
        const favoriteSet = new Set(favoriteCodes);
        const menu = playable.filter((lang) => favoriteSet.has(lang.code));
        const shown = menu.some((lang) => lang.code === chosen.code)
          ? menu
          : [chosen, ...menu];
        const built = await loadLexicon(chosen);
        const prefs = await loadPrefs();
        const open = openingSize();
        const W = Math.min(PARAMS.Wmax, Math.max(PARAMS.Wmin, prefs?.W || open.W));
        const H = Math.min(PARAMS.Hmax, Math.max(PARAMS.Hmin, prefs?.H || open.H));
        if (cancel) return;
        publishLanguageUrl(chosen.code, favoriteCodes);
        setLanguages(shown.length ? shown : [chosen]);
        setFavorites(favoriteCodes);
        setLanguage(chosen.code);
        setLex(built.lex);
        setEndTitle(built.endTitle);
        setEndEyebrow(built.endEyebrow);
        setCompletedWord(built.completedWord);
        setDurationWord(built.durationWord);
        setSize({ W, H });
      } catch (err) {
        if (!cancel) setError(err instanceof Error ? err.message : 'Could not start Lettrix');
      }
    })();
    return () => {
      cancel = true;
    };
  }, []);

  async function changeLanguage(code: string) {
    const next = languages.find((lang) => lang.code === code);
    if (!next || next.code === language) return;
    setError('');
    try {
      const built = await loadLexicon(next);
      void setLastLanguage(next.code);
      publishLanguageUrl(next.code, favorites);
      setLanguage(next.code);
      setLex(built.lex);
      setEndTitle(built.endTitle);
      setEndEyebrow(built.endEyebrow);
      setCompletedWord(built.completedWord);
      setDurationWord(built.durationWord);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load that language');
    }
  }

  if (error && !lex) return <p className="boot-error">{error}</p>;
  if (!lex || !size) return <p className="boot-error">Loading Lettrix…</p>;
  return (
    <Game
      lex={lex}
      language={language}
      languages={languages}
      onLanguageChange={(code) => { void changeLanguage(code); }}
      initialW={size.W}
      initialH={size.H}
      endTitle={endTitle}
      endEyebrow={endEyebrow}
      completedWord={completedWord}
      durationWord={durationWord}
    />
  );
};
