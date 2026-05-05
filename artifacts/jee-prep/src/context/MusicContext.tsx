import {
  createContext,
  useContext,
  ReactNode,
  useState,
  useEffect,
  useRef,
  useCallback,
} from "react";
import { idbSet, idbGet } from "@/lib/idb";

const STATIC_BUILD = import.meta.env.VITE_STATIC_BUILD === "true";

function resolveSpotifyEmbed(url: string): string | null {
  if (!url.startsWith("sp:")) return null;
  const parts = url.slice(3).split(":");
  if (parts.length < 2) return null;
  const [kind, id] = parts;
  return `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&autoplay=1&theme=0`;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  description?: string;
  tags?: string[];
  url: string;
  youtubeId?: string;
  coverUrl?: string;
  duration?: number;
  isLocal?: boolean;
  idbKey?: string;
}

export interface Playlist {
  id: string;
  name: string;
  songs: Song[];
}

interface MusicContextType {
  playlists: Playlist[];
  currentSong: Song | null;
  currentPlaylistId: string | null;
  isPlaying: boolean;
  volume: number;
  isMuted: boolean;
  progress: number;
  duration: number;
  isShuffle: boolean;
  repeatMode: "none" | "one" | "all";
  addPlaylist: (name: string) => void;
  addPlaylistWithSongs: (name: string, songs: Song[]) => string;
  deletePlaylist: (id: string) => void;
  renamePlaylist: (id: string, name: string) => void;
  addSongToPlaylist: (playlistId: string, song: Song) => void;
  addLocalSongToPlaylist: (
    playlistId: string,
    song: Song,
    fileData: ArrayBuffer,
  ) => Promise<void>;
  removeSongFromPlaylist: (playlistId: string, songId: string) => void;
  updateSong: (
    playlistId: string,
    songId: string,
    updates: Partial<Song>,
  ) => void;
  playSong: (song: Song, playlistId?: string) => void;
  togglePlay: () => void;
  stopMusic: () => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  seek: (time: number) => void;
  nextSong: () => void;
  prevSong: () => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  getAudioElement: () => HTMLAudioElement | null;
  analyserNode: AnalyserNode | null;
}

const MusicContext = createContext<MusicContextType | undefined>(undefined);

function loadPlaylistsFromStorage(): Playlist[] {
  try {
    const item = window.localStorage.getItem("jee_playlists");
    if (item) return JSON.parse(item);
  } catch {}
  return [{ id: "default", name: "Favorites", songs: [] }];
}

function resolveUrl(url: string): string {
  if (url.startsWith("yt:")) {
    const videoId = url.slice(3);
    const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
    return `/api/stream?url=${encodeURIComponent(ytUrl)}`;
  }
  return url;
}

export function MusicProvider({ children }: { children: ReactNode }) {
  const [playlists, setPlaylists] = useState<Playlist[]>(
    loadPlaylistsFromStorage,
  );
  const [currentSong, setCurrentSong] = useState<Song | null>(null);
  const [currentPlaylistId, setCurrentPlaylistId] = useState<string | null>(
    null,
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolumeState] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<"none" | "one" | "all">("none");
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);
  const [isYTMode, setIsYTMode] = useState(false);
  const [spEmbedUrl, setSpEmbedUrl] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const skipSaveRef = useRef(true);
  const progressRef = useRef(0);
  const durationRef = useRef(0);
  const volumeRef = useRef(0.8);
  const isMutedRef = useRef(false);
  const isYTModeRef = useRef(false);
  const ytPlayerRef = useRef<any>(null);
  const ytReadyRef = useRef(false);
  const ytRepeatRef = useRef<"none" | "one" | "all">("none");
  const ytRafRef = useRef(0);

  // Keep repeatMode synced to ref for YT callbacks
  useEffect(() => { ytRepeatRef.current = repeatMode; }, [repeatMode]);

  // ── Load YouTube IFrame API (static mode only) ────────────────────────────
  useEffect(() => {
    if (!STATIC_BUILD) return;
    if ((window as any).YT?.Player) { ytReadyRef.current = true; return; }
    (window as any).onYouTubeIframeAPIReady = () => { ytReadyRef.current = true; };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    document.head.appendChild(script);
  }, []);

  // ── Poll YT player time ───────────────────────────────────────────────────
  useEffect(() => {
    if (!isYTMode) { cancelAnimationFrame(ytRafRef.current); return; }
    const poll = () => {
      try {
        const t = ytPlayerRef.current?.getCurrentTime?.() ?? 0;
        const d = ytPlayerRef.current?.getDuration?.() ?? 0;
        setProgress(t);
        setDuration(d);
        progressRef.current = t;
        durationRef.current = d;
      } catch {}
      ytRafRef.current = requestAnimationFrame(poll);
    };
    ytRafRef.current = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(ytRafRef.current);
  }, [isYTMode]);

  // ── Restore local song blob URLs from IndexedDB on mount ─────────────────
  useEffect(() => {
    const restore = async () => {
      const stored = loadPlaylistsFromStorage();
      const hasLocal = stored.some((p) =>
        p.songs.some((s) => s.isLocal && s.idbKey),
      );
      if (!hasLocal) {
        skipSaveRef.current = false;
        return;
      }
      const restored = await Promise.all(
        stored.map(async (p) => ({
          ...p,
          songs: await Promise.all(
            p.songs.map(async (s) => {
              if (s.isLocal && s.idbKey) {
                try {
                  const buf = await idbGet<ArrayBuffer>(s.idbKey);
                  if (buf) {
                    const blob = new Blob([buf], { type: "audio/mpeg" });
                    return { ...s, url: URL.createObjectURL(blob) };
                  }
                } catch {}
              }
              return s;
            }),
          ),
        })),
      );
      setPlaylists(restored);
      skipSaveRef.current = false;
    };
    restore();
  }, []);

  // ── Persist playlists ────────────────────────────────────────────────────
  useEffect(() => {
    if (skipSaveRef.current) return;
    const toSave = playlists.map((p) => ({
      ...p,
      songs: p.songs.map((s) => (s.isLocal ? { ...s, url: "" } : s)),
    }));
    window.localStorage.setItem("jee_playlists", JSON.stringify(toSave));
  }, [playlists]);

  // ── Audio element setup ───────────────────────────────────────────────────
  useEffect(() => {
    const audio = new Audio();
    audio.volume = 0.8;
    audioRef.current = audio;

    const initAudioContext = () => {
      if (audioCtxRef.current) return;
      try {
        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        const source = ctx.createMediaElementSource(audio);
        source.connect(analyser);
        analyser.connect(ctx.destination);
        audioCtxRef.current = ctx;
        setAnalyserNode(analyser);
      } catch {}
    };

    const onTimeUpdate = () => {
      setProgress(audio.currentTime);
      progressRef.current = audio.currentTime;
    };
    const onLoadedMetadata = () => {
      setDuration(audio.duration);
      durationRef.current = audio.duration;
    };
    const onPlay = () => {
      initAudioContext();
      if (audioCtxRef.current?.state === "suspended") {
        audioCtxRef.current.resume().catch(() => {});
      }
    };
    const onEnded = () => {
      setRepeatMode((prev) => {
        if (prev === "one") {
          audio.currentTime = 0;
          audio.play().catch(() => {});
          return prev;
        }
        return prev;
      });
      handleSongEnd();
    };

    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("ended", onEnded);

    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("ended", onEnded);
      audio.pause();
    };
  }, []);

  const handleSongEnd = useCallback(() => {
    setRepeatMode((rm) => {
      if (rm === "one") return rm;
      setCurrentSong((cs) => {
        setCurrentPlaylistId((cpid) => {
          setPlaylists((pls) => {
            if (!cs || !cpid) return pls;
            const playlist = pls.find((p) => p.id === cpid);
            if (!playlist || playlist.songs.length === 0) return pls;
            const idx = playlist.songs.findIndex((s) => s.id === cs.id);
            let nextIdx: number;
            if (rm === "none") {
              if (idx >= playlist.songs.length - 1) {
                setIsPlaying(false);
                return pls;
              }
              nextIdx = idx + 1;
            } else {
              nextIdx = (idx + 1) % playlist.songs.length;
            }
            const next = playlist.songs[nextIdx];
            if (isYTModeRef.current && STATIC_BUILD && next.url?.startsWith("yt:")) {
              const videoId = next.url.slice(3);
              ytPlayerRef.current?.loadVideoById(videoId);
              setCurrentSong(next);
            } else if (audioRef.current && next.url) {
              audioRef.current.src = resolveUrl(next.url);
              audioRef.current.play().catch(() => {});
              setCurrentSong(next);
            }
            return pls;
          });
          return cpid;
        });
        return cs;
      });
      return rm;
    });
  }, []);

  // ── Create or reuse the hidden YT player ─────────────────────────────────
  const initYTPlayer = useCallback((videoId: string) => {
    const onStateChange = (event: any) => {
      const YT_PLAYING = 1, YT_PAUSED = 2, YT_ENDED = 0;
      if (event.data === YT_PLAYING) setIsPlaying(true);
      else if (event.data === YT_PAUSED) setIsPlaying(false);
      else if (event.data === YT_ENDED) {
        setIsPlaying(false);
        if (ytRepeatRef.current === "one") {
          ytPlayerRef.current?.seekTo(0, true);
          ytPlayerRef.current?.playVideo();
        } else {
          handleSongEnd();
        }
      }
    };

    if (ytPlayerRef.current) {
      ytPlayerRef.current.loadVideoById(videoId);
      return;
    }

    // Create a permanent hidden container
    let div = document.getElementById("_yt_hidden_player");
    if (!div) {
      div = document.createElement("div");
      div.id = "_yt_hidden_player";
      div.style.cssText = "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;pointer-events:none;";
      document.body.appendChild(div);
    }

    const create = () => {
      ytPlayerRef.current = new (window as any).YT.Player("_yt_hidden_player", {
        height: "1",
        width: "1",
        videoId,
        playerVars: { autoplay: 1, controls: 0, playsinline: 1, origin: window.location.origin },
        events: {
          onStateChange,
          onReady: (e: any) => {
            e.target.setVolume(Math.round(volumeRef.current * 100));
            if (isMutedRef.current) e.target.mute();
          },
        },
      });
    };

    if (ytReadyRef.current) {
      create();
    } else {
      const prev = (window as any).onYouTubeIframeAPIReady;
      (window as any).onYouTubeIframeAPIReady = () => {
        ytReadyRef.current = true;
        prev?.();
        create();
      };
    }
  }, [handleSongEnd]);

  const playSong = (song: Song, playlistId?: string) => {
    if (!song.url) return;
    setCurrentSong(song);
    if (playlistId) setCurrentPlaylistId(playlistId);
    setProgress(0);
    setDuration(0);

    if (STATIC_BUILD && song.url.startsWith("yt:")) {
      const videoId = song.url.slice(3);
      isYTModeRef.current = true;
      setIsYTMode(true);
      setSpEmbedUrl(null);
      // Silence HTML5 audio
      if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ""; }
      initYTPlayer(videoId);
    } else if (STATIC_BUILD && song.url.startsWith("sp:")) {
      // Spotify embed mode — stop all other players
      isYTModeRef.current = false;
      setIsYTMode(false);
      if (audioRef.current) { audioRef.current.pause(); audioRef.current.src = ""; }
      if (ytPlayerRef.current) { try { ytPlayerRef.current.stopVideo(); } catch {} }
      const embedUrl = resolveSpotifyEmbed(song.url);
      setSpEmbedUrl(embedUrl);
      setIsPlaying(true); // Spotify embed auto-plays
      setDuration(0);
      setProgress(0);
    } else {
      isYTModeRef.current = false;
      setIsYTMode(false);
      setSpEmbedUrl(null);
      // Stop YT player if switching away
      if (ytPlayerRef.current) { try { ytPlayerRef.current.stopVideo(); } catch {} }
      if (audioRef.current) {
        audioRef.current.src = resolveUrl(song.url);
        audioRef.current
          .play()
          .then(() => setIsPlaying(true))
          .catch(console.error);
      }
    }
  };

  const togglePlay = () => {
    if (!currentSong) return;
    if (isYTModeRef.current && ytPlayerRef.current) {
      if (isPlaying) { ytPlayerRef.current.pauseVideo(); }
      else { ytPlayerRef.current.playVideo(); }
      return;
    }
    if (!audioRef.current) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
    } else {
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(console.error);
    }
  };

  const stopMusic = () => {
    if (isYTModeRef.current && ytPlayerRef.current) {
      try { ytPlayerRef.current.stopVideo(); } catch {}
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    isYTModeRef.current = false;
    setIsYTMode(false);
    setSpEmbedUrl(null);
    setIsPlaying(false);
    setCurrentSong(null);
    setCurrentPlaylistId(null);
    setProgress(0);
    setDuration(0);
  };

  const setVolume = (v: number) => {
    const clamped = Math.max(0, Math.min(1, v));
    setVolumeState(clamped);
    volumeRef.current = clamped;
    if (isMutedRef.current && clamped > 0) {
      setIsMuted(false);
      isMutedRef.current = false;
    }
    if (isYTModeRef.current && ytPlayerRef.current) {
      try { ytPlayerRef.current.setVolume(Math.round(clamped * 100)); ytPlayerRef.current.unMute(); } catch {}
      return;
    }
    if (audioRef.current) {
      audioRef.current.volume = clamped;
      audioRef.current.muted = false;
    }
  };

  const toggleMute = () => {
    const nowMuted = !isMutedRef.current;
    isMutedRef.current = nowMuted;
    setIsMuted(nowMuted);
    if (isYTModeRef.current && ytPlayerRef.current) {
      try { nowMuted ? ytPlayerRef.current.mute() : ytPlayerRef.current.unMute(); } catch {}
      return;
    }
    if (audioRef.current) audioRef.current.muted = nowMuted;
  };

  const seek = (time: number) => {
    if (!Number.isFinite(time) || time < 0) return;
    if (isYTModeRef.current && ytPlayerRef.current) {
      try { ytPlayerRef.current.seekTo(time, true); } catch {}
      setProgress(time);
      progressRef.current = time;
      return;
    }
    if (audioRef.current) {
      const clamped = durationRef.current > 0 ? Math.min(time, durationRef.current) : time;
      try { audioRef.current.currentTime = clamped; } catch {}
      setProgress(clamped);
      progressRef.current = clamped;
    }
  };

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const editable = (e.target as HTMLElement)?.isContentEditable;
      if (tag === "input" || tag === "textarea" || tag === "select" || editable) return;

      switch (e.key) {
        case "ArrowRight": {
          e.preventDefault();
          const next = progressRef.current + 5;
          seek(next);
          break;
        }
        case "ArrowLeft": {
          e.preventDefault();
          seek(Math.max(0, progressRef.current - 5));
          break;
        }
        case "ArrowUp": {
          e.preventDefault();
          const newVol = Math.min(1, volumeRef.current + 0.1);
          const rounded = Math.round(newVol * 10) / 10;
          setVolumeState(rounded);
          volumeRef.current = rounded;
          if (isMutedRef.current) { isMutedRef.current = false; setIsMuted(false); }
          if (isYTModeRef.current && ytPlayerRef.current) {
            try { ytPlayerRef.current.setVolume(Math.round(rounded * 100)); ytPlayerRef.current.unMute(); } catch {}
          } else if (audioRef.current) { audioRef.current.volume = rounded; audioRef.current.muted = false; }
          break;
        }
        case "ArrowDown": {
          e.preventDefault();
          const newVol = Math.max(0, volumeRef.current - 0.1);
          const rounded = Math.round(newVol * 10) / 10;
          setVolumeState(rounded);
          volumeRef.current = rounded;
          if (isYTModeRef.current && ytPlayerRef.current) {
            try { ytPlayerRef.current.setVolume(Math.round(rounded * 100)); } catch {}
          } else if (audioRef.current) { audioRef.current.volume = rounded; }
          break;
        }
        case "m":
        case "M": {
          e.preventDefault();
          toggleMute();
          break;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const nextSong = () => {
    if (!currentSong || !currentPlaylistId) return;
    const playlist = playlists.find((p) => p.id === currentPlaylistId);
    if (!playlist || playlist.songs.length === 0) return;
    const idx = playlist.songs.findIndex((s) => s.id === currentSong.id);
    const nextIdx = isShuffle
      ? Math.floor(Math.random() * playlist.songs.length)
      : (idx + 1) % playlist.songs.length;
    playSong(playlist.songs[nextIdx], currentPlaylistId);
  };

  const prevSong = () => {
    if (!currentSong || !currentPlaylistId) return;
    if (isYTModeRef.current && ytPlayerRef.current) {
      try { if (ytPlayerRef.current.getCurrentTime() > 3) { ytPlayerRef.current.seekTo(0, true); return; } } catch {}
    } else if (audioRef.current && audioRef.current.currentTime > 3) {
      try { audioRef.current.currentTime = 0; } catch {}
      return;
    }
    const playlist = playlists.find((p) => p.id === currentPlaylistId);
    if (!playlist || playlist.songs.length === 0) return;
    const idx = playlist.songs.findIndex((s) => s.id === currentSong.id);
    const prevIdx = (idx - 1 + playlist.songs.length) % playlist.songs.length;
    playSong(playlist.songs[prevIdx], currentPlaylistId);
  };

  const addPlaylist = (name: string) =>
    setPlaylists((prev) => [
      ...prev,
      { id: Date.now().toString(), name, songs: [] },
    ]);

  const addPlaylistWithSongs = (name: string, songs: Song[]): string => {
    const newId = Date.now().toString();
    setPlaylists((prev) => [...prev, { id: newId, name, songs }]);
    return newId;
  };

  const deletePlaylist = (id: string) =>
    setPlaylists((prev) => prev.filter((p) => p.id !== id));

  const renamePlaylist = (id: string, name: string) =>
    setPlaylists((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)));

  const addSongToPlaylist = (playlistId: string, song: Song) =>
    setPlaylists((prev) =>
      prev.map((p) =>
        p.id === playlistId ? { ...p, songs: [...p.songs, song] } : p,
      ),
    );

  const addLocalSongToPlaylist = async (
    playlistId: string,
    song: Song,
    fileData: ArrayBuffer,
  ): Promise<void> => {
    if (song.idbKey) await idbSet(song.idbKey, fileData);
    addSongToPlaylist(playlistId, song);
  };

  const removeSongFromPlaylist = (playlistId: string, songId: string) =>
    setPlaylists((prev) =>
      prev.map((p) =>
        p.id === playlistId
          ? { ...p, songs: p.songs.filter((s) => s.id !== songId) }
          : p,
      ),
    );

  const updateSong = (
    playlistId: string,
    songId: string,
    updates: Partial<Song>,
  ) => {
    setPlaylists((prev) =>
      prev.map((p) =>
        p.id === playlistId
          ? {
              ...p,
              songs: p.songs.map((s) =>
                s.id === songId ? { ...s, ...updates } : s,
              ),
            }
          : p,
      ),
    );
    setCurrentSong((prev) =>
      prev && prev.id === songId ? { ...prev, ...updates } : prev,
    );
  };

  const toggleShuffle = () => setIsShuffle((prev) => !prev);
  const toggleRepeat = () =>
    setRepeatMode((prev) =>
      prev === "none" ? "all" : prev === "all" ? "one" : "none",
    );

  const getAudioElement = () => audioRef.current;

  return (
    <MusicContext.Provider
      value={{
        playlists,
        currentSong,
        currentPlaylistId,
        isPlaying,
        volume,
        isMuted,
        progress,
        duration,
        isShuffle,
        repeatMode,
        analyserNode,
        addPlaylist,
        addPlaylistWithSongs,
        deletePlaylist,
        renamePlaylist,
        addSongToPlaylist,
        addLocalSongToPlaylist,
        removeSongFromPlaylist,
        updateSong,
        playSong,
        togglePlay,
        stopMusic,
        setVolume,
        toggleMute,
        seek,
        nextSong,
        prevSong,
        toggleShuffle,
        toggleRepeat,
        getAudioElement,
      }}
    >
      {children}
      {/* Spotify embedded player — visible when a Spotify song is active in static mode */}
      {STATIC_BUILD && spEmbedUrl && (
        <div
          style={{
            position: "fixed",
            bottom: "72px",
            left: "50%",
            transform: "translateX(-50%)",
            width: "min(420px, calc(100vw - 32px))",
            zIndex: 9999,
            borderRadius: "12px",
            overflow: "hidden",
            boxShadow: "0 8px 32px rgba(0,0,0,0.6)",
            border: "1px solid rgba(255,255,255,0.1)",
          }}
        >
          <iframe
            key={spEmbedUrl}
            src={spEmbedUrl}
            width="100%"
            height="80"
            allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
            style={{ border: "none", display: "block", background: "#000" }}
            title="Spotify Player"
          />
        </div>
      )}
    </MusicContext.Provider>
  );
}

export function useMusicContext() {
  const context = useContext(MusicContext);
  if (!context)
    throw new Error("useMusicContext must be used within a MusicProvider");
  return context;
}
