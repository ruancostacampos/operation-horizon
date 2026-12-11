import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('public/audio');
fs.mkdirSync(outDir, { recursive: true });

const radioChain =
  'highpass=f=350,lowpass=f=3000,equalizer=f=1500:t=q:w=1.5:g=5,acompressor=threshold=-18dB:ratio=4:attack=5:release=50,volume=1.35,alimiter=limit=0.92';

const clips = [
  { name: 'pull_up.ogg', start: 0.0, end: 2.68, beeps: { count: 2, freq: 1300, dur: 0.08, gap: 0.06 } },
  { name: 'missile_alert.ogg', start: 3.52, end: 5.14, beeps: { count: 3, freq: 1600, dur: 0.06, gap: 0.05 } },
  { name: 'target_locked.ogg', start: 5.52, end: 6.25, beeps: { count: 1, freq: 1000, dur: 0.1, gap: 0.06 } },
  { name: 'shoot.ogg', start: 6.66, end: 7.02, beeps: null },
  { name: 'aircraft_damaged.ogg', start: 7.52, end: 9.52, beeps: { count: 2, freq: 1200, dur: 0.08, gap: 0.06 } },
  { name: 'target_destroyed.ogg', start: 9.82, end: 10.82, beeps: null },
  { name: 'mission_accomplished.ogg', start: 11.1, end: 12.1, beeps: null },
  { name: 'aircraft_lost.ogg', start: 12.45, end: 15.7, beeps: null },
];

for (const c of clips) {
  const outPath = path.join(outDir, c.name);
  let fc = '';
  if (c.beeps) {
    const { count, freq, dur, gap } = c.beeps;
    const parts = [];
    for (let i = 0; i < count; i++) {
      fc += `sine=frequency=${freq}:sample_rate=44100:duration=${dur},aformat=channel_layouts=mono,volume=0.42,afade=t=in:st=0:d=0.008,afade=t=out:st=${(dur - 0.008).toFixed(3)}:d=0.008[b${i}];`;
      fc += `anullsrc=r=44100:cl=mono:d=${gap}[g${i}];`;
      parts.push(`[b${i}][g${i}]`);
    }
    fc += `[0:a]atrim=start=${c.start}:end=${c.end},asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=mono,${radioChain}[v];`;
    fc += `${parts.join('')}[v]concat=n=${count * 2 + 1}:v=0:a=1,alimiter=limit=0.92[out]`;
  } else {
    fc = `[0:a]atrim=start=${c.start}:end=${c.end},asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=mono,${radioChain}[out]`;
  }

  execFileSync('ffmpeg', [
    '-y',
    '-v',
    'error',
    '-i',
    'commands.mp3',
    '-filter_complex',
    fc,
    '-map',
    '[out]',
    '-c:a',
    'libvorbis',
    '-b:a',
    '96k',
    outPath,
  ]);
}

// 9th file: lock_tone.ogg (1400Hz 70ms + 70ms silence)
execFileSync('ffmpeg', [
  '-y',
  '-v',
  'error',
  '-filter_complex',
  'sine=frequency=1400:sample_rate=44100:duration=0.07,aformat=channel_layouts=mono,volume=0.32,afade=t=in:st=0:d=0.005,afade=t=out:st=0.065:d=0.005[tone];anullsrc=r=44100:cl=mono:d=0.07[sil];[tone][sil]concat=n=2:v=0:a=1[out]',
  '-map',
  '[out]',
  '-c:a',
  'libvorbis',
  '-b:a',
  '96k',
  path.join(outDir, 'lock_tone.ogg'),
]);

console.log('=== VALIDATION OF 9 COCKPIT AUDIO FILES ===');
for (const f of [...clips.map((c) => c.name), 'lock_tone.ogg']) {
  const full = path.join(outDir, f);
  const dur = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    full,
  ])
    .toString()
    .trim();
  const sz = (fs.statSync(full).size / 1024).toFixed(1);
  console.log(`OK  ${f.padEnd(26)} dur=${Number(dur).toFixed(2)}s  size=${sz} KB`);
}
