// Audio on the web: HTMLAudioElement for playback and MediaRecorder for microphone recording.
// Spec: Audio.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { Audio, AudioPlayOptions, AudioRecordingResult, AudioStatus } from './Audio.native';

function failure(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

let audioEl: HTMLAudioElement | null = null;
let volume = 1.0;
let isLooping = false;
let mediaRecorder: MediaRecorder | null = null;
let recordedChunks: Blob[] = [];
let recordingStartMs = 0;

const statusListeners = new Set<(status: AudioStatus) => void>();

function readStatus(): AudioStatus {
  if (!audioEl) {
    return {
      isLoaded: false,
      isPlaying: false,
      positionSeconds: 0,
      durationSeconds: 0,
      volume,
      isLooping,
    };
  }
  const dur = Number.isFinite(audioEl.duration) ? audioEl.duration : 0;
  return {
    isLoaded: true,
    isPlaying: !audioEl.paused && !audioEl.ended,
    positionSeconds: Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0,
    durationSeconds: dur,
    volume: audioEl.volume,
    isLooping: audioEl.loop,
  };
}

function notify(): void {
  const status = readStatus();
  for (const fn of statusListeners) fn(status);
}

function detachElement(el: HTMLAudioElement): void {
  el.pause();
  el.removeEventListener('timeupdate', notify);
  el.removeEventListener('play', notify);
  el.removeEventListener('pause', notify);
  el.removeEventListener('ended', notify);
  el.src = '';
}

const web: Audio = {
  async load(uri: string, options?: AudioPlayOptions) {
    const trimmed = uri.trim();
    if (!trimmed) {
      throw failure('E_ARGUMENT', 'Audio.load: uri must not be empty');
    }
    if (options?.volume !== undefined) {
      if (!Number.isFinite(options.volume) || options.volume < 0 || options.volume > 1) {
        throw failure('E_ARGUMENT', 'Audio.load: volume must be finite and in [0, 1]');
      }
    }
    if (typeof globalThis.Audio !== 'function') {
      throw failure('E_UNAVAILABLE', 'Audio.load: HTMLAudioElement is unavailable');
    }
    if (audioEl) {
      detachElement(audioEl);
    }
    const el = new globalThis.Audio(trimmed);
    volume = options?.volume ?? volume;
    isLooping = options?.isLooping ?? false;
    el.volume = volume;
    el.loop = isLooping;
    el.addEventListener('timeupdate', notify);
    el.addEventListener('play', notify);
    el.addEventListener('pause', notify);
    el.addEventListener('ended', notify);
    el.load();
    audioEl = el;
    notify();
    return readStatus();
  },
  async unload() {
    if (audioEl) {
      detachElement(audioEl);
      audioEl = null;
    }
    isLooping = false;
    notify();
  },
  async play() {
    if (!audioEl) throw failure('E_FAILED', 'Audio.play: no audio source is loaded');
    try {
      await audioEl.play();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw failure('E_FAILED', `Audio.play failed: ${msg}`);
    }
    notify();
  },
  async pause() {
    audioEl?.pause();
    notify();
  },
  async stop() {
    if (audioEl) {
      audioEl.pause();
      audioEl.currentTime = 0;
    }
    notify();
  },
  async seek(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) {
      throw failure('E_ARGUMENT', 'Audio.seek: seconds must be finite and >= 0');
    }
    if (!audioEl) throw failure('E_FAILED', 'Audio.seek: no audio source is loaded');
    audioEl.currentTime = seconds;
    notify();
  },
  async setVolume(next) {
    if (!Number.isFinite(next) || next < 0 || next > 1) {
      throw failure('E_ARGUMENT', 'Audio.setVolume: volume must be finite and in [0, 1]');
    }
    volume = next;
    if (audioEl) audioEl.volume = volume;
    notify();
  },
  async getStatus() {
    return readStatus();
  },
  async startRecording() {
    const mediaDevices = globalThis.navigator?.mediaDevices;
    if (!mediaDevices?.getUserMedia || typeof globalThis.MediaRecorder !== 'function') {
      throw failure('E_UNAVAILABLE', 'Audio.startRecording: MediaRecorder API is unavailable');
    }
    let stream: MediaStream;
    try {
      stream = await mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      const msg = err instanceof Error ? err.message : String(err);
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw failure('E_PERMISSION', `Audio.startRecording: microphone permission denied (${msg})`);
      }
      throw failure('E_FAILED', `Audio.startRecording failed: ${msg}`);
    }
    if (mediaRecorder) {
      try {
        if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
      } catch {}
      try {
        for (const track of mediaRecorder.stream.getTracks()) track.stop();
      } catch {}
      mediaRecorder = null;
    }
    recordedChunks = [];
    let rec: MediaRecorder;
    try {
      rec = new globalThis.MediaRecorder(stream);
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunks.push(ev.data);
      };
      recordingStartMs = Date.now();
      rec.start();
    } catch (err) {
      for (const track of stream.getTracks()) track.stop();
      const msg = err instanceof Error ? err.message : String(err);
      throw failure('E_FAILED', `Audio.startRecording failed: ${msg}`);
    }
    mediaRecorder = rec;
  },
  async stopRecording(): Promise<AudioRecordingResult> {
    const rec = mediaRecorder;
    if (!rec) throw failure('E_FAILED', 'Audio.stopRecording: no active recording');
    mediaRecorder = null;
    const durationSeconds = Math.max(0, (Date.now() - recordingStartMs) / 1000);
    return new Promise((resolve, reject) => {
      let settled = false;
      const cleanupTracks = () => {
        try {
          for (const track of rec.stream.getTracks()) track.stop();
        } catch {}
      };
      rec.onstop = () => {
        if (settled) return;
        settled = true;
        cleanupTracks();
        const blob = new Blob(recordedChunks, { type: rec.mimeType || 'audio/webm' });
        recordedChunks = [];
        const uri = URL.createObjectURL(blob);
        resolve({ uri, durationSeconds });
      };
      try {
        rec.stop();
      } catch (err) {
        if (!settled) {
          settled = true;
          cleanupTracks();
          recordedChunks = [];
          const msg = err instanceof Error ? err.message : String(err);
          reject(failure('E_FAILED', `Audio.stopRecording failed: ${msg}`));
        }
      }
    });
  },
  onStatusUpdate(emit) {
    statusListeners.add(emit);
    return () => {
      statusListeners.delete(emit);
    };
  },
};

registerWebModule('Audio', web);
