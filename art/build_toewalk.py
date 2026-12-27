"""Add the clip '05 Toe' to a Joi GLB: two steps on tiptoe from the back left, ending in the first frame of 'Talk'.

usage: python3 -I art/build_toewalk.py in.glb out.glb
Timing and shape follow the first two steps of the Comfy tiptoe video (take 1): 1.6 s a step, a high bent knee
behind, feet placed on one line, the hips leaning over the standing leg."""
import json, math, struct, sys
import numpy as np

data = open(sys.argv[1], 'rb').read()
n = struct.unpack('<I', data[12:16])[0]
doc, blob = json.loads(data[20:20 + n]), bytearray(data[28 + n:])
doc['animations'] = [a for a in doc['animations'] if a['name'] != '05 Toe']
SIZE = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}

def acc(i):
    a = doc['accessors'][i]; v = doc['bufferViews'][a['bufferView']]
    assert a['componentType'] == 5126
    return np.frombuffer(bytes(blob), 'f4', a['count'] * SIZE[a['type']], v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(a['count'], -1).astype(float)

def add(values, kind):
    values = np.asarray(values, 'f4')
    while len(blob) % 4: blob.append(0)
    doc['bufferViews'].append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': values.nbytes})
    blob.extend(values.tobytes())
    a = {'bufferView': len(doc['bufferViews']) - 1, 'componentType': 5126, 'count': len(values), 'type': kind}
    if kind == 'SCALAR': a.update(min=[float(values.min())], max=[float(values.max())])
    doc['accessors'].append(a)
    return len(doc['accessors']) - 1

def qmul(a, b):
    x, y, z, w = a; X, Y, Z, W = b
    return np.array([w*X + x*W + y*Z - z*Y, w*Y + y*W + z*X - x*Z, w*Z + z*W + x*Y - y*X, w*W - x*X - y*Y - z*Z])
def qinv(q): return np.array([-q[0], -q[1], -q[2], q[3]])
def qaxis(axis, deg):
    a = math.radians(deg) / 2
    return np.array([*(np.array(axis, float) * math.sin(a)), math.cos(a)])
def qrot(q, v): return qmul(qmul(q, [*v, 0]), qinv(q))[:3]
def qmat(m):
    w = math.sqrt(max(0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    x = math.copysign(math.sqrt(max(0, 1 + m[0, 0] - m[1, 1] - m[2, 2])) / 2, m[2, 1] - m[1, 2])
    y = math.copysign(math.sqrt(max(0, 1 - m[0, 0] + m[1, 1] - m[2, 2])) / 2, m[0, 2] - m[2, 0])
    z = math.copysign(math.sqrt(max(0, 1 - m[0, 0] - m[1, 1] + m[2, 2])) / 2, m[1, 0] - m[0, 1])
    return np.array([x, y, z, w])
def slerp(a, b, w):
    if np.dot(a, b) < 0: b = -b
    q = a * (1 - w) + b * w
    return q / np.linalg.norm(q)
def frame(d, pole):
    d = d / np.linalg.norm(d); p = pole - d * np.dot(pole, d); p /= np.linalg.norm(p)
    return np.column_stack([d, p, np.cross(d, p)])

nodes = doc['nodes']
joints = doc['skins'][0]['joints']
name = {nodes[i]['name']: i for i in joints}
parent = {c: i for i, x in enumerate(nodes) for c in x.get('children', [])}
rest_t = {i: np.array(nodes[i].get('translation', [0, 0, 0]), float) for i in joints}
rest_r = {i: np.array(nodes[i].get('rotation', [0, 0, 0, 1]), float) for i in joints}
order = sorted(joints, key=lambda i: (lambda d: d(d, i))(lambda f, j: 0 if j not in parent else 1 + f(f, parent[j])))

def world(rot, hips):
    P, R = {}, {}
    for i in order:
        t = hips if i == name['Hips'] else rest_t[i]
        up = parent.get(i)
        if up in P: P[i], R[i] = P[up] + qrot(R[up], t), qmul(R[up], rot[i])
        else: P[i], R[i] = t.copy(), rot[i].copy()
    return P, R
REST_P, REST_R = world(rest_r, rest_t[name['Hips']])

# the pose she ends in: the first frame of Talk
talk = next(a for a in doc['animations'] if a['name'] == '01 Talk')
end_rot, end_hips, clearance = dict(rest_r), rest_t[name['Hips']].copy(), None
for ch in talk['channels']:
    values = acc(talk['samplers'][ch['sampler']]['output'])
    node, path = ch['target']['node'], ch['target']['path']
    if path == 'rotation': end_rot[node] = values[0] / np.linalg.norm(values[0])
    elif path == 'translation' and node == name['Hips']: end_hips = values[0]
    elif path == 'weights' and nodes[node]['name'] == 'Hair':
        width = len(doc['meshes'][nodes[node]['mesh']]['extras']['targetNames'])
        clearance = (node, values.ravel()[:width])
END_P, END_R = world(end_rot, end_hips)
X, Y, Z = np.array([1., 0, 0]), np.array([0, 1., 0]), np.array([0, 0, 1.])
TOE, YAW1 = {}, {}
for s in 'LR':
    TOE[s] = END_P[name['Toes.' + s]].copy()
    f = qrot(qmul(END_R[name['Foot.' + s]], qinv(REST_R[name['Foot.' + s]])), Z)
    YAW1[s] = math.degrees(math.atan2(f[0], f[2]))

ease = lambda t: (lambda t: t*t*(3 - 2*t))(min(1, max(0, t)))
def keys(t, table):
    """smooth curve through (time, value) points"""
    if t <= table[0][0]: return np.array(table[0][1], float)
    for (a, va), (b, vb) in zip(table, table[1:]):
        if t <= b: return np.array(va, float) * (1 - ease((t - a) / (b - a))) + np.array(vb, float) * ease((t - a) / (b - a))
    return np.array(table[-1][1], float)

heading = np.array([.62, 0, .785]); heading /= np.linalg.norm(heading)
side = np.array([heading[2], 0, -heading[0]])          # her left
HEAD_YAW = math.degrees(math.atan2(heading[0], heading[2]))
flat = lambda v: np.array([v[0], 0, v[2]])
centre = flat(TOE['L'] + TOE['R']) / 2
def on_line(s, along, across=0.):
    return centre + heading * along + side * across + Y * TOE[s][1]
L0, R0 = on_line('L', -.55, .025), on_line('R', -1.0, -.025)
STEP, FPS, LENGTH = 1.6, 24, 5.0
RAISE = 34                                             # heel height, as foot pitch in degrees
SWING = {'R': (0.0, STEP, R0, TOE['R'].copy()), 'L': (STEP, 2 * STEP, L0, TOE['L'].copy())}

def foot(s, t):
    """toe joint position, foot yaw and pitch at time t"""
    a, b, p0, p1 = SWING[s]
    u = (t - a) / (b - a)
    travel = ease(min(1, max(0, (u - .12) / .88)) ** 1.15)       # the foot stays behind while the knee bends
    p = p0 * (1 - travel) + p1 * travel
    if 0 < u < 1: p = p + Y * .15 * math.sin(math.pi * u ** .9) ** 2
    yaw = HEAD_YAW * (1 - ease((t - STEP) / STEP)) + YAW1[s] * ease((t - STEP) / STEP)
    pitch = keys(t, [(a - .45, [RAISE]), (a, [46]), (a + .55 * (b - a), [58]), (b - .1, [30]), (b, [RAISE]),
                     (2 * STEP + .1, [RAISE]), (2 * STEP + 1.1, [0])] if s == 'R' else
                  [(0, [RAISE]), (a - .45, [RAISE]), (a, [48]), (a + .55 * (b - a), [58]), (b - .1, [32]), (b, [RAISE]),
                   (b + .1, [RAISE]), (b + 1.1, [0])])[0]
    return p, yaw, pitch

def ankle_of(s, p, yaw, pitch):
    turn = qmul(qaxis(Y, yaw), qaxis(X, pitch))
    offset = REST_P[name['Toes.' + s]] - REST_P[name['Foot.' + s]]
    return p - qrot(turn, offset), qmul(turn, REST_R[name['Foot.' + s]])

mid = lambda *p: sum(flat(v) for v in p) / len(p)
end_xz = flat(END_P[name['Hips']])
HIPS_XZ = [(0, mid(L0, R0) + heading * .06), (.8, flat(L0) + heading * .02 + side * .035),
           (STEP, mid(L0, TOE['R']) + heading * .05), (STEP + .8, flat(TOE['R']) - heading * .02 - side * .035),
           (2 * STEP + .2, end_xz)]
ROLL = [(0, [0]), (.8, [6]), (STEP, [0]), (STEP + .8, [-6]), (2 * STEP, [-1]), (2 * STEP + .6, [0])]      # hip drops on the swinging side
YAWP = [(0, [-5]), (STEP, [6]), (2 * STEP, [-1]), (2 * STEP + .6, [0])]
# Path points are joined with a Catmull-Rom curve, so she does not stop between steps.
def path(t):
    T = [k[0] for k in HIPS_XZ]; V = [k[1] for k in HIPS_XZ]
    if t >= T[-1]: return V[-1]
    i = max(0, max(k for k in range(len(T)) if T[k] <= t))
    h, u = T[i+1] - T[i], (t - T[i]) / (T[i+1] - T[i])
    m = lambda k: np.zeros(3) if k in (0, len(T) - 1) else (V[k+1] - V[k-1]) / (T[k+1] - T[k-1])
    return ((2*u**3 - 3*u**2 + 1) * V[i] + (u**3 - 2*u**2 + u) * h * m(i) + (-2*u**3 + 3*u**2) * V[i+1] + (u**3 - u**2) * h * m(i+1))

times = np.arange(int(LENGTH * FPS) + 1) / FPS
feet = {s: [foot(s, t) for t in times] for s in 'LR'}
# hips as high as the legs allow, evened out so she does not bob sharply
heights = []
for k, t in enumerate(times):
    y = END_P[name['Hips']][1] + .06 * (1 - ease((t - 2 * STEP - .1) / 1.0))
    xz = path(t)
    for s in 'LR':
        ankle, _ = ankle_of(s, *feet[s][k])
        thigh, shin, ft = (REST_P[name[b + '.' + s]] for b in ('Thigh', 'Shin', 'Foot'))
        reach = (np.linalg.norm(shin - thigh) + np.linalg.norm(ft - shin)) * .998
        hip = xz + qrot(qaxis(Y, HEAD_YAW * (1 - ease((t - STEP) / STEP))), thigh - REST_P[name['Hips']])
        a, b = SWING[s][:2]
        if not a < t < b:
            d = np.linalg.norm(flat(hip - ankle))
            limit = ankle[1] + math.sqrt(max(reach**2 - d**2, 0)) + (REST_P[name['Hips']] - thigh)[1]
            y = min(y, limit)
    heights.append(y)
heights = np.array(heights)
for _ in range(12):
    heights[1:-1] = np.minimum(heights[1:-1], (heights[:-2] + heights[1:-1] + heights[2:]) / 3)

frames, hips_out = [], []
for k, t in enumerate(times):
    done = ease((t - 2 * STEP + .5) / 1.5)             # walking upper body -> the standing pose
    yaw = (HEAD_YAW * (1 - ease((t - STEP) / STEP))) + keys(t, YAWP)[0]
    roll = keys(t, ROLL)[0]
    rot = dict(end_rot)
    hips = path(t) + Y * heights[k]
    turn = qmul(qaxis(Y, yaw), qaxis(Z, roll))
    rot[name['Hips']] = slerp(qmul(turn, REST_R[name['Hips']]), end_rot[name['Hips']], ease((t - 2 * STEP) / .9))
    walking = 1 - done
    def lean(bone, q):
        rot[name[bone]] = qmul(qaxis(q[0], q[1] * walking), end_rot[name[bone]])
    lean('Spine', (Z, -roll * .5))
    lean('Chest', (Z, -roll * .45))
    swing = math.sin(math.pi * min(t, 2 * STEP) / STEP)        # arms against the legs
    lean('UpperArm.L', (X, -9 * swing))
    lean('UpperArm.R', (X, 9 * swing))
    for s in 'LR':
        P, R = world(rot, hips)
        ankle, foot_world = ankle_of(s, *feet[s][k])
        thigh, shin, ft = (name[b + '.' + s] for b in ('Thigh', 'Shin', 'Foot'))
        start = P[thigh]
        l1, l2 = np.linalg.norm(REST_P[shin] - REST_P[thigh]), np.linalg.norm(REST_P[ft] - REST_P[shin])
        line = ankle - start; d = min(np.linalg.norm(line), l1 + l2 - 1e-5); line = line / np.linalg.norm(line)
        pole = qrot(qaxis(Y, feet[s][k][1]), Z)
        bend = pole - line * np.dot(pole, line); bend /= np.linalg.norm(bend)
        x = (l1*l1 - l2*l2 + d*d) / (2*d)
        knee = start + line * x + bend * math.sqrt(max(l1*l1 - x*x, 0))
        up = R[parent[thigh]]
        for bone, a, b, head, tail in ((thigh, thigh, shin, start, knee), (shin, shin, ft, knee, start + line * d)):
            turn_q = qmat(frame(tail - head, pole) @ frame(REST_P[b] - REST_P[a], Z).T)
            w = qmul(turn_q, REST_R[bone])
            rot[bone] = qmul(qinv(up), w)
            up = w
        rot[ft] = qmul(qinv(up), foot_world)
        toes = name['Toes.' + s]
        flat_toes = qmul(qaxis(Y, feet[s][k][1]), REST_R[toes])
        a, b = SWING[s][:2]
        lifted = math.sin(math.pi * min(1, max(0, (t - a) / (b - a))))
        rot[toes] = slerp(qmul(qinv(foot_world), flat_toes), rest_r[toes], lifted)
    frames.append(rot); hips_out.append(hips)

# she settles into exactly the Talk pose, so nothing moves when the page takes over
for k, t in enumerate(times):
    w = ease((t - (LENGTH - .6)) / .6)
    for j in joints: frames[k][j] = slerp(frames[k][j], end_rot[j], w)
    hips_out[k] = hips_out[k] * (1 - w) + end_hips * w

clip = {'name': '05 Toe', 'samplers': [], 'channels': []}
time_id = add(times[:, None], 'SCALAR')
def track(node, path, values, kind):
    clip['samplers'].append({'input': time_id, 'output': add(values, kind), 'interpolation': 'LINEAR'})
    clip['channels'].append({'sampler': len(clip['samplers']) - 1, 'target': {'node': node, 'path': path}})
track(name['Hips'], 'translation', hips_out, 'VEC3')
for j in joints:
    if nodes[j]['name'] == 'Mandible': continue
    q = np.array([f[j] for f in frames])
    for k in range(1, len(q)):
        if np.dot(q[k], q[k-1]) < 0: q[k] = -q[k]
    track(j, 'rotation', q, 'VEC4')
if clearance: track(clearance[0], 'weights', np.tile(clearance[1], len(times)).reshape(-1, 1), 'SCALAR')
doc['animations'].append(clip)

doc['buffers'][0]['byteLength'] = len(blob)
text = json.dumps(doc, separators=(',', ':')).encode()
text += b' ' * (-len(text) % 4)
blob += b'\0' * (-len(blob) % 4)
with open(sys.argv[2], 'wb') as f:
    f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(text) + len(blob)))
    f.write(struct.pack('<II', len(text), 0x4E4F534A) + text)
    f.write(struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))
print('ok', len(times), 'frames')
