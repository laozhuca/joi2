"""models/Joi-3D.glb = Mira-Connected.glb (body + head, four clips) plus the old head's blink and expression shading.

usage: python3 -I art/build_joi3d.py Mira-Connected.glb Mira-3D.glb models/Joi-3D.glb
The new file lacks the extras rig.js needs (lidColor, poseTint, speechEyes). Its head is the old head moved and
resized (same UVs and colours), so they are carried over vertex by vertex."""
import json, struct, sys
import numpy as np

TYPES = {5120: ('i1', 1), 5121: ('u1', 1), 5123: ('u2', 2), 5125: ('u4', 4), 5126: ('f4', 4)}
SIZE = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

def load(path):
    data = open(path, 'rb').read()
    n = struct.unpack('<I', data[12:16])[0]
    return json.loads(data[20:20 + n]), bytearray(data[28 + n:])

new, new_bin = load(sys.argv[1])
old, old_bin = load(sys.argv[2])

def acc(doc, blob, i):
    a = doc['accessors'][i]
    v = doc['bufferViews'][a['bufferView']]
    return np.frombuffer(bytes(blob), TYPES[a['componentType']][0], a['count'] * SIZE[a['type']],
                         v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(a['count'], -1)

def attr(doc, blob, mesh, name):
    return acc(doc, blob, mesh['primitives'][0]['attributes'][name])

def view(doc, blob, i):
    v = doc['bufferViews'][i]
    return bytes(blob[v.get('byteOffset', 0):v.get('byteOffset', 0) + v['byteLength']])

def add_view(raw):
    while len(new_bin) % 4:
        new_bin.append(0)
    new['bufferViews'].append({'buffer': 0, 'byteOffset': len(new_bin), 'byteLength': len(raw)})
    new_bin.extend(raw)
    return len(new['bufferViews']) - 1

NEW = {m['name']: m for m in new['meshes']}
OLD = {('Face' if m['name'] == 'Joi' else m['name']): m for m in old['meshes']}

# The similarity transform new head space -> old head space, from the parts whose vertices correspond one to one.
same = ['Eye R', 'Eye L', 'Upper teeth', 'Lower teeth', 'Lashes R', 'Lashes L']
X = np.concatenate([attr(new, new_bin, NEW[n], 'POSITION') for n in same]).astype(float)
Y = np.concatenate([attr(old, old_bin, OLD[n], 'POSITION') for n in same]).astype(float)
mx, my = X.mean(0), Y.mean(0)
U, S, Vt = np.linalg.svd((Y - my).T @ (X - mx))
D = np.diag([1, 1, np.sign(np.linalg.det(U @ Vt))])
R = U @ D @ Vt
scale = (S * np.diag(D)).sum() / ((X - mx) ** 2).sum()
t = my - scale * R @ mx
err = np.linalg.norm(scale * X @ R.T + t - Y, axis=1)
print('fit: scale %.4f, mean error %.2f mm, worst %.2f mm' % (scale, 1000 * err.mean(), 1000 * err.max()))
new['scenes'][0].setdefault('extras', {})['headFit'] = {'scale': scale, 'rotation': R.ravel().tolist(), 'offset': t.tolist()}

def key(doc, blob, mesh):
    uv = attr(doc, blob, mesh, 'TEXCOORD_0')
    color = attr(doc, blob, mesh, 'COLOR_0')[:, :3].astype(float)
    if color.max() > 1.5:
        color /= 65535
    return [(*np.round(a, 5), *np.round(b, 2)) for a, b in zip(uv.tolist(), color.tolist())]

# Face was trimmed, so find each of its vertices in the old face.
face_new, face_old = NEW['Face'], OLD['Face']
pn = scale * attr(new, new_bin, face_new, 'POSITION').astype(float) @ R.T + t
po = attr(old, old_bin, face_old, 'POSITION').astype(float)
table = {}
for i, k in enumerate(key(old, old_bin, face_old)):
    table.setdefault(k, []).append(i)
old_to_new, missed = {}, 0
for i, k in enumerate(key(new, new_bin, face_new)):
    found = table.get(k)
    if not found:
        missed += 1
        continue
    j = min(found, key=lambda j: ((po[j] - pn[i]) ** 2).sum())
    old_to_new.setdefault(j, []).append(i)
print('face vertices matched:', len(pn) - missed, 'of', len(pn))

for name, mesh in OLD.items():
    extras = mesh.get('extras', {})
    out = NEW[name].setdefault('extras', {})
    for field, width in (('poseTint', 3), ('lidColor', 4)):
        for pose, (ids_view, value_view) in extras.get(field, {}).items():
            ids = np.frombuffer(view(old, old_bin, ids_view), 'u4')
            values = np.frombuffer(view(old, old_bin, value_view), 'u1').reshape(-1, width)
            if name == 'Face':
                pairs = [(i, values[n]) for n, j in enumerate(ids.tolist()) for i in old_to_new.get(j, [])]
                ids = np.array([p[0] for p in pairs], 'u4')
                values = np.array([p[1] for p in pairs], 'u1').reshape(-1, width)
            out.setdefault(field, {})[pose] = [add_view(ids.tobytes()), add_view(values.tobytes())]
    for field in ('speechEyes', 'poseJawDegrees'):
        if field in extras:
            out[field] = extras[field]

new['buffers'][0]['byteLength'] = len(new_bin)
text = json.dumps(new, separators=(',', ':')).encode()
text += b' ' * (-len(text) % 4)
new_bin += b'\0' * (-len(new_bin) % 4)
with open(sys.argv[3], 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(new_bin)))
    f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
    f.write(struct.pack('<II', len(new_bin), 0x004E4942) + bytes(new_bin))
