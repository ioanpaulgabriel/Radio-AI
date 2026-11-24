export interface RawTranscriptLine {
  timecode: string; // "MM:SS"
  speaker: string;
  text: string;
}

export interface RawRadioShow {
  show_title: string;
  show_duration: string; // "MM:SS"
  two_sentence_summary: string;
  date_of_generation: string;
  timecoded_transcript: RawTranscriptLine[];
  coverImage?: string; // Added for UI
  audioUrl?: string;   // Added for playback
  notesUrl?: string;   // Added for downloading show notes
  audioMixVersion?: number;
}

export interface TranscriptLine {
  start: number;
  end: number;
  text: string;
  speaker: string;
}

export interface RadioShow {
  title: string;
  duration: number;
  summary: string;
  date: string;
  host: string;
  coverImage: string;
  audioUrl: string;
  notesUrl?: string;
  transcript: TranscriptLine[];
  shareId?: string;
  shareUrl?: string;
  isUserGenerated?: boolean;
  audioMixVersion?: number;
}

export type StationType =
  | 'Stiri'
  | 'Music'
  | 'Show'
  | 'Umoristic'
  | 'Party'
  | 'Chill'
  | 'Sport'
  | 'Tech'
  | 'Kids'
  | string;

export type StationSourceType = 'website' | 'facebook' | 'rss' | 'topic';

export interface StationSource {
  id: string;
  type: StationSourceType;
  label: string;
  value: string;
}

export type MusicSourceMode = 'all' | 'playlist' | 'library_shuffle' | 'similar_radio';
export type InfiniteSegmentStyle = 'full_mix' | 'news_weather' | 'dj_cohost_banter';

export interface InfiniteModeConfig {
  enabled: boolean;
  musicSourceMode: MusicSourceMode;
  playlistName: string;
  seedQuery: string;
  songsBetweenBreaks: number;
  segmentStyle: InfiniteSegmentStyle;
  includeTrackCommentary: boolean;
}

export interface RadioStationConfig {
  id: string;
  name: string;
  stationType: StationType;
  slogan: string;
  language: string;
  city: string;
  includeWeather: boolean;
  durationMinutes: number;
  refreshMinutes: number;
  tone: string;
  humorLevel: 'none' | 'subtle' | 'medium' | 'high';
  jingleIntro: string;
  dj: {
    name: string;
    gender: 'Male' | 'Female';
    voice: string;
    style: string;
  };
  coHost: {
    enabled: boolean;
    name: string;
    gender: 'Male' | 'Female';
    voice: string;
    style: string;
  };
  callers: {
    enabled: boolean;
    count: number;
    genderMix: 'balanced' | 'male' | 'female';
    names: string[];
  };
  sources: StationSource[];
  audioMix: {
    ambientStyle: 'ambient' | 'news' | 'lofi' | 'party' | 'comedy' | 'none';
    ambientVolume: number;
    interludeStyle: 'romanian_vintage' | 'retro_80s' | 'party_dance' | 'jazz_lounge' | 'none';
    interludeMaPlaylist: string;
    interludeDurationSec: number;
    callerPhoneFilter: boolean;
    callerAmbience: 'street' | 'cafe' | 'none';
    callerAmbienceVolume: number;
  };
  infiniteMode?: InfiniteModeConfig;
}

