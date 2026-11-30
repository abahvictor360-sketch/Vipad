import { describe, expect, it } from 'vitest';
import { encodeProject, decodeProject, looksLikeProject, isProjectName, ProjectData } from '../../src/app/project';
import { encodeWav } from '../../src/audio/wav';

let n = 0;
const id = () => `id${n++}`;
const tone = (frames: number, ch = 2, sr = 48000) => ({
  sampleRate: sr,
  channels: Array.from({ length: ch }, (_, c) => Float32Array.from({ length: frames }, (_, i) => Math.sin(i / (7 + c)) * 0.8 + 1e-7 * i)),
});

describe('.vipad project files (v2)', () => {
  it('round-trips a recording bit-exactly with markers, selection, cursor and view', async () => {
    const audio = tone(48000);
    audio.channels[0][10] = 1.75; // above full scale: float headroom must survive
    const p: ProjectData = {
      kind: 'file', activeIndex: 0, session: null,
      docs: [{ name: 'Interview take 3', audio, markers: [{ pos: 1200, label: 'Intro' }, { pos: 24000, label: 'Q2' }], selection: { start: 100, end: 900 }, cursor: 450, zoom: 12.5, scroll: 300, view: 'spectral' }],
    };
    const bytes = await encodeProject(p, '1.6.0');
    expect(new TextDecoder().decode(bytes.subarray(0, 8))).toBe('VIPADPRJ');
    expect(bytes[8]).toBe(2);
    expect(looksLikeProject(bytes)).toBe(true);
    const back = await decodeProject(bytes, id);
    expect(back.kind).toBe('file');
    expect(back.appVersion).toBe('1.6.0');
    const d = back.docs[0];
    expect(d.name).toBe('Interview take 3');
    expect(d.audio.sampleRate).toBe(48000);
    expect(d.audio.channels.length).toBe(2);
    for (let c = 0; c < 2; c++) expect(Array.from(d.audio.channels[c])).toEqual(Array.from(audio.channels[c]));
    expect(d.markers).toEqual([{ pos: 1200, label: 'Intro' }, { pos: 24000, label: 'Q2' }]);
    expect(d.selection).toEqual({ start: 100, end: 900 });
    expect([d.cursor, d.zoom, d.scroll, d.view]).toEqual([450, 12.5, 300, 'spectral']);
  });

  it('stores silence-heavy recordings compactly', async () => {
    const audio = { sampleRate: 44100, channels: [new Float32Array(44100 * 10), new Float32Array(44100 * 10)] };
    const bytes = await encodeProject({ kind: 'file', activeIndex: 0, session: null, docs: [{ name: 'quiet', audio, markers: [], selection: null, cursor: 0, zoom: null, scroll: 0, view: 'wave' }] });
    expect(bytes.length).toBeLessThan(audio.channels[0].byteLength / 50);
  });

  it('round-trips a whole project: several tabs and a multitrack session', async () => {
    const session = {
      sampleRate: 48000,
      tracks: [{ id: 't', name: 'Vocals', volumeDb: -3, pan: 0.25, mute: false, solo: true, clips: [{ id: 'c', name: 'Take 1', start: 960, gainDb: 2, audio: tone(500) }] }],
    };
    const p: ProjectData = {
      kind: 'project', activeIndex: 1, session,
      docs: [
        { name: 'A', audio: tone(100, 1, 22050), markers: [], selection: null, cursor: 0, zoom: null, scroll: 0, view: 'wave' },
        { name: 'B', audio: tone(300), markers: [], selection: null, cursor: 0, zoom: null, scroll: 0, view: 'wave' },
      ],
    };
    const back = await decodeProject(await encodeProject(p), id);
    expect(back.kind).toBe('project');
    expect(back.activeIndex).toBe(1);
    expect(back.docs.map((d) => [d.name, d.audio.sampleRate, d.audio.channels.length])).toEqual([['A', 22050, 1], ['B', 48000, 2]]);
    const t = back.session!.tracks[0];
    expect([t.name, t.volumeDb, t.pan, t.mute, t.solo]).toEqual(['Vocals', -3, 0.25, false, true]);
    expect(t.id).toMatch(/^id/);
    expect([t.clips[0].name, t.clips[0].start, t.clips[0].gainDb]).toEqual(['Take 1', 960, 2]);
    expect(Array.from(t.clips[0].audio.channels[1])).toEqual(Array.from(session.tracks[0].clips[0].audio.channels[1]));
  });

  it('still opens version 1 projects saved by Vipad 1.5 and earlier', async () => {
    const wav = encodeWav({ sampleRate: 1000, channels: [Float32Array.from([0.25, -0.5])] }, 32, false);
    let s = '';
    for (const b of new Uint8Array(wav)) s += String.fromCharCode(b);
    const v1 = JSON.stringify({ format: 'vipad-project', version: 1, docs: [{ name: 'Old', wav: btoa(s) }], session: { sampleRate: 48000, tracks: [] } });
    const bytes = new TextEncoder().encode(v1);
    expect(looksLikeProject(bytes)).toBe(true);
    const back = await decodeProject(bytes, id);
    expect(back.kind).toBe('file');
    expect(back.docs[0].name).toBe('Old');
    expect(Array.from(back.docs[0].audio.channels[0])).toEqual([0.25, -0.5]);
  });

  it('rejects other files and damaged projects with a clear message', async () => {
    await expect(decodeProject(new TextEncoder().encode('{"a":1}'), id)).rejects.toThrow(/Vipad project/);
    expect(looksLikeProject(new TextEncoder().encode('RIFF....WAVE'))).toBe(false);
    const ok = await encodeProject({ kind: 'file', activeIndex: 0, session: null, docs: [{ name: 'x', audio: tone(1000), markers: [], selection: null, cursor: 0, zoom: null, scroll: 0, view: 'wave' }] });
    const newer = ok.slice();
    newer[8] = 9;
    await expect(decodeProject(newer, id)).rejects.toThrow(/newer version/);
    await expect(decodeProject(ok.slice(0, ok.length - 40), id)).rejects.toThrow();
    expect(isProjectName('Take.VIPAD')).toBe(true);
    expect(isProjectName('take.wav')).toBe(false);
  });
});
