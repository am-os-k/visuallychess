"""Shrink the Maia-3 ONNX model ~4x by storing large weight matrices as int8 (per-column scales).
At load time DequantizeLinear restores float32 weights, so all maths stays float32.
    python3 tools/quantize_maia.py in.onnx out.onnx
"""
import sys
import numpy as np
import onnx
from onnx import helper, numpy_helper, TensorProto

src, dst = sys.argv[1], sys.argv[2]
m = onnx.load(src)
g = m.graph
new_inits, new_nodes, done = [], [], 0
for init in list(g.initializer):
    w = numpy_helper.to_array(init)
    if w.dtype != np.float32 or w.ndim != 2 or w.size < 4096:
        new_inits.append(init)
        continue
    axis = 1
    scale = np.abs(w).max(axis=0) / 127.0
    scale[scale == 0] = 1.0
    q = np.clip(np.round(w / scale), -127, 127).astype(np.int8)
    qn, sn = init.name + '__q', init.name + '__s'
    new_inits.append(numpy_helper.from_array(q, qn))
    new_inits.append(numpy_helper.from_array(scale.astype(np.float32), sn))
    new_nodes.append(helper.make_node('DequantizeLinear', [qn, sn], [init.name], axis=axis, name=init.name + '__dq'))
    done += 1
del g.initializer[:]
g.initializer.extend(new_inits)
nodes = list(g.node)
del g.node[:]
g.node.extend(new_nodes + nodes)
onnx.save(m, dst)
print(f'quantized {done} weight matrices -> {dst}')
