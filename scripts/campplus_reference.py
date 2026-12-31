#!/usr/bin/env python3
"""Python reference for the browser's CAM++ features and voiceprints.

Reads raw float32 little-endian mono 16 kHz samples on stdin (nothing is written to disk) and a JSON list of
windows [[start, length], ...] in argv[2]. Prints JSON: for each window, its features (kaldi-native-fbank with the
3D-Speaker settings, mean removed) and its raw embedding from onnxruntime.

    python3 scripts/campplus_reference.py <model.onnx> '<windows json>' < samples.f32

Needs: pip install kaldi-native-fbank onnxruntime numpy
"""
import json
import sys

import kaldi_native_fbank as knf
import numpy as np
import onnxruntime as ort


def features(samples):
    opts = knf.FbankOptions()
    opts.frame_opts.dither = 0
    opts.frame_opts.samp_freq = 16000
    opts.mel_opts.num_bins = 80
    fb = knf.OnlineFbank(opts)
    fb.accept_waveform(16000, samples.tolist())
    fb.input_finished()
    f = np.array([fb.get_frame(i) for i in range(fb.num_frames_ready)], dtype=np.float32)
    return f - f.mean(axis=0, keepdims=True)


def main():
    sess = ort.InferenceSession(sys.argv[1], providers=["CPUExecutionProvider"])
    windows = json.loads(sys.argv[2])
    samples = np.frombuffer(sys.stdin.buffer.read(), dtype="<f4")
    out = []
    for start, length in windows:
        f = features(samples[start:start + length])
        e = sess.run(["embedding"], {"x": f[None, :, :]})[0][0]
        out.append({"frames": int(f.shape[0]), "features": f.flatten().tolist(), "embedding": e.tolist()})
    json.dump(out, sys.stdout)


if __name__ == "__main__":
    main()
