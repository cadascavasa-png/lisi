// สร้างเสียงลิซี่จากคำอ่านในลิงก์
'use strict';
importScripts('ort.wasm.min.js');
onmessage = async ({ data: parts }) => {
  try {
    ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = new URL('./', location.href).href;
    const r = await fetch('voice.onnx'); if (!r.ok) throw Error('voice ' + r.status);
    const size = 8461438, buf = []; let n = 0, last = -5; for (const rd = r.body.getReader();;) { const { value, done } = await rd.read(); if (done) break; buf.push(value); n += value.length; const p = Math.min(90, Math.round(n / size * 90)); if (p - last >= 5) postMessage({ progress: last = p }); }
    const s = await ort.InferenceSession.create(new Uint8Array(await new Blob(buf).arrayBuffer()), { executionProviders: ['wasm'] }); postMessage({ progress: 95 });
    for (const [i, ids] of parts.entries()) {
      const out = await s.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from([0, ...ids, 0], BigInt), [1, ids.length + 2]), speed: new ort.Tensor('float32', Float32Array.of(1), [1]) });
      const w = Float32Array.from(out.waveform.data); let e = 0, k = 0, top = 0; for (const v of w) { const a = Math.abs(v); if (a > .01) { e += v * v; k++; } if (a > top) top = a; }
      const g = Math.min(.12 / (Math.sqrt(e / Math.max(1, k)) || 1), .95 / (top || 1)); for (let j = 0; j < w.length; j++) w[j] *= g; postMessage({ i, wave: w }, [w.buffer]);
    }
  } catch (e) { postMessage({ error: String(e?.message ?? e).slice(0, 200) }); }
};
