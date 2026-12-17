"""Makes the starter pack's synthesized sounds as WAV files. They are original, so they're free to share.

    python3 starter/generate.py <output folder>      (needs numpy)
"""
import sys, wave
from pathlib import Path
import numpy as np

SR = 44100
rng = np.random.default_rng(7)
NOTE = {n: i for i, n in enumerate(['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'])}


def hz(name):  # 'A4' -> 440
    return 440 * 2 ** ((NOTE[name[:-1]] + 12 * (int(name[-1]) + 1) - 69) / 12)


def t(sec):
    return np.arange(int(sec * SR)) / SR


def env(n, a=0.005, r=0.05):
    e = np.ones(n)
    a, r = min(n, max(1, int(a * SR))), min(n, max(1, int(r * SR)))
    e[:a] *= np.linspace(0, 1, a)
    e[-r:] *= np.linspace(1, 0, r)
    return e


def osc(f, sec, kind='sine', partials=24):
    """f is a frequency or an array of them (for slides and vibrato). Harmonics stop below Nyquist."""
    x = t(sec)
    f = np.broadcast_to(np.asarray(f, float), x.shape)
    ph = 2 * np.pi * np.cumsum(f) / SR
    if kind == 'sine':
        return np.sin(ph)
    out = np.zeros_like(x)
    for k in range(1, partials + 1, 2 if kind == 'square' else 1):
        out += np.where(f * k < 18000, np.sin(k * ph) / k, 0)
    return out * 0.6


def band(x, lo, hi):
    s = np.fft.rfft(x)
    f = np.fft.rfftfreq(len(x), 1 / SR)
    g = 1 / (1 + (lo / np.maximum(f, 1)) ** 6) / (1 + (f / hi) ** 6)
    return np.fft.irfft(s * g, len(x))


def noise(sec, lo, hi):
    n = band(rng.standard_normal(int(sec * SR)), lo, hi)
    return n / np.abs(n).max()


def put(buf, at, x, g=1.0):
    i = int(at * SR)
    n = min(len(x), len(buf) - i)
    if n > 0:
        buf[i:i + n] += x[:n] * g


def room(x, sec=0.5, mix=0.2):
    """A short, soft reverb tail."""
    ir = rng.standard_normal(int(sec * SR)) * np.exp(-t(sec) * 7 / sec)
    n = len(x) + len(ir)
    wet = np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(band(ir, 200, 6000), n), n)
    out = np.zeros(n)
    out[:len(x)] = x
    return out + wet / (np.abs(wet).max() + 1e-9) * np.abs(x).max() * mix


# ---- instruments ----
def kick():
    x = t(0.35)
    return np.sin(2 * np.pi * np.cumsum(45 + 110 * np.exp(-x * 35)) / SR) * np.exp(-x * 11)


def snare(sec=0.2):
    x = t(sec)
    return 0.8 * noise(sec, 900, 9000) * np.exp(-x * 24) + 0.5 * np.sin(2 * np.pi * 190 * x) * np.exp(-x * 30)


def hat():
    return noise(0.06, 7000, 16000) * np.exp(-t(0.06) * 70)


def tom(f):
    x = t(0.4)
    return np.sin(2 * np.pi * np.cumsum(f * (1 + 0.5 * np.exp(-x * 25))) / SR) * np.exp(-x * 9)


def crash(sec=1.8):
    return noise(sec, 3000, 15000) * np.exp(-t(sec) * 3)


def bell(f, sec=1.2):
    x = t(sec)
    return sum(g * np.sin(2 * np.pi * f * k * x) * np.exp(-x * d) for k, g, d in [(1, 1, 4), (2.0, .5, 6), (3.01, .25, 9), (5.4, .12, 14)]) * env(len(x), .002)


def brass(f, sec, vib=0.0, a=0.03):
    x = t(sec)
    f = np.asarray(f) * (1 + vib * np.sin(2 * np.pi * 5.5 * x))
    s = osc(f, sec, 'saw')
    return (0.6 * s + 0.4 * band(s, 300, 2500)) * env(len(x), a, 0.06)


def pad(f, sec):
    s = sum(osc(f * d, sec, 'saw', 8) for d in (0.997, 1, 1.003)) / 3
    return band(s, 80, 1400) * env(int(sec * SR), 0.12, 0.2)


def pluck(f, sec=0.45):
    x = t(sec)
    return (osc(f, sec, 'saw', 10) * 0.5 + np.sin(2 * np.pi * f * x) * 0.6) * np.exp(-x * 8) * env(len(x), .003, .03)


# ---- sounds ----
def correct():
    b = np.zeros(int(1.4 * SR))
    put(b, 0, bell(hz('E5')))
    put(b, .13, bell(hz('C6')))
    return b


def wrong():
    b = np.zeros(int(.95 * SR))
    for at, d in ((0, .25), (.33, .55)):
        put(b, at, (osc(hz('Bb2'), d, 'square') + osc(hz('B2'), d, 'square')) * env(int(d * SR), .005, .04))
    return b


def buzzer():
    d = 1.3
    return (osc(155, d, 'saw') + osc(233, d, 'square') * .7) * env(int(d * SR), .005, .04)


def whistle():
    b = np.zeros(int(1.25 * SR))
    for at, d in ((0, .22), (.32, .85)):
        x = t(d)
        trill = 0.5 + 0.5 * np.sin(2 * np.pi * 38 * x)
        s = np.sin(2 * np.pi * np.cumsum(2950 + 130 * trill) / SR) + .5 * np.sin(2 * np.pi * np.cumsum(3600 + 110 * trill) / SR)
        put(b, at, (s * (.55 + .45 * trill) + .15 * noise(d, 2000, 8000)) * env(len(x), .01, .05))
    return b


def air_horn():
    b = np.zeros(int(2.1 * SR))
    for at, d in ((0, .16), (.22, .16), (.44, .16), (.68, 1.35)):
        x = t(d)
        bend = 1 - .05 * np.exp(-x * 40)
        s = sum(osc(hz('Bb4') * r * bend, d, 'saw', 20) for r in (1, 1.26, 1.498))
        put(b, at, np.tanh(1.4 * s) * env(len(x), .008, .05))
    return b


def roll(sec):
    b = np.zeros(int((sec + .3) * SR))
    at = 0.0
    i = 0
    while at < sec:
        put(b, at, snare(.14), (.35 + .65 * at / sec) * (1 if i % 2 else .85) * rng.uniform(.9, 1.05))
        at += rng.uniform(.040, .046)
        i += 1
    return b


def drum_roll():
    b = np.zeros(int(5.9 * SR))
    put(b, 0, roll(4.0), .8)
    put(b, 4.05, kick(), 1.2)
    put(b, 4.05, snare(), 1)
    put(b, 4.05, crash(), .8)
    return b


def ba_dum_tss():
    b = np.zeros(int(2.4 * SR))
    put(b, 0, snare(), .9)
    put(b, .17, tom(110), 1)
    put(b, .17, kick(), .7)
    put(b, .48, crash(1.7), .9)
    put(b, .48, kick(), .8)
    return b


def sad_trombone():
    b = np.zeros(int(3.4 * SR))
    for at, n, d in ((0, 'D4', .38), (.45, 'C#4', .38), (.9, 'C4', .38)):
        put(b, at, brass(hz(n), d))
    x = t(1.9)
    put(b, 1.35, brass(hz('B3') * (1 - .07 * np.clip(x - .7, 0, None)), 1.9, vib=.022))
    return b


def fanfare():
    b = np.zeros(int(3.3 * SR))
    for at, d, ch in ((0, .14, 'G4'), (.17, .14, 'G4'), (.34, .14, 'G4'), (.51, .42, 'C5 E4 G4'), (.96, .2, 'G4 E4 C4'), (1.18, 1.7, 'E5 C5 G4 C4')):
        for n in ch.split():
            put(b, at, brass(hz(n), d, vib=.004 if d > 1 else 0, a=.015), .6)
    for at in (.51, 1.18):
        put(b, at, tom(75), 1.1)
    put(b, 1.18, crash(), .5)
    return b


def countdown():
    b = np.zeros(int(11.2 * SR))
    for i in range(10):
        put(b, i, np.sin(2 * np.pi * (880 if i < 7 else 1175) * t(.12)) * env(int(.12 * SR), .004, .04), .7)
    put(b, 10, osc(1760, 1.0, 'square', 5) * env(SR, .004, .1), .8)
    return b


def suspense():
    d = 7.0
    x = t(d)
    s = pad(hz('D2'), d) * 1.2 + pad(hz('Ab2'), d) * .8
    b = s * (.35 + .65 * x / d)
    for k in range(14):
        put(b, k * .5, kick(), .4 + .04 * k)
    return b


def winner():
    b = np.zeros(int(2.6 * SR))
    for i, n in enumerate('C5 E5 G5 C6 E6 G6'.split()):
        put(b, i * .09, pluck(hz(n), .5), .8)
    for n in 'C5 E5 G5 C6'.split():
        put(b, .6, bell(hz(n), 1.9), .55)
    return b


def slide_whistle():
    x = t(1.1)
    f = np.where(x < .55, 600 + 1500 * (x / .55) ** 1.3, 2100 - 1600 * np.clip((x - .55) / .55, 0, 1) ** .8)
    return (np.sin(2 * np.pi * np.cumsum(f * (1 + .008 * np.sin(2 * np.pi * 7 * x))) / SR) + .04 * noise(1.1, 800, 6000)) * env(len(x), .02, .08)


def whoosh():
    x = t(1.1)
    lo, hi = noise(1.1, 200, 1200), noise(1.1, 1200, 7000)
    p = np.exp(-((x - .6) / .22) ** 2)
    return lo * p + hi * p ** 2


# ---- music (each loops cleanly) ----
def song(bpm, chords, bars_per_chord, parts, repeat=1):
    beat = 60 / bpm
    total = beat * 4 * bars_per_chord * len(chords) * repeat
    n = int(round(total * SR))
    b = np.zeros(n + SR * 3)
    for c in range(len(chords) * repeat):
        for bar in range(bars_per_chord):
            parts(b, (c * bars_per_chord + bar) * 4 * beat, beat, chords[c % len(chords)].split(), bar, c)
    b[:SR * 3] += b[n:n + SR * 3]  # ring-out wraps to the start, so the loop has no gap
    return b[:n]


def upbeat():
    def parts(b, at, q, ch, bar, c):
        for i in range(4):
            put(b, at + i * q, kick(), .9)
            put(b, at + (i + .5) * q, hat(), .35)
            if i % 2:
                put(b, at + i * q, snare(), .55)
        for i in (0, 1.5, 2, 3.5):
            put(b, at + i * q, pluck(hz(ch[0]), .3), .8)
        for i, k in enumerate((1, 2, 3, 2, 1, 2, 3, 2)):
            put(b, at + i * q / 2, pluck(hz(ch[k])), .4 + (.1 if i % 4 == 0 else 0))
        for n in ch[1:]:
            put(b, at, pad(hz(n), 4 * q), .22)
    return song(120, ['C2 E4 G4 C5', 'A2 E4 A4 C5', 'F2 F4 A4 C5', 'G2 D4 G4 B4'], 1, parts, 4)


def thinking():
    def parts(b, at, q, ch, bar, c):
        put(b, at, pluck(hz(ch[0]), .5), .9)
        put(b, at + 2 * q, pluck(hz(ch[0]), .5), .7)
        for i in range(8):
            put(b, at + i * q / 2, hat(), .22 if i % 2 else .32)
        for i, k in ((0, 1), (1, 2), (1.5, 3), (2.5, 2), (3, 1)):
            put(b, at + i * q, bell(hz(ch[k]), .6), .35)
        for n in ch[1:]:
            put(b, at, pad(hz(n), 4 * q), .14)
    return song(96, ['D2 D4 F4 A4', 'D2 D4 F4 Bb4', 'G2 D4 G4 Bb4', 'A2 C#4 E4 A4'], 1, parts, 3)


def calm():
    def parts(b, at, q, ch, bar, c):
        if bar == 0:
            for n in ch:
                put(b, at, pad(hz(n), 8 * q + .2), .45)
        for i, k in enumerate((1, 2, 3, 2) if bar == 0 else (3, 2, 1, 2)):
            put(b, at + i * q, bell(hz(ch[k]), 2.2), .22)
    return song(72, ['C3 E4 G4 B4', 'A2 E4 A4 C5', 'F2 F4 A4 C5', 'G2 D4 G4 B4'], 2, parts, 2)


SOUNDS = {
    'Game Show/Correct': lambda: room(correct()), 'Game Show/Wrong': wrong, 'Game Show/Buzzer': buzzer,
    'Game Show/Drum Roll': lambda: room(drum_roll()), 'Game Show/Fanfare': lambda: room(fanfare(), .9, .25),
    'Game Show/Winner': lambda: room(winner(), .8), 'Game Show/Countdown': countdown, 'Game Show/Suspense': lambda: room(suspense(), 1),
    'Game Show/Whistle': lambda: room(whistle(), .3, .12), 'Game Show/Air Horn': air_horn,
    'Comedy/Ba Dum Tss': lambda: room(ba_dum_tss()), 'Comedy/Sad Trombone': lambda: room(sad_trombone()),
    'Comedy/Slide Whistle': slide_whistle, 'Comedy/Whoosh': whoosh,
    'Music/Upbeat Loop': upbeat, 'Music/Thinking Music': thinking, 'Music/Calm Background': calm,
}

if __name__ == '__main__':
    root = Path(sys.argv[1])
    for name, make in SOUNDS.items():
        x = make()
        x = x / np.abs(x).max() * .89
        f = root / f'{name}.wav'
        f.parent.mkdir(parents=True, exist_ok=True)
        with wave.open(str(f), 'wb') as w:
            w.setnchannels(1), w.setsampwidth(2), w.setframerate(SR)
            w.writeframes((x * 32767).astype('<i2').tobytes())
        print(f'{name}: {len(x) / SR:.1f} s')
