"""Voice clone for the video studio, run by tools/muse-worker.mjs on the owner's Mac.

Reads a JSON job on stdin:
  {"sample": "/tmp/x/sample.wav", "out": "/tmp/x", "lang": "ja" | "en",
   "lines": [{"scene": 1, "text": "...", "kana": "カタカナ [breath] <strong>...</strong>", "style": "happy", "speed": 1.0}]}
and writes out/scene_<n>.wav (24 kHz) for each line, then prints one JSON line:
  {"clips": [{"scene": 1, "wav": "/tmp/x/scene_1.wav", "seconds": 2.4}]}

Model: Fun-CosyVoice3-0.5B (FunAudioLLM, Apache-2.0 code), zero-shot cloning from the user's own short sample,
run locally on CPU. Japanese must be given as katakana (model requirement): the voice director supplies it; when a
line has none, fugashi / pykakasi make it here. Styles map to the model's built-in instructions only.
Environment: COSYVOICE_DIR (the CosyVoice checkout with pretrained_models/Fun-CosyVoice3-0.5B).
"""
import json
import os
import re
import sys

ROOT = os.path.expanduser(os.environ.get('COSYVOICE_DIR', '~/AI-Workspace/tools/voice-clone/CosyVoice'))
MODEL = os.path.join(ROOT, 'pretrained_models', 'Fun-CosyVoice3-0.5B')
PREFIX = 'You are a helpful assistant.'
STYLES = {  # only instructions the model was trained with (cosyvoice/utils/common.py)
    'happy': PREFIX + ' 请非常开心地说一句话。<|endofprompt|>',
    'soft': PREFIX + ' Please say a sentence in a very soft voice.<|endofprompt|>',
    'slow': PREFIX + ' 请用尽可能慢地语速说一句话。<|endofprompt|>',
    'fast': PREFIX + ' 请用尽可能快地语速说一句话。<|endofprompt|>',
    'loud': PREFIX + ' Please say a sentence as loudly as possible.<|endofprompt|>',
}
TAGS = re.compile(r'(\[breath\]|\[quick_breath\]|\[laughter\]|</?strong>)')


def to_katakana(text):
    """Kanji / hiragana → katakana reading, keeping punctuation and prosody tags."""
    parts = TAGS.split(text)
    try:
        from fugashi import Tagger
        tagger = Tagger()

        def conv(s):
            out = []
            for w in tagger(s):
                kana = getattr(w.feature, 'kana', None) or getattr(w.feature, 'pron', None)
                out.append(kana if kana and kana != '*' else w.surface)
            return ' '.join(out)
    except Exception:  # noqa: BLE001 - fall back to a pure-Python converter
        import pykakasi
        kks = pykakasi.kakasi()

        def conv(s):
            return ' '.join(x['kana'] for x in kks.convert(s))
    return ''.join(p if TAGS.fullmatch(p) or not p.strip() else conv(p) for p in parts)


def clean_tags(text):
    """Allow only the model's prosody tags; drop any other markup."""
    keep = {}

    def hold(m):
        keep[len(keep)] = m.group(0)
        return '\u0000%d\u0000' % (len(keep) - 1)
    t = TAGS.sub(hold, text)
    t = re.sub(r'<[^>]*>|\[[^\]]*\]', '', t)
    return re.sub('\u0000(\\d+)\u0000', lambda m: keep[int(m.group(1))], t).strip()


def main():
    job = json.load(sys.stdin)
    sys.path.insert(0, ROOT)
    sys.path.insert(0, os.path.join(ROOT, 'third_party', 'Matcha-TTS'))
    import torch
    import torchaudio
    from cosyvoice.cli.cosyvoice import AutoModel
    torch.set_num_threads(max(1, (os.cpu_count() or 4) - 1))
    model = AutoModel(model_dir=MODEL)
    clips = []
    for line in job['lines']:
        n = int(line['scene'])
        text = clean_tags(line.get('kana') or '') if job.get('lang') == 'ja' else ''
        if job.get('lang') == 'ja' and not text:
            text = to_katakana(clean_tags(line['text']))
        if not text:
            text = clean_tags(line['text'])
        speed = min(1.3, max(0.7, float(line.get('speed') or 1.0)))
        style = STYLES.get(line.get('style') or '')
        if style:
            gen = model.inference_instruct2(text, style, job['sample'], stream=False, speed=speed)
        else:
            gen = model.inference_cross_lingual(PREFIX + '<|endofprompt|>' + text, job['sample'], stream=False, speed=speed)
        audio = torch.cat([chunk['tts_speech'] for chunk in gen], dim=1)
        path = os.path.join(job['out'], 'scene_%d.wav' % n)
        torchaudio.save(path, audio, model.sample_rate)
        clips.append({'scene': n, 'wav': path, 'seconds': round(audio.shape[1] / model.sample_rate, 2)})
        print('scene %d: %.1fs' % (n, clips[-1]['seconds']), file=sys.stderr, flush=True)
    print(json.dumps({'clips': clips}))


if __name__ == '__main__':
    main()
