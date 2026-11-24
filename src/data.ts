import { RadioShow, RadioStationConfig, RawRadioShow } from './types';

export const DEFAULT_COVER_IMAGE =
  "data:image/svg+xml;base64," +
  btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 800" width="800" height="800">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#0f172a"/>
          <stop offset="50%" stop-color="#1e1b4b"/>
          <stop offset="100%" stop-color="#312e81"/>
        </linearGradient>
        <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#38bdf8"/>
          <stop offset="100%" stop-color="#818cf8"/>
        </linearGradient>
      </defs>
      <rect width="800" height="800" fill="url(#bg)"/>
      <circle cx="400" cy="360" r="250" fill="none" stroke="#6366f1" stroke-opacity="0.18" stroke-width="2"/>
      <circle cx="400" cy="360" r="190" fill="none" stroke="#38bdf8" stroke-opacity="0.25" stroke-width="2"/>
      <circle cx="400" cy="360" r="130" fill="none" stroke="#818cf8" stroke-opacity="0.35" stroke-width="3"/>
      <circle cx="400" cy="360" r="56" fill="url(#accent)"/>
      <rect x="388" y="328" width="24" height="44" rx="12" fill="#0f172a"/>
      <path d="M372 356 a28 28 0 0 0 56 0" fill="none" stroke="#0f172a" stroke-width="6" stroke-linecap="round"/>
      <line x1="400" y1="384" x2="400" y2="400" stroke="#0f172a" stroke-width="6" stroke-linecap="round"/>
      <text x="400" y="660" text-anchor="middle" fill="#f8fafc" font-family="system-ui, -apple-system, sans-serif" font-size="44" font-weight="800" letter-spacing="6">AI TALK RADIO</text>
      <text x="400" y="706" text-anchor="middle" fill="#94a3b8" font-family="system-ui, -apple-system, sans-serif" font-size="20" font-weight="500" letter-spacing="4">LIVE STUDIO BROADCAST</text>
    </svg>`
  );

function parseTimecode(time: string): number {
  const parts = String(time || "0:00").split(':').map(Number);
  const mins = Number.isFinite(parts[0]) ? parts[0] : 0;
  const secs = Number.isFinite(parts[1]) ? parts[1] : 0;
  return mins * 60 + secs;
}

export function transformShow(raw: RawRadioShow): RadioShow {
  const rawLines = Array.isArray(raw.timecoded_transcript) ? raw.timecoded_transcript : [];
  const transcript = rawLines.map((line, i, arr) => {
    const start = parseTimecode(line.timecode);
    const nextLine = arr[i + 1];
    const end = nextLine ? parseTimecode(nextLine.timecode) : parseTimecode(raw.show_duration);
    
    return {
      start,
      end,
      speaker: line.speaker,
      text: line.text,
    };
  });

  return {
    title: raw.show_title,
    duration: parseTimecode(raw.show_duration),
    summary: raw.two_sentence_summary,
    date: raw.date_of_generation,
    host: rawLines[0]?.speaker || "Paul",
    coverImage: raw.coverImage || DEFAULT_COVER_IMAGE,
    audioUrl: raw.audioUrl || "https://www.gstatic.com/aistudio/starter-apps/assets/ai_radio/ai_radio.mp3",
    notesUrl: raw.notesUrl,
    transcript,
    audioMixVersion: raw.audioMixVersion,
  };
}

export const RAW_MOCK_SHOW: RawRadioShow = {
  "show_title": "The Jagged Frontier: Vibe Coding and Valve's Open Windows",
  "show_duration": "05:01",
  "two_sentence_summary": "Jordan leads a discussion on the rise of 'vibe coding' and the potential for agentic engineering to disrupt traditional software quality standards. The episode also covers Valve's decision to open-source Steam Controller hardware files and the endorsement of SQLite by the Library of Congress.",
  "date_of_generation": "2026-05-07",
  "coverImage": "https://www.gstatic.com/aistudio/starter-apps/assets/ai_radio/cover.jpg",
  "audioUrl": "https://www.gstatic.com/aistudio/starter-apps/assets/ai_radio/ai_radio.mp3",
  "notesUrl": "/shows/default/show_notes.json",
  "timecoded_transcript": [
    {
      "timecode": "00:00",
      "speaker": "Jordan",
      "text": "If you can go from writing two hundred lines of code a day to two thousand with an AI agent, are you actually a better engineer? Or are you just... vibing?"
    },
    {
      "timecode": "00:13",
      "speaker": "Jordan",
      "text": "Good afternoon. I’m Jordan, broadcasting from our London studio. Today we’re diving into the \"jagged frontier\" of vibe coding, Valve’s surprising move into open hardware files, and the Library of Congress’s favorite database. We start with the debate that’s set Hacker News ablaze: the rise of Agentic Engineering. Our first caller is Marcus from San Francisco."
    },
    {
      "timecode": "00:40",
      "speaker": "Marcus",
      "text": "Hey Jordan! Look, I... I think people are being way too precious about this. Like, Simon Willison’s point about \"vibe coding\" is spot on. If I’ve been writing Perl for thirty years and I just want to, you know, whip up a little JavaScript app for my wife... who cares if the internal design is \"perfect\"? My wife doesn't care about lines of code. If the AI can \"vibe\" that into existence... man, let it. It’s about the result, not the ritual."
    },
    {
      "timecode": "01:13",
      "speaker": "Jordan",
      "text": "An interesting take on utility. But what about the technical debt? Elena is calling from Berlin."
    },
    {
      "timecode": "01:24",
      "speaker": "Elena",
      "text": "Marcus is describing... uh... the normalization of deviance. It is dangerous. When you produce two thousand lines a day, the review burden doesn't disappear, it... it multiplies. These AIs, they get ninety percent there, but that last ten percent? It’s full of subtle edge cases. If the code compiles, people just... they just shrug and ship it. It’s not engineering anymore. It’s just... generating future disasters."
    },
    {
      "timecode": "02:01",
      "speaker": "Jordan",
      "text": "The \"jagged frontier\" indeed. Moving from the software we write to the hardware we hold—Valve has released the CAD files for the Steam Controller under a Creative Commons license. Chloe is on the line from Seattle."
    },
    {
      "timecode": "02:19",
      "speaker": "Chloe",
      "text": "This is a huge win! I mean, finally. I’ve got a 3D printer and my back panel broke—the battery cover thing? Now I can just... print a new one. And for the accessibility community? It’s massive. You can design custom \"puck\" holders or, like, \"controller sweaters\" for people with different grip needs. It’s Valve being the good guys again."
    },
    {
      "timecode": "02:41",
      "speaker": "Jordan",
      "text": "A win for the right-to-repair, certainly. But our next caller, Raj from Bangalore, has some reservations about the fine print."
    },
    {
      "timecode": "02:51",
      "speaker": "Raj",
      "text": "I mean... yeah, it’s \"friendly,\" but look at the license. It’s CC BY-NC-SA. That \"Non-Commercial\" clause is... uh... it’s a bit of a joke in the open-source world. You can’t really build a business helping people with these parts. And the controller itself? It still won't work on a desktop OS without Steam running. It’s a very... uh... comfortable walled garden, but it’s still a wall, you know?"
    },
    {
      "timecode": "03:22",
      "speaker": "Jordan",
      "text": "A \"walled garden\" with open windows, perhaps. Finally, a nod to the classics. SQLite has officially been recommended by the Library of Congress for digital preservation. We have Sam calling from Chicago."
    },
    {
      "timecode": "03:37",
      "speaker": "Sam",
      "text": "It’s about time! SQLite is... it’s basically the gold standard for \"it just works.\" No server, no complex setup. If I want my data to be readable in fifty years, I’m not putting it in some... proprietary cloud mess. I’m putting it in an .sqlite file. It’s readable, it’s OS-independent... it’s just solid engineering."
    },
    {
      "timecode": "04:03",
      "speaker": "Jordan",
      "text": "Solid for history, but maybe not for the modern server room? We finish with Sarah in Austin."
    },
    {
      "timecode": "04:10",
      "speaker": "Sarah",
      "text": "Look, I love SQLite for a local cache, but... ugh. In a corporate environment? It’s a nightmare. It makes it way too easy for some dev to, like, spin up a database that’s just a file on their laptop. Then that file gets copied to a thumb drive or... or Slack. If there’s PII—personal data—in there? You’ve just lost control of your security perimeter. It’s too portable for its own good."
    },
    {
      "timecode": "04:43",
      "speaker": "Jordan",
      "text": "From the longevity of our archives to the \"vibes\" of our IDEs, the tools are changing faster than our habits. I’d like to thank Marcus, Elena, Chloe, Raj, Sam, and Sarah for joining the conversation. I’m Jordan, and this is AI Radio. Stay curious, stay skeptical. Good night."
    }
  ]
};

export const MOCK_SHOW: RadioShow = transformShow(RAW_MOCK_SHOW);

export const DEFAULT_STATION_PRESETS: RadioStationConfig[] = [
  {
    id: 'miroslava-stiri',
    name: 'Știrile comunității Miroslava',
    stationType: 'Stiri',
    slogan: 'Vocea comunității din Miroslava, mereu aproape de oameni',
    language: 'ro-RO',
    city: 'Miroslava, Iasi',
    includeWeather: true,
    durationMinutes: 4,
    refreshMinutes: 120,
    tone: 'Informativ, cald, apropiat de comunitate',
    humorLevel: 'subtle',
    jingleIntro: 'Ascultați Știrile comunității Miroslava — informații locale, voci din comună și muzică ușoară românească.',
    dj: {
      name: 'Paul',
      gender: 'Male',
      voice: 'Orus',
      style: 'Prezentator radio cald, clar, profesionist',
    },
    coHost: {
      enabled: false,
      name: 'Ioana',
      gender: 'Female',
      voice: 'Kore',
      style: 'Co-prezentatoare energică',
    },
    callers: {
      enabled: true,
      count: 3,
      genderMix: 'balanced',
      names: ['Mihai', 'Elena', 'Vasile', 'Maria'],
    },
    sources: [
      { id: 'src-miroslava-web', type: 'website', label: 'Primăria Miroslava', value: 'https://www.primariamiroslava.ro' },
      { id: 'src-miroslava-fb', type: 'facebook', label: 'Comunitatea Miroslava Facebook', value: 'https://www.facebook.com/PrimariaComuneiMiroslava' },
      { id: 'src-miroslava-topic', type: 'topic', label: 'Subiecte locale', value: 'Știri locale comuna Miroslava Iași, proiecte, drumuri, școli, evenimente comunitare' },
    ],
    audioMix: {
      ambientStyle: 'news',
      ambientVolume: 0.2,
      interludeStyle: 'romanian_vintage',
      interludeMaPlaylist: '',
      interludeDurationSec: 8,
      callerPhoneFilter: true,
      callerAmbience: 'street',
      callerAmbienceVolume: 0.44,
    },
    infiniteMode: {
      enabled: true,
      musicSourceMode: 'all',
      playlistName: '',
      seedQuery: '',
      songsBetweenBreaks: 2,
      segmentStyle: 'full_mix',
      includeTrackCommentary: true,
    },
  },
  {
    id: 'matinal-umoristic',
    name: 'Radio Zâmbet — Matinal Umoristic',
    stationType: 'Umoristic',
    slogan: 'Cafeaua de dimineață cu glume, satiră și bună dispoziție',
    language: 'ro-RO',
    city: 'Bucuresti',
    includeWeather: true,
    durationMinutes: 4,
    refreshMinutes: 90,
    tone: 'Amuzant, autoironic, plin de poante și replici spumoase',
    humorLevel: 'high',
    jingleIntro: 'Bună dimineața la Radio Zâmbet! Râdem împreună de știrile zilei.',
    dj: {
      name: 'Radu',
      gender: 'Male',
      voice: 'Fenrir',
      style: 'Comediant radio carismatic, ritm alert',
    },
    coHost: {
      enabled: true,
      name: 'Andreea',
      gender: 'Female',
      voice: 'Aoede',
      style: 'Co-prezentatoare spirituală cu replici rapide',
    },
    callers: {
      enabled: true,
      count: 2,
      genderMix: 'balanced',
      names: ['Gheorghe', 'Cristina', 'Dan'],
    },
    sources: [
      { id: 'src-humor-topic', type: 'topic', label: 'Teme cotidiene', value: 'Trafic, vecini, cafeaua de dimineață, întâmplări haioase din oraș, știri ușoare' },
    ],
    audioMix: {
      ambientStyle: 'comedy',
      ambientVolume: 0.18,
      interludeStyle: 'retro_80s',
      interludeMaPlaylist: '',
      interludeDurationSec: 8,
      callerPhoneFilter: true,
      callerAmbience: 'cafe',
      callerAmbienceVolume: 0.36,
    },
    infiniteMode: {
      enabled: true,
      musicSourceMode: 'all',
      playlistName: '',
      seedQuery: '',
      songsBetweenBreaks: 2,
      segmentStyle: 'dj_cohost_banter',
      includeTrackCommentary: true,
    },
  },
  {
    id: 'party-nonstop',
    name: 'Club Energy — Party Radio',
    stationType: 'Party',
    slogan: 'Mix non-stop, dedicații și energie de weekend',
    language: 'ro-RO',
    city: 'Cluj-Napoca',
    includeWeather: false,
    durationMinutes: 3,
    refreshMinutes: 60,
    tone: 'Electrizant, entuziast, atmosferă de club și petrecere',
    humorLevel: 'medium',
    jingleIntro: 'Dă volumul la maximum! Începe Club Energy Party Radio!',
    dj: {
      name: 'Alex',
      gender: 'Male',
      voice: 'Charon',
      style: 'MC și DJ de club plin de energie',
    },
    coHost: {
      enabled: true,
      name: 'Diana',
      gender: 'Female',
      voice: 'Zephyr',
      style: 'Co-host energică de festival, anunță dedicații',
    },
    callers: {
      enabled: true,
      count: 2,
      genderMix: 'balanced',
      names: ['Vlad', 'Ioana'],
    },
    sources: [
      { id: 'src-party-topic', type: 'topic', label: 'Atmosferă & dedicații', value: 'Hituri dance, dedicații pentru prieteni, energie de petrecere, festivaluri' },
    ],
    audioMix: {
      ambientStyle: 'party',
      ambientVolume: 0.26,
      interludeStyle: 'party_dance',
      interludeMaPlaylist: 'Party Mix',
      interludeDurationSec: 8,
      callerPhoneFilter: true,
      callerAmbience: 'street',
      callerAmbienceVolume: 0.4,
    },
    infiniteMode: {
      enabled: true,
      musicSourceMode: 'playlist',
      playlistName: 'Party Mix',
      seedQuery: '',
      songsBetweenBreaks: 3,
      segmentStyle: 'dj_cohost_banter',
      includeTrackCommentary: true,
    },
  },
  {
    id: 'music-curator-retro',
    name: 'Retro Nostalgia — Music & Stories',
    stationType: 'Music',
    slogan: 'Poveștile din spatele șlagărelor și muzica ușoară românească',
    language: 'ro-RO',
    city: 'Iasi',
    includeWeather: false,
    durationMinutes: 4,
    refreshMinutes: 180,
    tone: 'Nostalgic, cald, pasionat de istoria muzicii',
    humorLevel: 'none',
    jingleIntro: 'Bine ați venit la Retro Nostalgia, locul unde fiecare melodie are o poveste.',
    dj: {
      name: 'Elena',
      gender: 'Female',
      voice: 'Leda',
      style: 'Realizatoare radio sensibilă, voce caldă de seară',
    },
    coHost: {
      enabled: false,
      name: 'Paul',
      gender: 'Male',
      voice: 'Orus',
      style: 'Moderator clasic',
    },
    callers: {
      enabled: true,
      count: 2,
      genderMix: 'balanced',
      names: ['Mihai', 'Maria'],
    },
    sources: [
      { id: 'src-music-topic', type: 'topic', label: 'Istoria muzicii', value: 'Povești despre muzica ușoară românească clasică, festivalul Mamaia, șlagăre anii 70-80' },
    ],
    audioMix: {
      ambientStyle: 'lofi',
      ambientVolume: 0.22,
      interludeStyle: 'romanian_vintage',
      interludeMaPlaylist: '',
      interludeDurationSec: 10,
      callerPhoneFilter: true,
      callerAmbience: 'street',
      callerAmbienceVolume: 0.35,
    },
    infiniteMode: {
      enabled: true,
      musicSourceMode: 'all',
      playlistName: '',
      seedQuery: '',
      songsBetweenBreaks: 2,
      segmentStyle: 'full_mix',
      includeTrackCommentary: true,
    },
  },
  {
    id: 'talk-show-dezbatere',
    name: 'Forum Live — Talk Show & Dezbatere',
    stationType: 'Show',
    slogan: 'Idei, opinii directe și ascultători în direct',
    language: 'ro-RO',
    city: 'Timisoara',
    includeWeather: true,
    durationMinutes: 5,
    refreshMinutes: 120,
    tone: 'Analitic, echilibrat, dialog viu cu ascultătorii',
    humorLevel: 'subtle',
    jingleIntro: 'Sunteți în direct la Forum Live. Telefonul ascultătorilor este deschis!',
    dj: {
      name: 'Paul',
      gender: 'Male',
      voice: 'Orus',
      style: 'Moderator radio incisiv dar echilibrat',
    },
    coHost: {
      enabled: false,
      name: 'Roxana',
      gender: 'Female',
      voice: 'Kore',
      style: 'Analistă invitată',
    },
    callers: {
      enabled: true,
      count: 3,
      genderMix: 'balanced',
      names: ['Andrei', 'Laura', 'Cristian'],
    },
    sources: [
      { id: 'src-show-topic', type: 'topic', label: 'Dezbatere tehnologie & societate', value: 'Inteligența artificială în viața de zi cu zi, orașe inteligente, educație' },
    ],
    audioMix: {
      ambientStyle: 'ambient',
      ambientVolume: 0.19,
      interludeStyle: 'jazz_lounge',
      interludeMaPlaylist: '',
      interludeDurationSec: 8,
      callerPhoneFilter: true,
      callerAmbience: 'street',
      callerAmbienceVolume: 0.42,
    },
    infiniteMode: {
      enabled: true,
      musicSourceMode: 'all',
      playlistName: '',
      seedQuery: '',
      songsBetweenBreaks: 2,
      segmentStyle: 'news_weather',
      includeTrackCommentary: true,
    },
  },
];

