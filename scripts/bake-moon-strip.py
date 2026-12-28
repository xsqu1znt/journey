"""Bake sunlight for the strip of Moon that passes under the camera during the flyby.

    python3 scripts/bake-moon-strip.py <source-dir>

<source-dir> holds these terrain tiles from
https://imbrium.mit.edu/DATA/SLDEM2015/TILES/JP2/
  north.jp2  SLDEM2015_256_0N_60N_240_360.JP2
  south.jp2  SLDEM2015_256_60S_0S_240_360.JP2
They are quality-progressive: the first 60 MB of each is plenty.

strip.webp stores sqrt(sunlight / 0.8), cast shadows included. The Moon and Sun
are fixed relative to each other, so rebake if SUN (flightPath.ts) or the Moon's
orientation (CelestialBodies.ts) changes. Needs numpy, Pillow and libopenjp2.
"""
import ctypes as c
import ctypes.util
import os
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image

src = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / 'public/planets'

# --- Match the constants in src/scene ---
SUN = np.array([0.24, 0.14, -0.96])
NORTH = np.array([-0.78, 0.59, -0.20])
PRIME = np.array([0.45, 0.25, -0.86])
# Strip bounds in degrees. The centre longitude follows the ground track.
SOUTH, HEIGHT, WIDTH = -60, 98, 44
CENTRE, SHEAR = -57, -0.17
W, H = 4096, 8192

RADIUS = 1737400
PPD = 128  # Elevation is read at half its 256 px/deg resolution.
LON0, LON1 = -92, -18
unit = lambda v: v / np.linalg.norm(v)
north = unit(NORTH)
prime = unit(PRIME - north * PRIME.dot(north))
# Sun in the Moon frame: x at longitude 0, y at 90 E, z at the north pole.
sun = np.array([unit(SUN).dot(prime), -unit(SUN).dot(np.cross(prime, north)), unit(SUN).dot(north)])


u32 = c.c_uint32


class Component(c.Structure):
    _fields_ = [(n, u32) for n in 'dx dy w h x0 y0 prec bpp sgnd resolution factor'.split()] + [('data', c.POINTER(c.c_int32)), ('alpha', c.c_uint16)]


class Picture(c.Structure):
    _fields_ = [(n, u32) for n in 'x0 y0 x1 y1 count'.split()] + [('space', c.c_int), ('comps', c.POINTER(Component)), ('icc', c.c_void_p), ('icc_len', u32)]


def codestream(path):
    """Extract the raw codestream, closing it early if the download was partial."""
    data = bytearray(path.read_bytes())
    data = data[data.index(b'\xff\x4f\xff\x51'):]
    tile = data.index(b'\xff\x90\x00\x0a')
    if len(data) - tile < int.from_bytes(data[tile + 6:tile + 10], 'big'):
        data[tile + 6:tile + 10] = (len(data) - tile).to_bytes(4, 'big')
        data += b'\xff\xd9'
    raw = path.with_suffix('.j2k')
    raw.write_bytes(data)
    return raw


# Pillow and FFmpeg both reject signed 16-bit JPEG 2000, so call OpenJPEG directly.
def decode(path):
    lib = c.CDLL(ctypes.util.find_library('openjp2'))
    for name in ('opj_create_decompress', 'opj_stream_create_default_file_stream'):
        getattr(lib, name).restype = c.c_void_p
    parameters = c.create_string_buffer(65536)
    lib.opj_set_default_decoder_parameters(parameters)
    u32.from_buffer(parameters).value = 1
    codec = c.c_void_p(lib.opj_create_decompress(0))
    assert lib.opj_setup_decoder(codec, parameters)
    lib.opj_decoder_set_strict_mode(codec, 0)
    lib.opj_codec_set_threads(codec, 4)
    stream = c.c_void_p(lib.opj_stream_create_default_file_stream(str(codestream(path)).encode(), 1))
    picture = c.POINTER(Picture)()
    assert lib.opj_read_header(stream, codec, c.byref(picture))
    assert lib.opj_set_decode_area(codec, picture, (LON0 + 120) * 256, 0, (LON1 + 120) * 256, 60 * 256)
    assert lib.opj_decode(codec, stream, picture)
    grid = picture.contents.comps[0]
    return np.ctypeslib.as_array(grid.data, (grid.h, grid.w)).astype(np.int16)


def elevation():
    return np.load(src / 'dem.npy', mmap_mode='r')


def bilinear(grid, row, col):
    row = np.clip(row, 0, grid.shape[0] - 1.001)
    col = np.clip(col, 0, grid.shape[1] - 1.001)
    r, c = row.astype(np.int32), col.astype(np.int32)
    fr, fc = (row - r).astype(np.float32), (col - c).astype(np.float32)
    top = grid[r, c] * (1 - fc) + grid[r, c + 1] * fc
    return top * (1 - fr) + (grid[r + 1, c] * (1 - fc) + grid[r + 1, c + 1] * fc) * fr


def coordinates(first, last):
    lat = SOUTH + HEIGHT * (1 - (np.arange(first, last) + 0.5) / H)[:, None]
    lon = CENTRE + SHEAR * lat + WIDTH * ((np.arange(W) + 0.5) / W - 0.5)[None]
    return np.broadcast_to(lat, lon.shape), lon


def light(block):
    first, last = block
    dem = elevation()
    lat, lon = coordinates(first, last)
    # Work on the few rows this block can reach, including its shadow casters.
    top = max(0, int((60 - lat.max() - 5) * PPD))
    dem = dem[top:int((60 - lat.min() + 5) * PPD)].astype(np.float32) * 0.5
    phi, lam = np.radians(lat), np.radians(lon)
    height = lambda a, b: bilinear(dem, (60 - np.degrees(a)) * PPD - 0.5 - top, (np.degrees(b) - LON0) * PPD - 0.5)

    # --- Sun direction in the local east, north, up frame ---
    e = -np.sin(lam) * sun[0] + np.cos(lam) * sun[1]
    n = -np.sin(phi) * (np.cos(lam) * sun[0] + np.sin(lam) * sun[1]) + np.cos(phi) * sun[2]
    u = np.cos(phi) * (np.cos(lam) * sun[0] + np.sin(lam) * sun[1]) + np.sin(phi) * sun[2]

    # --- Light the true slopes ---
    d = np.radians(0.5 / PPD)
    east = (height(phi, lam + d / np.cos(phi)) - height(phi, lam - d / np.cos(phi))) / (2 * d * RADIUS)
    up = (height(phi + d, lam) - height(phi - d, lam)) / (2 * d * RADIUS)
    lit = np.maximum(0, (u - east * e - up * n) / np.sqrt(1 + east ** 2 + up ** 2))

    # --- Walk toward the Sun and find the highest horizon ---
    flat = np.hypot(e, n)
    here = height(phi, lam)
    horizon = np.full(lat.shape, -1.0)
    for step in np.radians(np.geomspace(1.2 / PPD, 4.5, 44)):
        ridge = height(phi + step * n / flat, lam + step * e / flat / np.cos(phi))
        horizon = np.maximum(horizon, (ridge - here) / (RADIUS * step) - step / 2)
    clear = np.clip((np.arcsin(u) - np.arctan(horizon)) / 0.02 + 0.5, 0, 1)
    lit *= clear * clear * (3 - 2 * clear)
    return np.rint(np.sqrt(np.clip(lit / 0.8, 0, 1)) * 255).astype(np.uint8)


def save(rows, name, quality):
    image = Image.fromarray(np.concatenate(rows))
    image.save(out / f'{name}.webp', quality=quality, method=6)
    image.resize((W // 2, H // 2), Image.LANCZOS).save(out / f'small/{name}.webp', quality=quality, method=6)
    print(name, *(os.path.getsize(out / f'{d}{name}.webp') for d in ('', 'small/')))


if __name__ == '__main__':
    # North and south meet at the equator.
    np.save(src / 'dem.npy', np.concatenate([decode(src / f'{tile}.jp2') for tile in ('north', 'south')]))
    with ProcessPoolExecutor(4) as pool:
        save(list(pool.map(light, [(i, i + 256) for i in range(0, H, 256)])), 'strip', 82)
