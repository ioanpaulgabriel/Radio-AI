import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import util from "node:util";
import { GoogleGenAI } from "@google/genai";
import { API_BASE_URL } from "./agentClient.ts";

const execFileAsync = util.promisify(execFile);

const SAMPLE_RATE = 24000;
const FEMALE_VOICES = ["Kore", "Aoede", "Leda", "Zephyr"];
const MALE_VOICES = ["Charon", "Fenrir", "Orus"];
const HOST_MALE_VOICE = "Orus";
const HOST_FEMALE_VOICE = "Kore";

const KNOWN_MALE_NAMES = new Set([
  "mihai", "ion", "ioan", "vasile", "gheorghe", "andrei", "alexandru", "alex",
  "paul", "dan", "daniel", "cristian", "cristi", "marius", "florin", "bogdan",
  "radu", "george", "stefan", "vlad", "adrian", "gabriel", "alin", "claudiu",
  "catalin", "ciprian", "cosmin", "sorin", "mircea", "razvan", "robert", "tudor",
  "victor", "valentin", "viorel", "nicolae", "nicu", "constantin", "costel",
  "dumitru", "emil", "eugen", "filip", "horia", "horea", "iulian", "laurentiu",
  "liviu", "lucian", "marcel", "marian", "matei", "petru", "petre", "rares",
  "remus", "sebastian", "sergiu", "silviu", "teodor", "traian", "luca", "toma",
  "ionut", "ovidiu", "cornel", "dragos", "dorin", "alin", "valeriu", "tiberiu",
  "marcus", "sam", "raj", "jordan", "john", "david", "michael", "james", "tom",
  "ben", "carlos", "ahmed", "kevin", "mark", "peter", "lucas", "matteo", "liam",
  "noah", "oliver", "ethan", "domnul", "dl", "mr",
]);

const KNOWN_FEMALE_NAMES = new Set([
  "maria", "elena", "ana", "ioana", "andreea", "alexandra", "cristina", "mihaela",
  "gabriela", "daniela", "laura", "alina", "carmen", "oana", "raluca", "simona",
  "diana", "roxana", "irina", "paula", "adriana", "anca", "bianca", "camelia",
  "claudia", "corina", "delia", "denisa", "doina", "ecaterina", "florentina",
  "georgiana", "ileana", "iulia", "larisa", "lidia", "liliana", "loredana",
  "lucia", "madalina", "monica", "nicoleta", "ramona", "rodica", "silvia",
  "sorina", "stefania", "teodora", "valentina", "veronica", "victoria", "mirela",
  "mariana", "carmen", "adina", "alina", "amalia", "anisoara", "aurica", "catrinel",
  "sarah", "chloe", "emily", "emma", "sophia", "olivia", "maya", "priya", "lisa",
  "anna", "julia", "claire", "sophie", "doamna", "dna", "mrs", "ms", "miss",
]);

function normalizeAsciiLetters(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function inferSpeakerGender(
  speaker: string,
  tagGender?: "Male" | "Female" | null,
): "Male" | "Female" {
  const norm = normalizeAsciiLetters(speaker);
  const tokens = norm.split(/[^a-z]+/).filter(Boolean);

  for (const tok of tokens) {
    if (KNOWN_MALE_NAMES.has(tok)) return "Male";
    if (KNOWN_FEMALE_NAMES.has(tok)) return "Female";
  }

  if (tagGender === "Female" || tagGender === "Male") {
    return tagGender;
  }

  const first = tokens.find(
    (t) => !["caller", "guest", "interlocutor", "cetatean", "localnic", "locuitor", "invitat", "reporter"].includes(t),
  );
  if (first && first.endsWith("a") && first.length >= 3) {
    return "Female";
  }

  return "Male";
}

function detectTextLanguage(text: string): "ro-RO" | "en-US" {
  if (/[ăîâșțĂÎÂȘȚ]/.test(text)) return "ro-RO";
  if (
    /\b(și|este|sunt|pentru|din|comuna|local|bună|ziua|salut|astăzi|știri|în|cu|care|mai|fost|avea|comunității|oameni)\b/i.test(
      text,
    )
  ) {
    return "ro-RO";
  }
  return "en-US";
}

const PROFILES: Record<string, { profile: string; scene: string; notes: string }> = {
  Paul: {
    profile:
      "# AUDIO PROFILE: Paul\n## Role: Community Radio Host\n## Persona: Professional, warm, and engaging British radio host.",
    scene:
      "## THE SCENE: The London Studio\nA professional studio in London. Paul is sitting comfortably, speaking into a high-quality microphone with a warm and authoritative tone.",
    notes:
      "### DIRECTOR'S NOTES\nStyle: Professional, warm, engaging, and measured.\nPacing: Steady but dynamic.\nAccent: British English accent as heard in London, England.",
  },
  default_caller: {
    profile:
      "# AUDIO PROFILE: Caller\n## Role: Tech-savvy individual calling in to a radio show.\n## Persona: Nerdy, conversational, not a professional broadcaster.",
    scene:
      "## THE SCENE: Remote Location via Phone\nCalling in from a home, office, or public space. The audio quality is that of a telephone call.",
    notes:
      "### DIRECTOR'S NOTES\nStyle: Conversational, natural.\nPacing: Normal conversational pace.\nAccent: American English.",
  },
};

const COVER_STYLES = [
  " centered on the cover. The background is a vibrant purple with a textured water ripple effect that covers the entire frame, creating a dynamic and clean aesthetic.",
  ". The background is a dark slate blue and charcoal gray with abstract technical blueprints and database diagrams, creating a technical and sophisticated aesthetic.",
  ". The background is a warm orange gradient with clean geometric shapes and subtle grain texture, creating a modern and energetic aesthetic.",
  " in white. The background features abstract organic shapes in earthy tones of terracotta and sage green, with a linen texture, creating a calm and natural aesthetic.",
  ". The background is a dark moody scene with abstract light leaks and smoke effects in deep blue and crimson, creating a dramatic and mysterious aesthetic.",
  ". The background is a composition of flat color blocks in a Swiss design style (red, black, yellow) with bold typography and negative space, creating a clean and powerful aesthetic.",
];

const AMBIENT_HOST_PROMPTS: Record<string, string> = {
  ambient:
    "Create a 30-second soft ambient background music bed for a radio host. Warm analog synth pads, gentle Rhodes electric piano, calm unobtrusive atmosphere. Instrumental only, no vocals.",
  chill:
    "Create a 30-second soft ambient background music bed for a radio host. Warm analog synth pads, gentle Rhodes electric piano, calm unobtrusive atmosphere. Instrumental only, no vocals.",
  tech:
    "Create a 30-second subtle modern ambient radio underscore bed. Warm soft synth pads, gentle Rhodes chords, minimal pulsing texture, calm and unobtrusive under speech. Instrumental only, no vocals.",
  news:
    "Create a 30-second crisp broadcast newsroom underscore bed. Light pulsing marimba, soft low string pads, clean neutral tempo, unobtrusive under news speech. Instrumental only, no vocals.",
  debate:
    "Create a 30-second atmospheric radio host background bed. Warm low synth pads, subtle cinematic tension chords, clean unobtrusive studio underscore. Instrumental only, no vocals.",
  lofi:
    "Create a 30-second warm lo-fi chillhop underscore bed. Soft vinyl crackle, dusty Rhodes chords, mellow muted bass, unobtrusive under speech. Instrumental only, no vocals.",
  party:
    "Create a 30-second upbeat electronic house groove underscore bed at 122 BPM. Warm filtered synth bass, crisp hi-hats, uplifting club chords, kept balanced for DJ voiceover. Instrumental only, no vocals.",
  comedy:
    "Create a 30-second playful upbeat acoustic funk & light jazz groove underscore bed for a morning comedy radio show. Walking bass, light brushed snare, cheerful organ. Instrumental only, no vocals.",
};

const ROMANIAN_VINTAGE_PROMPTS: string[] = [
  "Create a 30-second vintage 1970s Romanian easy-listening pop song (muzica usoara romaneasca veche). Classic nostalgic Bucharest radio estrada style, lush orchestral strings, warm brass, expressive piano, soft brushed drums, romantic retro melody with warm vintage analog tape sound.",
  "Create a 30-second classic 1960s-1980s Romanian retro pop ballad (muzica usoara romaneasca veche). Mamaia festival style orchestra, sweeping strings, gentle acoustic guitar, warm electric organ, mellow saxophone, nostalgic melody.",
];

const INTERLUDE_PROMPTS: Record<string, string> = {
  romanian_vintage: ROMANIAN_VINTAGE_PROMPTS[0],
  retro_80s:
    "Create a 30-second nostalgic 1980s synthwave & Europop retro track. Warm analog brass synths, gated reverb snare, melodic electric bass, uplifting golden-era radio hit feel. Instrumental only.",
  party_dance:
    "Create a 30-second high-energy festival dance & club house music drop. Driving four-on-the-floor kick, euphoric synth lead, energetic builds and summer party vibes. Instrumental only.",
  jazz_lounge:
    "Create a 30-second smooth late-night jazz lounge interlude. Velvet tenor saxophone melody, brushed jazz drums, upright walking bass, cozy Rhodes piano chords. Instrumental only.",
};

export interface StationSynthesisConfig {
  id?: string;
  name?: string;
  stationType?: string;
  language?: string;
  tone?: string;
  humorLevel?: string;
  jingleIntro?: string;
  dj?: {
    name?: string;
    gender?: "Male" | "Female";
    voice?: string;
    style?: string;
  };
  coHost?: {
    enabled?: boolean;
    name?: string;
    gender?: "Male" | "Female";
    voice?: string;
    style?: string;
  };
  callers?: {
    enabled?: boolean;
    count?: number;
    genderMix?: "balanced" | "male" | "female";
    names?: string[];
  };
  audioMix?: {
    ambientStyle?: string;
    ambientVolume?: number;
    interludeStyle?: string;
    interludeMaPlaylist?: string;
    interludeDurationSec?: number;
    callerPhoneFilter?: boolean;
    callerAmbience?: string;
    callerAmbienceVolume?: number;
  };
}

interface ParsedTurn {
  index: number;
  speaker: string;
  ttsText: string;
  cleanText: string;
  voice: string;
  gender: "Male" | "Female";
  accent: string;
  boost: boolean;
  isCaller: boolean;
  newsBreakBefore?: boolean;
}

export const AUDIO_MIX_VERSION = 3;

function isHostSpeaker(speaker: string, primaryHost?: string, coHostName?: string): boolean {
  const s = normalizeAsciiLetters(speaker).trim();
  if (
    s === "paul" ||
    s === "host" ||
    s === "moderator" ||
    s === "jordan" ||
    s === "prezentator" ||
    s === "gazda" ||
    s === "redactor" ||
    s === "crainic" ||
    s === "anchor" ||
    s === "dj" ||
    s === "co-host" ||
    s === "cohost" ||
    s.includes("moderator") ||
    s.includes("prezentator") ||
    s.includes("gazd")
  ) {
    return true;
  }
  if (primaryHost && primaryHost.trim()) {
    const h = normalizeAsciiLetters(primaryHost).trim();
    if (!h.includes("muzica usoara") && (s === h || s.startsWith(h + " ") || h.startsWith(s + " "))) {
      return true;
    }
  }
  if (coHostName && coHostName.trim()) {
    const c = normalizeAsciiLetters(coHostName).trim();
    if (c && (s === c || s.startsWith(c + " ") || c.startsWith(s + " "))) {
      return true;
    }
  }
  return false;
}

export function parseRadioScriptTurns(
  scriptText: string,
  stationConfig?: StationSynthesisConfig,
): ParsedTurn[] {
  const rawTurns: Array<{ speaker: string; text: string; newsBreakBefore: boolean }> = [];
  let pendingNewsBreak = false;

  for (const rawLine of scriptText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("```")) {
      continue;
    }

    const isExplicitBreak =
      /^\[(news_break|music_break|interlude|break|stire|muzica)\]/i.test(line) ||
      /^-{3,}$/.test(line) ||
      /^#{1,4}\s+/.test(line);

    if (isExplicitBreak) {
      if (rawTurns.length > 0) {
        pendingNewsBreak = true;
      }
      continue;
    }

    const colonIdx = line.indexOf(":");
    if (colonIdx > 0 && colonIdx < 40) {
      const speaker = line.slice(0, colonIdx).replace(/^\*+|\*+$/g, "").trim();
      const text = line.slice(colonIdx + 1).trim();
      if (speaker && text) {
        rawTurns.push({ speaker, text, newsBreakBefore: pendingNewsBreak });
        pendingNewsBreak = false;
      }
    }
  }

  const assignedVoices: Record<string, string> = {};
  const assignedGenders: Record<string, "Male" | "Female"> = {};
  const assignedAccents: Record<string, string> = {};
  let femaleIndex = 0;
  let maleIndex = 0;

  const djNameNorm = stationConfig?.dj?.name ? normalizeAsciiLetters(stationConfig.dj.name).trim() : "";
  const coHostNameNorm =
    stationConfig?.coHost?.enabled && stationConfig?.coHost?.name
      ? normalizeAsciiLetters(stationConfig.coHost.name).trim()
      : "";

  return rawTurns.map((turn, index) => {
    let text = turn.text;
    let tagGender: "Male" | "Female" | null = null;
    if (/\[(Female|Woman|Femeie)\]/i.test(text)) {
      tagGender = "Female";
      text = text.replace(/\[(Female|Woman|Femeie)\]/gi, "").trim();
    } else if (/\[(Male|Man|B[aă]rbat)\]/i.test(text)) {
      tagGender = "Male";
      text = text.replace(/\[(Male|Man|B[aă]rbat)\]/gi, "").trim();
    }

    let accent = "American English";
    const accentMatch = /\[Accent:\s*([^\]]+)\]/i.exec(text);
    if (accentMatch) {
      accent = accentMatch[1].trim();
      text = text.replace(/\[Accent:\s*[^\]]+\]/gi, "").trim();
    }

    let boost = false;
    if (/\[boost\]/i.test(text)) {
      boost = true;
      text = text.replace(/\[boost\]/gi, "").trim();
    }

    const speaker = turn.speaker;
    const speakerKey = normalizeAsciiLetters(speaker).trim() || speaker.toLowerCase();
    const isCoHost = !!(coHostNameNorm && (speakerKey === coHostNameNorm || speakerKey.startsWith(coHostNameNorm + " ")));
    const isPrimaryDj = !!(djNameNorm && (speakerKey === djNameNorm || speakerKey.startsWith(djNameNorm + " ")));
    const isCaller = !isHostSpeaker(speaker, stationConfig?.dj?.name, stationConfig?.coHost?.enabled ? stationConfig?.coHost?.name : undefined);

    let fallbackGender: "Male" | "Female" | null = tagGender;
    if (isCoHost && stationConfig?.coHost?.gender) {
      fallbackGender = stationConfig.coHost.gender;
    } else if (!isCaller && stationConfig?.dj?.gender) {
      fallbackGender = stationConfig.dj.gender;
    } else if (isCaller && !fallbackGender && stationConfig?.callers?.genderMix && stationConfig.callers.genderMix !== "balanced") {
      fallbackGender = stationConfig.callers.genderMix === "female" ? "Female" : "Male";
    }

    const resolvedGender = assignedGenders[speakerKey] || inferSpeakerGender(speaker, fallbackGender);
    assignedGenders[speakerKey] = resolvedGender;

    if (!assignedVoices[speakerKey]) {
      if (isCoHost && stationConfig?.coHost?.voice) {
        assignedVoices[speakerKey] = stationConfig.coHost.voice;
      } else if ((isPrimaryDj || !isCaller) && stationConfig?.dj?.voice) {
        assignedVoices[speakerKey] = stationConfig.dj.voice;
      } else if (!isCaller) {
        assignedVoices[speakerKey] = resolvedGender === "Female" ? HOST_FEMALE_VOICE : HOST_MALE_VOICE;
      } else if (resolvedGender === "Female") {
        assignedVoices[speakerKey] = FEMALE_VOICES[femaleIndex % FEMALE_VOICES.length];
        femaleIndex++;
      } else {
        assignedVoices[speakerKey] = MALE_VOICES[maleIndex % MALE_VOICES.length];
        maleIndex++;
      }
    }
    if (!assignedAccents[speakerKey]) {
      assignedAccents[speakerKey] = isCaller ? accent : "Broadcast studio moderator";
    }

    const cleanText = text.replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim() || text;
    return {
      index,
      speaker,
      ttsText: text,
      cleanText,
      voice: assignedVoices[speakerKey],
      gender: resolvedGender,
      accent: assignedAccents[speakerKey],
      boost,
      isCaller,
      newsBreakBefore: turn.newsBreakBefore,
    };
  });
}

function detectNewsBreakIndices(turns: ParsedTurn[]): Set<number> {
  const explicit = new Set<number>();
  for (let i = 1; i < turns.length; i++) {
    if (turns[i].newsBreakBefore) {
      explicit.add(i);
    }
  }
  if (explicit.size > 0) {
    return explicit;
  }

  // Automatic transition detection when script omits explicit [NEWS_BREAK] markers
  const detected = new Set<number>();
  if (turns.length < 4) {
    return detected;
  }

  const transitionRe =
    /\b(moving on|moving from|next story|next up|turning to|meanwhile|finally|in other news|another story|our next|second story|third story|trecem la|următoarea|următorul|în continuare|mai departe|o altă știre|altă știre|alt subiect|pe de altă parte|pe plan local|între timp|în altă ordine|de asemenea|o veste|tot în|din comună|un alt punct|altă temă|următorul subiect)\b/i;

  let lastBreak = 0;
  for (let i = 2; i < turns.length - 1; i++) {
    if (!turns[i].isCaller && i - lastBreak >= 3 && transitionRe.test(turns[i].cleanText)) {
      detected.add(i);
      lastBreak = i;
    }
  }

  if (detected.size > 0) {
    return detected;
  }

  // Even-spacing fallback across host turns so multi-news shows always feature music interludes
  let hostCandidates: number[] = [];
  for (let i = 3; i < turns.length - 1; i++) {
    if (!turns[i].isCaller) {
      hostCandidates.push(i);
    }
  }
  if (hostCandidates.length === 0) {
    for (let i = 2; i < turns.length - 1; i++) {
      if (!turns[i].isCaller) {
        hostCandidates.push(i);
      }
    }
  }
  if (hostCandidates.length > 0) {
    if (turns.length >= 9 && hostCandidates.length >= 2) {
      const target1 = Math.floor(turns.length / 3);
      const target2 = Math.floor((turns.length * 2) / 3);
      const pick1 = hostCandidates.reduce((best, cur) =>
        Math.abs(cur - target1) < Math.abs(best - target1) ? cur : best,
      );
      const remaining = hostCandidates.filter((idx) => Math.abs(idx - pick1) >= 3);
      detected.add(pick1);
      if (remaining.length > 0) {
        const pick2 = remaining.reduce((best, cur) =>
          Math.abs(cur - target2) < Math.abs(best - target2) ? cur : best,
        );
        detected.add(pick2);
      }
    } else {
      const mid = Math.floor(turns.length / 2);
      const pick = hostCandidates.reduce((best, cur) =>
        Math.abs(cur - mid) < Math.abs(best - mid) ? cur : best,
      );
      detected.add(pick);
    }
  }

  return detected;
}

function stripWavHeaderIfPresent(buf: Buffer): Buffer {
  if (
    buf.length >= 44 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WAVE"
  ) {
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const chunkId = buf.toString("ascii", offset, offset + 4);
      const chunkSize = buf.readUInt32LE(offset + 4);
      if (chunkId === "data") {
        const start = offset + 8;
        const end = Math.min(buf.length, start + chunkSize);
        return buf.subarray(start, end);
      }
      offset += 8 + chunkSize + (chunkSize % 2);
    }
    return buf.subarray(44);
  }
  return buf;
}

function biquadFilter(
  samples: Float32Array,
  b0: number,
  b1: number,
  b2: number,
  a1: number,
  a2: number,
): Float32Array {
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    out[i] = y0;
  }
  return out;
}

/**
 * Pure-TypeScript 24kHz telephone bandpass filter (300Hz - 3400Hz) + codec dynamics.
 */
function applyTelephoneFilterPcm16(pcmBuf: Buffer, boost: boolean): Buffer {
  const sampleCount = Math.floor(pcmBuf.length / 2);
  if (sampleCount === 0) return pcmBuf;

  let floatSamples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floatSamples[i] = pcmBuf.readInt16LE(i * 2) / 32768;
  }

  // 2nd-order Butterworth High-Pass at 165Hz (fs = 24000) to keep phone line character while preserving male vocal weight
  {
    const w0 = (2 * Math.PI * 165) / SAMPLE_RATE;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / Math.SQRT2;
    const a0 = 1 + alpha;
    floatSamples = biquadFilter(
      floatSamples,
      (1 + cosW0) / 2 / a0,
      -(1 + cosW0) / a0,
      (1 + cosW0) / 2 / a0,
      (-2 * cosW0) / a0,
      (1 - alpha) / a0,
    );
  }

  // 2nd-order Butterworth Low-Pass at 3500Hz (fs = 24000)
  {
    const w0 = (2 * Math.PI * 3500) / SAMPLE_RATE;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / Math.SQRT2;
    const a0 = 1 + alpha;
    floatSamples = biquadFilter(
      floatSamples,
      (1 - cosW0) / 2 / a0,
      (1 - cosW0) / a0,
      (1 - cosW0) / 2 / a0,
      (-2 * cosW0) / a0,
      (1 - alpha) / a0,
    );
  }

  // Soft-knee telephone compression + gain boost
  const gain = boost ? 1.75 : 1.45;
  const outBuf = Buffer.allocUnsafe(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const amplified = floatSamples[i] * gain;
    const compressed = Math.tanh(amplified * 1.35) / Math.tanh(1.35);
    const clamped = Math.max(-0.98, Math.min(0.98, compressed));
    outBuf.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }
  return outBuf;
}

function normalizePcm16ToRms(pcmBuf: Buffer, targetRms: number): Buffer {
  const sampleCount = Math.floor(pcmBuf.length / 2);
  if (sampleCount === 0) return pcmBuf;

  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const s = pcmBuf.readInt16LE(i * 2) / 32768;
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / sampleCount);
  if (rms < 1e-5) return pcmBuf;

  const scale = Math.min(8.0, targetRms / rms);
  const out = Buffer.allocUnsafe(sampleCount * 2);
  for (let i = 0; i < sampleCount; i++) {
    const s = (pcmBuf.readInt16LE(i * 2) / 32768) * scale;
    const limited = Math.abs(s) > 0.85 ? Math.tanh(s) : s;
    out.writeInt16LE(Math.round(Math.max(-0.98, Math.min(0.98, limited)) * 32767), i * 2);
  }
  return out;
}

function sliceLoopPcm16(
  sourcePcm: Buffer,
  targetSamples: number,
  startSampleOffset = 0,
  fadeInSamples = 1800,
  fadeOutSamples = 1800,
): Buffer {
  const totalSourceSamples = Math.floor(sourcePcm.length / 2);
  if (totalSourceSamples === 0 || targetSamples <= 0) {
    return Buffer.alloc(Math.max(0, targetSamples) * 2, 0);
  }

  const out = Buffer.allocUnsafe(targetSamples * 2);
  const baseOffset = ((startSampleOffset % totalSourceSamples) + totalSourceSamples) % totalSourceSamples;
  const effFadeIn = Math.min(fadeInSamples, Math.floor(targetSamples / 3));
  const effFadeOut = Math.min(fadeOutSamples, Math.floor(targetSamples / 3));

  for (let i = 0; i < targetSamples; i++) {
    const srcIdx = (baseOffset + i) % totalSourceSamples;
    let sample = sourcePcm.readInt16LE(srcIdx * 2) / 32768;

    let env = 1.0;
    if (effFadeIn > 0 && i < effFadeIn) {
      env *= 0.5 * (1 - Math.cos((Math.PI * i) / effFadeIn));
    }
    if (effFadeOut > 0 && i >= targetSamples - effFadeOut) {
      const rem = targetSamples - 1 - i;
      env *= 0.5 * (1 - Math.cos((Math.PI * rem) / effFadeOut));
    }

    sample *= env;
    out.writeInt16LE(Math.round(Math.max(-0.98, Math.min(0.98, sample)) * 32767), i * 2);
  }
  return out;
}

function mixPcm16Buffers(
  primaryPcm: Buffer,
  bedPcm: Buffer,
  bedGain: number,
): Buffer {
  const primarySamples = Math.floor(primaryPcm.length / 2);
  const bedSamples = Math.floor(bedPcm.length / 2);
  const out = Buffer.allocUnsafe(primarySamples * 2);

  for (let i = 0; i < primarySamples; i++) {
    const p = primaryPcm.readInt16LE(i * 2) / 32768;
    const b = i < bedSamples ? (bedPcm.readInt16LE(i * 2) / 32768) * bedGain : 0;
    const sum = p + b;
    const limited = Math.abs(sum) > 0.92 ? Math.tanh(sum) : sum;
    out.writeInt16LE(Math.round(Math.max(-0.99, Math.min(0.99, limited)) * 32767), i * 2);
  }
  return out;
}

/**
 * Generates a realistic 24kHz mono urban street soundscape (traffic rumble,
 * passing cars with Doppler whoosh, open-air city murmur, and subtle distant horns).
 */
function synthesizeStreetNoisePcm16(durationSec = 30): Buffer {
  const totalSamples = Math.floor(SAMPLE_RATE * durationSec);
  const raw = new Float32Array(totalSamples);

  // Deterministic pseudo-random generator for reproducible texture
  let seed = 0x5f3759df;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  // Passing-vehicle centers across the 30s timeline
  const carEvents = [2.4, 6.8, 11.5, 16.2, 20.9, 26.1];
  // Subtle distant two-tone urban car horns
  const hornEvents = [
    { start: 4.1, dur: 0.22, freqA: 415, freqB: 523, amp: 0.032 },
    { start: 13.7, dur: 0.16, freqA: 440, freqB: 554, amp: 0.026 },
    { start: 23.4, dur: 0.26, freqA: 392, freqB: 494, amp: 0.028 },
  ];

  let brown = 0;
  let pink0 = 0;
  let pink1 = 0;
  let pink2 = 0;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const white = nextRand();

    // Brown + pink noise blend for warm street/traffic roar
    brown = brown * 0.985 + white * 0.06;
    pink0 = 0.997 * pink0 + white * 0.029;
    pink1 = 0.985 * pink1 + white * 0.032;
    pink2 = 0.95 * pink2 + white * 0.048;
    const pink = pink0 + pink1 + pink2;

    // Passing car tire/engine swells
    let carEnv = 0;
    let carEngineTone = 0;
    for (const c of carEvents) {
      const dt = t - c;
      if (Math.abs(dt) < 2.2) {
        const bell = Math.exp(-(dt * dt) / 0.65);
        carEnv += bell;
        const dopplerFreq = 128 - dt * 18;
        carEngineTone += bell * Math.sin(2 * Math.PI * dopplerFreq * t) * 0.055;
      }
    }

    // Distant pedestrian/city bustle modulation
    const bustleMod = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.23 * t);
    let sample = (brown * 0.85 + pink * 0.55) * (0.65 + carEnv * 0.95) * bustleMod + carEngineTone;

    // Subtle distant car horns
    for (const h of hornEvents) {
      if (t >= h.start && t <= h.start + h.dur) {
        const local = (t - h.start) / h.dur;
        const env = Math.sin(Math.PI * local);
        const horn = Math.sin(2 * Math.PI * h.freqA * t) + 0.85 * Math.sin(2 * Math.PI * h.freqB * t);
        sample += horn * h.amp * env;
      }
    }

    raw[i] = sample;
  }

  // Gentle bandpass shaping (110Hz - 3200Hz) for outdoor urban acoustics
  {
    const w0 = (2 * Math.PI * 110) / SAMPLE_RATE;
    const cosW0 = Math.cos(w0);
    const alpha = Math.sin(w0) / Math.SQRT2;
    const a0 = 1 + alpha;
    const shaped = biquadFilter(
      raw,
      (1 + cosW0) / 2 / a0,
      -(1 + cosW0) / a0,
      (1 + cosW0) / 2 / a0,
      (-2 * cosW0) / a0,
      (1 - alpha) / a0,
    );
    const out = Buffer.allocUnsafe(totalSamples * 2);
    for (let i = 0; i < totalSamples; i++) {
      const v = Math.max(-0.98, Math.min(0.98, shaped[i]));
      out.writeInt16LE(Math.round(v * 32767), i * 2);
    }
    return normalizePcm16ToRms(out, 0.09);
  }
}

/**
 * Fallback warm ambient synth pad bed for moderator interventions when Lyria is unavailable.
 */
function synthesizeAmbientBedPcm16(durationSec = 30, mood = "tech"): Buffer {
  const totalSamples = Math.floor(SAMPLE_RATE * durationSec);
  const out = Buffer.allocUnsafe(totalSamples * 2);

  const chords = mood.toLowerCase().includes("debate")
    ? [
        [146.83, 220.0, 261.63, 329.63],
        [130.81, 196.0, 246.94, 293.66],
      ]
    : mood.toLowerCase().includes("chill")
      ? [
          [174.61, 220.0, 261.63, 329.63],
          [164.81, 196.0, 246.94, 293.66],
        ]
      : [
          [196.0, 246.94, 293.66, 369.99],
          [164.81, 220.0, 246.94, 329.63],
        ];

  const chordLenSamples = Math.floor(totalSamples / 2);
  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const chordIdx = i < chordLenSamples ? 0 : 1;
    const freqs = chords[chordIdx];
    const localPos = (i % chordLenSamples) / Math.max(1, chordLenSamples);
    const chordEnv = Math.sin(Math.min(1, localPos * 8) * (Math.PI / 2)) * Math.sin(Math.min(1, (1 - localPos) * 8) * (Math.PI / 2));
    const lfo = 0.78 + 0.22 * Math.sin(2 * Math.PI * 0.18 * t);

    let val = 0;
    for (let f = 0; f < freqs.length; f++) {
      val += Math.sin(2 * Math.PI * freqs[f] * t) * 0.22;
      val += Math.sin(2 * Math.PI * freqs[f] * 1.003 * t) * 0.12;
    }
    val += Math.sin(2 * Math.PI * (freqs[0] * 0.5) * t) * 0.18;
    val *= chordEnv * lfo * 0.28;

    out.writeInt16LE(Math.round(Math.max(-0.98, Math.min(0.98, val)) * 32767), i * 2);
  }
  return normalizePcm16ToRms(out, 0.14);
}

/**
 * Fallback vintage Romanian easy-listening ("muzica usoara romaneasca veche")
 * nostalgic chord & melody interlude when Lyria is unavailable.
 */
function synthesizeRetroRomanianInterludePcm16(durationSec = 24): Buffer {
  const totalSamples = Math.floor(SAMPLE_RATE * durationSec);
  const out = Buffer.allocUnsafe(totalSamples * 2);

  // Nostalgic 1970s Bucharest estrada chord progression (2s per bar)
  const progression: Array<{ bass: number; chord: number[]; melody: number[] }> = [
    { bass: 110.0, chord: [220.0, 261.63, 329.63, 392.0], melody: [523.25, 493.88, 440.0, 523.25] }, // Am7
    { bass: 146.83, chord: [293.66, 349.23, 440.0, 523.25], melody: [587.33, 523.25, 440.0, 349.23] }, // Dm7
    { bass: 98.0, chord: [196.0, 246.94, 293.66, 349.23], melody: [493.88, 440.0, 392.0, 440.0] }, // G7
    { bass: 130.81, chord: [261.63, 329.63, 392.0, 493.88], melody: [523.25, 493.88, 392.0, 329.63] }, // Cmaj7
    { bass: 87.31, chord: [174.61, 220.0, 261.63, 329.63], melody: [440.0, 523.25, 440.0, 392.0] }, // Fmaj7
    { bass: 82.41, chord: [164.81, 207.65, 246.94, 293.66], melody: [392.0, 329.63, 293.66, 329.63] }, // E7
  ];

  const barSamples = SAMPLE_RATE * 2;
  const noteSamples = Math.floor(barSamples / 4);

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SAMPLE_RATE;
    const barIdx = Math.floor(i / barSamples) % progression.length;
    const barPos = (i % barSamples) / barSamples;
    const noteIdx = Math.floor((i % barSamples) / noteSamples) % 4;
    const notePos = ((i % barSamples) % noteSamples) / noteSamples;

    const bar = progression[barIdx];
    const vibrato = 1 + 0.004 * Math.sin(2 * Math.PI * 5.2 * t);

    // Warm string pad chord
    const padEnv = Math.sin(Math.min(1, barPos * 6) * (Math.PI / 2)) * Math.sin(Math.min(1, (1 - barPos) * 6) * (Math.PI / 2));
    let strings = 0;
    for (const f of bar.chord) {
      strings += Math.sin(2 * Math.PI * f * vibrato * t) * 0.14;
      strings += Math.sin(2 * Math.PI * f * 2 * t) * 0.03;
    }

    // Soft electric piano / plucked bass
    const bassEnv = Math.exp(-barPos * 3.2);
    const bass = Math.sin(2 * Math.PI * bar.bass * t) * bassEnv * 0.24;

    // Expressive vintage melody lead
    const melFreq = bar.melody[noteIdx];
    const melEnv = Math.min(1, notePos * 14) * Math.exp(-notePos * 2.4);
    const melody =
      (Math.sin(2 * Math.PI * melFreq * vibrato * t) + 0.25 * Math.sin(2 * Math.PI * melFreq * 2 * t)) *
      melEnv *
      0.22;

    const val = (strings * padEnv + bass + melody) * 0.65;
    out.writeInt16LE(Math.round(Math.max(-0.98, Math.min(0.98, val)) * 32767), i * 2);
  }

  return normalizePcm16ToRms(out, 0.18);
}

export function buildWavBuffer(pcm16Mono: Buffer, sampleRate = SAMPLE_RATE): Buffer {
  const evenLen = pcm16Mono.length - (pcm16Mono.length % 2);
  const pcm = evenLen === pcm16Mono.length ? pcm16Mono : pcm16Mono.subarray(0, evenLen);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // PCM fmt chunk size
  header.writeUInt16LE(1, 20); // PCM = 1
  header.writeUInt16LE(1, 22); // Mono = 1
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  header.writeUInt16LE(2, 32); // Block align
  header.writeUInt16LE(16, 34); // Bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

async function decodeAudioToPcm16Mono24k(audioBuffer: Buffer): Promise<Buffer | null> {
  if (!audioBuffer || audioBuffer.length === 0) return null;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "airadio-dec-"));
  try {
    const inPath = path.join(tmpDir, "input.audio");
    const outPath = path.join(tmpDir, "out.pcm");
    fs.writeFileSync(inPath, audioBuffer);
    await execFileAsync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-i",
      inPath,
      "-f",
      "s16le",
      "-acodec",
      "pcm_s16le",
      "-ar",
      String(SAMPLE_RATE),
      "-ac",
      "1",
      outPath,
    ]);
    if (fs.existsSync(outPath)) {
      const pcm = fs.readFileSync(outPath);
      if (pcm.length > SAMPLE_RATE * 2) {
        return pcm;
      }
    }
  } catch {
    // Fallback to WAV header strip if raw WAV
    const stripped = stripWavHeaderIfPresent(audioBuffer);
    if (stripped.length > SAMPLE_RATE * 2 && stripped !== audioBuffer) {
      return stripped;
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
  return null;
}

async function synthesizeTurnPcm(
  ai: GoogleGenAI,
  apiKey: string,
  turn: ParsedTurn,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  const language = detectTextLanguage(turn.cleanText);
  const isRomanian = language === "ro-RO";
  const genderLabel = turn.gender === "Female" ? "adult female" : "adult male";
  const styleDesc = turn.isCaller
    ? `${genderLabel} caller (${turn.speaker}), natural conversational phone voice, ${isRomanian ? "native Romanian accent" : turn.accent}`
    : `${genderLabel} radio host (${turn.speaker}), warm authoritative studio broadcaster, ${isRomanian ? "native Romanian accent" : turn.accent}`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    if (signal?.aborted) throw new Error("Aborted");

    // 1. Try modern Gemini TTS via Interactions API (speech_metadata prevents reading style text aloud)
    for (const ttsModel of ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"]) {
      try {
        const res = await fetch(`${API_BASE_URL}/interactions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
            "Api-Revision": "2026-05-20",
          },
          body: JSON.stringify({
            model: ttsModel,
            input: [
              {
                type: "text",
                text: turn.cleanText,
                annotations: [
                  {
                    type: "speech_metadata",
                    style: styleDesc,
                  },
                ],
              },
            ],
            response_format: { type: "audio" },
            generation_config: {
              speech_config: [{ language, voice: turn.voice }],
            },
            store: false,
          }),
          signal,
        });
        if (res.ok) {
          const data: any = await res.json();
          const steps = Array.isArray(data?.steps) ? data.steps : [];
          for (const step of steps) {
            const content = Array.isArray(step?.content) ? step.content : [];
            for (const item of content) {
              if (
                (item?.type === "audio" || String(item?.mime_type || "").startsWith("audio/")) &&
                typeof item?.data === "string"
              ) {
                const raw = stripWavHeaderIfPresent(Buffer.from(item.data, "base64"));
                if (raw.length > 0) {
                  return raw;
                }
              }
            }
          }
        }
      } catch (err: any) {
        if (signal?.aborted) throw err;
      }
    }

    // 2. Fallback to gemini-2.5-flash-preview-tts via generateContent
    try {
      const promptHint = isRomanian
        ? `Speak in natural Romanian as an ${genderLabel} speaker`
        : `Speak naturally (${turn.accent}) as an ${genderLabel} speaker`;
      const resp = await ai.models.generateContent({
        model: "gemini-2.5-flash-preview-tts",
        contents: [{ role: "user", parts: [{ text: `${promptHint}: ${turn.cleanText}` }] }],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: turn.voice },
            },
          },
        },
      });
      const parts = resp.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        const b64 = part.inlineData?.data;
        if (typeof b64 === "string" && b64.length > 0) {
          const raw = stripWavHeaderIfPresent(Buffer.from(b64, "base64"));
          if (raw.length > 0) {
            return raw;
          }
        }
      }
    } catch (err: any) {
      if (signal?.aborted) throw err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  return null;
}

async function tryGenerateLyriaClip(
  ai: GoogleGenAI,
  apiKey: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  const timeoutSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(25000)])
    : AbortSignal.timeout(25000);

  // 1. Try Interactions API with lyria-3-clip-preview
  try {
    const res = await fetch(`${API_BASE_URL}/interactions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
        "Api-Revision": "2026-05-20",
      },
      body: JSON.stringify({
        model: "lyria-3-clip-preview",
        input: prompt,
        store: false,
      }),
      signal: timeoutSignal,
    });
    if (res.ok) {
      const data: any = await res.json();
      for (const step of Array.isArray(data?.steps) ? data.steps : []) {
        for (const item of Array.isArray(step?.content) ? step.content : []) {
          if (
            (item?.type === "audio" || String(item?.mime_type || "").startsWith("audio/")) &&
            typeof item?.data === "string"
          ) {
            const buf = Buffer.from(item.data, "base64");
            if (buf.length > 0) return buf;
          }
        }
      }
    }
  } catch {
    // Try generateContentStream fallback below
  }

  // 2. Fallback to generateContentStream with lyria-3-clip-preview
  try {
    const stream = await ai.models.generateContentStream({
      model: "lyria-3-clip-preview",
      contents: prompt,
    });
    let b64Chunks = "";
    for await (const chunk of stream) {
      const parts = chunk.candidates?.[0]?.content?.parts || [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          b64Chunks += part.inlineData.data;
        }
      }
    }
    if (b64Chunks.length > 0) {
      return Buffer.from(b64Chunks, "base64");
    }
  } catch {
    // Lyria is optional; caller uses procedural audio fallback
  }

  return null;
}

async function tryEncodeWavToMp3(
  masterWav: Buffer,
): Promise<{ buffer: Buffer; mimeType: "audio/mp3" } | null> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "airadio-mix-"));
  try {
    const wavPath = path.join(tmpDir, "master.wav");
    const outMp3Path = path.join(tmpDir, "ai_radio.mp3");
    fs.writeFileSync(wavPath, masterWav);

    await execFileAsync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-i",
      wavPath,
      "-af",
      "afade=t=in:st=0:d=0.4",
      "-codec:a",
      "libmp3lame",
      "-b:a",
      "192k",
      outMp3Path,
    ]);

    if (fs.existsSync(outMp3Path)) {
      const mp3Buf = fs.readFileSync(outMp3Path);
      if (mp3Buf.length > 0) {
        return { buffer: mp3Buf, mimeType: "audio/mp3" };
      }
    }
  } catch {
    // ffmpeg not installed or codec unavailable — caller falls back to WAV
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
  return null;
}

async function generateScriptIfMissing(
  ai: GoogleGenAI,
  researchText: string,
  topic: string,
  durationMinutes: number,
  mood: string,
  stationConfig?: StationSynthesisConfig,
): Promise<string> {
  const targetWords = Math.max(250, Math.min(950, durationMinutes * 125));
  const stationName = stationConfig?.name || "AI Talk Radio";
  const djName = stationConfig?.dj?.name || "Paul";
  const djStyle = stationConfig?.dj?.style || "warm, authoritative moderator";
  const coHostLine =
    stationConfig?.coHost?.enabled && stationConfig?.coHost?.name
      ? `Co-Host: ${stationConfig.coHost.name} (${stationConfig.coHost.gender || "Female"}, ${stationConfig.coHost.style || "lively co-host"}).`
      : "";
  const callersEnabled = stationConfig?.callers?.enabled ?? true;
  const callerNames = stationConfig?.callers?.names?.length
    ? `Preferred caller names: ${stationConfig.callers.names.join(", ")}.`
    : "";
  const callersLine = callersEnabled
    ? `Callers: ${stationConfig?.callers?.count ?? 3} callers with distinct viewpoints. ${callerNames}`
    : "Callers: None — keep the show strictly between studio host(s).";

  const prompt = `You are a scriptwriter for "${stationName}" (format: ${stationConfig?.stationType || "Talk Radio"}).
Write a ~${durationMinutes}-minute (~${targetWords} words) radio script about "${topic}" with tone/mood "${stationConfig?.tone || mood}" and humor level "${stationConfig?.humorLevel || "subtle"}".
Language: ${stationConfig?.language || "Match the topic prompt language"}.
${stationConfig?.jingleIntro ? `Opening Jingle Idea: ${stationConfig.jingleIntro}` : ""}
Main Host/DJ: ${djName} (${stationConfig?.dj?.gender || "Male"}, ${djStyle}).
${coHostLine}
${callersLine}
Formatting rules:
- Organize the show into 2-3 segments and place \`[NEWS_BREAK]\` on its own line between segments where music interludes play.
- Every spoken line MUST start with \`${djName}:\`${coHostLine ? `, \`${stationConfig?.coHost?.name}:\`` : ""}${callersEnabled ? ", or `CallerName:`" : ""}.
- Every caller line MUST start with \`[Male]\` or \`[Female]\` and an emotion tag like \`[excitedly]\` or \`[skeptically]\`.
- Ground claims strictly in the research below. Do NOT fabricate facts.

RESEARCH:
${researchText.slice(0, 18000)}`;

  const resp = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
  });
  return resp.text?.trim() || "";
}

async function generateMetadataFromScript(
  ai: GoogleGenAI,
  scriptText: string,
  topic: string,
  existingNotes: any,
): Promise<{ show_title: string; two_sentence_summary: string }> {
  if (
    existingNotes &&
    typeof existingNotes.show_title === "string" &&
    existingNotes.show_title.trim() &&
    existingNotes.show_title !== "AI Talk Radio Broadcast" &&
    typeof existingNotes.two_sentence_summary === "string" &&
    existingNotes.two_sentence_summary.trim()
  ) {
    return {
      show_title: existingNotes.show_title.trim(),
      two_sentence_summary: existingNotes.two_sentence_summary.trim(),
    };
  }

  try {
    const resp = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: `Given this radio show script about "${topic}", return ONLY a JSON object with keys "show_title" (catchy episode title, max 6 words) and "two_sentence_summary" (concise two-sentence summary of the discussion):\n\n${scriptText.slice(0, 8000)}`,
      config: {
        responseMimeType: "application/json",
      },
    });
    const parsed = JSON.parse(resp.text || "{}");
    if (typeof parsed.show_title === "string" && typeof parsed.two_sentence_summary === "string") {
      return {
        show_title: parsed.show_title.trim(),
        two_sentence_summary: parsed.two_sentence_summary.trim(),
      };
    }
  } catch {
    // fallback below
  }

  return {
    show_title: existingNotes?.show_title || `AI Radio: ${topic.slice(0, 36)}`,
    two_sentence_summary:
      existingNotes?.two_sentence_summary ||
      `Host Paul and international callers unpack key developments and contrasting viewpoints around ${topic}.`,
  };
}

async function generateCoverPngBase64(
  ai: GoogleGenAI,
  apiKey: string,
  title: string,
  customPrompt?: string,
  signal?: AbortSignal,
): Promise<{ base64: string; mimeType: string } | null> {
  const style = COVER_STYLES[Math.floor(Math.random() * COVER_STYLES.length)];
  const prompt =
    (customPrompt && customPrompt.trim()) ||
    `A professional podcast cover image for a show titled '${title}' on the 'AI Talk Radio' station. The design features the text '${title}' in a bold, stylish font${style} Image must be a 1:1 aspect ratio.`;

  // 1. Try Interactions API image models
  for (const modelName of ["gemini-3.1-flash-image", "gemini-2.5-flash-image"]) {
    if (signal?.aborted) return null;
    try {
      const res = await fetch(`${API_BASE_URL}/interactions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
          "Api-Revision": "2026-05-20",
        },
        body: JSON.stringify({
          model: modelName,
          input: [{ type: "text", text: prompt }],
          response_format: { type: "image" },
          store: false,
        }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(25000)])
          : AbortSignal.timeout(25000),
      });
      if (res.ok) {
        const data: any = await res.json();
        for (const step of Array.isArray(data?.steps) ? data.steps : []) {
          for (const item of Array.isArray(step?.content) ? step.content : []) {
            if (
              (item?.type === "image" || String(item?.mime_type || "").startsWith("image/")) &&
              typeof item?.data === "string"
            ) {
              return {
                base64: item.data,
                mimeType: typeof item.mime_type === "string" ? item.mime_type : "image/png",
              };
            }
          }
        }
      }
    } catch {
      // try next model
    }
  }

  // 2. Fallback to generateContent with gemini-2.5-flash-image
  try {
    const resp = await ai.models.generateContent({
      model: "gemini-2.5-flash-image",
      contents: prompt,
      config: {
        responseModalities: ["IMAGE"],
      },
    });
    for (const part of resp.candidates?.[0]?.content?.parts || []) {
      if (part.inlineData?.data) {
        return {
          base64: part.inlineData.data,
          mimeType: part.inlineData.mimeType || "image/png",
        };
      }
    }
  } catch {
    // fallback to default SVG cover on client/server
  }

  return null;
}

function formatMmSs(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export async function synthesizeRadioShowFromSandbox(opts: {
  extractedFiles: Record<string, Buffer>;
  topic: string;
  duration: string | number;
  mood: string;
  apiKey: string;
  onProgress: (message: string) => void;
  signal?: AbortSignal;
  stationConfig?: StationSynthesisConfig;
}): Promise<any> {
  const { extractedFiles, topic, mood, apiKey, onProgress, signal, stationConfig } = opts;
  const durationNum = Math.max(1, Math.min(15, Number.parseInt(String(opts.duration || "3"), 10) || 3));
  const ai = new GoogleGenAI({ apiKey });

  let scriptText = "";
  let researchText = "";
  let existingShowNotes: any = null;
  let coverPlanPrompt: string | undefined;
  let musicMood = mood || "tech";

  for (const [filePath, buf] of Object.entries(extractedFiles)) {
    const norm = filePath.replace(/^\.\//, "");
    if (norm.endsWith("radio_script.txt") || norm.endsWith("data/script.md") || norm === "script.md") {
      scriptText = buf.toString("utf8");
    } else if (norm.includes("data/research/") && norm.endsWith(".md")) {
      researchText += `\n\n${buf.toString("utf8")}`;
    } else if (norm.endsWith("show_notes.json")) {
      try {
        existingShowNotes = JSON.parse(buf.toString("utf8"));
      } catch {
        // ignore invalid json
      }
    } else if (norm.endsWith("cover_plan.json")) {
      try {
        const plan = JSON.parse(buf.toString("utf8"));
        if (typeof plan?.prompt === "string") coverPlanPrompt = plan.prompt;
      } catch {
        // ignore
      }
    } else if (norm.endsWith("music_plan.json")) {
      try {
        const plan = JSON.parse(buf.toString("utf8"));
        if (typeof plan?.mood === "string") musicMood = plan.mood;
      } catch {
        // ignore
      }
    } else if (norm.endsWith("script_request.json") && !researchText) {
      try {
        const reqPlan = JSON.parse(buf.toString("utf8"));
        if (typeof reqPlan?.research === "string") researchText = reqPlan.research;
      } catch {
        // ignore
      }
    }
  }

  let turns = parseRadioScriptTurns(scriptText, stationConfig);
  if (turns.length < 2) {
    onProgress("Writing radio broadcast script from research...");
    scriptText = await generateScriptIfMissing(
      ai,
      researchText || `Topic: ${topic}`,
      topic,
      Math.min(durationNum, 5),
      mood,
      stationConfig,
    );
    turns = parseRadioScriptTurns(scriptText, stationConfig);
  }

  if (turns.length === 0) {
    throw new Error("Could not produce a valid speaker script from the research.");
  }

  const audioMix = stationConfig?.audioMix;
  const ambientStyle = audioMix?.ambientStyle || (
    musicMood.toLowerCase().includes("debate")
      ? "debate"
      : musicMood.toLowerCase().includes("chill")
        ? "chill"
        : "tech"
  );
  const ambientVol = typeof audioMix?.ambientVolume === "number" ? Math.max(0, Math.min(0.6, audioMix.ambientVolume)) : 0.20;
  const interludeStyle = audioMix?.interludeStyle || "romanian_vintage";
  const interludeDurationSec = Math.max(3, Math.min(30, Number(audioMix?.interludeDurationSec || 8)));
  const callerPhoneFilter = audioMix?.callerPhoneFilter ?? true;
  const callerAmbience = audioMix?.callerAmbience || "street";
  const callerAmbienceVolume = typeof audioMix?.callerAmbienceVolume === "number" ? Math.max(0, Math.min(0.85, audioMix.callerAmbienceVolume)) : 0.42;

  const newsBreakIndices = interludeStyle === "none" ? new Set<number>() : detectNewsBreakIndices(turns);
  const ambientPrompt = AMBIENT_HOST_PROMPTS[ambientStyle] || AMBIENT_HOST_PROMPTS.tech;
  const interludePrompt =
    interludeStyle === "romanian_vintage"
      ? ROMANIAN_VINTAGE_PROMPTS[Math.floor(Math.random() * ROMANIAN_VINTAGE_PROMPTS.length)]
      : INTERLUDE_PROMPTS[interludeStyle] || INTERLUDE_PROMPTS.romanian_vintage;

  onProgress(`Generating speech for ${turns.length} speaker turns & music layers...`);

  // Synthesize TTS turns (4 workers) + Lyria ambient bed + Lyria interlude music + metadata concurrently
  const pcmByTurn = new Array<Buffer | null>(turns.length).fill(null);
  let nextIdx = 0;
  const workerCount = Math.min(4, turns.length);

  const ambientRawPromise =
    ambientStyle === "none" ? Promise.resolve(null) : tryGenerateLyriaClip(ai, apiKey, ambientPrompt, signal);
  const interludeRawPromise =
    interludeStyle === "none" ? Promise.resolve(null) : tryGenerateLyriaClip(ai, apiKey, interludePrompt, signal);
  const metaPromise = generateMetadataFromScript(ai, scriptText, topic, existingShowNotes);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < turns.length) {
        const current = nextIdx++;
        pcmByTurn[current] = await synthesizeTurnPcm(ai, apiKey, turns[current], signal);
      }
    }),
  );

  onProgress("Mixing studio ambient bed, caller ambiance, and music interludes...");

  const [ambientRaw, interludeRaw, meta] = await Promise.all([
    ambientRawPromise,
    interludeRawPromise,
    metaPromise,
  ]);

  const decodedAmbient = ambientRaw ? await decodeAudioToPcm16Mono24k(ambientRaw) : null;
  const ambientBedPcm =
    ambientStyle === "none"
      ? Buffer.alloc(SAMPLE_RATE * 2, 0)
      : decodedAmbient
        ? normalizePcm16ToRms(decodedAmbient, 0.14)
        : synthesizeAmbientBedPcm16(30, ambientStyle);

  const decodedInterlude = interludeRaw ? await decodeAudioToPcm16Mono24k(interludeRaw) : null;
  const interludePcm =
    interludeStyle === "none"
      ? Buffer.alloc(0)
      : decodedInterlude
        ? normalizePcm16ToRms(decodedInterlude, 0.18)
        : synthesizeRetroRomanianInterludePcm16(24);

  const callerAmbiencePcm =
    callerAmbience === "none" ? Buffer.alloc(0) : synthesizeStreetNoisePcm16(30);

  // Assemble broadcast timeline with exact per-turn timecodes
  const interTurnPauseSamples = Math.floor(SAMPLE_RATE * 0.32);
  const interludeGapSamples = Math.floor(SAMPLE_RATE * 0.35);
  const interludeSamples = Math.floor(SAMPLE_RATE * interludeDurationSec);
  const introLeadSamples = Math.floor(SAMPLE_RATE * 0.8);
  const outroTailSamples = Math.floor(SAMPLE_RATE * 2.5);

  const chunks: Buffer[] = [];
  let elapsedSamples = 0;
  let hostAmbientOffset = 0;
  let interludeIndex = 0;
  const timecodedTranscript: Array<{ timecode: string; speaker: string; text: string }> = [];

  const isRomanianShow =
    String(stationConfig?.language || "").toLowerCase().startsWith("ro") ||
    detectTextLanguage(scriptText) === "ro-RO";
  const interludeLabelMap: Record<string, { speaker: string; text: string }> = {
    romanian_vintage: {
      speaker: "Muzică Ușoară Românească",
      text: "♪ Intermezzo muzical — muzică ușoară românească veche ♪",
    },
    retro_80s: {
      speaker: isRomanianShow ? "Retro Hit '80s" : "80s Retro Hits",
      text: "♪ Intermezzo muzical — Retro Synth '80s ♪",
    },
    party_dance: {
      speaker: "Club & Party Mix",
      text: "♪ Party Mix Drop ♪",
    },
    jazz_lounge: {
      speaker: "Jazz Lounge",
      text: "♪ Smooth Jazz Interlude ♪",
    },
  };
  const interludeLabels = interludeLabelMap[interludeStyle] || interludeLabelMap.romanian_vintage;

  // Intro ambient lead-in for moderator
  if (ambientStyle !== "none") {
    const introSlice = sliceLoopPcm16(ambientBedPcm, introLeadSamples, hostAmbientOffset, Math.floor(SAMPLE_RATE * 0.5), 0);
    const scaledIntro = mixPcm16Buffers(Buffer.alloc(introLeadSamples * 2, 0), introSlice, Math.min(0.4, ambientVol + 0.04));
    chunks.push(scaledIntro);
    elapsedSamples += introLeadSamples;
    hostAmbientOffset += introLeadSamples;
  }

  let hasAnySpeech = false;

  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i];
    const rawPcm = pcmByTurn[i];

    // Insert music break between segments
    if (newsBreakIndices.has(i) && interludePcm.length > 0) {
      const gapBuf = Buffer.alloc(interludeGapSamples * 2, 0);
      chunks.push(gapBuf);
      elapsedSamples += interludeGapSamples;

      timecodedTranscript.push({
        timecode: formatMmSs(elapsedSamples / SAMPLE_RATE),
        speaker: interludeLabels.speaker,
        text: interludeLabels.text,
      });

      const songOffset = interludeIndex * Math.floor(SAMPLE_RATE * (interludeDurationSec + 1));
      const songSlice = sliceLoopPcm16(
        interludePcm,
        interludeSamples,
        songOffset,
        Math.floor(SAMPLE_RATE * 0.9),
        Math.floor(SAMPLE_RATE * 1.3),
      );
      const scaledSong = mixPcm16Buffers(Buffer.alloc(interludeSamples * 2, 0), songSlice, 0.85);
      chunks.push(scaledSong);
      elapsedSamples += interludeSamples;
      interludeIndex++;

      chunks.push(Buffer.alloc(interludeGapSamples * 2, 0));
      elapsedSamples += interludeGapSamples;
    }

    timecodedTranscript.push({
      timecode: formatMmSs(elapsedSamples / SAMPLE_RATE),
      speaker: turn.speaker,
      text: turn.cleanText,
    });

    if (rawPcm && rawPcm.length > 0) {
      hasAnySpeech = true;
      const turnSamples = Math.floor(rawPcm.length / 2);
      let processedTurnPcm: Buffer;

      if (turn.isCaller) {
        let callerAudio = rawPcm;
        if (callerAmbience !== "none" && callerAmbiencePcm.length > 0 && callerAmbienceVolume > 0) {
          const ambSlice = sliceLoopPcm16(
            callerAmbiencePcm,
            turnSamples,
            i * 113000,
            Math.floor(SAMPLE_RATE * 0.12),
            Math.floor(SAMPLE_RATE * 0.18),
          );
          const effectiveVol = callerAmbience === "cafe" ? callerAmbienceVolume * 0.65 : callerAmbienceVolume;
          callerAudio = mixPcm16Buffers(rawPcm, ambSlice, effectiveVol);
        }
        processedTurnPcm = callerPhoneFilter ? applyTelephoneFilterPcm16(callerAudio, turn.boost) : callerAudio;
      } else if (ambientStyle !== "none" && ambientVol > 0) {
        // Moderator/host: soft ambient music playing on the background during intervention
        const ambientSlice = sliceLoopPcm16(
          ambientBedPcm,
          turnSamples,
          hostAmbientOffset,
          Math.floor(SAMPLE_RATE * 0.25),
          Math.floor(SAMPLE_RATE * 0.35),
        );
        processedTurnPcm = mixPcm16Buffers(rawPcm, ambientSlice, ambientVol);
        hostAmbientOffset += turnSamples;
      } else {
        processedTurnPcm = rawPcm;
      }

      chunks.push(processedTurnPcm);
      elapsedSamples += Math.floor(processedTurnPcm.length / 2);

      if (i < turns.length - 1) {
        if (!turn.isCaller && ambientStyle !== "none" && ambientVol > 0) {
          const pauseAmbient = sliceLoopPcm16(
            ambientBedPcm,
            interTurnPauseSamples,
            hostAmbientOffset,
            0,
            interTurnPauseSamples,
          );
          chunks.push(mixPcm16Buffers(Buffer.alloc(interTurnPauseSamples * 2, 0), pauseAmbient, Math.max(0.05, ambientVol * 0.8)));
          hostAmbientOffset += interTurnPauseSamples;
        } else {
          chunks.push(Buffer.alloc(interTurnPauseSamples * 2, 0));
        }
        elapsedSamples += interTurnPauseSamples;
      }
    } else {
      // Fallback 2s pause if an individual TTS turn failed
      const fallbackSamples = SAMPLE_RATE * 2;
      chunks.push(Buffer.alloc(fallbackSamples * 2, 0));
      elapsedSamples += fallbackSamples;
    }
  }

  // Ambient outro tail
  if (ambientStyle !== "none" && ambientVol > 0) {
    const outroSlice = sliceLoopPcm16(
      ambientBedPcm,
      outroTailSamples,
      hostAmbientOffset,
      0,
      Math.floor(SAMPLE_RATE * 1.8),
    );
    chunks.push(mixPcm16Buffers(Buffer.alloc(outroTailSamples * 2, 0), outroSlice, Math.min(0.4, ambientVol + 0.04)));
    elapsedSamples += outroTailSamples;
  }

  if (!hasAnySpeech) {
    throw new Error("Speech synthesis produced no audio segments.");
  }

  const masterPcm = Buffer.concat(chunks);
  const masterWav = buildWavBuffer(masterPcm, SAMPLE_RATE);
  const mp3Encoded = await tryEncodeWavToMp3(masterWav);

  const audioDataUri = mp3Encoded
    ? `data:${mp3Encoded.mimeType};base64,${mp3Encoded.buffer.toString("base64")}`
    : `data:audio/wav;base64,${masterWav.toString("base64")}`;

  onProgress("Generating cover image...");
  const coverImg = await generateCoverPngBase64(
    ai,
    apiKey,
    meta.show_title,
    coverPlanPrompt,
    signal,
  );

  const totalSeconds = Math.max(1, Math.round(elapsedSamples / SAMPLE_RATE));
  const todayStr = new Date().toISOString().split("T")[0];

  const showNotes: Record<string, unknown> = {
    show_title: meta.show_title,
    show_duration: formatMmSs(totalSeconds),
    two_sentence_summary: meta.two_sentence_summary,
    date_of_generation: existingShowNotes?.date_of_generation || todayStr,
    timecoded_transcript: timecodedTranscript,
    audioUrl: audioDataUri,
    isBase64Encoded: true,
    audioMixVersion: AUDIO_MIX_VERSION,
  };

  if (coverImg) {
    showNotes.coverImage = `data:${coverImg.mimeType};base64,${coverImg.base64}`;
  }

  return showNotes;
}

function parseMmSsToSeconds(timecode: string): number {
  const parts = String(timecode || "0:00").split(":").map(Number);
  const mins = Number.isFinite(parts[0]) ? parts[0] : 0;
  const secs = Number.isFinite(parts[1]) ? parts[1] : 0;
  return mins * 60 + secs;
}

const DEFAULT_REMIX_DIR = path.join(os.tmpdir(), "ai_radio_default_remix_v3");
let defaultRemixPromise: Promise<{ mp3Path: string; showNotes: any } | null> | null = null;

interface AudioBeds {
  ambientBedPcm: Buffer;
  romanianInterludePcm: Buffer;
  streetFiltered: Buffer;
}

const remixBedsCache = new Map<string, Promise<AudioBeds>>();

async function buildRemixAudioBeds(moodKey: "chill" | "tech" | "debate", apiKey: string): Promise<AudioBeds> {
  let ambientBedPcm: Buffer | null = null;
  let romanianInterludePcm: Buffer | null = null;

  if (apiKey) {
    try {
      const ai = new GoogleGenAI({ apiKey });
      const ambientPrompt = AMBIENT_HOST_PROMPTS[moodKey] || AMBIENT_HOST_PROMPTS.tech;
      const [ambRaw, romRaw] = await Promise.all([
        tryGenerateLyriaClip(ai, apiKey, ambientPrompt, AbortSignal.timeout(12000)),
        tryGenerateLyriaClip(ai, apiKey, ROMANIAN_VINTAGE_PROMPTS[0], AbortSignal.timeout(12000)),
      ]);
      const [ambDec, romDec] = await Promise.all([
        ambRaw ? decodeAudioToPcm16Mono24k(ambRaw) : Promise.resolve(null),
        romRaw ? decodeAudioToPcm16Mono24k(romRaw) : Promise.resolve(null),
      ]);
      if (ambDec) ambientBedPcm = normalizePcm16ToRms(ambDec, 0.14);
      if (romDec) romanianInterludePcm = normalizePcm16ToRms(romDec, 0.18);
    } catch {
      // Fallback to procedural beds below
    }
  }

  if (!ambientBedPcm) {
    ambientBedPcm = synthesizeAmbientBedPcm16(30, moodKey);
  }
  if (!romanianInterludePcm) {
    romanianInterludePcm = synthesizeRetroRomanianInterludePcm16(24);
  }

  const streetBase = synthesizeStreetNoisePcm16(30);
  const streetFiltered = normalizePcm16ToRms(applyTelephoneFilterPcm16(streetBase, false), 0.095);

  return {
    ambientBedPcm,
    romanianInterludePcm,
    streetFiltered,
  };
}

function getRemixAudioBeds(mood = "tech", apiKey = ""): Promise<AudioBeds> {
  const m = mood.toLowerCase();
  const moodKey: "chill" | "tech" | "debate" = m.includes("debate")
    ? "debate"
    : m.includes("chill")
      ? "chill"
      : "tech";
  const cacheKey = `${moodKey}:${apiKey ? "api" : "proc"}`;
  let promise = remixBedsCache.get(cacheKey);
  if (!promise) {
    promise = buildRemixAudioBeds(moodKey, apiKey).catch((err) => {
      remixBedsCache.delete(cacheKey);
      throw err;
    });
    remixBedsCache.set(cacheKey, promise);
  }
  return promise;
}

export interface RemixTranscriptInputLine {
  start?: number;
  end?: number;
  timecode?: string;
  speaker: string;
  text: string;
}

export async function remixExistingShow(opts: {
  audioBuffer: Buffer;
  transcript: RemixTranscriptInputLine[];
  host?: string;
  mood?: string;
  apiKey?: string;
}): Promise<{
  audioUrl: string;
  duration: number;
  transcript: Array<{ start: number; end: number; speaker: string; text: string }>;
  audioMixVersion: number;
}> {
  const { audioBuffer, transcript, host, mood = "tech", apiKey = "" } = opts;
  if (!Array.isArray(transcript) || transcript.length === 0) {
    throw new Error("Transcript is empty.");
  }

  const sourcePcm = await decodeAudioToPcm16Mono24k(audioBuffer);
  if (!sourcePcm || sourcePcm.length < SAMPLE_RATE * 2) {
    throw new Error("Could not decode source show audio.");
  }
  const totalSourceSamples = Math.floor(sourcePcm.length / 2);
  const totalSourceSec = totalSourceSamples / SAMPLE_RATE;

  const rawWithBounds = transcript.map((entry, idx) => {
    const startSec =
      typeof entry.start === "number" && Number.isFinite(entry.start)
        ? Math.max(0, entry.start)
        : parseMmSsToSeconds(entry.timecode || "0:00");
    const nextEntry = transcript[idx + 1];
    const endSec = nextEntry
      ? typeof nextEntry.start === "number" && Number.isFinite(nextEntry.start)
        ? Math.max(startSec, nextEntry.start)
        : Math.max(startSec, parseMmSsToSeconds(nextEntry.timecode || "0:00"))
      : totalSourceSec;
    return {
      speaker: String(entry.speaker || host || "Moderator").trim(),
      text: String(entry.text || "").trim(),
      startSec,
      endSec,
    };
  });

  // Remove any previously inserted interlude entries so manual re-remixes don't duplicate them
  const speechSegments = rawWithBounds.filter(
    (seg) => !seg.speaker.toLowerCase().includes("muzică ușoară"),
  );
  if (speechSegments.length === 0) {
    throw new Error("No speech segments found in transcript.");
  }

  const primaryHost =
    host && !host.toLowerCase().includes("muzică ușoară") ? host : speechSegments[0].speaker;

  const parsedTurns: ParsedTurn[] = speechSegments.map((seg, idx) => ({
    index: idx,
    speaker: seg.speaker,
    ttsText: seg.text,
    cleanText: seg.text,
    voice: "Orus",
    gender: inferSpeakerGender(seg.speaker, null),
    accent: "Romanian",
    boost: false,
    isCaller: !isHostSpeaker(seg.speaker, primaryHost),
  }));

  const newsBreakIndices = detectNewsBreakIndices(parsedTurns);
  const { ambientBedPcm, romanianInterludePcm, streetFiltered } = await getRemixAudioBeds(mood, apiKey);

  const interludeGapSamples = Math.floor(SAMPLE_RATE * 0.3);
  const interludeSamples = Math.floor(SAMPLE_RATE * 8.0);

  const chunks: Buffer[] = [];
  const updatedTranscript: Array<{ start: number; end: number; speaker: string; text: string }> = [];
  let elapsedSamples = 0;
  let hostAmbientOffset = 0;
  let interludeIndex = 0;

  for (let i = 0; i < speechSegments.length; i++) {
    const seg = speechSegments[i];
    const turn = parsedTurns[i];

    const startSample = Math.max(0, Math.min(totalSourceSamples, Math.round(seg.startSec * SAMPLE_RATE)));
    const endSample = Math.max(startSample, Math.min(totalSourceSamples, Math.round(seg.endSec * SAMPLE_RATE)));
    const segSamples = endSample - startSample;

    if (newsBreakIndices.has(i)) {
      chunks.push(Buffer.alloc(interludeGapSamples * 2, 0));
      elapsedSamples += interludeGapSamples;

      const songStartSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;
      const songSlice = sliceLoopPcm16(
        romanianInterludePcm,
        interludeSamples,
        interludeIndex * Math.floor(SAMPLE_RATE * 9),
        Math.floor(SAMPLE_RATE * 0.9),
        Math.floor(SAMPLE_RATE * 1.3),
      );
      chunks.push(mixPcm16Buffers(Buffer.alloc(interludeSamples * 2, 0), songSlice, 0.88));
      elapsedSamples += interludeSamples;
      const songEndSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;

      updatedTranscript.push({
        start: songStartSec,
        end: songEndSec,
        speaker: "Muzică Ușoară Românească",
        text: "♪ Intermezzo muzical — muzică ușoară românească veche ♪",
      });
      interludeIndex++;

      chunks.push(Buffer.alloc(interludeGapSamples * 2, 0));
      elapsedSamples += interludeGapSamples;
    }

    const lineStartSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;

    if (segSamples > 0) {
      const segPcm = sourcePcm.subarray(startSample * 2, endSample * 2);
      if (!turn.isCaller) {
        const ambSlice = sliceLoopPcm16(
          ambientBedPcm,
          segSamples,
          hostAmbientOffset,
          Math.floor(SAMPLE_RATE * 0.25),
          Math.floor(SAMPLE_RATE * 0.35),
        );
        chunks.push(mixPcm16Buffers(segPcm, ambSlice, 0.21));
        hostAmbientOffset += segSamples;
      } else {
        const streetSlice = sliceLoopPcm16(
          streetFiltered,
          segSamples,
          i * 113000,
          Math.floor(SAMPLE_RATE * 0.15),
          Math.floor(SAMPLE_RATE * 0.2),
        );
        chunks.push(mixPcm16Buffers(segPcm, streetSlice, 0.48));
      }
      elapsedSamples += segSamples;
    }

    const lineEndSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;
    updatedTranscript.push({
      start: lineStartSec,
      end: Math.max(lineStartSec + 0.1, lineEndSec),
      speaker: seg.speaker,
      text: seg.text,
    });
  }

  if (chunks.length === 0) {
    throw new Error("Remixed audio produced no output.");
  }

  const masterWav = buildWavBuffer(Buffer.concat(chunks), SAMPLE_RATE);
  const mp3Encoded = await tryEncodeWavToMp3(masterWav);
  const audioUrl = mp3Encoded
    ? `data:${mp3Encoded.mimeType};base64,${mp3Encoded.buffer.toString("base64")}`
    : `data:audio/wav;base64,${masterWav.toString("base64")}`;
  const totalSeconds = Math.max(1, Math.round(elapsedSamples / SAMPLE_RATE));

  return {
    audioUrl,
    duration: totalSeconds,
    transcript: updatedTranscript,
    audioMixVersion: AUDIO_MIX_VERSION,
  };
}

export async function revoiceExistingShow(opts: {
  transcript: RemixTranscriptInputLine[];
  host?: string;
  mood?: string;
  apiKey: string;
}): Promise<{
  audioUrl: string;
  duration: number;
  transcript: Array<{ start: number; end: number; speaker: string; text: string }>;
  audioMixVersion: number;
}> {
  const { transcript, host, mood = "tech", apiKey } = opts;
  if (!apiKey) {
    throw new Error("Missing GEMINI_API_KEY for speech synthesis.");
  }
  if (!Array.isArray(transcript) || transcript.length === 0) {
    throw new Error("Transcript is empty.");
  }

  const speechLines = transcript.filter(
    (entry) =>
      entry &&
      typeof entry.speaker === "string" &&
      typeof entry.text === "string" &&
      entry.text.trim().length > 0 &&
      !entry.speaker.toLowerCase().includes("muzică ușoară"),
  );
  if (speechLines.length === 0) {
    throw new Error("No dialogue lines found in transcript.");
  }

  const primaryHost =
    host && !host.toLowerCase().includes("muzică ușoară") ? host : speechLines[0].speaker;

  const assignedVoices: Record<string, string> = {};
  const assignedGenders: Record<string, "Male" | "Female"> = {};
  let femaleIndex = 0;
  let maleIndex = 0;

  const parsedTurns: ParsedTurn[] = speechLines.map((line, index) => {
    const speaker = line.speaker.trim();
    const speakerKey = normalizeAsciiLetters(speaker).trim() || speaker.toLowerCase();
    const isCaller = !isHostSpeaker(speaker, primaryHost);
    const gender = assignedGenders[speakerKey] || inferSpeakerGender(speaker, null);
    assignedGenders[speakerKey] = gender;

    if (!assignedVoices[speakerKey]) {
      if (!isCaller) {
        assignedVoices[speakerKey] = gender === "Female" ? HOST_FEMALE_VOICE : HOST_MALE_VOICE;
      } else if (gender === "Female") {
        assignedVoices[speakerKey] = FEMALE_VOICES[femaleIndex % FEMALE_VOICES.length];
        femaleIndex++;
      } else {
        assignedVoices[speakerKey] = MALE_VOICES[maleIndex % MALE_VOICES.length];
        maleIndex++;
      }
    }

    const cleanText = line.text.replace(/\[[^\]]*\]/g, "").replace(/\s+/g, " ").trim() || line.text.trim();
    return {
      index,
      speaker,
      ttsText: cleanText,
      cleanText,
      voice: assignedVoices[speakerKey],
      gender,
      accent: detectTextLanguage(cleanText) === "ro-RO" ? "Romanian" : "American English",
      boost: false,
      isCaller,
    };
  });

  const ai = new GoogleGenAI({ apiKey });
  const newsBreakIndices = detectNewsBreakIndices(parsedTurns);
  const bedsPromise = getRemixAudioBeds(mood, apiKey);

  const pcmByTurn = new Array<Buffer | null>(parsedTurns.length).fill(null);
  let nextIdx = 0;
  const workerCount = Math.min(4, parsedTurns.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < parsedTurns.length) {
        const current = nextIdx++;
        pcmByTurn[current] = await synthesizeTurnPcm(ai, apiKey, parsedTurns[current]);
      }
    }),
  );

  const { ambientBedPcm, romanianInterludePcm } = await bedsPromise;
  const streetNoisePcm = synthesizeStreetNoisePcm16(30);

  const interTurnPauseSamples = Math.floor(SAMPLE_RATE * 0.32);
  const interludeGapSamples = Math.floor(SAMPLE_RATE * 0.35);
  const interludeSamples = Math.floor(SAMPLE_RATE * 8.0);
  const introLeadSamples = Math.floor(SAMPLE_RATE * 0.8);
  const outroTailSamples = Math.floor(SAMPLE_RATE * 2.5);

  const chunks: Buffer[] = [];
  const updatedTranscript: Array<{ start: number; end: number; speaker: string; text: string }> = [];
  let elapsedSamples = 0;
  let hostAmbientOffset = 0;
  let interludeIndex = 0;
  let hasAnySpeech = false;

  {
    const introSlice = sliceLoopPcm16(ambientBedPcm, introLeadSamples, hostAmbientOffset, Math.floor(SAMPLE_RATE * 0.5), 0);
    chunks.push(mixPcm16Buffers(Buffer.alloc(introLeadSamples * 2, 0), introSlice, 0.24));
    elapsedSamples += introLeadSamples;
    hostAmbientOffset += introLeadSamples;
  }

  for (let i = 0; i < parsedTurns.length; i++) {
    const turn = parsedTurns[i];
    const rawPcm = pcmByTurn[i];

    if (newsBreakIndices.has(i)) {
      chunks.push(Buffer.alloc(interludeGapSamples * 2, 0));
      elapsedSamples += interludeGapSamples;

      const songStartSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;
      const songSlice = sliceLoopPcm16(
        romanianInterludePcm,
        interludeSamples,
        interludeIndex * Math.floor(SAMPLE_RATE * 9),
        Math.floor(SAMPLE_RATE * 0.9),
        Math.floor(SAMPLE_RATE * 1.3),
      );
      chunks.push(mixPcm16Buffers(Buffer.alloc(interludeSamples * 2, 0), songSlice, 0.88));
      elapsedSamples += interludeSamples;
      const songEndSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;

      updatedTranscript.push({
        start: songStartSec,
        end: songEndSec,
        speaker: "Muzică Ușoară Românească",
        text: "♪ Intermezzo muzical — muzică ușoară românească veche ♪",
      });
      interludeIndex++;

      chunks.push(Buffer.alloc(interludeGapSamples * 2, 0));
      elapsedSamples += interludeGapSamples;
    }

    const lineStartSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;

    if (rawPcm && rawPcm.length > 0) {
      hasAnySpeech = true;
      const turnSamples = Math.floor(rawPcm.length / 2);
      let processedTurnPcm: Buffer;

      if (turn.isCaller) {
        const streetSlice = sliceLoopPcm16(
          streetNoisePcm,
          turnSamples,
          i * 113000,
          Math.floor(SAMPLE_RATE * 0.12),
          Math.floor(SAMPLE_RATE * 0.18),
        );
        const speechWithStreet = mixPcm16Buffers(rawPcm, streetSlice, 0.44);
        processedTurnPcm = applyTelephoneFilterPcm16(speechWithStreet, turn.boost);
      } else {
        const ambientSlice = sliceLoopPcm16(
          ambientBedPcm,
          turnSamples,
          hostAmbientOffset,
          Math.floor(SAMPLE_RATE * 0.25),
          Math.floor(SAMPLE_RATE * 0.35),
        );
        processedTurnPcm = mixPcm16Buffers(rawPcm, ambientSlice, 0.21);
        hostAmbientOffset += turnSamples;
      }

      chunks.push(processedTurnPcm);
      elapsedSamples += Math.floor(processedTurnPcm.length / 2);

      const lineEndSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;
      updatedTranscript.push({
        start: lineStartSec,
        end: Math.max(lineStartSec + 0.1, lineEndSec),
        speaker: turn.speaker,
        text: turn.cleanText,
      });

      if (i < parsedTurns.length - 1) {
        if (!turn.isCaller) {
          const pauseAmbient = sliceLoopPcm16(
            ambientBedPcm,
            interTurnPauseSamples,
            hostAmbientOffset,
            0,
            interTurnPauseSamples,
          );
          chunks.push(mixPcm16Buffers(Buffer.alloc(interTurnPauseSamples * 2, 0), pauseAmbient, 0.16));
          hostAmbientOffset += interTurnPauseSamples;
        } else {
          chunks.push(Buffer.alloc(interTurnPauseSamples * 2, 0));
        }
        elapsedSamples += interTurnPauseSamples;
      }
    } else {
      const fallbackSamples = SAMPLE_RATE * 2;
      chunks.push(Buffer.alloc(fallbackSamples * 2, 0));
      elapsedSamples += fallbackSamples;
      const lineEndSec = Math.round((elapsedSamples / SAMPLE_RATE) * 100) / 100;
      updatedTranscript.push({
        start: lineStartSec,
        end: lineEndSec,
        speaker: turn.speaker,
        text: turn.cleanText,
      });
    }
  }

  {
    const outroSlice = sliceLoopPcm16(
      ambientBedPcm,
      outroTailSamples,
      hostAmbientOffset,
      0,
      Math.floor(SAMPLE_RATE * 1.8),
    );
    chunks.push(mixPcm16Buffers(Buffer.alloc(outroTailSamples * 2, 0), outroSlice, 0.24));
    elapsedSamples += outroTailSamples;
  }

  if (!hasAnySpeech) {
    throw new Error("Speech synthesis produced no audio segments.");
  }

  const masterWav = buildWavBuffer(Buffer.concat(chunks), SAMPLE_RATE);
  const mp3Encoded = await tryEncodeWavToMp3(masterWav);
  const audioUrl = mp3Encoded
    ? `data:${mp3Encoded.mimeType};base64,${mp3Encoded.buffer.toString("base64")}`
    : `data:audio/wav;base64,${masterWav.toString("base64")}`;
  const totalSeconds = Math.max(1, Math.round(elapsedSamples / SAMPLE_RATE));

  return {
    audioUrl,
    duration: totalSeconds,
    transcript: updatedTranscript,
    audioMixVersion: AUDIO_MIX_VERSION,
  };
}

async function buildRemixedDefaultShow(): Promise<{ mp3Path: string; showNotes: any } | null> {
  const cachedMp3Path = path.join(DEFAULT_REMIX_DIR, "ai_radio.mp3");
  const cachedNotesPath = path.join(DEFAULT_REMIX_DIR, "show_notes.json");

  try {
    if (fs.existsSync(cachedMp3Path) && fs.existsSync(cachedNotesPath)) {
      const st = fs.statSync(cachedMp3Path);
      if (st.size > 10000) {
        const cachedNotes = JSON.parse(fs.readFileSync(cachedNotesPath, "utf-8"));
        return { mp3Path: cachedMp3Path, showNotes: cachedNotes };
      }
    }
  } catch {
    // Rebuild cache if corrupted
  }

  const defaultNotesPath = path.join(process.cwd(), "public", "shows", "default", "show_notes.json");
  if (!fs.existsSync(defaultNotesPath)) return null;

  try {
    const rawNotes = JSON.parse(fs.readFileSync(defaultNotesPath, "utf-8"));
    const transcript: Array<{ timecode: string; speaker: string; text: string }> = Array.isArray(
      rawNotes?.timecoded_transcript,
    )
      ? rawNotes.timecoded_transcript
      : [];
    if (transcript.length === 0) return null;

    const audioRes = await fetch("https://www.gstatic.com/aistudio/starter-apps/assets/ai_radio/ai_radio.mp3", {
      signal: AbortSignal.timeout(20000),
    });
    if (!audioRes.ok) return null;

    const sourceMp3Buf = Buffer.from(await audioRes.arrayBuffer());
    const sourcePcm = await decodeAudioToPcm16Mono24k(sourceMp3Buf);
    if (!sourcePcm || sourcePcm.length < SAMPLE_RATE * 20) return null;

    const totalSourceSamples = Math.floor(sourcePcm.length / 2);
    const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || "").trim();
    const { ambientBedPcm, romanianInterludePcm, streetFiltered } = await getRemixAudioBeds("tech", apiKey);

    const parsedTurns: ParsedTurn[] = transcript.map((entry, idx) => ({
      index: idx,
      speaker: entry.speaker,
      ttsText: entry.text,
      cleanText: entry.text,
      voice: "Orus",
      gender: inferSpeakerGender(entry.speaker, null),
      accent: "English",
      boost: false,
      isCaller: !isHostSpeaker(entry.speaker),
    }));
    const newsBreakIndices = detectNewsBreakIndices(parsedTurns);

    const interludeGapSamples = Math.floor(SAMPLE_RATE * 0.3);
    const interludeSamples = Math.floor(SAMPLE_RATE * 8.0);

    const chunks: Buffer[] = [];
    const updatedTranscript: Array<{ timecode: string; speaker: string; text: string }> = [];
    let elapsedSamples = 0;
    let hostAmbientOffset = 0;
    let interludeIndex = 0;

    for (let i = 0; i < transcript.length; i++) {
      const entry = transcript[i];
      const startSec = parseMmSsToSeconds(entry.timecode);
      const nextSec =
        i + 1 < transcript.length
          ? parseMmSsToSeconds(transcript[i + 1].timecode)
          : totalSourceSamples / SAMPLE_RATE;

      const startSample = Math.max(0, Math.min(totalSourceSamples, Math.round(startSec * SAMPLE_RATE)));
      const endSample = Math.max(startSample, Math.min(totalSourceSamples, Math.round(nextSec * SAMPLE_RATE)));
      const segSamples = endSample - startSample;
      if (segSamples <= 0) continue;

      if (newsBreakIndices.has(i)) {
        chunks.push(Buffer.alloc(interludeGapSamples * 2, 0));
        elapsedSamples += interludeGapSamples;

        updatedTranscript.push({
          timecode: formatMmSs(elapsedSamples / SAMPLE_RATE),
          speaker: "Muzică Ușoară Românească",
          text: "♪ Intermezzo muzical — muzică ușoară românească veche ♪",
        });

        const songSlice = sliceLoopPcm16(
          romanianInterludePcm,
          interludeSamples,
          interludeIndex * Math.floor(SAMPLE_RATE * 9),
          Math.floor(SAMPLE_RATE * 0.9),
          Math.floor(SAMPLE_RATE * 1.3),
        );
        chunks.push(mixPcm16Buffers(Buffer.alloc(interludeSamples * 2, 0), songSlice, 0.85));
        elapsedSamples += interludeSamples;
        interludeIndex++;

        chunks.push(Buffer.alloc(interludeGapSamples * 2, 0));
        elapsedSamples += interludeGapSamples;
      }

      updatedTranscript.push({
        timecode: formatMmSs(elapsedSamples / SAMPLE_RATE),
        speaker: entry.speaker,
        text: entry.text,
      });

      const segPcm = sourcePcm.subarray(startSample * 2, endSample * 2);
      if (isHostSpeaker(entry.speaker)) {
        const ambSlice = sliceLoopPcm16(
          ambientBedPcm,
          segSamples,
          hostAmbientOffset,
          Math.floor(SAMPLE_RATE * 0.25),
          Math.floor(SAMPLE_RATE * 0.35),
        );
        chunks.push(mixPcm16Buffers(segPcm, ambSlice, 0.19));
        hostAmbientOffset += segSamples;
      } else {
        const streetSlice = sliceLoopPcm16(
          streetFiltered,
          segSamples,
          i * 113000,
          Math.floor(SAMPLE_RATE * 0.15),
          Math.floor(SAMPLE_RATE * 0.2),
        );
        chunks.push(mixPcm16Buffers(segPcm, streetSlice, 0.44));
      }
      elapsedSamples += segSamples;
    }

    const masterWav = buildWavBuffer(Buffer.concat(chunks), SAMPLE_RATE);
    const mp3Encoded = await tryEncodeWavToMp3(masterWav);
    if (!mp3Encoded) return null;

    const totalSeconds = Math.max(1, Math.round(elapsedSamples / SAMPLE_RATE));
    const remixedNotes = {
      ...rawNotes,
      show_duration: formatMmSs(totalSeconds),
      timecoded_transcript: updatedTranscript,
      audioUrl: "/api/shows/default/audio",
      coverImage: "https://www.gstatic.com/aistudio/starter-apps/assets/ai_radio/cover.jpg",
      notesUrl: "/shows/default/show_notes.json",
    };

    fs.mkdirSync(DEFAULT_REMIX_DIR, { recursive: true });
    fs.writeFileSync(cachedMp3Path, mp3Encoded.buffer);
    fs.writeFileSync(cachedNotesPath, JSON.stringify(remixedNotes, null, 2), "utf-8");

    console.log(`[default-remix] Remixed default show ready (${formatMmSs(totalSeconds)}, ${interludeIndex} interludes).`);
    return { mp3Path: cachedMp3Path, showNotes: remixedNotes };
  } catch (err: any) {
    console.warn("[default-remix] Failed to build remixed default show:", err?.message || err);
    return null;
  }
}

export function ensureRemixedDefaultShow(): Promise<{ mp3Path: string; showNotes: any } | null> {
  if (!defaultRemixPromise) {
    defaultRemixPromise = buildRemixedDefaultShow().catch((err) => {
      defaultRemixPromise = null;
      console.warn("[default-remix] Unexpected error:", err);
      return null;
    });
  }
  return defaultRemixPromise;
}
