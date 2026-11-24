import React, { useState, useEffect } from 'react';
import {
  X, Plus, Copy, Trash2, Radio, Globe, Mic, Sliders, Download, Sparkles,
  Check, RotateCcw, Rss, Share2, Users, Music, CloudSun, Loader2, Terminal, ListMusic, Disc3
} from 'lucide-react';
import type {
  InfiniteModeConfig,
  InfiniteSegmentStyle,
  MusicSourceMode,
  RadioStationConfig,
  StationSource,
  StationSourceType,
  StationType,
} from '../types';
import { DEFAULT_STATION_PRESETS } from '../data';

interface StationConfiguratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  stations: RadioStationConfig[];
  activeStationId: string | null;
  onSelectStation: (stationId: string | null) => void;
  onSaveStations: (stations: RadioStationConfig[]) => Promise<void>;
  onApplyAndGenerate: (station: RadioStationConfig) => void;
}

const STATION_TYPE_PRESETS: Array<{ value: StationType; label: string }> = [
  { value: 'Stiri', label: 'Știri & Comunitate' },
  { value: 'Music', label: 'Music & Curated' },
  { value: 'Show', label: 'Talk Show' },
  { value: 'Umoristic', label: 'Umoristic / Satiră' },
  { value: 'Party', label: 'Party / Club' },
  { value: 'Chill', label: 'Chill & Lounge' },
  { value: 'Sport', label: 'Sport' },
  { value: 'Tech', label: 'Tech & AI' },
  { value: 'Kids', label: 'Copii & Povești' },
];

const GEMINI_VOICES: Array<{ id: string; gender: 'Male' | 'Female'; desc: string }> = [
  { id: 'Orus', gender: 'Male', desc: 'Orus — Bariton cald, autoritar (recomandat Moderator)' },
  { id: 'Charon', gender: 'Male', desc: 'Charon — Voce masculină gravă, expresivă' },
  { id: 'Fenrir', gender: 'Male', desc: 'Fenrir — Voce masculină energică, dinamică (Party/Sport)' },
  { id: 'Kore', gender: 'Female', desc: 'Kore — Voce feminină clară, caldă (Co-Host / Știri)' },
  { id: 'Aoede', gender: 'Female', desc: 'Aoede — Voce feminină melodică, radio clasic' },
  { id: 'Leda', gender: 'Female', desc: 'Leda — Voce feminină prietenoasă, conversațională' },
  { id: 'Zephyr', gender: 'Female', desc: 'Zephyr — Voce feminină luminoasă, modernă' },
];

const SOURCE_TYPE_META: Record<StationSourceType, { label: string; placeholder: string; badgeClass: string }> = {
  website: {
    label: 'Site Web',
    placeholder: 'https://www.exemplu.ro/stiri',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  facebook: {
    label: 'Pagină / Grup Facebook',
    placeholder: 'https://www.facebook.com/groups/NumeGrup sau Nume Pagină',
    badgeClass: 'bg-blue-600/20 text-blue-300 border-blue-500/30',
  },
  rss: {
    label: 'Feed RSS / Atom',
    placeholder: 'https://news.ycombinator.com/rss',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  topic: {
    label: 'Subiect / Prompt',
    placeholder: 'ex: Muzică românească anii 80 și glume de dimineață',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
};

const DEFAULT_INFINITE_MODE: InfiniteModeConfig = {
  enabled: true,
  musicSourceMode: 'all',
  playlistName: '',
  seedQuery: '',
  songsBetweenBreaks: 2,
  segmentStyle: 'full_mix',
  includeTrackCommentary: true,
};

function getInfiniteMode(station: RadioStationConfig): InfiniteModeConfig {
  return {
    ...DEFAULT_INFINITE_MODE,
    ...(station.infiniteMode || {}),
  };
}

function createBlankStation(): RadioStationConfig {
  const uid = `post-${Date.now().toString(36)}`;
  return {
    id: uid,
    name: 'Post Radio Nou',
    stationType: 'Show',
    slogan: 'Emisiuni AI personalizate pe gustul tău',
    language: 'ro-RO',
    city: 'Iași',
    includeWeather: true,
    durationMinutes: 5,
    refreshMinutes: 60,
    tone: 'Conversational',
    humorLevel: 'subtle',
    jingleIntro: 'Bun venit la un nou post de radio AI!',
    dj: {
      name: 'Paul',
      gender: 'Male',
      voice: 'Orus',
      style: 'Prezentator cald, profesionist și expresiv',
    },
    coHost: {
      enabled: false,
      name: 'Elena',
      gender: 'Female',
      voice: 'Kore',
      style: 'Co-prezentator energic și glumeț',
    },
    callers: {
      enabled: true,
      count: 3,
      genderMix: 'balanced',
      names: ['Mihai', 'Maria', 'Andrei', 'Elena'],
    },
    sources: [],
    audioMix: {
      ambientStyle: 'ambient',
      ambientVolume: 0.2,
      interludeStyle: 'romanian_vintage',
      interludeMaPlaylist: '',
      interludeDurationSec: 12,
      callerPhoneFilter: true,
      callerAmbience: 'street',
      callerAmbienceVolume: 0.35,
    },
    infiniteMode: { ...DEFAULT_INFINITE_MODE },
  };
}

export const StationConfiguratorModal: React.FC<StationConfiguratorModalProps> = ({
  isOpen,
  onClose,
  stations,
  activeStationId,
  onSelectStation,
  onSaveStations,
  onApplyAndGenerate,
}) => {
  const [draftStations, setDraftStations] = useState<RadioStationConfig[]>(stations);
  const [selectedId, setSelectedId] = useState<string>(activeStationId || stations[0]?.id || '');
  const [activeTab, setActiveTab] = useState<'general' | 'infinite' | 'sources' | 'voices' | 'mix'>('general');
  const [newSourceType, setNewSourceType] = useState<StationSourceType>('website');
  const [newSourceLabel, setNewSourceLabel] = useState('');
  const [newSourceValue, setNewSourceValue] = useState('');
  const [customTypeInput, setCustomTypeInput] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [installTarget, setInstallTarget] = useState<'haos_github' | 'haos_local' | 'docker'>('haos_github');
  const [githubRepoInput, setGithubRepoInput] = useState('username/ai-talk-radio-ma');
  const [githubBranchInput, setGithubBranchInput] = useState('main');
  const [copiedCommand, setCopiedCommand] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const next = stations.length > 0 ? stations : DEFAULT_STATION_PRESETS;
      setDraftStations(next);
      setSelectedId((prev) =>
        next.some((s) => s.id === (activeStationId || prev))
          ? activeStationId || prev
          : next[0]?.id || ''
      );
      setStatusMessage(null);
    }
  }, [isOpen, stations, activeStationId]);

  if (!isOpen) return null;

  const selectedStation = draftStations.find((s) => s.id === selectedId) || draftStations[0];
  const isPresetType = selectedStation
    ? STATION_TYPE_PRESETS.some((t) => t.value === selectedStation.stationType)
    : true;

  const updateSelected = (updater: (cur: RadioStationConfig) => RadioStationConfig) => {
    if (!selectedStation) return;
    setDraftStations((prev) =>
      prev.map((s) => (s.id === selectedStation.id ? updater(s) : s))
    );
  };

  const handleAddStation = () => {
    const fresh = createBlankStation();
    setDraftStations((prev) => [fresh, ...prev]);
    setSelectedId(fresh.id);
    setActiveTab('general');
  };

  const handleDuplicateStation = () => {
    if (!selectedStation) return;
    const copy: RadioStationConfig = {
      ...JSON.parse(JSON.stringify(selectedStation)),
      id: `${selectedStation.id}-copy-${Date.now().toString(36).slice(-4)}`,
      name: `${selectedStation.name} (Copie)`,
    };
    setDraftStations((prev) => [copy, ...prev]);
    setSelectedId(copy.id);
  };

  const handleDeleteStation = (id: string) => {
    if (draftStations.length <= 1) return;
    const filtered = draftStations.filter((s) => s.id !== id);
    setDraftStations(filtered);
    if (selectedId === id) {
      setSelectedId(filtered[0]?.id || '');
    }
  };

  const handleResetDefaults = () => {
    const existingIds = new Set(draftStations.map((s) => s.id));
    const missing = DEFAULT_STATION_PRESETS.filter((p) => !existingIds.has(p.id));
    const next = [...draftStations, ...missing];
    setDraftStations(next);
    setStatusMessage('Preseturile implicite au fost adăugate.');
  };

  const handleAddSource = () => {
    if (!selectedStation || !newSourceValue.trim()) return;
    const src: StationSource = {
      id: `src-${Date.now().toString(36)}`,
      type: newSourceType,
      label: newSourceLabel.trim() || SOURCE_TYPE_META[newSourceType].label,
      value: newSourceValue.trim(),
    };
    updateSelected((cur) => ({ ...cur, sources: [...cur.sources, src] }));
    setNewSourceLabel('');
    setNewSourceValue('');
  };

  const handleRemoveSource = (srcId: string) => {
    updateSelected((cur) => ({
      ...cur,
      sources: cur.sources.filter((s) => s.id !== srcId),
    }));
  };

  const handlePersistAll = async (alsoActivate = false) => {
    setIsSaving(true);
    try {
      await onSaveStations(draftStations);
      if (alsoActivate && selectedStation) {
        onSelectStation(selectedStation.id);
      }
      setStatusMessage(alsoActivate ? 'Post salvat și activat!' : 'Toate posturile au fost salvate!');
    } finally {
      setIsSaving(false);
    }
  };

  const handleExportPluginZip = async () => {
    setIsExporting(true);
    setStatusMessage(null);
    try {
      await onSaveStations(draftStations);
      const res = await fetch('/api/ma-plugin/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stations: draftStations }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Export eșuat (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'ai_talk_radio_ma_plugin.zip';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setStatusMessage('Pluginul Music Assistant (.zip) cu toate posturile tale a fost descărcat!');
    } catch (err: any) {
      setStatusMessage(`Eroare export: ${err?.message || 'Necunoscută'}`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleCopyCommand = async (key: string, command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopiedCommand(key);
      setTimeout(() => setCopiedCommand((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setStatusMessage('Nu am putut copia automat; selectează comanda manual.');
    }
  };

  const sanitizedRepo =
    githubRepoInput
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '') || 'username/ai-talk-radio-ma';
  const sanitizedBranch = githubBranchInput.trim() || 'main';
  const githubCurlCommand = `curl -fsSL https://raw.githubusercontent.com/${sanitizedRepo}/${sanitizedBranch}/install_haos_proxmox.sh | sh -s -- ${sanitizedRepo}${sanitizedBranch !== 'main' ? ` ${sanitizedBranch}` : ''}`;
  const haosLocalCommand = `sh /mnt/data/supervisor/homeassistant/custom_ma_providers/install_haos_proxmox.sh`;
  const dockerVolumeSnippet = `volumes:\n  - ./ai_talk_radio:/app/venv/lib/python3.12/site-packages/music_assistant/providers/ai_talk_radio`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-3 md:p-6 overflow-y-auto"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-6xl bg-zinc-950 border border-white/15 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-white/10 bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-io-blue/20 border border-io-blue/40 flex items-center justify-center text-io-blue">
              <Radio className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base md:text-lg font-bold text-white">
                Studio Posturi Radio & Export Music Assistant
              </h2>
              <p className="text-xs text-white/50">
                Configurează posturi de Știri, Music, Show, Umoristic, Party, surse Web/Facebook, voci DJ și descarcă pluginul gata de importat în MA.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportPluginZip}
              disabled={isExporting}
              className="px-3.5 py-2 rounded-xl bg-io-green text-black hover:bg-io-green/90 font-bold text-xs flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Descarcă Plugin MA (.zip)</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 text-white/60 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              aria-label="Închide"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Split Body */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* Left Sidebar: Saved Stations */}
          <aside className="w-full md:w-72 border-b md:border-b-0 md:border-r border-white/10 bg-black/40 p-4 flex flex-col gap-3 overflow-y-auto shrink-0 max-h-56 md:max-h-none">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-white/45">
                Posturile Tale ({draftStations.length})
              </span>
              <button
                type="button"
                onClick={handleAddStation}
                className="px-2.5 py-1 rounded-lg bg-white text-black hover:bg-zinc-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Post Nou
              </button>
            </div>

            <div className="space-y-2 flex-1">
              {draftStations.map((st) => {
                const isSelected = selectedStation?.id === st.id;
                const isActive = activeStationId === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setSelectedId(st.id)}
                    className={`w-full text-left p-3 rounded-2xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-white/10 border-white/35 text-white'
                        : 'bg-white/[0.02] border-white/5 text-white/70 hover:bg-white/[0.05] hover:border-white/15'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-xs truncate">{st.name}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-white/80 shrink-0">
                        {st.stationType}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1.5 text-[10px] text-white/45">
                      <span className="truncate">DJ: {st.dj.name} ({st.dj.voice})</span>
                      {isActive && (
                        <span className="text-io-green font-bold shrink-0">ACTIV</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-white/10 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleDuplicateStation}
                disabled={!selectedStation}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-white/75 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3 h-3" /> Duplică
              </button>
              <button
                type="button"
                onClick={() => selectedStation && handleDeleteStation(selectedStation.id)}
                disabled={!selectedStation || draftStations.length <= 1}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-[11px] font-semibold text-red-300 flex items-center justify-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <Trash2 className="w-3 h-3" /> Șterge
              </button>
              <button
                type="button"
                onClick={handleResetDefaults}
                className="w-full px-2.5 py-1.5 rounded-lg bg-white/[0.03] hover:bg-white/10 text-[10px] font-semibold text-white/50 hover:text-white/80 flex items-center justify-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Adaugă Preseturi Implicite
              </button>
            </div>
          </aside>

          {/* Right Editor Area */}
          {selectedStation ? (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {/* Sub-navigation Tabs */}
              <div className="flex items-center gap-1 px-5 pt-3 border-b border-white/10 overflow-x-auto shrink-0">
                {[
                  { id: 'general', label: 'Post & Format', icon: Radio },
                  { id: 'infinite', label: 'Playlist Infinit & AI DJ', icon: ListMusic },
                  { id: 'sources', label: `Surse & Facebook (${selectedStation.sources.length})`, icon: Globe },
                  { id: 'voices', label: 'Voci DJ & Invitați', icon: Mic },
                  { id: 'mix', label: 'Mixaj Audio & Plugin MA', icon: Sliders },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id as any)}
                      className={`px-3.5 py-2.5 text-xs font-bold flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'border-io-blue text-white'
                          : 'border-transparent text-white/50 hover:text-white/80'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Tab Content */}
              <div className="flex-1 overflow-y-auto p-5 space-y-5">
                {activeTab === 'general' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <label className="space-y-1.5 block">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Nume Post Radio</span>
                      <input
                        type="text"
                        value={selectedStation.name}
                        onChange={(e) => updateSelected((c) => ({ ...c, name: e.target.value }))}
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      />
                    </label>

                    <div className="space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Tip Post Radio</span>
                      <div className="flex gap-2">
                        <select
                          value={isPresetType ? selectedStation.stationType : '__custom__'}
                          onChange={(e) => {
                            if (e.target.value === '__custom__') {
                              updateSelected((c) => ({ ...c, stationType: customTypeInput || 'Custom Show' }));
                            } else {
                              updateSelected((c) => ({ ...c, stationType: e.target.value }));
                            }
                          }}
                          className="flex-1 bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                        >
                          {STATION_TYPE_PRESETS.map((pt) => (
                            <option key={pt.value} value={pt.value}>
                              {pt.label}
                            </option>
                          ))}
                          <option value="__custom__">Alt tip personalizat...</option>
                        </select>
                        {!isPresetType && (
                          <input
                            type="text"
                            placeholder="ex: Folclor, Jazz, Educație"
                            value={selectedStation.stationType}
                            onChange={(e) => {
                              setCustomTypeInput(e.target.value);
                              updateSelected((c) => ({ ...c, stationType: e.target.value }));
                            }}
                            className="w-40 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                          />
                        )}
                      </div>
                    </div>

                    <label className="space-y-1.5 block md:col-span-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Slogan / Descriere scurtă</span>
                      <input
                        type="text"
                        value={selectedStation.slogan}
                        onChange={(e) => updateSelected((c) => ({ ...c, slogan: e.target.value }))}
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Limbă Emisiune</span>
                      <select
                        value={selectedStation.language}
                        onChange={(e) => updateSelected((c) => ({ ...c, language: e.target.value }))}
                        className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      >
                        <option value="ro-RO">Română (ro-RO)</option>
                        <option value="en-US">English (en-US)</option>
                        <option value="en-GB">English UK (en-GB)</option>
                        <option value="fr-FR">Français (fr-FR)</option>
                        <option value="de-DE">Deutsch (de-DE)</option>
                        <option value="es-ES">Español (es-ES)</option>
                        <option value="it-IT">Italiano (it-IT)</option>
                      </select>
                    </label>

                    <div className="space-y-1.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60 flex items-center gap-1.5">
                        <CloudSun className="w-3.5 h-3.5 text-amber-300" /> Oraș & Vreme Live
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          placeholder="ex: Miroslava, Iași, București"
                          value={selectedStation.city}
                          onChange={(e) => updateSelected((c) => ({ ...c, city: e.target.value }))}
                          className="flex-1 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                        />
                        <label className="flex items-center gap-1.5 text-xs text-white/80 cursor-pointer shrink-0 bg-white/5 px-3 py-2 rounded-xl border border-white/10">
                          <input
                            type="checkbox"
                            checked={selectedStation.includeWeather}
                            onChange={(e) => updateSelected((c) => ({ ...c, includeWeather: e.target.checked }))}
                          />
                          <span>Vreme live</span>
                        </label>
                      </div>
                    </div>

                    <label className="space-y-1.5 block">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Durată Emisiune (minute)</span>
                      <input
                        type="number"
                        min={1}
                        max={15}
                        value={selectedStation.durationMinutes}
                        onChange={(e) =>
                          updateSelected((c) => ({
                            ...c,
                            durationMinutes: Math.max(1, Math.min(15, Number(e.target.value) || 3)),
                          }))
                        }
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Auto-Refresh în Music Assistant (min)</span>
                      <input
                        type="number"
                        min={5}
                        max={1440}
                        value={selectedStation.refreshMinutes}
                        onChange={(e) =>
                          updateSelected((c) => ({
                            ...c,
                            refreshMinutes: Math.max(5, Math.min(1440, Number(e.target.value) || 60)),
                          }))
                        }
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Ton Editorial</span>
                      <input
                        type="text"
                        placeholder="ex: Informative, Hype & Energetic, Satiric"
                        value={selectedStation.tone}
                        onChange={(e) => updateSelected((c) => ({ ...c, tone: e.target.value }))}
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      />
                    </label>

                    <label className="space-y-1.5 block">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Nivel Umor & Glume</span>
                      <select
                        value={selectedStation.humorLevel}
                        onChange={(e) => updateSelected((c) => ({ ...c, humorLevel: e.target.value as any }))}
                        className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      >
                        <option value="none">Serios (Fără glume)</option>
                        <option value="subtle">Subtil / Cald</option>
                        <option value="medium">Moderat (Matinal amuzant)</option>
                        <option value="high">Ridicat (Umoristic / Stand-up)</option>
                      </select>
                    </label>

                    <label className="space-y-1.5 block md:col-span-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-white/60">Text Jingle / Deschidere Emisiune</span>
                      <input
                        type="text"
                        value={selectedStation.jingleIntro}
                        onChange={(e) => updateSelected((c) => ({ ...c, jingleIntro: e.target.value }))}
                        className="w-full bg-white/5 border border-white/10 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-io-blue"
                      />
                    </label>
                  </div>
                )}

                {activeTab === 'infinite' && (() => {
                  const inf = getInfiniteMode(selectedStation);
                  const updateInf = (patch: Partial<InfiniteModeConfig>) => {
                    updateSelected((c) => ({
                      ...c,
                      infiniteMode: {
                        ...getInfiniteMode(c),
                        ...patch,
                      },
                    }));
                  };
                  const sourceModes: Array<{ value: MusicSourceMode; label: string; desc: string }> = [
                    { value: 'all', label: 'Mix din toate', desc: 'Combină playlist MA + librărie + piese similare' },
                    { value: 'playlist', label: 'Playlist specific', desc: 'Redă piese reale dintr-un playlist ales din MA' },
                    { value: 'library_shuffle', label: 'Shuffle Librărie', desc: 'Aleatoriu din toată biblioteca ta Music Assistant' },
                    { value: 'similar_radio', label: 'Radio Mode', desc: 'Piese similare pornite de la un artist, piesă sau gen' },
                  ];
                  const segmentStyles: Array<{ value: InfiniteSegmentStyle; label: string; desc: string }> = [
                    { value: 'full_mix', label: 'Mix complet', desc: 'Știri live + meteo + comentarii piese + ascultători' },
                    { value: 'news_weather', label: 'Știri & Meteo', desc: 'Buletin scurt și clar pe fundal muzical (fără apelanți)' },
                    { value: 'dj_cohost_banter', label: 'DJ + Co-Host', desc: 'Dialog amuzant, trivia despre melodii și titlurile zilei' },
                  ];

                  return (
                    <div className="space-y-4">
                      {/* Infinite Mode Activation */}
                      <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-2">
                            <Disc3 className="w-4 h-4 text-io-green" /> Mod Playlist Infinit (piese reale MA + intervenții AI din mers)
                          </h3>
                          <p className="text-[11px] text-white/60 leading-relaxed">
                            În Music Assistant, postul apare în <strong>Playlists</strong> și <strong>Browse</strong>: redă melodii reale din biblioteca ta și generează din mers știri/DJ între piese cât timp radioul rulează.
                          </p>
                        </div>
                        <label className="flex items-center gap-2.5 text-xs font-semibold text-white cursor-pointer shrink-0 px-3.5 py-2 rounded-xl bg-black/50 border border-white/15">
                          <input
                            type="checkbox"
                            checked={inf.enabled}
                            onChange={(e) => updateInf({ enabled: e.target.checked })}
                            className="accent-emerald-400"
                          />
                          <span>{inf.enabled ? 'Activ (Playlist Infinit)' : 'Dezactivat (Doar Talk Radio)'}</span>
                        </label>
                      </div>

                      {/* Music Source Selection */}
                      <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center gap-2">
                            <Music className="w-3.5 h-3.5 text-io-blue" /> Sursa Melodiilor Reale în Coada Infinită
                          </h3>
                          <span className="text-[11px] text-white/50 font-mono">
                            {sourceModes.find((m) => m.value === inf.musicSourceMode)?.desc}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 p-1 rounded-xl bg-black/40 border border-white/10">
                          {sourceModes.map((mode) => {
                            const isSelectedMode = inf.musicSourceMode === mode.value;
                            return (
                              <button
                                key={mode.value}
                                type="button"
                                onClick={() => updateInf({ musicSourceMode: mode.value })}
                                className={`px-3 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-center ${
                                  isSelectedMode
                                    ? 'bg-io-blue text-white'
                                    : 'text-white/65 hover:text-white hover:bg-white/[0.04]'
                                }`}
                              >
                                {mode.label}
                              </button>
                            );
                          })}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/60">
                              Playlist Music Assistant {inf.musicSourceMode === 'playlist' ? '(obligatoriu)' : '(opțional pentru mix)'}
                            </span>
                            <input
                              type="text"
                              placeholder="ex: Muzica Usoara Veche, Favorit, Top 80s"
                              value={inf.playlistName}
                              onChange={(e) => {
                                const val = e.target.value;
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: {
                                    ...c.audioMix,
                                    interludeMaPlaylist: val || c.audioMix.interludeMaPlaylist,
                                  },
                                  infiniteMode: {
                                    ...getInfiniteMode(c),
                                    playlistName: val,
                                  },
                                }));
                              }}
                              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-io-blue"
                            />
                          </label>

                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/60">
                              Seed Artist / Piesă / Gen {inf.musicSourceMode === 'similar_radio' ? '(Radio Mode)' : '(opțional)'}
                            </span>
                            <input
                              type="text"
                              placeholder="ex: Delia, Dire Straits, Synthwave, Rock Clasic"
                              value={inf.seedQuery}
                              onChange={(e) => updateInf({ seedQuery: e.target.value })}
                              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-io-blue"
                            />
                          </label>
                        </div>
                      </div>

                      {/* Break Frequency & Segment Style */}
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-white/80">
                              Frecvență Intervenții AI
                            </h3>
                            <span className="text-xs font-mono tabular-nums text-io-green font-bold">
                              La fiecare {inf.songsBetweenBreaks} {inf.songsBetweenBreaks === 1 ? 'melodie' : 'melodii'}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="flex items-center gap-1 p-1 rounded-xl bg-black/40 border border-white/10 flex-1">
                              {[1, 2, 3, 4, 5].map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={() => updateInf({ songsBetweenBreaks: n })}
                                  className={`flex-1 py-1.5 rounded-lg text-xs font-mono tabular-nums font-bold transition-colors cursor-pointer ${
                                    inf.songsBetweenBreaks === n
                                      ? 'bg-io-green text-black'
                                      : 'text-white/70 hover:text-white'
                                  }`}
                                >
                                  {n}
                                </button>
                              ))}
                            </div>
                            <input
                              type="number"
                              min={1}
                              max={10}
                              value={inf.songsBetweenBreaks}
                              onChange={(e) =>
                                updateInf({
                                  songsBetweenBreaks: Math.max(1, Math.min(10, Number(e.target.value) || 2)),
                                })
                              }
                              aria-label="Număr melodii între intervenții"
                              className="w-16 bg-white/5 border border-white/10 rounded-xl px-2.5 py-2 text-xs font-mono tabular-nums text-white text-center focus:outline-none focus:border-io-blue"
                            />
                          </div>

                          <label className="flex items-center gap-2 text-xs text-white/80 cursor-pointer pt-1">
                            <input
                              type="checkbox"
                              checked={inf.includeTrackCommentary}
                              onChange={(e) => updateInf({ includeTrackCommentary: e.target.checked })}
                            />
                            <span>Menționează melodia anterioară și următoare + trivia despre artist</span>
                          </label>
                        </div>

                        <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-white/80">
                            Tip Segmente Generate din Mers
                          </h3>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 rounded-xl bg-black/40 border border-white/10">
                            {segmentStyles.map((st) => {
                              const isSel = inf.segmentStyle === st.value;
                              return (
                                <button
                                  key={st.value}
                                  type="button"
                                  onClick={() => updateInf({ segmentStyle: st.value })}
                                  className={`px-2.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-center ${
                                    isSel
                                      ? 'bg-io-blue text-white'
                                      : 'text-white/65 hover:text-white hover:bg-white/[0.04]'
                                  }`}
                                >
                                  {st.label}
                                </button>
                              );
                            })}
                          </div>
                          <p className="text-[11px] text-white/55">
                            {segmentStyles.find((s) => s.value === inf.segmentStyle)?.desc}
                          </p>
                        </div>
                      </div>

                      {/* Quick News Background Music Synced With AudioMix */}
                      <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center gap-2">
                            <Sliders className="w-3.5 h-3.5 text-io-yellow" /> Fundal Muzical la Știri & Intervenții AI
                          </h3>
                          <span className="text-[11px] text-white/45">
                            Pentru surse web/Facebook/RSS accesează tab-ul <strong>Surse &amp; Facebook</strong>; toate opțiunile se pot modifica și în Music Assistant Settings.
                          </span>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Stil fundal știri / DJ</span>
                            <select
                              value={selectedStation.audioMix.ambientStyle}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: { ...c.audioMix, ambientStyle: e.target.value as any },
                                }))
                              }
                              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            >
                              <option value="news">Buletin Știri (puls moderat)</option>
                              <option value="ambient">Ambient cald de studio</option>
                              <option value="lofi">Lo-Fi Chillhop</option>
                              <option value="party">Party / Club Beat (122 BPM)</option>
                              <option value="comedy">Matinal Vesel (Funk / Jazz)</option>
                              <option value="none">Fără fundal muzical</option>
                            </select>
                          </label>
                          <label className="space-y-1 block">
                            <div className="flex justify-between text-[11px] text-white/55">
                              <span>Volum fundal în timpul vorbirii</span>
                              <span className="font-mono tabular-nums">{Math.round(selectedStation.audioMix.ambientVolume * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={0.5}
                              step={0.02}
                              value={selectedStation.audioMix.ambientVolume}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: { ...c.audioMix, ambientVolume: Number(e.target.value) },
                                }))
                              }
                              className="w-full"
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {activeTab === 'sources' && (
                  <div className="space-y-4">
                    <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-white/75 flex items-center gap-2">
                        <Plus className="w-3.5 h-3.5 text-io-blue" /> Adaugă Sursă de Informații (Site-uri, Facebook, RSS, Subiect)
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
                        <select
                          value={newSourceType}
                          onChange={(e) => setNewSourceType(e.target.value as StationSourceType)}
                          className="md:col-span-3 bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-io-blue"
                        >
                          <option value="website">Site Web / Știri</option>
                          <option value="facebook">Facebook (Pagină/Grup)</option>
                          <option value="rss">Feed RSS / Atom</option>
                          <option value="topic">Subiect / Temă liberă</option>
                        </select>
                        <input
                          type="text"
                          placeholder="Etichetă (ex: Primăria Miroslava)"
                          value={newSourceLabel}
                          onChange={(e) => setNewSourceLabel(e.target.value)}
                          className="md:col-span-3 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-io-blue"
                        />
                        <input
                          type="text"
                          placeholder={SOURCE_TYPE_META[newSourceType].placeholder}
                          value={newSourceValue}
                          onChange={(e) => setNewSourceValue(e.target.value)}
                          className="md:col-span-4 bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-io-blue"
                        />
                        <button
                          type="button"
                          onClick={handleAddSource}
                          className="md:col-span-2 px-3 py-2 rounded-xl bg-io-blue text-white hover:bg-io-blue/90 text-xs font-bold cursor-pointer"
                        >
                          Adaugă
                        </button>
                      </div>
                      <p className="text-[11px] text-white/45">
                        Pentru <strong>Facebook</strong>, poți introduce URL-ul paginii/grupului public sau numele comunității — atât aplicația web cât și pluginul Music Assistant folosesc extragere directă + Google Search Grounding pentru postările publice recente.
                      </p>
                    </div>

                    {selectedStation.sources.length === 0 ? (
                      <div className="p-8 rounded-2xl border border-dashed border-white/10 text-center text-xs text-white/45">
                        Nicio sursă adăugată încă. Adaugă site-uri, pagini Facebook, feed-uri RSS sau subiecte mai sus.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {selectedStation.sources.map((src) => {
                          const meta = SOURCE_TYPE_META[src.type];
                          return (
                            <div
                              key={src.id}
                              className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold shrink-0 ${meta.badgeClass}`}>
                                  {meta.label}
                                </span>
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-white truncate">{src.label}</div>
                                  <div className="text-[11px] text-white/50 truncate font-mono">{src.value}</div>
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleRemoveSource(src.id)}
                                className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-300 cursor-pointer shrink-0"
                                aria-label="Elimină sursa"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'voices' && (
                  <div className="space-y-5">
                    {/* Main DJ */}
                    <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center gap-2">
                        <Mic className="w-3.5 h-3.5 text-io-blue" /> DJ / Moderator Principal (în studio)
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <label className="space-y-1 block">
                          <span className="text-[11px] text-white/55">Nume DJ</span>
                          <input
                            type="text"
                            value={selectedStation.dj.name}
                            onChange={(e) =>
                              updateSelected((c) => ({ ...c, dj: { ...c.dj, name: e.target.value } }))
                            }
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                          />
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-[11px] text-white/55">Gen</span>
                          <select
                            value={selectedStation.dj.gender}
                            onChange={(e) =>
                              updateSelected((c) => ({
                                ...c,
                                dj: { ...c.dj, gender: e.target.value as 'Male' | 'Female' },
                              }))
                            }
                            className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                          >
                            <option value="Male">Masculin (Male)</option>
                            <option value="Female">Feminin (Female)</option>
                          </select>
                        </label>
                        <label className="space-y-1 block">
                          <span className="text-[11px] text-white/55">Voce Gemini TTS</span>
                          <select
                            value={selectedStation.dj.voice}
                            onChange={(e) => {
                              const picked = GEMINI_VOICES.find((v) => v.id === e.target.value);
                              updateSelected((c) => ({
                                ...c,
                                dj: {
                                  ...c.dj,
                                  voice: e.target.value,
                                  gender: picked?.gender || c.dj.gender,
                                },
                              }));
                            }}
                            className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                          >
                            {GEMINI_VOICES.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.desc}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label className="space-y-1 block">
                        <span className="text-[11px] text-white/55">Stil & Personalitate DJ</span>
                        <input
                          type="text"
                          value={selectedStation.dj.style}
                          onChange={(e) =>
                            updateSelected((c) => ({ ...c, dj: { ...c.dj, style: e.target.value } }))
                          }
                          className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                        />
                      </label>
                    </div>

                    {/* Co-Host */}
                    <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center gap-2">
                          <Sparkles className="w-3.5 h-3.5 text-io-yellow" /> Co-Host / Al 2-lea DJ în Studio
                        </h3>
                        <label className="flex items-center gap-2 text-xs text-white/85 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedStation.coHost.enabled}
                            onChange={(e) =>
                              updateSelected((c) => ({
                                ...c,
                                coHost: { ...c.coHost, enabled: e.target.checked },
                              }))
                            }
                          />
                          <span>Activează Dual-DJ</span>
                        </label>
                      </div>

                      {selectedStation.coHost.enabled && (
                        <div className="space-y-3 pt-1">
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <label className="space-y-1 block">
                              <span className="text-[11px] text-white/55">Nume Co-Host</span>
                              <input
                                type="text"
                                value={selectedStation.coHost.name}
                                onChange={(e) =>
                                  updateSelected((c) => ({ ...c, coHost: { ...c.coHost, name: e.target.value } }))
                                }
                                className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                              />
                            </label>
                            <label className="space-y-1 block">
                              <span className="text-[11px] text-white/55">Gen</span>
                              <select
                                value={selectedStation.coHost.gender}
                                onChange={(e) =>
                                  updateSelected((c) => ({
                                    ...c,
                                    coHost: { ...c.coHost, gender: e.target.value as 'Male' | 'Female' },
                                  }))
                                }
                                className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                              >
                                <option value="Female">Feminin (Female)</option>
                                <option value="Male">Masculin (Male)</option>
                              </select>
                            </label>
                            <label className="space-y-1 block">
                              <span className="text-[11px] text-white/55">Voce Gemini TTS</span>
                              <select
                                value={selectedStation.coHost.voice}
                                onChange={(e) => {
                                  const picked = GEMINI_VOICES.find((v) => v.id === e.target.value);
                                  updateSelected((c) => ({
                                    ...c,
                                    coHost: {
                                      ...c.coHost,
                                      voice: e.target.value,
                                      gender: picked?.gender || c.coHost.gender,
                                    },
                                  }));
                                }}
                                className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                              >
                                {GEMINI_VOICES.map((v) => (
                                  <option key={v.id} value={v.id}>
                                    {v.desc}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Stil Co-Host</span>
                            <input
                              type="text"
                              value={selectedStation.coHost.style}
                              onChange={(e) =>
                                updateSelected((c) => ({ ...c, coHost: { ...c.coHost, style: e.target.value } }))
                              }
                              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            />
                          </label>
                        </div>
                      )}
                    </div>

                    {/* Callers */}
                    <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center gap-2">
                          <Users className="w-3.5 h-3.5 text-io-green" /> Interlocutori / Ascultători prin Telefon
                        </h3>
                        <label className="flex items-center gap-2 text-xs text-white/85 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selectedStation.callers.enabled}
                            onChange={(e) =>
                              updateSelected((c) => ({
                                ...c,
                                callers: { ...c.callers, enabled: e.target.checked },
                              }))
                            }
                          />
                          <span>Include apeluri în direct</span>
                        </label>
                      </div>

                      {selectedStation.callers.enabled && (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Număr interlocutori</span>
                            <input
                              type="number"
                              min={1}
                              max={6}
                              value={selectedStation.callers.count}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  callers: {
                                    ...c.callers,
                                    count: Math.max(1, Math.min(6, Number(e.target.value) || 2)),
                                  },
                                }))
                              }
                              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            />
                          </label>
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Distribuție gen voci</span>
                            <select
                              value={selectedStation.callers.genderMix}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  callers: { ...c.callers, genderMix: e.target.value as any },
                                }))
                              }
                              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            >
                              <option value="balanced">Mix Echilibrat (Bărbați + Femei)</option>
                              <option value="male">Doar Bărbați</option>
                              <option value="female">Doar Femei</option>
                            </select>
                          </label>
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Nume interlocutori (separate prin virgulă)</span>
                            <input
                              type="text"
                              value={selectedStation.callers.names.join(', ')}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  callers: {
                                    ...c.callers,
                                    names: e.target.value
                                      .split(',')
                                      .map((x) => x.trim())
                                      .filter(Boolean),
                                  },
                                }))
                              }
                              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'mix' && (
                  <div className="space-y-5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Ambient Bed */}
                      <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center gap-2">
                          <Music className="w-3.5 h-3.5 text-io-blue" /> Muzică Fundal Moderator
                        </h3>
                        <label className="space-y-1 block">
                          <span className="text-[11px] text-white/55">Stil fundal ambiental</span>
                          <select
                            value={selectedStation.audioMix.ambientStyle}
                            onChange={(e) =>
                              updateSelected((c) => ({
                                ...c,
                                audioMix: { ...c.audioMix, ambientStyle: e.target.value as any },
                              }))
                            }
                            className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                          >
                            <option value="ambient">Ambient cald de studio</option>
                            <option value="news">Buletin Știri (puls moderat)</option>
                            <option value="lofi">Lo-Fi Chillhop</option>
                            <option value="party">Party / Club Beat (122 BPM)</option>
                            <option value="comedy">Matinal Vesel (Funk / Jazz)</option>
                            <option value="none">Fără fundal muzical</option>
                          </select>
                        </label>
                        <label className="space-y-1 block">
                          <div className="flex justify-between text-[11px] text-white/55">
                            <span>Volum fundal moderator</span>
                            <span className="font-mono">{Math.round(selectedStation.audioMix.ambientVolume * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={0.5}
                            step={0.02}
                            value={selectedStation.audioMix.ambientVolume}
                            onChange={(e) =>
                              updateSelected((c) => ({
                                ...c,
                                audioMix: { ...c.audioMix, ambientVolume: Number(e.target.value) },
                              }))
                            }
                            className="w-full"
                          />
                        </label>
                      </div>

                      {/* Interludes & MA Playlist */}
                      <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-white/80 flex items-center gap-2">
                          <Rss className="w-3.5 h-3.5 text-io-yellow" /> Pauze Muzicale & Playlist Music Assistant
                        </h3>
                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Gen pauze muzicale</span>
                            <select
                              value={selectedStation.audioMix.interludeStyle}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: { ...c.audioMix, interludeStyle: e.target.value as any },
                                }))
                              }
                              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            >
                              <option value="romanian_vintage">Muzică ușoară românească veche</option>
                              <option value="retro_80s">Retro Hits '80s / Synth</option>
                              <option value="party_dance">Party / Club Drop</option>
                              <option value="jazz_lounge">Jazz Lounge</option>
                              <option value="none">Fără pauze muzicale</option>
                            </select>
                          </label>
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Durată pauză (sec)</span>
                            <input
                              type="number"
                              min={4}
                              max={30}
                              value={selectedStation.audioMix.interludeDurationSec}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: {
                                    ...c.audioMix,
                                    interludeDurationSec: Math.max(4, Math.min(30, Number(e.target.value) || 12)),
                                  },
                                }))
                              }
                              className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            />
                          </label>
                        </div>
                        <label className="space-y-1 block">
                          <span className="text-[11px] text-white/55">
                            Nume Playlist Music Assistant (opțional — pentru melodii reale din biblioteca ta MA)
                          </span>
                          <input
                            type="text"
                            placeholder="ex: Muzica Usoara Veche, Party Mix, Top 80s"
                            value={selectedStation.audioMix.interludeMaPlaylist}
                            onChange={(e) =>
                              updateSelected((c) => ({
                                ...c,
                                audioMix: { ...c.audioMix, interludeMaPlaylist: e.target.value },
                              }))
                            }
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                          />
                        </label>
                      </div>

                      {/* Caller Ambiance */}
                      <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3 md:col-span-2">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <h3 className="text-xs font-bold uppercase tracking-wider text-white/80">
                            Efecte Interlocutori (Zgomot de Stradă & Filtru Telefon)
                          </h3>
                          <label className="flex items-center gap-2 text-xs text-white/85 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedStation.audioMix.callerPhoneFilter}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: { ...c.audioMix, callerPhoneFilter: e.target.checked },
                                }))
                              }
                            />
                            <span>Filtru telefonic realist (păstrează timbrul vocal)</span>
                          </label>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <label className="space-y-1 block">
                            <span className="text-[11px] text-white/55">Ambianță fundal interlocutori</span>
                            <select
                              value={selectedStation.audioMix.callerAmbience}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: { ...c.audioMix, callerAmbience: e.target.value as any },
                                }))
                              }
                              className="w-full bg-zinc-900 border border-white/10 rounded-xl px-3 py-2 text-xs text-white"
                            >
                              <option value="street">Zgomotul străzii (trafic, oraș)</option>
                              <option value="cafe">Cafenea / Spațiu public</option>
                              <option value="none">Fără zgomot de fundal</option>
                            </select>
                          </label>
                          <label className="space-y-1 block">
                            <div className="flex justify-between text-[11px] text-white/55">
                              <span>Volum zgomot stradă</span>
                              <span className="font-mono">{Math.round(selectedStation.audioMix.callerAmbienceVolume * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={0.75}
                              step={0.05}
                              value={selectedStation.audioMix.callerAmbienceVolume}
                              onChange={(e) =>
                                updateSelected((c) => ({
                                  ...c,
                                  audioMix: { ...c.audioMix, callerAmbienceVolume: Number(e.target.value) },
                                }))
                              }
                              className="w-full"
                            />
                          </label>
                        </div>
                      </div>
                    </div>

                    {/* Music Assistant Import Guide Box */}
                    <div className="p-4 rounded-2xl bg-io-green/10 border border-io-green/25 space-y-3">
                      <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="text-xs font-bold text-io-green flex items-center gap-2">
                          <Share2 className="w-4 h-4 shrink-0" />
                          <span>Instalare în Music Assistant 2.x (HAOS pe Proxmox VM / Docker)</span>
                        </div>
                        <button
                          type="button"
                          onClick={handleExportPluginZip}
                          disabled={isExporting}
                          className="px-3.5 py-1.5 rounded-lg bg-io-green hover:bg-io-green/90 text-black font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                        >
                          {isExporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                          <span>Descarcă .ZIP (Plugin + Script HAOS)</span>
                        </button>
                      </div>

                      {/* Segmented Environment Selector */}
                      <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-black/40 border border-white/10 w-fit">
                        <button
                          type="button"
                          onClick={() => setInstallTarget('haos_github')}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            installTarget === 'haos_github'
                              ? 'bg-io-green text-black'
                              : 'text-white/70 hover:text-white'
                          }`}
                        >
                          HAOS + GitHub (1 comandă)
                        </button>
                        <button
                          type="button"
                          onClick={() => setInstallTarget('haos_local')}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            installTarget === 'haos_local'
                              ? 'bg-io-green text-black'
                              : 'text-white/70 hover:text-white'
                          }`}
                        >
                          HAOS Local (/config)
                        </button>
                        <button
                          type="button"
                          onClick={() => setInstallTarget('docker')}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            installTarget === 'docker'
                              ? 'bg-io-green text-black'
                              : 'text-white/70 hover:text-white'
                          }`}
                        >
                          Docker Compose
                        </button>
                      </div>

                      {installTarget === 'haos_github' && (
                        <div className="space-y-3">
                          <ol className="text-[11px] text-white/85 space-y-1.5 list-decimal list-inside leading-relaxed">
                            <li>Descarcă <code>ai_talk_radio_ma_plugin.zip</code> și dezarhivează-l.</li>
                            <li>Creează un repository <strong>public</strong> pe GitHub și urcă tot conținutul dezarhivat în rădăcină (<code>ai_talk_radio/</code>, <code>install_haos_proxmox.sh</code>, <code>README_HAOS_PROXMOX.md</code>).</li>
                            <li>În <strong>Proxmox → VM Home Assistant → Console</strong>, la promptul <code>ha &gt;</code> scrie <code>login</code> și apasă Enter.</li>
                            <li>Completează mai jos numele repository-ului tău și rulează comanda generată:</li>
                          </ol>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <label className="sm:col-span-2 space-y-1 block">
                              <span className="text-[10px] text-white/60">Repository GitHub (user/repo)</span>
                              <input
                                type="text"
                                value={githubRepoInput}
                                onChange={(e) => setGithubRepoInput(e.target.value)}
                                placeholder="username/ai-talk-radio-ma"
                                className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                              />
                            </label>
                            <label className="space-y-1 block">
                              <span className="text-[10px] text-white/60">Branch</span>
                              <input
                                type="text"
                                value={githubBranchInput}
                                onChange={(e) => setGithubBranchInput(e.target.value)}
                                placeholder="main"
                                className="w-full bg-black/50 border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                              />
                            </label>
                          </div>

                          <div className="bg-black/60 border border-white/10 rounded-xl p-2.5 flex items-center justify-between gap-2">
                            <div className="flex items-start gap-2 min-w-0">
                              <Terminal className="w-3.5 h-3.5 text-io-green shrink-0 mt-0.5" />
                              <code className="text-[11px] font-mono text-zinc-200 break-all select-all">
                                {githubCurlCommand}
                              </code>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopyCommand('gh', githubCurlCommand)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                            >
                              {copiedCommand === 'gh' ? <Check className="w-3 h-3 text-io-green" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedCommand === 'gh' ? 'Copiat' : 'Copiază'}</span>
                            </button>
                          </div>

                          <p className="text-[11px] text-white/75 leading-relaxed">
                            După ce containerul repornește (~15s), deschide <strong>Music Assistant → Settings → Providers → Add Music Provider → AI Talk Radio Studio</strong> și introdu cheia ta <strong>Gemini API Key</strong>.
                          </p>
                        </div>
                      )}

                      {installTarget === 'haos_local' && (
                        <div className="space-y-2.5">
                          <ol className="text-[11px] text-white/85 space-y-1.5 list-decimal list-inside leading-relaxed">
                            <li>Dezarhivează <code>ai_talk_radio_ma_plugin.zip</code> și copiază folderul <code>ai_talk_radio/</code> plus <code>install_haos_proxmox.sh</code> în <code>/config/custom_ma_providers/</code> (via Samba sau File Editor).</li>
                            <li>În <strong>Proxmox → VM Home Assistant → Console</strong>, la promptul <code>ha &gt;</code> tastează <code>login</code> + Enter, apoi rulează:</li>
                          </ol>
                          <div className="bg-black/60 border border-white/10 rounded-xl p-2.5 flex items-center justify-between gap-2">
                            <code className="text-[11px] font-mono text-zinc-200 break-all select-all">
                              {haosLocalCommand}
                            </code>
                            <button
                              type="button"
                              onClick={() => void handleCopyCommand('local', haosLocalCommand)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                            >
                              {copiedCommand === 'local' ? <Check className="w-3 h-3 text-io-green" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedCommand === 'local' ? 'Copiat' : 'Copiază'}</span>
                            </button>
                          </div>
                          <p className="text-[11px] text-white/75 leading-relaxed">
                            Apoi adaugă <strong>AI Talk Radio Studio</strong> în <strong>Music Assistant → Settings → Providers</strong> și introdu <strong>Gemini API Key</strong>.
                          </p>
                        </div>
                      )}

                      {installTarget === 'docker' && (
                        <div className="space-y-2.5">
                          <ol className="text-[11px] text-white/85 space-y-1.5 list-decimal list-inside leading-relaxed">
                            <li>Dezarhivează <code>ai_talk_radio_ma_plugin.zip</code> și montează folderul <code>ai_talk_radio/</code> în containerul Music Assistant:</li>
                          </ol>
                          <div className="bg-black/60 border border-white/10 rounded-xl p-2.5 flex items-start justify-between gap-2">
                            <pre className="text-[11px] font-mono text-zinc-200 whitespace-pre-wrap break-all select-all">{dockerVolumeSnippet}</pre>
                            <button
                              type="button"
                              onClick={() => void handleCopyCommand('docker', dockerVolumeSnippet)}
                              className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                            >
                              {copiedCommand === 'docker' ? <Check className="w-3 h-3 text-io-green" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedCommand === 'docker' ? 'Copiat' : 'Copiază'}</span>
                            </button>
                          </div>
                          <p className="text-[11px] text-white/75 leading-relaxed">
                            Repornește containerul și activează <strong>AI Talk Radio Studio</strong> din <em>Settings → Providers</em> cu cheia ta <strong>Gemini API Key</strong>.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </div>

        {/* Bottom Footer */}
        <div className="px-5 py-3.5 border-t border-white/10 bg-black/50 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-io-green font-medium min-h-[1rem]">
            {statusMessage && (
              <span className="inline-flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" /> {statusMessage}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handlePersistAll(false)}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              Salvează Posturile
            </button>
            {selectedStation && (
              <>
                <button
                  type="button"
                  onClick={async () => {
                    await handlePersistAll(true);
                    onClose();
                  }}
                  className="px-4 py-2 rounded-xl bg-io-blue hover:bg-io-blue/90 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  Activează Postul
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await handlePersistAll(true);
                    onApplyAndGenerate(selectedStation);
                  }}
                  className="px-4 py-2 rounded-xl bg-white text-black hover:bg-zinc-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Aplică & Generează Emisiune
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
