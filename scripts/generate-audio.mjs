import { GoogleGenAI } from "@google/genai";
import fs from "node:fs";
import path from "node:path";

const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
if (!apiKey) {
  console.error("Missing GEMINI_API_KEY.");
  process.exit(1);
}

// Clean spoken script (~135 words -> ~52-55s natural documentary pace)
const SPOKEN_SCRIPT = [
  "Every AI coding agent starts with a blank slate.",
  "Without domain context, it guesses.",
  "That's why the Vercel Skills ecosystem exists.",
  "Think of a Skill like a modular blueprint.",
  "At the core is SKILL.md, holding exact rules and workflows.",
  "Stacked with deterministic scripts and real documentation references.",
  "With one command, npx skills find, you search thousands of community-tested skills on skills.sh.",
  "From React and Next.js best practices, to motion graphics, video editing, and Gemini APIs.",
  "Run npx skills add, and the skill installs straight into your agent's workspace.",
  "No copy-pasting prompts. No repeated mistakes.",
  "Your agent reads the exact playbook, follows the speed-graph rules, and ships production-grade results.",
  "One CLI. Any agent. Infinite capabilities. Welcome to the Vercel Skills ecosystem."
].join(" ");

function wrapPcmAsWav(pcmBuffer, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function writeFloatMonoWav(filePath, samples, sampleRate = 44100) {
  const pcm = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  fs.writeFileSync(filePath, wrapPcmAsWav(pcm, sampleRate, 1, 16));
}

async function generateVoiceover(ai) {
  const interaction = await ai.interactions.create({
    model: "gemini-3.8-flash-tts",
    input: SPOKEN_SCRIPT,
    response_modalities: ["audio"],
    generation_config: {
      speech_config: [{ voice: "Kore", language: "en-US" }]
    }
  });

  let audio = null;
  for (const step of interaction.steps || []) {
    if (step.type === "model_output") {
      for (const content of step.content || []) {
        if (content.type === "audio" && content.data) {
          audio = content;
          break;
        }
      }
    }
    if (audio) break;
  }
  if (!audio) throw new Error("Gemini TTS returned no audio data");

  const raw = Buffer.from(audio.data, "base64");
  const isWav = raw.slice(0, 4).toString("ascii") === "RIFF";
  const out = isWav ? raw : wrapPcmAsWav(raw, 24000, 1, 16);
  fs.writeFileSync(path.resolve("assets/voiceover.wav"), out);
  console.log(`Wrote assets/voiceover.wav (${out.length} bytes)`);
}

function generateScoreAndSfx() {
  const sr = 44100;
  const dur = 60.0;
  const n = Math.floor(sr * dur);
  const out = new Float32Array(n);
  const bpm = 116;
  const beatDur = 60 / bpm;

  // Editorial tech progression (Cm - Ab - Eb - Bb)
  const chords = [
    [130.81, 155.56, 196.0, 261.63],
    [103.83, 130.81, 155.56, 207.65],
    [155.56, 196.0, 233.08, 311.13],
    [116.54, 146.83, 174.61, 233.08]
  ];

  let seed = 9001;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  };

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const bar = Math.floor(t / (beatDur * 4)) % chords.length;
    const beatPos = (t % beatDur) / beatDur;
    const eighthPos = (t % (beatDur / 2)) / (beatDur / 2);

    const pump = 0.45 + 0.55 * Math.min(1, beatPos * 2.2);
    const chord = chords[bar];
    let pad = 0;
    for (let c = 0; c < chord.length; c++) {
      pad += Math.sin(2 * Math.PI * chord[c] * t) * (c === 0 ? 0.25 : 0.1);
    }
    pad *= pump;

    // Soft punchy kick on beat
    let kick = 0;
    const bt = t % beatDur;
    if (bt < 0.16) {
      const f = 48 + 95 * Math.exp(-bt * 26);
      kick = Math.sin(2 * Math.PI * f * bt) * Math.exp(-bt * 16) * 0.48;
    }

    // Subtle hi-hat tick
    let hat = 0;
    const ht = (t + beatDur / 2) % beatDur;
    if (ht < 0.04) {
      hat = rand() * Math.exp(-ht * 75) * 0.08;
    }

    // Pluck arpeggio
    const arpNote = chord[Math.floor(t / (beatDur / 2)) % chord.length] * 2;
    const arp = Math.sin(2 * Math.PI * arpNote * t) * Math.exp(-eighthPos * 6.5) * 0.08;

    const env = Math.min(1, t / 0.5) * Math.min(1, (dur - t) / 1.8);
    out[i] = (pad + kick + hat + arp) * env * 0.7;
  }

  writeFloatMonoWav(path.resolve("assets/music.wav"), out, sr);

  // Tactile UI click / pop (0.08s)
  const cLen = Math.floor(sr * 0.08);
  const click = new Float32Array(cLen);
  for (let i = 0; i < cLen; i++) {
    const t = i / sr;
    click[i] = Math.sin(2 * Math.PI * (900 - 450 * (t / 0.08)) * t) * Math.exp(-t * 55) * 0.65;
  }
  writeFloatMonoWav(path.resolve("assets/sfx-click.wav"), click, sr);

  // Ribbon swoosh (0.32s)
  const wLen = Math.floor(sr * 0.32);
  const whoosh = new Float32Array(wLen);
  let prev = 0;
  for (let i = 0; i < wLen; i++) {
    const t = i / sr;
    const env = Math.sin((Math.PI * t) / 0.32);
    prev = prev * 0.84 + rand() * 0.16;
    const sweep = Math.sin(2 * Math.PI * (200 + 620 * (t / 0.32)) * t) * 0.2;
    whoosh[i] = (prev * 0.8 + sweep) * env * 0.6;
  }
  writeFloatMonoWav(path.resolve("assets/sfx-whoosh.wav"), whoosh, sr);
  console.log("Wrote assets/music.wav, sfx-click.wav, sfx-whoosh.wav");
}

async function main() {
  fs.mkdirSync(path.resolve("assets"), { recursive: true });
  const ai = new GoogleGenAI({ apiKey, apiVersion: "v1beta" });
  await generateVoiceover(ai);
  generateScoreAndSfx();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
